/**
 * SLB-15: `leaseback`, the asset sale-and-leaseback study. For each owned asset cohort (class x age band) it chooses to
 * hold, or to sell and lease back for a term (24, 36 or 48 months) and then buy the kit back or return it and lease new.
 * It reports the cash raised now, the NPV cost of raising it, the tax effect, the first-year P&L, the covenant headroom
 * before and after, and an optional carve-out column that prices selling a whole asset family and buying it back as a
 * service. The cash (never a saving) reaches the plan by adding the proceeds to `corp.slb`.
 *
 * Every option is valued as cash flows relative to Hold (Hold = 0 by definition: its own maintenance is the same under
 * a net lease and cancels). The choice is a multiple-choice knapsack: an LP relaxation (`solveLp`, Bland's rule: the same
 * input gives the same vertex), then the few cohorts left fractional (at most one per side constraint) are enumerated
 * with the rest fixed. Cohorts are aggregated to at most four age bands per class first, so the LP stays small.
 *
 * Pure: the model, its catalog (in the params) and its asset rows (`model.studyData`) only. Every rate, residual, tax and
 * covenant default is a catalog value; the code holds method constants (tolerances, unit conversions, age bands) only.
 */
import type { CellKey } from '@glidepath/engine';
import { SolverError } from '../errors';
import { solveLp } from '../quant/lp';
import type { SolverRun } from '../run';
import type { Change, LeasebackParams, SolverDetailMap, SolverOutcome } from '../types';
import { annuity, fleetsFrom, opex, todayOf } from './devices';
import type { AssetRow, Curve, DeviceClass, Econ } from './devices';
import { buildHandoff } from './handoff';
import type { Figure, HandoffTarget } from './handoff';

/** Dollars in a model $M (a unit conversion, not a business number). */
const USD_PER_M = 1e6;
const MONTHS_PER_YEAR = 12;
/** Tolerance of a feasibility check and of "the same objective" (relative), and of an LP value that is an integer. */
const REL = 1e-9;
const INT_TOL = 1e-7;
/** At most this many fractional cohorts are enumerated (one per side constraint; the cap keeps 7^k small). */
const MAX_FRACTIONAL = 4;
/** The IRR is searched on this interval of yearly rates (a method bound, spec'd). */
const IRR_LO = -0.5;
const IRR_HI = 1;
const IRR_STEPS = 80;
/** Age bands of the aggregation, as the highest age (years) each holds; the last holds all older. */
const BAND_NEW = 1;
const BAND_MID = 3;
const BAND_OLD = 5;
const BAND_EDGES = [BAND_NEW, BAND_MID, BAND_OLD] as const;
const BANDS = ['0-1', '2-3', '4-5', '6+'] as const;
const HALF = 0.5;
const PERCENT = 100;
/** A cohort holding less than this many units is no cohort. */
const COUNT_EPS = 1e-9;

// ------------------------------------------------------------------------------------------------ shapes

export type LeasebackEnd = 'buyback' | 'refresh';

export interface LeasebackClass extends DeviceClass {
  readonly book_life: number;
  readonly tax_life: number;
}

export interface LeasebackDefaults {
  readonly terms: readonly number[];
  readonly ends: readonly LeasebackEnd[];
  readonly haircut: number;
  readonly discountRate: number;
  readonly taxRate: number;
  /** No default leverage cap (`cap: null`): a covenant is a term of the tenant's own agreements. */
  readonly covenant: { readonly cap: number | null; readonly leaseIsDebt: boolean };
  /** The asset families offered by default; end-user kit is opt-in. */
  readonly families: readonly string[];
  readonly cashTarget: 'max' | number;
  readonly maxBookLoss: number | null;
  readonly carveOut: { readonly families: readonly string[]; readonly haircut: number; readonly servicePremium: number };
  readonly energyPrice: number;
  readonly loadedHourly: number;
}

export interface LeasebackCatalog {
  readonly classes: readonly LeasebackClass[];
  readonly defaults: LeasebackDefaults;
  readonly finance: { readonly ebitdar: string; readonly netDebt: string; readonly taxRate: string; readonly debtRate: string };
  readonly service: Readonly<Record<string, { readonly unit: string; readonly unitsPerAsset: number; readonly price: number }>>;
  readonly handoff: { readonly cash: readonly { readonly var: string; readonly member: string }[] };
  readonly sample: {
    readonly per: number;
    readonly scale: { readonly endUser: string; readonly endUserDiscount: number; readonly dc: string; readonly dcMultiple: number };
    readonly dc: readonly { readonly class: string; readonly count: number; readonly ages: readonly number[] }[];
  };
  readonly deviceSample: { readonly per: number; readonly classes: readonly { readonly class: string; readonly count: number; readonly ages: readonly number[] }[] };
}

/** One cohort: the owned units of a class in an age band. Money in dollars. */
export interface Cohort {
  readonly id: string;
  readonly cls: LeasebackClass;
  readonly band: string;
  readonly count: number;
  /** List price of a unit, dollars. */
  readonly price: number;
  /** Age in years (a fraction for a mix). */
  readonly age: number;
  /** Net book value and tax written-down value of the whole cohort. */
  readonly nbv: number;
  readonly wdv: number;
  /** Years left to depreciate for tax and for the books. */
  readonly remTax: number;
  readonly remBook: number;
}

/** What one option does, relative to Hold. Money in dollars. */
export interface Flows {
  readonly option: 'leaseback';
  readonly term: number;
  readonly end: LeasebackEnd;
  /** Net cash at t0 (proceeds less tax on the gain). */
  readonly cash: number;
  readonly npv: number;
  /** After-tax cash flows relative to Hold at years 0..H. */
  readonly flows: readonly number[];
  /** The yearly lease, before tax, and the present value of the lease at the discount rate. */
  readonly lease: number;
  readonly liability: number;
  /** Book gain (+) or loss (-) of the sale. */
  readonly book: number;
  /** Year-1 P&L before tax: the book result, less the lease, plus the depreciation no longer charged. */
  readonly pnl1: number;
  /** Year-1 IT run-cost change (the lease). */
  readonly run1: number;
}

export interface Rates {
  readonly r: number;
  readonly t: number;
  readonly haircut: number;
  /** Horizon, years: the longest term. */
  readonly horizon: number;
}

/** The model's own leverage basis: net debt over EBITDAR (rent is added back, so a lease adds debt, not cost). Dollars. */
export interface Finance {
  readonly ebitdar: number;
  readonly netDebt: number;
  /** Net debt over EBITDAR the person holds the plan to; null: none. */
  readonly cap: number | null;
  readonly leaseIsDebt: boolean;
}

/**
 * How far a plan may lower the headroom under the cap (`cap x EBITDAR - net debt`): by all of it, but a tenant already
 * above its cap may not get worse, so the run is never infeasible because of where it starts. Null: no cap, no constraint.
 */
export function headSlackOf(f: Pick<Finance, 'ebitdar' | 'netDebt' | 'cap'>): number | null {
  if (f.cap === null) return null;
  const before = f.cap * f.ebitdar - f.netDebt;
  return before - Math.min(0, before);
}

/** Net debt over EBITDAR before and after raising `cash` and leasing back for a liability (the lease counts as debt or not). */
export function leverageOf(f: Pick<Finance, 'ebitdar' | 'netDebt' | 'leaseIsDebt'>, cash: number, liability: number): { before: number; after: number } {
  return { before: f.netDebt / f.ebitdar, after: (f.netDebt - cash + (f.leaseIsDebt ? liability : 0)) / f.ebitdar };
}

// ------------------------------------------------------------------------------------------------ closed forms

const sum = (xs: Iterable<number>): number => {
  let s = 0;
  for (const x of xs) s += x;
  return s;
};

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `leaseback: ${message}`);

/** Share of price a unit of age `age` fetches: the class's residual curve, interpolated between whole years. */
export function residualAt(cls: DeviceClass, age: number): number {
  const curve = cls.residual;
  const last = curve.length - 1;
  const a = Math.max(0, age);
  const i = Math.min(Math.floor(a), last);
  const lo = curve[i]!;
  if (i >= last) return lo;
  return lo + (curve[i + 1]! - lo) * (a - i);
}

/** The age band of a whole-year age. */
export function bandOf(age: number): (typeof BANDS)[number] {
  const i = BAND_EDGES.findIndex((e) => age <= e);
  return BANDS[i === -1 ? BANDS.length - 1 : i]!;
}

const fmvOf = (c: Cohort, age: number): number => c.count * c.price * residualAt(c.cls, age);

/** The yearly shield on tax depreciation of a cohort's written-down value. */
const shieldOf = (c: Cohort, t: number): number => (c.remTax > 0 ? (t * c.wdv) / c.remTax : 0);

/**
 * The cash flows of selling cohort `c` and leasing it back for `term` months, relative to Hold. Year-end flows, proceeds
 * at t0. The lessee keeps maintenance (a net lease), so it cancels against Hold and is left out.
 *
 * - t0: proceeds `P = fmv x (1 - haircut)`, tax on the gain `t (P - wdv)`, net cash `P - tax`;
 * - years 1..term: the lease `L = 12 P lrf` after tax, and the tax depreciation shield the sold asset no longer gives;
 * - `buyback`: the kit is bought back at its fair value at the end (a new tax basis, credited at once: a simplification);
 * - `refresh`: the kit is returned, new kit is leased for the rest of the horizon, the net replacement spend Hold makes
 *   inside the horizon is avoided and what Hold owns at the horizon is given up.
 */
export function optionFlows(c: Cohort, term: number, end: LeasebackEnd, f: Rates): Flows {
  const lrf = c.cls.lease.lrf[String(term)];
  if (lrf === undefined) throw bad(`${c.cls.id} has no lease rate for ${term} months`);
  const n = term / MONTHS_PER_YEAR;
  const H = Math.max(f.horizon, Math.ceil(n));
  const P = fmvOf(c, c.age) * (1 - f.haircut);
  const tax0 = f.t * (P - c.wdv);
  const cash = P - tax0;
  const L = MONTHS_PER_YEAR * P * lrf;
  const shield = shieldOf(c, f.t);
  const flows = new Array<number>(H + 1).fill(0);
  flows[0] = cash;
  for (let y = 1; y <= Math.ceil(n); y++) {
    const part = Math.min(1, n - (y - 1));
    flows[y]! -= (1 - f.t) * L * part;
    flows[y]! -= shield * Math.max(0, Math.min(part, c.remTax - (y - 1)));
  }
  const ne = Math.ceil(n);
  if (end === 'buyback') flows[ne]! -= fmvOf(c, c.age + n) * (1 - f.t);
  else {
    // Returned: no buyback, new kit leased for the rest of the horizon. Hold keeps (or replaces) the kit, so refresh
    // gives up what Hold ends with at the horizon and avoids the net spend Hold makes inside it (pre-tax).
    for (let y = ne + 1; y <= H; y++) flows[y]! -= (1 - f.t) * MONTHS_PER_YEAR * c.count * c.price * lrf;
    const replaceAt = Math.max(ne, Math.ceil(Math.max(1, c.cls.current_cycle - c.age)));
    if (replaceAt <= H) {
      flows[replaceAt]! += c.count * c.price - fmvOf(c, c.age + replaceAt);
      flows[H]! -= c.count * c.price * residualAt(c.cls, H - replaceAt);
    } else flows[H]! -= fmvOf(c, c.age + H);
  }
  const npv = sum(flows.map((x, y) => x / (1 + f.r) ** y));
  const book = P - c.nbv;
  const dep = c.remBook > 0 ? c.nbv / c.remBook : 0;
  return { option: 'leaseback', term, end, cash, npv, flows, lease: L, liability: L * annuity(n, f.r), book, pnl1: book - L + dep, run1: L };
}

/** The yearly rate at which `flows` (years 0..) have a zero present value, or null (no sign change on [-50%, +100%]). */
export function irr(flows: readonly number[]): number | null {
  const npv = (r: number): number => sum(flows.map((x, y) => x / (1 + r) ** y));
  let lo = IRR_LO;
  let hi = IRR_HI;
  const flo = npv(lo);
  const fhi = npv(hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null;
  for (let i = 0; i < IRR_STEPS; i++) {
    const mid = (lo + hi) * HALF;
    const v = npv(mid);
    if (v * flo > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * HALF;
}

// ------------------------------------------------------------------------------------------------ the choice

/** One option's coefficients on the side constraints: dollars. */
export interface Item {
  readonly cash: number;
  readonly npv: number;
  /** Change of covenant headroom. */
  readonly head: number;
  /** Book loss (>= 0) of the sale. */
  readonly loss: number;
}

export interface Limits {
  /** Headroom may fall by at most this much (headroom before less its floor); null: no covenant. */
  readonly headSlack: number | null;
  readonly maxBookLoss: number | null;
}

export interface Choice {
  readonly status: 'optimal' | 'infeasible';
  /** Per cohort: the index of the chosen option, or -1 for Hold. */
  readonly pick: readonly number[];
  readonly cash: number;
  readonly npv: number;
  /** LP bound less the chosen objective, in the objective's unit (dollars). */
  readonly gap: number;
  /** The most cash the limits allow, dollars. */
  readonly maxCash: number;
}

interface Totals {
  cash: number;
  npv: number;
  head: number;
  loss: number;
}

const totalsOf = (items: readonly (readonly Item[])[], pick: readonly number[]): Totals => {
  const t: Totals = { cash: 0, npv: 0, head: 0, loss: 0 };
  pick.forEach((o, i) => {
    if (o < 0) return;
    const it = items[i]![o]!;
    t.cash += it.cash;
    t.npv += it.npv;
    t.head += it.head;
    t.loss += it.loss;
  });
  return t;
};

const feasible = (t: Totals, lim: Limits, target: number | null, scale: number): boolean => {
  const tol = REL * scale;
  if (lim.headSlack !== null && -t.head > lim.headSlack + tol) return false;
  if (lim.maxBookLoss !== null && t.loss > lim.maxBookLoss + tol) return false;
  if (target !== null && t.cash < target - tol) return false;
  return true;
};

/**
 * Chooses an option (or Hold) per cohort. `goal` `'max'` raises as much cash as the limits allow and then minimises the
 * NPV cost of it (a second LP with the cash fixed at its optimum); a number is a cash target in dollars: maximise NPV
 * subject to at least that cash. Both honour the covenant floor and the book-loss cap. A target the limits cannot meet is
 * `infeasible`, and the plan returned is the one with the most cash.
 */
export function solveChoice(items: readonly (readonly Item[])[], goal: 'max' | number, lim: Limits): Choice {
  const m = items.length;
  const cols: { i: number; o: number }[] = [];
  items.forEach((opts, i) => opts.forEach((_, o) => cols.push({ i, o })));
  const scale = Math.max(1, ...items.flat().flatMap((x) => [Math.abs(x.cash), Math.abs(x.npv), Math.abs(x.head), x.loss]), lim.headSlack ?? 0, lim.maxBookLoss ?? 0);
  const at = (k: number): Item => items[cols[k]!.i]![cols[k]!.o]!;

  const lpFor = (objective: (it: Item) => number, extra: { readonly a: (it: Item) => number; readonly b: number }[]): { x: Float64Array; value: number } | null => {
    const rows: { a: number[]; b: number }[] = [];
    for (let i = 0; i < m; i++) rows.push({ a: cols.map((c) => (c.i === i ? 1 : 0)), b: 1 });
    if (lim.headSlack !== null) rows.push({ a: cols.map((_, k) => -at(k).head / scale), b: lim.headSlack / scale });
    if (lim.maxBookLoss !== null) rows.push({ a: cols.map((_, k) => at(k).loss / scale), b: lim.maxBookLoss / scale });
    for (const e of extra) rows.push({ a: cols.map((_, k) => e.a(at(k)) / scale), b: e.b / scale });
    const res = solveLp({ objective: cols.map((_, k) => objective(at(k)) / scale), rows, upper: cols.map(() => 1) });
    return res.status === 'optimal' ? { x: res.x, value: res.value * scale } : null;
  };

  /** Rounds an LP point: fixes what is integral and enumerates the (few) fractional cohorts. */
  const repair = (x: Float64Array, better: (a: Totals, b: Totals) => boolean, target: number | null): { pick: number[]; t: Totals } | null => {
    const fixed = new Array<number>(m).fill(-1);
    const frac: number[] = [];
    for (let i = 0; i < m; i++) {
      let best = -1;
      let bx = 0;
      let fractional = false;
      cols.forEach((c, k) => {
        if (c.i !== i) return;
        const v = x[k]!;
        if (v > INT_TOL && v < 1 - INT_TOL) fractional = true;
        if (v > bx) {
          bx = v;
          best = c.o;
        }
      });
      if (fractional) frac.push(i);
      else fixed[i] = bx > 1 - INT_TOL ? best : -1;
    }
    // More fractional cohorts than the cap (not expected): fix the surplus to their largest share.
    const loose = frac.slice(0, MAX_FRACTIONAL);
    for (const i of frac.slice(MAX_FRACTIONAL)) {
      let bx = 0;
      cols.forEach((c, k) => {
        if (c.i === i && x[k]! > bx) {
          bx = x[k]!;
          fixed[i] = c.o;
        }
      });
    }
    let best: { pick: number[]; t: Totals } | null = null;
    const walk = (d: number, pick: number[]): void => {
      if (d === loose.length) {
        const t = totalsOf(items, pick);
        if (!feasible(t, lim, target, scale)) return;
        if (best === null || better(t, best.t)) best = { pick: [...pick], t };
        return;
      }
      const i = loose[d]!;
      for (let o = -1; o < items[i]!.length; o++) {
        pick[i] = o;
        walk(d + 1, pick);
      }
      pick[i] = fixed[i]!;
    };
    walk(0, [...fixed]);
    // A knapsack LP can leave out a cohort the rounding would have fitted in: one pass of single changes picks it up.
    const found = best as { pick: number[]; t: Totals } | null;
    if (found === null) return null;
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < m; i++) {
        for (let o = -1; o < items[i]!.length; o++) {
          if (o === found.pick[i]) continue;
          const pick = [...found.pick];
          pick[i] = o;
          const t = totalsOf(items, pick);
          if (feasible(t, lim, target, scale) && better(t, found.t)) {
            found.pick = pick;
            found.t = t;
            improved = true;
          }
        }
      }
    }
    return found;
  };

  const near = (a: number, b: number): boolean => Math.abs(a - b) <= REL * Math.max(scale, Math.abs(a), Math.abs(b));
  const moreCash = (a: Totals, b: Totals): boolean => a.cash > b.cash && !near(a.cash, b.cash) ? true : near(a.cash, b.cash) && a.npv > b.npv && !near(a.npv, b.npv);
  const moreNpv = (a: Totals, b: Totals): boolean => a.npv > b.npv && !near(a.npv, b.npv);

  const holdAll = new Array<number>(m).fill(-1);
  // Stage 1: the most cash the limits allow.
  const cashLp = lpFor((it) => it.cash, []);
  const first = cashLp === null ? null : repair(cashLp.x, moreCash, null);
  const base = first ?? { pick: holdAll, t: totalsOf(items, holdAll) };
  const maxCash = base.t.cash;
  const cashBound = cashLp === null ? 0 : cashLp.value;

  if (goal === 'max') {
    if (cashLp === null || first === null) return { status: 'optimal', pick: holdAll, cash: 0, npv: 0, gap: 0, maxCash: 0 };
    const fixedCash = cashBound - REL * Math.max(scale, Math.abs(cashBound));
    const npvLp = lpFor((it) => it.npv, [{ a: (it) => -it.cash, b: -fixedCash }]);
    const second = npvLp === null ? null : repair(npvLp.x, moreCash, null);
    const chosen = second !== null && !moreCash(first.t, second.t) ? second : first;
    return { status: 'optimal', pick: chosen.pick, cash: chosen.t.cash, npv: chosen.t.npv, gap: Math.max(0, cashBound - chosen.t.cash), maxCash };
  }

  const target = goal * 1;
  if (maxCash < target - REL * Math.max(scale, target)) return { status: 'infeasible', pick: base.pick, cash: base.t.cash, npv: base.t.npv, gap: 0, maxCash };
  const lp = lpFor((it) => it.npv, [{ a: (it) => -it.cash, b: -target }]);
  const rounded = lp === null ? null : repair(lp.x, moreNpv, target);
  if (lp === null || rounded === null) return { status: 'infeasible', pick: base.pick, cash: base.t.cash, npv: base.t.npv, gap: 0, maxCash };
  return { status: 'optimal', pick: rounded.pick, cash: rounded.t.cash, npv: rounded.t.npv, gap: Math.max(0, lp.value - rounded.t.npv), maxCash };
}

// ------------------------------------------------------------------------------------------------ cohorts

const curveOf = (cls: DeviceClass, price: number): Curve => ({ cls, price, k: cls.weibull.k, lambda: cls.weibull.lambda, ticketCost: cls.ticket_cost, ticketBase: cls.tickets.base });

/** The owned part of the register as cohorts: one per class and age band; leased and DaaS units are not ours to sell. */
export function cohortsFrom(rows: readonly (AssetRow & { readonly nbv?: number; readonly tax_wdv?: number })[], classes: ReadonlyMap<string, LeasebackClass>): Cohort[] {
  const asOf = rows.reduce((mx, r) => Math.max(mx, r.year), -Infinity);
  const groups = new Map<string, { cls: LeasebackClass; band: string; rows: (typeof rows)[number][] }>();
  for (const r of rows) {
    const cls = classes.get(r.class);
    if (cls === undefined || r.ownership !== 'own' || !(r.count > COUNT_EPS)) continue;
    const band = bandOf(Math.max(0, asOf - r.year));
    const key = `${cls.id}|${band}`;
    const g = groups.get(key) ?? { cls, band, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  const out: Cohort[] = [];
  for (const [id, g] of groups) {
    const count = sum(g.rows.map((r) => r.count));
    const costed = g.rows.filter((r) => r.unit_cost > 0);
    const price = costed.length > 0 ? sum(costed.map((r) => r.unit_cost * r.count)) / sum(costed.map((r) => r.count)) : g.cls.price;
    const age = sum(g.rows.map((r) => Math.max(0, asOf - r.year) * r.count)) / count;
    const straight = (life: number, a: number, unit: number): number => unit * Math.max(0, 1 - a / life);
    const nbv = sum(g.rows.map((r) => r.nbv ?? straight(g.cls.book_life, Math.max(0, asOf - r.year), r.unit_cost > 0 ? r.unit_cost * r.count : price * r.count)));
    const wdv = sum(g.rows.map((r) => r.tax_wdv ?? straight(g.cls.tax_life, Math.max(0, asOf - r.year), r.unit_cost > 0 ? r.unit_cost * r.count : price * r.count)));
    const left = (life: number, value: number): number => (value > 0 ? Math.max(1, life - age) : Math.max(0, life - age));
    out.push({ id, cls: g.cls, band: g.band, count, price, age, nbv, wdv, remTax: left(g.cls.tax_life, wdv), remBook: left(g.cls.book_life, nbv) });
  }
  const order = new Map([...classes.keys()].map((k, i) => [k, i]));
  return out.sort((a, b) => order.get(a.cls.id)! - order.get(b.cls.id)! || BANDS.indexOf(a.band as never) - BANDS.indexOf(b.band as never));
}

// ------------------------------------------------------------------------------------------------ carve-out

interface CarveOut {
  readonly cash: number;
  readonly npv: number;
  readonly flows: readonly number[];
  readonly pnl1: number;
  /** Year-1 change of IT run-cost: the service less the cost avoided. */
  readonly run1: number;
  /** Change of EBITDA in year 1 (the service replaces maintenance and energy). */
  readonly ebitda1: number;
  readonly families: readonly string[];
}

/**
 * Sells every owned cohort of the family at its fair value less the carve-out haircut and buys the capacity back as a
 * service: `units x unit price x 12 x (1 + premium)` a year. It avoids the family's maintenance, energy, tickets and
 * downtime (the DEV-17 cost model) and its replacement capex, and gives up the asset's value at the horizon.
 */
export function carveOutOf(cohorts: readonly Cohort[], cat: LeasebackCatalog, rates: Rates, econ: Econ, opts: { families: readonly string[]; haircut: number; premium: number }): CarveOut | null {
  const H = rates.horizon;
  const picked = cohorts.filter((c) => opts.families.includes(c.cls.family) && cat.service[c.cls.id] !== undefined);
  if (picked.length === 0) return null;
  const flows = new Array<number>(H + 1).fill(0);
  let cash = 0;
  let pnl1 = 0;
  let run1 = 0;
  let ebitda1 = 0;
  for (const c of picked) {
    const svc = cat.service[c.cls.id]!;
    const P = c.count * c.price * residualAt(c.cls, c.age) * (1 - opts.haircut);
    const net = P - rates.t * (P - c.wdv);
    cash += net;
    flows[0]! += net;
    const S = c.count * svc.unitsPerAsset * svc.price * MONTHS_PER_YEAR * (1 + opts.premium);
    const curve = curveOf(c.cls, c.price);
    const capexYear = (c.count * c.price * (1 - residualAt(c.cls, c.cls.current_cycle))) / c.cls.current_cycle;
    const shield = shieldOf(c, rates.t);
    for (let y = 1; y <= H; y++) {
      const avoided = c.count * opex(curve, Math.round(c.age) + y - 1, econ);
      flows[y]! += (1 - rates.t) * (avoided - S) + capexYear - shield * Math.max(0, Math.min(1, c.remTax - (y - 1)));
      if (y === 1) {
        run1 += S - avoided - capexYear;
        ebitda1 += avoided - S;
        pnl1 += P - c.nbv + (c.remBook > 0 ? c.nbv / c.remBook : 0) + avoided - S;
      }
    }
    flows[H]! -= fmvOf(c, c.age + H);
  }
  const npv = sum(flows.map((x, y) => x / (1 + rates.r) ** y));
  return { cash, npv, flows, pnl1, run1, ebitda1, families: [...new Set(picked.map((c) => c.cls.family))] };
}

// ------------------------------------------------------------------------------------------------ the problem

type Detail = SolverDetailMap['leaseback'];
type PlanFigures = Detail['plans']['hold'];

const labelOf = (run: SolverRun<'leaseback'>, variable: string): { label: string; unit: string } => {
  const v = run.model.bundle.variables.find((d) => d.id === variable);
  return { label: v?.label ?? variable, unit: v?.unit ?? '' };
};

/** The labelled sample: the device study's end-user fleet and a data-centre estate, scaled to the tenant's own nodes. */
function sampleRows(run: SolverRun<'leaseback'>, cat: LeasebackCatalog, classes: ReadonlyMap<string, LeasebackClass>): AssetRow[] {
  const base = run.model.base;
  const nodeValue = (node: string): number | null => (base.has(node as CellKey) ? base.get(node as CellKey) : null);
  const toRows = (src: readonly { readonly class: string; readonly count: number; readonly ages: readonly number[] }[], per: number): AssetRow[] =>
    src.flatMap((s) => s.ages.map((share, age) => ({ class: s.class, year: -age, count: (s.count * share) / per, unit_cost: 0, ownership: 'own' as const })));
  // End-user: the device study's sample, scaled so its yearly cost equals the end-user node (as DEV-17 does).
  const eu = toRows(cat.deviceSample.classes.filter((s) => classes.get(s.class)?.family === 'end_user'), cat.deviceSample.per);
  const econ: Econ = { r: cat.sample.scale.endUserDiscount, energyPrice: cat.defaults.energyPrice, loadedHourly: cat.defaults.loadedHourly };
  const fleets = fleetsFrom(eu, classes);
  const cost = sum(fleets.map((f) => f.count * todayOf(f, curveOf(f.cls, f.price), econ, f.cls.current_cycle).eac));
  const euNode = nodeValue(cat.sample.scale.endUser);
  const kEu = euNode !== null && euNode > 0 && cost > 0 ? (euNode * USD_PER_M) / cost : 1;
  // Data centre: scaled so its replacement value is a multiple of the DC capex node.
  const dc = toRows(cat.sample.dc, cat.sample.per);
  const value = sum(dc.map((r) => r.count * (classes.get(r.class)?.price ?? 0)));
  const dcNode = nodeValue(cat.sample.scale.dc);
  const kDc = dcNode !== null && dcNode > 0 && value > 0 ? (cat.sample.scale.dcMultiple * dcNode * USD_PER_M) / value : 1;
  return [...eu.map((r) => ({ ...r, count: r.count * kEu })), ...dc.map((r) => ({ ...r, count: r.count * kDc }))];
}

export async function leasebackProblem(run: SolverRun<'leaseback'>, params: LeasebackParams): Promise<SolverOutcome<'leaseback'>> {
  const cat = params.catalog as LeasebackCatalog | undefined;
  if (cat === undefined || !Array.isArray(cat.classes) || cat.classes.length === 0) throw bad('the study catalog is missing');
  const d = cat.defaults;
  const classes = new Map(cat.classes.map((c) => [c.id, c]));
  const terms = [...(params.terms ?? d.terms)].sort((a, b) => a - b);
  const ends = params.ends ?? d.ends;
  if (terms.length === 0 || ends.length === 0) throw bad('pick at least one term and one end');

  // Rows: the tenant's register, or the labelled sample.
  const sample = params.data.source === 'sample';
  let rows: readonly (AssetRow & { readonly nbv?: number; readonly tax_wdv?: number })[];
  if (sample) rows = sampleRows(run, cat, classes);
  else {
    const reg = run.model.studyData?.assets;
    if (reg === undefined || reg.length === 0) throw bad('no asset register. Upload one, or use the sample');
    rows = reg;
  }
  const offered = new Set(params.families ?? d.families);
  const cohorts = cohortsFrom(rows, classes).filter((c) => offered.has(c.cls.family));
  if (cohorts.length === 0) throw bad('the register holds no owned asset of the chosen kinds to sell');

  // Finance facts: set by the person, else read from the model, else missing (the screen asks for them).
  const cellOf = (key: string): number | null => (run.model.base.has(key as CellKey) ? run.model.base.get(key as CellKey) : null);
  const fact = (set: number | undefined, key: string, scale = 1): { value: number | null; source: 'model' | 'set' | 'default' | 'missing' } => {
    if (set !== undefined) return { value: set, source: 'set' };
    const v = cellOf(key);
    return v === null ? { value: null, source: 'missing' } : { value: v * scale, source: 'model' };
  };
  const ebitdar = fact(params.covenant?.ebitdar, cat.finance.ebitdar);
  const netDebt = fact(params.covenant?.netDebt, cat.finance.netDebt);
  const taxFact = params.taxRate !== undefined ? { value: params.taxRate, source: 'set' as const } : (() => { const v = cellOf(cat.finance.taxRate); return v === null ? { value: d.taxRate, source: 'default' as const } : { value: v / PERCENT, source: 'model' as const }; })();
  const debtFact = ((): { value: number | null; source: 'model' | 'missing' } => {
    const v = cellOf(cat.finance.debtRate);
    return v === null ? { value: null, source: 'missing' } : { value: v / PERCENT, source: 'model' };
  })();
  const rates: Rates = { r: params.discountRate ?? d.discountRate, t: taxFact.value, haircut: params.haircut ?? d.haircut, horizon: Math.ceil(terms[terms.length - 1]! / MONTHS_PER_YEAR) };
  const cov = { cap: params.covenant?.cap === undefined ? d.covenant.cap : params.covenant.cap, leaseIsDebt: params.covenant?.leaseIsDebt ?? d.covenant.leaseIsDebt };
  const finance: Finance | null = ebitdar.value === null || netDebt.value === null || !(ebitdar.value > 0) ? null : { ebitdar: ebitdar.value * USD_PER_M, netDebt: netDebt.value * USD_PER_M, ...cov };

  // Options per cohort.
  const optionsOf = cohorts.map((c) => terms.flatMap((term) => ends.map((end) => optionFlows(c, term, end, rates))));
  const headOf = (o: Flows): number => (finance === null ? 0 : o.cash - (finance.leaseIsDebt ? o.liability : 0));
  const items: Item[][] = optionsOf.map((opts) => opts.map((o) => ({ cash: o.cash, npv: o.npv, head: headOf(o), loss: Math.max(0, -o.book) })));
  const goalRaw = params.cashTarget ?? d.cashTarget;
  const goal: 'max' | number = goalRaw === 'max' ? 'max' : goalRaw * USD_PER_M;
  const maxBookLoss = params.maxBookLoss !== undefined ? params.maxBookLoss : d.maxBookLoss;
  const choice = solveChoice(items, goal, { headSlack: finance === null ? null : headSlackOf(finance), maxBookLoss: maxBookLoss === null ? null : maxBookLoss * USD_PER_M });
  await run.batch();

  // The leaseback plan: sums of the chosen options.
  const chosen = choice.pick.map((o, i) => (o < 0 ? null : optionsOf[i]![o]!));
  const lbFlows = new Array<number>(rates.horizon + 1).fill(0);
  let cashNow = 0;
  let npv = 0;
  let pnl1 = 0;
  let run1 = 0;
  let liability = 0;
  for (const o of chosen) {
    if (o === null) continue;
    cashNow += o.cash;
    npv += o.npv;
    pnl1 += o.pnl1;
    run1 += o.run1;
    liability += o.liability;
    o.flows.forEach((x, y) => (lbFlows[y]! += x));
  }
  const perM = (x: number): number => x / USD_PER_M;
  const leverageAfter = (cash: number, debt: number): number | null => (finance === null ? null : leverageOf(finance, cash, debt).after);
  const hold: PlanFigures = { cashNow: 0, npv: 0, pnlY1: 0, leverage: leverageAfter(0, 0), itRunDelta: 0, implicitRate: null };
  const leaseback: PlanFigures = { cashNow: perM(cashNow), npv: perM(npv), pnlY1: perM(pnl1), leverage: leverageAfter(cashNow, liability), itRunDelta: perM(run1), implicitRate: irr(lbFlows) };

  // The carve-out column: priced apart, never mixed into the cohort choice.
  let carve: PlanFigures | undefined;
  let carveFamilies: string[] = [];
  const carveOpts = params.carveOut;
  if (carveOpts?.enabled === true) {
    const econ: Econ = { r: rates.r, energyPrice: d.energyPrice, loadedHourly: d.loadedHourly };
    const families = carveOpts.families ?? d.carveOut.families;
    const co = carveOutOf(cohorts, cat, rates, econ, { families, haircut: carveOpts.haircut ?? d.carveOut.haircut, premium: carveOpts.servicePremium ?? d.carveOut.servicePremium });
    if (co !== null) {
      carveFamilies = [...co.families];
      carve = { cashNow: perM(co.cash), npv: perM(co.npv), pnlY1: perM(co.pnl1), leverage: leverageAfter(co.cash, 0), itRunDelta: perM(co.run1), implicitRate: irr(co.flows) };
    }
  }

  // Hand-off: the cash goes into the proceeds input of the plan year. The IT run-cost change is shown, not written.
  const unmapped: string[] = [];
  const warnings: string[] = [];
  const entries: HandoffTarget[] = [];
  const figures: Record<string, Figure> = {};
  for (const [i, e] of cat.handoff.cash.entries()) {
    const id = i === 0 ? 'cash' : `cash.${i}`;
    const cell = `${e.var}[${e.member}]` as CellKey;
    const variable = run.model.bundle.variables.find((v) => v.id === e.var);
    if (variable === undefined || !run.model.base.has(cell)) {
      unmapped.push(id);
      continue;
    }
    const from = run.model.base.get(cell);
    const want = from + leaseback.cashNow;
    const to = Math.min(variable.max ?? Infinity, Math.max(variable.min ?? -Infinity, want));
    if (to !== want) warnings.push(`${labelOf(run, e.var).label}: study finds more than the input allows`);
    entries.push({ id, lever: 'SLB', var: e.var, target: '', member: e.member });
    figures[id] = { value: cashNow > 0 ? to : from };
  }
  const handoff = buildHandoff(entries, figures, (variable, member) => {
    const cell = (member === '' ? variable : `${variable}[${member}]`) as CellKey;
    return run.model.base.has(cell) ? run.model.base.get(cell) : undefined;
  });
  const changes: Change[] = handoff.changes.map((c) => ({ ...c, cell: c.cell.replace(/\[\]$/, '') as CellKey }));

  const totalFmv = sum(cohorts.map((c) => fmvOf(c, c.age)));
  const soldFmv = sum(cohorts.map((c, i) => (choice.pick[i]! < 0 ? 0 : fmvOf(c, c.age))));
  const leverage: Detail['leverage'] = finance === null ? null : { ...leverageOf(finance, cashNow, liability), cap: finance.cap };
  const leverageKpi: Detail['kpis'][number] | null =
    leverage === null ? null : { id: 'leverage', label: 'Leverage', value: leverage.after, unit: 'x', ...(leverage.cap !== null && leverage.after > leverage.cap ? { tone: 'warn' as const } : {}) };
  const detail: Detail = {
    sample,
    headline: { value: leaseback.cashNow, unit: '$M', label: 'Cash' },
    kpis: [
      { id: 'pnl', label: 'P&L year 1', value: leaseback.pnlY1, unit: '$M', ...(leaseback.pnlY1 < 0 ? { tone: 'warn' as const } : {}) },
      { id: 'lease', label: 'Lease payments', value: leaseback.itRunDelta, unit: '$M/yr' },
      leverageKpi ?? { id: 'sold', label: 'Sold', value: totalFmv > 0 ? soldFmv / totalFmv : 0, unit: 'pct' },
    ],
    handoff: {
      // Cash is not a saving: no lever run-rate and no plan net to price.
      rows: handoff.rows.map((r) => ({ lever: r.lever, var: r.var, ...labelOf(run, r.var), from: r.from, to: r.to, rate: false, rr: null, capped: r.capped, kept: r.kept })),
      net: null,
      assumed: null,
      unmapped: [...unmapped, ...handoff.unmapped.filter((u) => !unmapped.includes(u))],
      warnings: [...warnings, ...handoff.warnings],
    },
    basis: null,
    plans: { hold, leaseback, ...(carve === undefined ? {} : { carveOut: carve }) },
    cohorts: cohorts
      .map((c, i) => {
        const o = chosen[i] ?? null;
        return {
          class: c.cls.id,
          label: c.cls.label,
          icon: c.cls.icon,
          band: c.band,
          count: c.count,
          nbv: perM(c.nbv),
          fmv: perM(fmvOf(c, c.age)),
          choice: o === null ? { option: 'hold' as const } : { option: 'leaseback' as const, term: o.term, end: o.end },
          cash: perM(o?.cash ?? 0),
          npv: perM(o?.npv ?? 0),
        };
      })
      .sort((a, b) => b.fmv - a.fmv),
    leverage,
    debtRate: debtFact.value,
    finance: { ebitdar: { value: ebitdar.value, source: ebitdar.source }, netDebt: { value: netDebt.value, source: netDebt.source }, taxRate: taxFact },
    soldShare: totalFmv > 0 ? soldFmv / totalFmv : 0,
    gap: perM(choice.gap),
    maxCash: perM(choice.maxCash),
    feasible: choice.status === 'optimal',
    carveFamilies,
  };
  return {
    status: choice.status === 'infeasible' ? 'infeasible' : changes.length > 0 ? 'optimal' : 'feasible',
    changes: choice.status === 'infeasible' ? [] : changes,
    metrics: { cash_now: leaseback.cashNow, npv: leaseback.npv, pnl_y1: leaseback.pnlY1, ...(leverage === null ? {} : { leverage_after: leverage.after }) },
    seed: 0,
    detail,
  };
}
