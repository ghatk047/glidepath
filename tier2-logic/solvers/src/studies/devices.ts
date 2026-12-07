/**
 * DEV-17: `device_lifecycle`, the device refresh study. For each asset class: when replacing is cheaper than repairing
 * (the best refresh cycle), whether to buy, lease or take device-as-a-service, how many spares to hold, and what that
 * saves a year against today's policy, with a P10-P90 range from seeded draws of the failure curve.
 *
 * Closed form per class (minimal repair: expected failures in age year a are `H(a + 1) - H(a)` with the Weibull
 * cumulative hazard `H(t) = (t / lambda)^k`), then a small fleet simulation for the year-by-year view and the one-time
 * refresh capex, then the hand-off of the saving onto the lever inputs it replaces.
 *
 * Pure: the model, its catalog (in the params) and its asset rows (`model.studyData`) only. Every number a class
 * carries comes from the catalog; the code holds method constants (tolerances, unit conversions) only.
 */
import type { CellKey } from '@glidepath/engine';
import { SolverError } from '../errors';
import { Stream } from '../problems/monte-carlo/rng';
import { lnGamma, percentile } from '../problems/monte-carlo/stats';
import type { SolverRun } from '../run';
import type { Change, DeviceLifecycleParams, SolverDetailMap, SolverOutcome } from '../types';
import { buildHandoff, priceHandoff, rateFigure } from './handoff';
import type { Figure, HandoffTarget } from './handoff';

/** Dollars in a model $M (a unit conversion, not a business number). */
const USD_PER_M = 1e6;
const DAYS_PER_YEAR = 365;
const MONTHS_PER_YEAR = 12;
/** A year's cohort is replaced with a fraction in the sample; a count under this is no cohort. */
const COUNT_EPS = 1e-9;
/** Longest search for a spares count (a guard, never reached for a sane failure rate). */
const SPARES_MAX = 1_000_000;
/** Percentiles of the range, in percent. */
const P_LO = 10;
const P_MID = 50;
const P_HI = 90;
const HALF = 0.5;

// ------------------------------------------------------------------------------------------------ shapes

export type DeviceOption = 'buy' | 'lease' | 'daas';
export type AssetFamilyId = 'end_user' | 'dc' | 'network' | 'facility';

export interface DeviceClass {
  readonly id: string;
  readonly label: string;
  readonly family: AssetFamilyId;
  readonly icon: string;
  readonly price: number;
  readonly current_cycle: number;
  readonly weibull: { readonly k: number; readonly lambda: number };
  readonly repair_cost: number;
  readonly tickets: { readonly base: number; readonly growth: number };
  readonly ticket_cost: number;
  readonly energy: { readonly kwh: number; readonly growth: number };
  readonly downtime_hours: number;
  readonly residual: readonly number[];
  readonly lease: { readonly lrf: Readonly<Record<string, number>>; readonly return_cost: number };
  readonly daas: { readonly monthly_share: number; readonly ticket_reduction: number };
  readonly tat_days: number;
}

export interface DeviceDefaults {
  readonly horizon: number;
  readonly options: readonly string[];
  readonly fill: number;
  readonly maxRefreshShare: number;
  readonly discountRate: number;
  readonly energyPrice: number;
  readonly loadedHourly: number;
  readonly draws: number;
  readonly seed: number;
  readonly spread: number;
  readonly cycles: readonly [number, number];
  readonly terms: readonly number[];
  readonly daasTerm: number;
}

export interface DeviceCatalog {
  readonly classes: readonly DeviceClass[];
  readonly defaults: DeviceDefaults;
  readonly handoff: Readonly<Record<string, HandoffTarget>>;
  readonly sample: { readonly per: number; readonly classes: readonly { readonly class: string; readonly count: number; readonly ages: readonly number[] }[] };
}

/** One cohort of the register: the importer's aggregated member (class, purchase year, ownership). */
export interface AssetRow {
  readonly class: string;
  readonly year: number;
  readonly count: number;
  readonly unit_cost: number;
  readonly ownership: 'own' | 'lease' | 'daas';
  readonly monthly?: number;
  readonly tickets?: number;
}

export interface Econ {
  readonly r: number;
  readonly energyPrice: number;
  readonly loadedHourly: number;
}

/** A class as one evaluation sees it: the catalog's with a price (the tenant's own unit cost, when it has one) and scales. */
export interface Curve {
  readonly cls: DeviceClass;
  readonly price: number;
  readonly k: number;
  readonly lambda: number;
  readonly ticketCost: number;
  /** Tickets per device-year at age 0 (a tenant value replaces the catalog's). */
  readonly ticketBase: number;
}

export interface Policy {
  readonly option: DeviceOption;
  /** Years of the buy cycle, or the term of a lease or DaaS contract in years. */
  readonly cycle: number;
}

// ------------------------------------------------------------------------------------------------ closed form

/** Present value of 1 a year for `years` years at `r`; `years` when undiscounted. */
export const annuity = (years: number, r: number): number => (r === 0 ? years : (1 - (1 + r) ** -years) / r);

/** Weibull cumulative hazard H(t). */
export const hazard = (c: Curve, t: number): number => (t / c.lambda) ** c.k;
/** Expected failures of a device in its age year `a`. */
export const failures = (c: Curve, a: number): number => hazard(c, a + 1) - hazard(c, a);

const tickets = (c: Curve, a: number): number => c.ticketBase * (1 + c.cls.tickets.growth) ** a;
const energy = (c: Curve, a: number, e: Econ): number => e.energyPrice * c.cls.energy.kwh * (1 + c.cls.energy.growth) ** a;

/** Operating cost of a device in its age year `a` (repair, tickets, energy, downtime). */
export function opex(c: Curve, a: number, e: Econ): number {
  const f = failures(c, a);
  return c.cls.repair_cost * f + c.ticketCost * tickets(c, a) + energy(c, a, e) + e.loadedHourly * c.cls.downtime_hours * f;
}

/** Operating cost under device-as-a-service: repair and downtime sit inside the fee; tickets are reduced. */
export const opexDaas = (c: Curve, a: number, e: Econ): number => (1 - c.cls.daas.ticket_reduction) * c.ticketCost * tickets(c, a) + energy(c, a, e);

const disc = (a: number, r: number): number => (1 + r) ** -(a + HALF);
const pv = (years: number, e: Econ, cost: (a: number) => number): number => {
  let s = 0;
  for (let a = 0; a < years; a++) s += cost(a) * disc(a, e.r);
  return s;
};

/** Equivalent annual cost per device of buying and replacing every `T` years. */
export function eacBuy(c: Curve, T: number, e: Econ): number {
  const resid = c.cls.residual[T];
  if (resid === undefined) throw new SolverError('BAD_PARAMS', `device_lifecycle: ${c.cls.id} has no residual value at age ${T}`);
  return (c.price - (c.price * resid) / (1 + e.r) ** T + pv(T, e, (a) => opex(c, a, e))) / annuity(T, e.r);
}

/** The monthly lease rate factor of a term, or an error naming the class when the catalog has none. */
function lrfOf(cls: DeviceClass, months: number): number {
  const f = cls.lease.lrf[String(months)];
  if (f === undefined) throw new SolverError('BAD_PARAMS', `device_lifecycle: ${cls.id} has no lease rate for ${months} months`);
  return f;
}

/** Equivalent annual cost per device of a lease of `months`, at the monthly fee `fee` per device (default: the catalog's rate). */
export function eacLease(c: Curve, months: number, e: Econ, fee?: number): number {
  const years = months / MONTHS_PER_YEAR;
  const monthly = fee ?? c.price * lrfOf(c.cls, months);
  return MONTHS_PER_YEAR * monthly + (pv(years, e, (a) => opex(c, a, e)) + c.cls.lease.return_cost / (1 + e.r) ** years) / annuity(years, e.r);
}

/** Equivalent annual cost per device of DaaS over `months`, at the monthly fee `fee` per device (default: the catalog's share). */
export function eacDaas(c: Curve, months: number, e: Econ, fee?: number): number {
  const years = months / MONTHS_PER_YEAR;
  const monthly = fee ?? c.price * c.cls.daas.monthly_share;
  return MONTHS_PER_YEAR * monthly + pv(years, e, (a) => opexDaas(c, a, e)) / annuity(years, e.r);
}

export const eacOf = (c: Curve, p: Policy, e: Econ): number =>
  p.option === 'buy' ? eacBuy(c, p.cycle, e) : p.option === 'lease' ? eacLease(c, p.cycle * MONTHS_PER_YEAR, e) : eacDaas(c, p.cycle * MONTHS_PER_YEAR, e);

export interface Candidate extends Policy {
  readonly eac: number;
}

/** Every policy the options allow, in tie order: buy by cycle, then lease by term, then DaaS. */
export function candidates(c: Curve, e: Econ, options: readonly DeviceOption[], d: DeviceDefaults): Candidate[] {
  const out: Candidate[] = [];
  if (options.includes('buy')) for (let T = d.cycles[0]; T <= d.cycles[1]; T++) out.push({ option: 'buy', cycle: T, eac: eacBuy(c, T, e) });
  if (options.includes('lease')) for (const m of d.terms) out.push({ option: 'lease', cycle: m / MONTHS_PER_YEAR, eac: eacLease(c, m, e) });
  if (options.includes('daas')) out.push({ option: 'daas', cycle: d.daasTerm / MONTHS_PER_YEAR, eac: eacDaas(c, d.daasTerm, e) });
  return out;
}

/** The cheapest candidate; a tie goes to the earlier one (buy, then the shorter term). */
export function bestOf(list: readonly Candidate[]): Candidate {
  let best = list[0]!;
  for (const c of list) if (c.eac < best.eac) best = c;
  return best;
}

/** Smallest `s` with Poisson(mu) CDF at `s` at least `fill` (spares to hold). */
export function sparesFor(mu: number, fill: number): number {
  if (!(mu > 0)) return 0;
  let cdf = 0;
  for (let s = 0; s < SPARES_MAX; s++) {
    cdf += Math.exp(-mu + s * Math.log(mu) - lnGamma(s + 1));
    if (cdf >= fill) return s;
  }
  return SPARES_MAX;
}

// ------------------------------------------------------------------------------------------------ fleet

interface ClassFleet {
  readonly cls: DeviceClass;
  readonly price: number;
  /** Owned devices by age in years. */
  readonly owned: ReadonlyMap<number, number>;
  readonly nOwn: number;
  readonly lease: { readonly n: number; readonly monthly: number };
  readonly daas: { readonly n: number; readonly monthly: number };
  readonly ticketBase: number;
  readonly count: number;
}

const sum = (xs: Iterable<number>): number => {
  let s = 0;
  for (const x of xs) s += x;
  return s;
};

/** The register's rows as fleets by class; the age of a cohort is the newest purchase year less its own. */
export function fleetsFrom(rows: readonly AssetRow[], classes: ReadonlyMap<string, DeviceClass>): ClassFleet[] {
  const asOf = rows.reduce((m, r) => Math.max(m, r.year), -Infinity);
  const by = new Map<string, AssetRow[]>();
  for (const r of rows) {
    if (!classes.has(r.class) || !(r.count > 0)) continue;
    by.set(r.class, [...(by.get(r.class) ?? []), r]);
  }
  const out: ClassFleet[] = [];
  for (const [id, rs] of by) {
    const cls = classes.get(id)!;
    const owned = new Map<number, number>();
    let cost = 0;
    let n = 0;
    let tk = 0;
    let tkn = 0;
    const acc = { lease: { n: 0, fee: 0 }, daas: { n: 0, fee: 0 } };
    for (const r of rs) {
      n += r.count;
      if (r.unit_cost > 0) cost += r.unit_cost * r.count;
      if (r.tickets !== undefined && r.tickets >= 0) {
        tk += r.tickets * r.count;
        tkn += r.count;
      }
      if (r.ownership === 'own') owned.set(Math.max(0, asOf - r.year), (owned.get(Math.max(0, asOf - r.year)) ?? 0) + r.count);
      else {
        const a = acc[r.ownership];
        a.n += r.count;
        a.fee += (r.monthly !== undefined && r.monthly > 0 ? r.monthly : 0) * r.count;
      }
    }
    const nOwn = sum(owned.values());
    out.push({
      cls,
      price: cost > 0 ? cost / n : cls.price,
      owned,
      nOwn,
      lease: { n: acc.lease.n, monthly: acc.lease.n > 0 ? acc.lease.fee / acc.lease.n : 0 },
      daas: { n: acc.daas.n, monthly: acc.daas.n > 0 ? acc.daas.fee / acc.daas.n : 0 },
      ticketBase: tkn > 0 ? tk / tkn : cls.tickets.base,
      count: n,
    });
  }
  return out;
}

export const curveOf = (f: ClassFleet, scale = { k: 1, lambda: 1, ticket: 1 }): Curve => ({
  cls: f.cls,
  price: f.price,
  k: f.cls.weibull.k * scale.k,
  lambda: f.cls.weibull.lambda * scale.lambda,
  ticketCost: f.cls.ticket_cost * scale.ticket,
  ticketBase: f.ticketBase,
});

/** The fleet today: the average EAC per device of what the register holds, and the policy most devices are on. */
export function todayOf(f: ClassFleet, c: Curve, e: Econ, cycle: number): { option: DeviceOption; cycle: number; eac: number } {
  const parts: { option: DeviceOption; n: number; eac: number; cycle: number }[] = [];
  if (f.nOwn > 0) parts.push({ option: 'buy', n: f.nOwn, eac: eacBuy(c, cycle, e), cycle });
  const lm = 36;
  if (f.lease.n > 0) parts.push({ option: 'lease', n: f.lease.n, eac: eacLease(c, lm, e, f.lease.monthly > 0 ? f.lease.monthly : undefined), cycle: lm / MONTHS_PER_YEAR });
  if (f.daas.n > 0) parts.push({ option: 'daas', n: f.daas.n, eac: eacDaas(c, lm, e, f.daas.monthly > 0 ? f.daas.monthly : undefined), cycle: lm / MONTHS_PER_YEAR });
  const n = sum(parts.map((p) => p.n));
  const major = parts.reduce((m, p) => (p.n > m.n ? p : m), parts[0]!);
  return { option: major.option, cycle: major.cycle, eac: sum(parts.map((p) => p.eac * p.n)) / n };
}

// ------------------------------------------------------------------------------------------------ the labelled sample

/** The catalog's sample mix per unit, and the factor that makes its end-user cost today equal the basis node. */
function unscaledSample(catalog: DeviceCatalog, classes: ReadonlyMap<string, DeviceClass>, basisValue: number | null, econ: Econ, cycles?: Record<string, number>): { rows: AssetRow[]; fleets: ClassFleet[]; factor: number } {
  const rows: AssetRow[] = catalog.sample.classes.flatMap((s) =>
    s.ages.map((share_, age) => ({ class: s.class, year: -age, count: (s.count * share_) / catalog.sample.per, unit_cost: 0, ownership: 'own' as const })),
  );
  const fleets = fleetsFrom(rows, classes);
  const cost1 = sum(fleets.filter((f) => f.cls.family === 'end_user').map((f) => f.count * todayOf(f, curveOf(f), econ, cycles?.[f.cls.id] ?? f.cls.current_cycle).eac));
  const factor = basisValue !== null && basisValue > 0 && cost1 > 0 ? (basisValue * USD_PER_M) / cost1 : 1;
  return { rows, fleets, factor };
}

/** The sample register a sample run solves, as rows: `year` is minus the age, `unit_cost` 0 means the catalog's price. */
export function deviceSampleRows(catalog: DeviceCatalog, basisValue: number | null, econ: Econ, cycles?: Record<string, number>): AssetRow[] {
  const s = unscaledSample(catalog, new Map(catalog.classes.map((c) => [c.id, c])), basisValue, econ, cycles);
  return s.rows.map((r) => ({ ...r, count: r.count * s.factor }));
}

// ------------------------------------------------------------------------------------------------ simulation

interface YearCost {
  readonly capex: number;
  readonly opex: number;
}

/**
 * Cost of the owned part of a class by year. Each year the owned devices at or past `cycle` are replaced, oldest first,
 * at most `share` of the class a year; a replaced device is bought new (`buy`) or moves to a contract (`lease`, `daas`:
 * a fee, no capex). Devices age one year a year. The devices already on a contract are steady and added by the caller.
 */
export function simulate(c: Curve, owned: ReadonlyMap<number, number>, total: number, policy: Policy, share: number, horizon: number, e: Econ): YearCost[] {
  let own = new Map(owned);
  let contract = new Map<number, number>();
  const fee =
    policy.option === 'lease' ? MONTHS_PER_YEAR * c.price * lrfOf(c.cls, policy.cycle * MONTHS_PER_YEAR) : policy.option === 'daas' ? MONTHS_PER_YEAR * c.price * c.cls.daas.monthly_share : 0;
  const out: YearCost[] = [];
  for (let y = 0; y < horizon; y++) {
    let cap = share * total;
    let capex = 0;
    let moved = 0;
    const eligible = [...own.keys()].filter((a) => a >= policy.cycle).sort((a, b) => b - a);
    for (const a of eligible) {
      if (cap <= COUNT_EPS) break;
      const n = Math.min(own.get(a)!, cap);
      cap -= n;
      own.set(a, own.get(a)! - n);
      moved += n;
    }
    if (policy.option === 'buy') {
      capex = moved * c.price;
      if (moved > 0) own.set(0, (own.get(0) ?? 0) + moved);
    } else if (moved > 0) contract.set(0, (contract.get(0) ?? 0) + moved);
    let cost = 0;
    for (const [a, n] of own) cost += n * opex(c, a, e);
    for (const [a, n] of contract) cost += n * (fee + (policy.option === 'daas' ? opexDaas(c, a, e) : opex(c, a, e)));
    out.push({ capex, opex: cost });
    const age = (m: Map<number, number>, renew: boolean): Map<number, number> => {
      const next = new Map<number, number>();
      for (const [a, n] of m) {
        if (n <= COUNT_EPS) continue;
        const to = renew && a + 1 >= policy.cycle ? 0 : a + 1;
        next.set(to, (next.get(to) ?? 0) + n);
      }
      return next;
    };
    own = age(own, false);
    contract = age(contract, true);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ uncertainty

/** Inverse CDF of the triangle (1 - s, 1, 1 + s) at uniform `u`; exactly 1 for no spread. */
export function triangle(u: number, s: number): number {
  if (s === 0) return 1;
  const a = 1 - s;
  const b = 1 + s;
  return u < HALF ? a + Math.sqrt(u * (b - a) * (1 - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - 1));
}

// ------------------------------------------------------------------------------------------------ the problem

type Detail = SolverDetailMap['device_lifecycle'];

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `device_lifecycle: ${message}`);

/** How a family without a lever is named in the hand-off's `shown, not written` line. */
const FAMILY_KIT: Readonly<Record<string, string>> = { dc: 'Data-centre', network: 'Network', facility: 'Facility' };

const labelOf = (run: SolverRun<'device_lifecycle'>, variable: string): { label: string; unit: string } => {
  const v = run.model.bundle.variables.find((d) => d.id === variable);
  return { label: v?.label ?? variable, unit: v?.unit ?? '' };
};

export async function deviceLifecycleProblem(run: SolverRun<'device_lifecycle'>, params: DeviceLifecycleParams): Promise<SolverOutcome<'device_lifecycle'>> {
  const catalog = params.catalog as DeviceCatalog | undefined;
  if (catalog === undefined || !Array.isArray(catalog.classes) || catalog.classes.length === 0) throw bad('the study catalog is missing');
  const d = catalog.defaults;
  const horizon = params.horizon ?? d.horizon;
  const options = (params.options ?? d.options) as readonly DeviceOption[];
  if (options.length === 0) throw bad('pick at least one option: buy, lease or daas');
  const fill = params.fill ?? d.fill;
  const share = params.maxRefreshShare ?? d.maxRefreshShare;
  const econ: Econ = { r: params.discountRate ?? d.discountRate, energyPrice: params.energyPrice ?? d.energyPrice, loadedHourly: params.loadedHourly ?? d.loadedHourly };
  const draws = params.draws ?? d.draws;
  const seed = params.seed ?? d.seed;
  const classes = new Map(catalog.classes.map((c) => [c.id, c]));

  const basis = params.basis ?? null;
  const basisValue = basis !== null && run.model.base.has(basis.node as CellKey) ? run.model.base.get(basis.node as CellKey) : null;

  // The fleet: the tenant's register, or the labelled sample scaled so its end-user cost matches the basis node.
  const sample = params.data.source === 'sample';
  let fleets: ClassFleet[];
  if (sample) {
    const s = unscaledSample(catalog, classes, basisValue, econ, params.cycles);
    fleets = s.fleets.map((f) => ({ ...f, owned: new Map([...f.owned].map(([a, n]) => [a, n * s.factor])), nOwn: f.nOwn * s.factor, count: f.count * s.factor }));
  } else {
    const rows = run.model.studyData?.assets;
    if (rows === undefined || rows.length === 0) throw bad('no asset register. Upload one, or use the sample');
    fleets = fleetsFrom(rows, classes);
    if (fleets.length === 0) throw bad('the register holds no known asset class');
  }
  await run.batch();

  interface Row {
    readonly fleet: ClassFleet;
    readonly cycle: number;
    readonly today: { option: DeviceOption; cycle: number; eac: number };
    readonly best: Candidate;
    readonly saving: number;
    readonly spares: number;
    readonly sparesCost: number;
  }
  const rows: Row[] = fleets.map((f) => {
    const c = curveOf(f);
    const cycle = params.cycles?.[f.cls.id] ?? f.cls.current_cycle;
    const today = todayOf(f, c, econ, cycle);
    const found = bestOf(candidates(c, econ, options, d));
    const best: Candidate = found.eac < today.eac ? found : { option: today.option, cycle: today.cycle, eac: today.eac };
    const saving = f.count * (today.eac - best.eac);
    const spares = best.option === 'daas' ? 0 : sparesFor((f.count * (hazard(c, best.cycle) / best.cycle) * f.cls.tat_days) / DAYS_PER_YEAR, fill);
    return { fleet: f, cycle, today, best, saving, spares, sparesCost: spares * f.price * econ.r };
  });
  const total = sum(rows.map((r) => r.saving));

  // Years: today's policy against the best, the owned fleet simulated, the contract devices steady.
  const years: { year: number; today: number; best: number }[] = [];
  const capex = { today: 0, best: 0 };
  const byFamily = new Map<string, { saving: number; oneTime: number }>();
  const sims = rows.map((r) => {
    const c = curveOf(r.fleet);
    const other = r.fleet.count - r.fleet.nOwn;
    const todaySim = simulate(c, r.fleet.owned, r.fleet.count, { option: 'buy', cycle: r.cycle }, 1, horizon, econ);
    const bestSim = simulate(c, r.fleet.owned, r.fleet.count, r.best, share, horizon, econ);
    const otherToday = other > 0 ? other * r.today.eac : 0;
    return { r, todaySim, bestSim, otherToday, otherBest: other > 0 ? other * r.best.eac : 0 };
  });
  for (let y = 0; y < horizon; y++) {
    years.push({
      year: y + 1,
      today: sum(sims.map((s) => s.todaySim[y]!.capex + s.todaySim[y]!.opex + s.otherToday)) / USD_PER_M,
      best: sum(sims.map((s) => s.bestSim[y]!.capex + s.bestSim[y]!.opex + s.otherBest)) / USD_PER_M,
    });
  }
  for (const s of sims) {
    capex.today += s.todaySim[0]!.capex;
    capex.best += s.bestSim[0]!.capex;
    const fam = s.r.fleet.cls.family;
    const e = byFamily.get(fam) ?? { saving: 0, oneTime: 0 };
    byFamily.set(fam, { saving: e.saving + s.r.saving, oneTime: e.oneTime + Math.max(0, s.bestSim[0]!.capex - s.todaySim[0]!.capex) });
  }
  await run.batch();

  // Uncertainty: the failure curve and ticket cost drawn per class; the best policy stays as decided above.
  const savings: number[] = [];
  const streams = new Map(rows.map((r) => [r.fleet.cls.id, { k: new Stream(seed, `${r.fleet.cls.id}|k`), l: new Stream(seed, `${r.fleet.cls.id}|lambda`), t: new Stream(seed, `${r.fleet.cls.id}|ticket`) }]));
  for (let i = 0; i < draws; i++) {
    let s = 0;
    for (const r of rows) {
      const st = streams.get(r.fleet.cls.id)!;
      const scale = { k: triangle(st.k.uniform(), d.spread), lambda: triangle(st.l.uniform(), d.spread), ticket: triangle(st.t.uniform(), d.spread) };
      if (r.saving === 0) continue;
      const c = curveOf(r.fleet, scale);
      s += r.fleet.count * (todayOf(r.fleet, c, econ, r.cycle).eac - eacOf(c, r.best, econ));
    }
    savings.push(s);
  }
  const sorted = Float64Array.from(savings).sort();
  const range = draws === 0 ? { p10: total, p50: total, p90: total } : { p10: percentile(sorted, P_LO), p50: percentile(sorted, P_MID), p90: percentile(sorted, P_HI) };
  const perM = (x: number): number => x / USD_PER_M;
  const rangeM = { p10: perM(range.p10), p50: perM(range.p50), p90: perM(range.p90) };

  // Tickets per device-year, steady state: today against the best policy, fleet-weighted.
  const ticketsOf = (c: Curve, p: Policy): number => {
    const t = sum(Array.from({ length: Math.round(p.cycle) }, (_, a) => tickets(c, a))) / Math.round(p.cycle);
    return p.option === 'daas' ? (1 - c.cls.daas.ticket_reduction) * t : t;
  };
  const ticketsToday = sum(rows.map((r) => r.fleet.count * ticketsOf(curveOf(r.fleet), { option: r.today.option, cycle: r.today.cycle })));
  const ticketsBest = sum(rows.map((r) => r.fleet.count * ticketsOf(curveOf(r.fleet), r.best)));
  const ticketChange = ticketsToday > 0 ? ticketsBest / ticketsToday - 1 : 0;

  // Hand-off: the rate the study measured on the spend it covered (saving / current cost), onto its lever input.
  const entries: HandoffTarget[] = [];
  const figures: Record<string, Figure> = {};
  const warnings: string[] = [];
  const hand = catalog.handoff;
  const endUserCost = sum(rows.filter((r) => r.fleet.cls.family === 'end_user').map((r) => r.fleet.count * r.today.eac));
  for (const [family, entry] of Object.entries(hand)) {
    const fam = byFamily.get(family);
    if (fam === undefined || fam.saving <= 0) continue;
    const variable = run.model.bundle.variables.find((v) => v.id === entry.var);
    const varCell = entry.var as CellKey;
    const onCell = `lev.on[${entry.lever}]` as CellKey;
    if (variable === undefined || variable.min === null || variable.max === null || !run.model.base.has(varCell) || !run.model.base.has(onCell)) continue;
    const rate = rateFigure(fam.saving, endUserCost, [variable.min, variable.max]);
    if ('warning' in rate) {
      warnings.push(rate.warning);
      continue;
    }
    entries.push(entry, { id: `${entry.id}.on`, lever: entry.lever, var: 'lev.on', target: entry.target, member: entry.lever });
    figures[entry.id] = { value: rate.value, capped: rate.capped };
    figures[`${entry.id}.on`] = { value: 1 };
    // one-time cost as a share of the lever's run-rate
    if (entry.ot !== undefined && fam.oneTime > 0) {
      const ot = run.model.bundle.variables.find((v) => v.id === entry.ot);
      if (ot !== undefined && ot.min !== null && ot.max !== null && run.model.base.has(entry.ot as CellKey)) {
        const want = fam.oneTime / fam.saving;
        const clamped = Math.min(ot.max, Math.max(ot.min, want));
        if (clamped !== want) warnings.push(`${labelOf(run, entry.ot).label}: clamped to its range`);
        figures[entry.id] = { ...figures[entry.id]!, oneTime: clamped };
      }
    }
  }
  const handoff = buildHandoff(entries, figures, (variable, member) => {
    const cell = (member === '' ? variable : `${variable}[${member}]`) as CellKey;
    return run.model.base.has(cell) ? run.model.base.get(cell) : undefined;
  });
  const shownOnly = [...byFamily].filter(([f, v]) => v.saving > 0 && hand[f] === undefined).map(([f]) => FAMILY_KIT[f] ?? f);
  const unmapped = [...handoff.unmapped, ...shownOnly.map((k) => `${k} kit is shown, not written`)];
  const changes: Change[] = handoff.changes.map((c) => ({ ...c, cell: c.cell.replace(/\[\]$/, '') as CellKey }));
  const priced = await priceHandoff(run, changes, handoff.rows);

  const detail: Detail = {
    sample,
    headline: { value: perM(total), unit: '$M/yr', label: 'Run-rate' },
    kpis: [
      { id: 'capex_y1', label: 'Refresh capex Y1', value: perM(capex.best), unit: '$M' },
      { id: 'spares', label: 'Spares', value: sum(rows.map((r) => r.spares)), unit: 'units' },
      { id: 'tickets', label: 'Tickets', value: ticketChange, unit: 'pct', ...(ticketChange < 0 ? { tone: 'pos' as const } : {}) },
    ],
    handoff: {
      rows: priced.rows.map((r) => ({ lever: r.lever, var: r.var, ...labelOf(run, r.var), from: r.from, to: r.to, rate: r.rate, rr: r.rr, capped: r.capped, kept: r.kept })),
      net: priced.net,
      assumed: priced.assumed,
      unmapped,
      warnings: [...warnings, ...handoff.warnings],
    },
    basis: basis === null || basisValue === null ? null : { node: basis.node, label: basis.label, value: basisValue, covered: basisValue > 0 ? perM(endUserCost) / basisValue : 0 },
    classes: rows
      .map((r) => ({
        class: r.fleet.cls.id,
        label: r.fleet.cls.label,
        icon: r.fleet.cls.icon,
        family: r.fleet.cls.family,
        count: r.fleet.count,
        today: { option: r.today.option, cycle: r.today.cycle, eac: r.today.eac },
        best: { option: r.best.option, cycle: r.best.cycle, eac: r.best.eac },
        saving: perM(r.saving),
        spares: r.spares,
        sparesCost: perM(r.sparesCost),
      }))
      .sort((a, b) => b.saving - a.saving),
    years,
    range: rangeM,
  };
  return {
    status: changes.length > 0 ? 'optimal' : 'feasible',
    changes,
    metrics: { saving: perM(total), p10: rangeM.p10, p50: rangeM.p50, p90: rangeM.p90, capex_y1: perM(capex.best) },
    seed,
    detail,
  };
}
