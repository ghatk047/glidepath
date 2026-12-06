/**
 * LOC-24: `location_plan`, the delivery footprint study. For each role family it chooses, year by year over 3 to 5 years,
 * how many heads to hire and to reduce in each location, so the work gets done at the lowest discounted cost under the
 * limits that matter: how fast a location can hire (talent), how much of all heads one location may hold (concentration),
 * time-zone overlap, the share that must stay onshore and the language a family needs. Rates, wage inflation, attrition,
 * hire and severance cost, and the uplift for tax and transfer pricing are all in the cost.
 *
 * Attrition is forced, not chosen: a location loses its attrition share of last year's heads every year, so heads are
 * `h[y] = (1 - a) h[y-1] + up - sev` and, substituted, a linear function of the hire and reduction columns (no balance
 * rows). The program is solved with `solveLp` (Bland's rule: the same input gives the same vertex). The status quo is
 * today's heads held in place with attrition replaced every year; the saving is the status quo's cost less the plan's.
 * Year 1 reaches the plan through the three location levers, matched by `seek()` on the engine, as the other studies do.
 *
 * Pure: the model, its catalog (in the params) and the model's cells only. Every rate, factor and limit is a catalog
 * value; the code holds method constants (tolerances, the 8-hour day of the overlap rule, caps on list lengths) only.
 */
import type { CellKey } from '@glidepath/engine';
import { SolverError } from '../errors';
import { LP_MAX_PIVOTS, solveLp } from '../quant/lp';
import type { LinearProgram, LpPhase } from '../quant/lp';
import { seek } from '../problems/seek';
import type { SolverRun } from '../run';
import type { Change, LocationPlanParams, SolverDetailMap, SolverOutcome } from '../types';
import { buildHandoff, priceHandoff } from './handoff';
import type { Figure, HandoffTarget } from './handoff';

/** Dollars in a model $M (a unit conversion, not a business number). */
const USD_PER_M = 1e6;
/** The overlap rule counts a fixed 8-hour working day (spec'd). */
const WORKDAY_HOURS = 8;
/** Method caps: role families and locations a run may hold (the dense tableau grows with both). */
const MAX_FAMILIES = 6;
const MAX_LOCATIONS = 8;
/** A row is binding when its slack is under this share of (1 + |b|) (spec'd). */
const BIND_TOL = 1e-7;
/** Values under this are LP round-off and read as 0 heads. */
const HEAD_EPS = 1e-7;
/** A year-1 move under this many heads is not worth a note (it displays as 0). */
const NOTE_HEADS = 0.5;
/** Binding chips kept (by first year, then kind). */
const MAX_BINDING = 12;
/** Progress: pivots expected per hire or reduction column (an estimate for the bar, not a limit), the two column kinds, each phase's share of the bar and the most a phase shows before it ends. */
const PIVOTS_PER_COLUMN = 3;
const COLUMN_KINDS = 3;
const PHASE_SHARE = 0.5;
const PROGRESS_CAP = 0.95;
/** The LP's objective is divided by this so its coefficients are near 1 (a scaling, not a business number). */
const COST_SCALE = 1e5;

// ------------------------------------------------------------------------------------------------ shapes

export interface Pair {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly lever: string;
  readonly var: string;
  readonly target: string;
  readonly member?: string;
}

export interface LocationRow {
  readonly id: string;
  readonly label: string;
  readonly country: string;
  readonly channel: string;
  readonly utcOffset: number;
  readonly language: number;
  readonly talentShare: number;
  readonly attrition: number;
  readonly wageInflation: number;
  readonly uplift: number;
  readonly hireCost: number;
  readonly severance: number;
  readonly rate: Readonly<Record<string, number>>;
  readonly productivity: Readonly<Record<string, number>>;
  readonly home?: boolean;
  readonly links?: { readonly rate?: Readonly<Record<string, string>>; readonly wageInflation?: string };
}

export interface FamilyRow {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly split: Readonly<Record<string, number>>;
  readonly overlap?: { readonly hours: number; readonly share: number };
  readonly onshoreMin?: number;
  readonly language?: number;
}

/** The study's catalog as the params carry it (domain `ResolvedLocationCatalog`, structurally). */
export interface LocationCatalog {
  readonly locations: readonly LocationRow[];
  readonly families: readonly FamilyRow[];
  readonly today: Readonly<Record<string, string>>;
  readonly defaults: { readonly horizon: number; readonly concentrationCap: number; readonly discountRate: number; readonly demandGrowth: number; readonly allowSeverance: boolean };
  readonly handoff: readonly Pair[];
  /** The plan year the hand-off cumulates moves through. */
  readonly handoffYear: number;
  /** Knowledge-transfer cost of a new hire as a share of the family's home rate. */
  readonly kt: number;
}

type Detail = SolverDetailMap['location_plan'];
type FootprintToday = {
  locations: Detail['locations'][number][];
  families: { family: string; label: string; icon: string; today: Record<string, number>; split: Record<string, number> }[];
  total: number;
  warnings: string[];
};

const ONSHORE_CHANNELS: readonly string[] = ['employee_onshore', 'contractor_onshore'];

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `location_plan: ${message}`);
const sum = (xs: Iterable<number>): number => {
  let t = 0;
  for (const x of xs) t += x;
  return t;
};

/** Hours of working-day overlap with the home location (the fixed 8-hour day). */
export const overlapHours = (utc: number, homeUtc: number): number => Math.max(0, WORKDAY_HOURS - Math.abs(utc - homeUtc));

const PERCENT = 100;
const pct = (x: number): string => `${Math.round(x * PERCENT)}%`;

// ------------------------------------------------------------------------------------------------ today and the figures of a run

/** The catalog's locations with the run's overrides applied (rate by family, wage inflation, attrition, talent). */
function withOverrides(cat: LocationCatalog, params: LocationPlanParams): LocationRow[] {
  return cat.locations.map((l) => {
    const o = params.overrides?.[l.id];
    if (o === undefined) return l;
    const rate = { ...l.rate, ...(o.rate ?? {}) };
    const rateLinks = Object.fromEntries(Object.entries(l.links?.rate ?? {}).filter(([f]) => o.rate?.[f] === undefined));
    return {
      ...l,
      rate,
      wageInflation: o.wageInflation ?? l.wageInflation,
      attrition: o.attrition ?? l.attrition,
      talentShare: o.talentShare ?? l.talentShare,
      links: { rate: rateLinks, ...(o.wageInflation === undefined && l.links?.wageInflation !== undefined ? { wageInflation: l.links.wageInflation } : {}) },
    };
  });
}

/** The share of each channel's heads in each family: the run's split over the catalog's, each channel normalised to add to 1. */
function splitOf(cat: LocationCatalog, split: LocationPlanParams['split']): Record<string, Record<string, number>> {
  const channels = [...new Set(cat.locations.map((l) => l.channel))];
  const out: Record<string, Record<string, number>> = Object.fromEntries(cat.families.map((f) => [f.id, {}]));
  for (const c of channels) {
    const raw = cat.families.map((f) => split?.[f.id]?.[c] ?? f.split[c] ?? 0);
    const total = sum(raw);
    cat.families.forEach((f, i) => {
      out[f.id]![c] = total > 0 ? raw[i]! / total : 0;
    });
  }
  return out;
}

/**
 * Today's heads by role family and location from the model's cells (`cell` is the scenario's value of an engine cell, or
 * null when the model lacks it: that channel counts 0 heads and is reported). A channel's heads go to the first location
 * of the channel in the catalog, then split across the families.
 */
export function todayHeads(cat: LocationCatalog, cell: (id: string) => number | null, params: LocationPlanParams = {}): FootprintToday {
  const locs = withOverrides(cat, params);
  const split = splitOf(cat, params.split);
  const warnings: string[] = [];
  const channelHeads = new Map<string, number>();
  for (const c of new Set(locs.map((l) => l.channel))) {
    const id = cat.today[c];
    if (id === undefined) continue;
    const v = cell(id);
    if (v === null || !Number.isFinite(v)) warnings.push(`${id} is not in the model: ${c.replace(/_/g, ' ')} counts as 0 heads`);
    channelHeads.set(c, v === null || !Number.isFinite(v) ? 0 : Math.max(0, v));
  }
  const holder = new Map<string, string>();
  for (const l of locs) if (!holder.has(l.channel)) holder.set(l.channel, l.id);
  const homeId = (locs.find((l) => l.home === true) ?? locs[0])?.id;
  const families = cat.families.map((f) => {
    const today: Record<string, number> = {};
    for (const l of locs) today[l.id] = 0;
    for (const [c, n] of channelHeads) {
      const at = holder.get(c);
      if (at !== undefined) today[at] = (today[at] ?? 0) + n * (split[f.id]![c] ?? 0);
    }
    return { family: f.id, label: f.label, icon: f.icon, today, split: split[f.id]! };
  });
  return {
    locations: locs.map((l) => ({
      id: l.id,
      label: l.label,
      country: l.country,
      channel: l.channel,
      home: l.id === homeId,
      linked: { rate: { ...(l.links?.rate ?? {}) }, wageInflation: l.links?.wageInflation ?? null },
      rate: { ...l.rate },
      wageInflation: l.wageInflation,
      attrition: l.attrition,
      talentShare: l.talentShare,
    })),
    families,
    total: sum(families.map((f) => sum(Object.values(f.today)))),
    warnings,
  };
}

// ------------------------------------------------------------------------------------------------ the program

export interface FootprintInput {
  readonly locs: readonly LocationRow[];
  /** Locations hiring may go to (the home location is always in); the others keep what they hold today. */
  readonly allowed: ReadonlySet<string>;
  readonly fams: readonly FamilyRow[];
  /** Today's heads by family id, then location id. */
  readonly h0: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly horizon: number;
  readonly cap: number;
  /** Yearly discount rate, and yearly growth of the work. */
  readonly rate: number;
  readonly growth: number;
  readonly allowSeverance: boolean;
  /** Knowledge-transfer cost of a new hire as a share of the family's home rate. */
  readonly kt: number;
  readonly onPivot?: (phase: LpPhase, pivots: number) => void;
}

export interface BindingRow {
  readonly kind: 'talent' | 'cap' | 'zone' | 'onshore';
  /** Location id (talent, cap) or family id (zone, onshore). */
  readonly ref: string;
  readonly year: number;
  readonly label: string;
}

export interface FootprintPlan {
  readonly status: 'optimal' | 'infeasible' | 'limit';
  /** `heads[y][f][l]` for y = 0 (today) to horizon. */
  readonly heads: readonly (readonly (readonly number[])[])[];
  readonly up: readonly (readonly (readonly number[])[])[];
  readonly sev: readonly (readonly (readonly number[])[])[];
  /** Dollars for years 1..horizon. */
  readonly cost: readonly number[];
  readonly statusQuo: readonly number[];
  readonly binding: readonly BindingRow[];
  readonly warnings: readonly string[];
  readonly columns: number;
  readonly rows: number;
}

type Terms = [number, number][];
interface HExpr {
  readonly c: number;
  readonly t: Terms;
}
interface RowMeta {
  readonly kind: 'demand' | 'floor' | 'sev' | 'talent' | 'cap' | 'zone' | 'onshore';
  readonly ref: string;
  readonly year: number;
  readonly label: string;
}

/** The linear program of the footprint, its solution and the figures read from it. */
export function planFootprint(input: FootprintInput): FootprintPlan {
  const { locs, fams, horizon: Y } = input;
  const F = fams.length;
  const L = locs.length;
  if (F > MAX_FAMILIES) throw bad(`at most ${MAX_FAMILIES} role families`);
  if (L > MAX_LOCATIONS) throw bad(`at most ${MAX_LOCATIONS} locations`);
  const homeIdx = Math.max(0, locs.findIndex((l) => l.home === true));
  const home = locs[homeIdx]!;
  const warnings: string[] = [];
  const h0 = (f: number, l: number): number => input.h0[fams[f]!.id]?.[locs[l]!.id] ?? 0;
  const prod = (f: number, l: number): number => locs[l]!.productivity[fams[f]!.id] ?? 0;
  const rateOf = (f: number, l: number): number => locs[l]!.rate[fams[f]!.id] ?? 0;
  const H0 = sum(fams.flatMap((_, f) => locs.map((__, l) => h0(f, l))));
  const demand0 = fams.map((_, f) => sum(locs.map((__, l) => prod(f, l) * h0(f, l))));
  const active = fams.map((_, f) => demand0[f]! > 0);
  const kt = fams.map((f) => input.kt * (home.rate[f.id] ?? 0));
  const delta = 1 / (1 + input.rate);

  // Columns: hires where a location may hire (allowed, speaks the family's language, produces, has a rate), reductions where heads exist today.
  let ncols = 0;
  const upCol: number[][][] = fams.map(() => locs.map(() => new Array<number>(Y + 1).fill(-1)));
  const sevCol: number[][][] = fams.map(() => locs.map(() => new Array<number>(Y + 1).fill(-1)));
  for (let f = 0; f < F; f++) {
    if (!active[f]) continue;
    for (let l = 0; l < L; l++) {
      const loc = locs[l]!;
      const canHire = input.allowed.has(loc.id) && loc.language >= (fams[f]!.language ?? 0) && prod(f, l) > 0 && loc.rate[fams[f]!.id] !== undefined;
      if (!canHire && h0(f, l) > 0 && loc.language < (fams[f]!.language ?? 0)) warnings.push(`${loc.label} is below the language level of ${fams[f]!.label}: it keeps what it has and does not hire`);
      for (let y = 1; y <= Y; y++) {
        if (canHire) upCol[f]![l]![y] = ncols++;
        if (input.allowSeverance && h0(f, l) > 0) sevCol[f]![l]![y] = ncols++;
      }
    }
  }

  const hExpr = (f: number, l: number, y: number): HExpr => {
    const a = locs[l]!.attrition;
    const t: Terms = [];
    for (let k = 1; k <= y; k++) {
      const g = (1 - a) ** (y - k);
      const u = upCol[f]![l]![k]!;
      const s = sevCol[f]![l]![k]!;
      if (u >= 0) t.push([u, g]);
      if (s >= 0) t.push([s, -g]);
    }
    return { c: (1 - a) ** y * h0(f, l), t };
  };

  // Rows, all `a·x ≤ b`.
  const rows: { a: number[]; b: number }[] = [];
  const meta: RowMeta[] = [];
  const push = (m: RowMeta, terms: Terms, b: number): void => {
    const a = new Array<number>(ncols).fill(0);
    for (const [col, coef] of terms) a[col] = a[col]! + coef;
    rows.push({ a, b });
    meta.push(m);
  };
  const combine = (parts: readonly { w: number; e: HExpr }[]): HExpr => ({ c: sum(parts.map((p) => p.w * p.e.c)), t: parts.flatMap((p) => p.e.t.map(([col, coef]): [number, number] => [col, p.w * coef])) });
  const ge = (m: RowMeta, e: HExpr, rhs: number): void => push(m, e.t.map(([col, coef]): [number, number] => [col, -coef]), e.c - rhs);
  const le = (m: RowMeta, e: HExpr, rhs: number): void => push(m, e.t, rhs - e.c);
  const total = (y: number): { w: number; e: HExpr }[] => fams.flatMap((_, f) => (active[f] ? locs.map((__, l) => ({ w: 1, e: hExpr(f, l, y) })) : []));

  for (let y = 1; y <= Y; y++) {
    for (let f = 0; f < F; f++) {
      if (!active[f]) continue;
      const fam = fams[f]!;
      ge({ kind: 'demand', ref: fam.id, year: y, label: fam.label }, combine(locs.map((_, l) => ({ w: prod(f, l), e: hExpr(f, l, y) }))), demand0[f]! * (1 + input.growth) ** y);
      for (let l = 0; l < L; l++) {
        const s = sevCol[f]![l]![y]!;
        if (s < 0) continue;
        ge({ kind: 'floor', ref: locs[l]!.id, year: y, label: fam.label }, hExpr(f, l, y), 0);
        // cannot reduce more than are there after attrition: sev[y] ≤ (1 - a) h[y-1]
        const a = locs[l]!.attrition;
        const prev = hExpr(f, l, y - 1);
        push({ kind: 'sev', ref: locs[l]!.id, year: y, label: fam.label }, [[s, 1], ...prev.t.map(([col, coef]): [number, number] => [col, -(1 - a) * coef])], (1 - a) * prev.c);
      }
      const ov = fam.overlap;
      if (ov !== undefined) {
        le(
          { kind: 'zone', ref: fam.id, year: y, label: fam.label },
          combine(locs.map((l, i) => ({ w: ov.share - (overlapHours(l.utcOffset, home.utcOffset) >= ov.hours ? 1 : 0), e: hExpr(f, i, y) }))),
          0,
        );
      }
      if (fam.onshoreMin !== undefined) {
        le(
          { kind: 'onshore', ref: fam.id, year: y, label: fam.label },
          combine(locs.map((l, i) => ({ w: fam.onshoreMin! - (ONSHORE_CHANNELS.includes(l.channel) ? 1 : 0), e: hExpr(f, i, y) }))),
          0,
        );
      }
    }
    for (let l = 0; l < L; l++) {
      const loc = locs[l]!;
      const hires: Terms = fams.flatMap((_, f) => (upCol[f]![l]![y]! >= 0 ? [[upCol[f]![l]![y]!, 1] as [number, number]] : []));
      if (hires.length > 0) push({ kind: 'talent', ref: loc.id, year: y, label: loc.label }, hires, loc.talentShare * H0);
      if (l === homeIdx) continue;
      // concentration: this location's heads against the cap of all heads (never below the share it holds today)
      const today = H0 > 0 ? sum(fams.map((_, f) => h0(f, l))) / H0 : 0;
      const cap = Math.max(input.cap, today);
      if (cap > input.cap && y === 1) warnings.push(`${loc.label}: cap raised to ${pct(cap)}, the share it holds today`);
      const here = fams.flatMap((_, f) => (active[f] ? [{ w: 1, e: hExpr(f, l, y) }] : []));
      le({ kind: 'cap', ref: loc.id, year: y, label: loc.label }, combine([...here, ...total(y).map((p) => ({ w: -cap, e: p.e }))]), 0);
    }
  }

  // Objective: minimise discounted cost, as the negative to maximise. Coefficients of the hire and reduction columns.
  const objective = new Array<number>(ncols).fill(0);
  for (let f = 0; f < F; f++) {
    if (!active[f]) continue;
    for (let l = 0; l < L; l++) {
      const loc = locs[l]!;
      const run = (k: number): number => {
        let c = 0;
        for (let y = k; y <= Y; y++) c += delta ** y * rateOf(f, l) * (1 + loc.wageInflation) ** y * (1 + loc.uplift) * (1 - loc.attrition) ** (y - k);
        return c;
      };
      for (let k = 1; k <= Y; k++) {
        const u = upCol[f]![l]![k]!;
        const s = sevCol[f]![l]![k]!;
        if (u >= 0) objective[u] = -(run(k) + delta ** k * (loc.hireCost + kt[f]!)) / COST_SCALE;
        if (s >= 0) objective[s] = -(-run(k) + delta ** k * loc.severance) / COST_SCALE;
      }
    }
  }

  const lp: LinearProgram = { objective, rows };
  const res = ncols === 0 ? ({ status: 'optimal', x: new Float64Array(0), value: 0 } as const) : solveLp(lp, input.onPivot === undefined ? {} : { onPivot: input.onPivot });
  const emptyYear = (): number[][] => fams.map(() => new Array<number>(L).fill(0));
  const zeros = (): number[][][] => Array.from({ length: Y + 1 }, emptyYear);
  const heads = zeros();
  for (let f = 0; f < F; f++) for (let l = 0; l < L; l++) heads[0]![f]![l] = h0(f, l);
  if (res.status !== 'optimal') return { status: res.status === 'limit' ? 'limit' : 'infeasible', heads, up: zeros(), sev: zeros(), cost: [], statusQuo: [], binding: [], warnings, columns: ncols, rows: rows.length };

  const x = res.x;
  const val = (col: number): number => (col < 0 ? 0 : Math.abs(x[col]!) < HEAD_EPS ? 0 : x[col]!);
  const up = zeros();
  const sev = zeros();
  const cost: number[] = [];
  const statusQuo: number[] = [];
  for (let y = 1; y <= Y; y++) {
    let c = 0;
    let q = 0;
    for (let f = 0; f < F; f++) {
      for (let l = 0; l < L; l++) {
        const loc = locs[l]!;
        const u = val(upCol[f]![l]![y]!);
        const s = val(sevCol[f]![l]![y]!);
        up[y]![f]![l] = u;
        sev[y]![f]![l] = s;
        const h = Math.max(0, (1 - loc.attrition) * heads[y - 1]![f]![l]! + u - s);
        heads[y]![f]![l] = Math.abs(h) < HEAD_EPS ? 0 : h;
        const price = rateOf(f, l) * (1 + loc.wageInflation) ** y * (1 + loc.uplift);
        c += heads[y]![f]![l]! * price + u * (loc.hireCost + kt[f]!) + s * loc.severance;
        q += h0(f, l) * price + loc.attrition * h0(f, l) * (loc.hireCost + kt[f]!);
      }
    }
    cost.push(c);
    statusQuo.push(q);
  }

  const binding: BindingRow[] = [];
  rows.forEach((r, i) => {
    const m = meta[i]!;
    if (m.kind !== 'talent' && m.kind !== 'cap' && m.kind !== 'zone' && m.kind !== 'onshore') return;
    let used = 0;
    let any = false;
    for (let j = 0; j < ncols; j++) {
      if (r.a[j] === 0) continue;
      any = true;
      used += r.a[j]! * x[j]!;
    }
    if (!any || r.b - used >= BIND_TOL * (1 + Math.abs(r.b))) return;
    const label = m.kind === 'talent' ? `Talent · ${m.label}` : m.kind === 'cap' ? `Cap ${pct(input.cap)} · ${m.label}` : m.kind === 'zone' ? `Time zone · ${m.label}` : `Onshore · ${m.label}`;
    binding.push({ kind: m.kind, ref: m.ref, year: m.year, label });
  });
  return { status: 'optimal', heads, up, sev, cost, statusQuo, binding, warnings, columns: ncols, rows: rows.length };
}

// ------------------------------------------------------------------------------------------------ moves and hand-off

export interface Move {
  readonly from: string;
  readonly to: string;
  readonly year: number;
  readonly heads: number;
}

/**
 * Heads moved between locations each year: the source reductions (attrition not replaced, plus reductions; for an employee
 * channel only the reductions, the moves beyond attrition) shared out in proportion to the target growth.
 */
export function movesOf(plan: FootprintPlan, locs: readonly LocationRow[], horizon: number): Move[] {
  const out: Move[] = [];
  const L = locs.length;
  for (let y = 1; y <= horizon; y++) {
    const prev = locs.map((_, l) => sum(plan.heads[y - 1]!.map((r) => r[l]!)));
    const cur = locs.map((_, l) => sum(plan.heads[y]!.map((r) => r[l]!)));
    const red = locs.map((loc, l) => (loc.channel === 'employee_onshore' ? sum(plan.sev[y]!.map((r) => r[l]!)) : Math.max(0, prev[l]! - cur[l]!)));
    const grow = locs.map((_, l) => Math.max(0, cur[l]! - prev[l]!));
    const R = sum(red);
    const G = sum(grow);
    const M = Math.min(R, G);
    if (M < HEAD_EPS) continue;
    for (let s = 0; s < L; s++) {
      if (red[s]! < HEAD_EPS) continue;
      for (let t = 0; t < L; t++) {
        if (s === t || grow[t]! < HEAD_EPS) continue;
        const heads = (M * red[s]! * grow[t]!) / (R * G);
        if (heads >= HEAD_EPS) out.push({ from: locs[s]!.id, to: locs[t]!.id, year: y, heads });
      }
    }
  }
  return out;
}

/** A seek of one input so that the `output` cell equals `target`, evaluated lane by lane on the engine. */
async function seekInput(run: SolverRun<'location_plan'>, input: CellKey, output: CellKey, target: number, range: readonly [number, number], fixed: ReadonlyMap<CellKey, number>): Promise<{ value: number; reachable: boolean }> {
  const gen = seek(range[0], range[1], target);
  let step = gen.next([]);
  while (!step.done) {
    const xs = step.value;
    const lanes = new Map<CellKey, Float64Array>([[input, Float64Array.from(xs)]]);
    for (const [cell, v] of fixed) lanes.set(cell, new Float64Array(xs.length).fill(v));
    const batch = await run.evaluateBatch({ size: xs.length, values: lanes });
    for (const err of batch.errors.values()) throw err;
    const ys = batch.values.get(output);
    if (ys === undefined) throw bad(`the model has no output ${output}`);
    step = gen.next(Array.from(ys));
  }
  return { value: step.value.value, reachable: step.value.reachable };
}

const labelOf = (run: SolverRun<'location_plan'>, variable: string): { label: string; unit: string } => {
  const v = run.model.bundle.variables.find((d) => d.id === variable);
  return { label: v?.label ?? variable, unit: v?.unit ?? '' };
};

// ------------------------------------------------------------------------------------------------ the problem

const perM = (x: number): number => x / USD_PER_M;

/** `A`, `A and B`, `A, B and C`. */
const joinLabels = (xs: readonly string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export async function locationPlanProblem(run: SolverRun<'location_plan'>, params: LocationPlanParams): Promise<SolverOutcome<'location_plan'>> {
  const cat = params.catalog as LocationCatalog | undefined;
  if (cat === undefined || !Array.isArray(cat.locations) || cat.locations.length === 0 || !Array.isArray(cat.families) || cat.families.length === 0) throw bad('the study catalog is missing');
  const d = cat.defaults;
  const horizon = params.horizon ?? d.horizon;
  const cell = (id: string): number | null => (run.model.base.has(id as CellKey) ? run.model.base.get(id as CellKey) : null);
  const today = todayHeads(cat, cell, params);
  const locs = withOverrides(cat, params);
  const homeId = today.locations.find((l) => l.home)?.id ?? locs[0]!.id;
  const unknown = (params.locations ?? []).filter((id) => !locs.some((l) => l.id === id));
  if (unknown.length > 0) throw bad(`unknown location ${unknown.join(', ')}`);
  const allowed = new Set([...(params.locations ?? locs.map((l) => l.id)), homeId]);
  const h0: Record<string, Record<string, number>> = Object.fromEntries(today.families.map((f) => [f.family, f.today]));
  // Locations shown: the included ones and any holding heads today.
  const shown = locs.filter((l) => allowed.has(l.id) || sum(today.families.map((f) => f.today[l.id] ?? 0)) > 0);
  if (shown.length > MAX_LOCATIONS) throw bad('Too many locations: deselect some');
  await run.batch();

  const estimate = Math.max(1, PIVOTS_PER_COLUMN * cat.families.length * shown.length * horizon * COLUMN_KINDS);
  const plan = planFootprint({
    locs: shown,
    allowed,
    fams: cat.families,
    h0,
    horizon,
    cap: params.concentrationCap ?? d.concentrationCap,
    rate: d.discountRate,
    growth: params.demandGrowth ?? d.demandGrowth,
    allowSeverance: params.allowSeverance ?? d.allowSeverance,
    kt: cat.kt,
    onPivot: (phase, pivots) => {
      const first = phase === 'feasible';
      const f = (first ? 0 : PHASE_SHARE) + PHASE_SHARE * Math.min(PROGRESS_CAP, pivots / Math.min(estimate, LP_MAX_PIVOTS));
      run.progress(f, first ? 'Finding a footprint that works' : 'Lowering the cost');
      run.trace(() => ({ iter: pivots + (first ? 0 : LP_MAX_PIVOTS), objective: pivots, bestSoFar: pivots, constraints: [], note: phase }));
    },
  });
  await run.batch();

  const base = {
    sample: false,
    basis: null,
    horizon,
    locations: today.locations.filter((l) => shown.some((s) => s.id === l.id)),
    today: Object.fromEntries(shown.map((l) => [l.id, sum(today.families.map((f) => f.today[l.id] ?? 0))])),
  };
  const none = (message: string): SolverOutcome<'location_plan'> => ({
    status: 'infeasible',
    changes: [],
    metrics: { cumulative: 0, npv: 0, year1: 0 },
    seed: 0,
    detail: {
      ...base,
      headline: { value: 0, unit: '$M/yr', label: 'Run-rate' },
      kpis: [
        { id: 'gcc', label: 'GCC', value: 0, unit: 'FTE' },
        { id: 'year1', label: 'Year-1 saving', value: 0, unit: '$M' },
        { id: 'binding', label: 'Binding', value: 0, unit: 'units' },
      ],
      handoff: { rows: [], net: null, assumed: null, unmapped: [], warnings: [message, ...today.warnings] },
      years: [],
      families: today.families.map((f) => ({ family: f.family, label: f.label, icon: f.icon, today: f.today, end: f.today })),
      gccPath: [],
      npv: 0,
      cumulative: 0,
      binding: [],
      moves: [],
      message,
    },
  });
  if (plan.status === 'limit') return none('Too many locations: deselect some');
  if (plan.status === 'infeasible') return none('The limits leave no footprint. Relax a cap or allow severance');

  // The figures.
  const idx = new Map(shown.map((l, i) => [l.id, i]));
  const headsOf = (y: number): Record<string, number> => Object.fromEntries(shown.map((l, i) => [l.id, sum(plan.heads[y]!.map((r) => r[i]!))]));
  const years = plan.cost.map((c, i) => ({ year: i + 1, cost: perM(c), statusQuo: perM(plan.statusQuo[i]!), saving: perM(plan.statusQuo[i]! - c), heads: headsOf(i + 1) }));
  const delta = 1 / (1 + d.discountRate);
  const cumulative = sum(years.map((y) => y.saving));
  const npv = sum(years.map((y) => y.saving * delta ** y.year));
  const captive = shown.map((l) => l.channel === 'captive');
  const captiveHeads = (y: number): number => sum(shown.map((_, i) => (captive[i] ? sum(plan.heads[y]!.map((r) => r[i]!)) : 0)));
  const gccPath = years.map((_, i) => captiveHeads(i + 1) - captiveHeads(i));
  const families = cat.families.map((f, fi) => ({
    family: f.id,
    label: f.label,
    icon: f.icon,
    today: Object.fromEntries(shown.map((l, i) => [l.id, plan.heads[0]![fi]![i]!])),
    end: Object.fromEntries(shown.map((l, i) => [l.id, plan.heads[horizon]![fi]![i]!])),
  }));
  const moves = movesOf(plan, shown, horizon);

  const groups = new Map<string, { kind: BindingKindName; ref: string; label: string; years: number[] }>();
  for (const b of plan.binding) {
    const key = `${b.kind}|${b.ref}`;
    const g = groups.get(key) ?? { kind: b.kind, ref: b.ref, label: b.label, years: [] };
    if (!g.years.includes(b.year)) g.years.push(b.year);
    groups.set(key, g);
  }
  const KIND_ORDER: readonly BindingKindName[] = ['talent', 'cap', 'zone', 'onshore'];
  const binding = [...groups.values()].sort((a, b) => a.years[0]! - b.years[0]! || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)).slice(0, MAX_BINDING);

  // Hand-off: moves cumulated through the run-rate year, by channel pair, matched to the target node by its share input.
  // A pair with no moves is kept as the model has it: a study never writes a lever down for a route it did not pick.
  const unmapped: string[] = [];
  const warnings: string[] = [...today.warnings, ...plan.warnings];
  const entries: HandoffTarget[] = [];
  const figures: Record<string, Figure> = {};
  const channelOf = (id: string): string => shown[idx.get(id)!]!.channel;
  const hYear = Math.min(cat.handoffYear, horizon);
  const upto = moves.filter((m) => m.year <= hYear);
  const mapped = new Set<string>();
  for (const p of cat.handoff) {
    const heads = sum(upto.filter((m) => channelOf(m.from) === p.from && channelOf(m.to) === p.to).map((m) => m.heads));
    const variable = run.model.bundle.variables.find((v) => v.id === p.var);
    const onCell = `lev.on[${p.lever}]` as CellKey;
    if (variable === undefined || variable.min === null || variable.max === null || !run.model.base.has(p.var as CellKey) || !run.model.base.has(p.target as CellKey) || !run.model.base.has(onCell)) {
      unmapped.push(`${p.lever}: not in this model`);
      continue;
    }
    mapped.add(`${p.from}>${p.to}`);
    const entry: HandoffTarget = { id: p.id, lever: p.lever, var: p.var, target: p.target, ...(p.member === undefined ? {} : { member: p.member }) };
    if (heads < NOTE_HEADS) {
      entries.push(entry);
      figures[p.id] = { value: 0, kept: true };
      continue;
    }
    const found = await seekInput(run, p.var as CellKey, p.target as CellKey, heads, [variable.min, variable.max], new Map([[onCell, 1]]));
    if (!found.reachable) warnings.push(found.value <= variable.min ? `${labelOf(run, p.var).label}: study finds less than the lever's other terms give` : `${labelOf(run, p.var).label}: study finds more than the lever allows`);
    entries.push(entry, { id: `${p.id}.on`, lever: p.lever, var: 'lev.on', target: p.target, member: p.lever });
    figures[p.id] = { value: found.value };
    figures[`${p.id}.on`] = { value: 1 };
  }
  // Moves that no lever carries stay in the study, in one line.
  const stay = new Map<string, number>();
  for (const m of upto) if (!mapped.has(`${channelOf(m.from)}>${channelOf(m.to)}`)) stay.set(m.to, (stay.get(m.to) ?? 0) + m.heads);
  const stayLabels = [...stay].filter(([, n]) => n >= NOTE_HEADS).map(([to]) => shown[idx.get(to)!]!.label);
  if (stayLabels.length > 0) unmapped.push(`Moves to ${joinLabels(stayLabels)} stay in the study`);
  const handoff = buildHandoff(entries, figures, (v, member) => {
    const key = (member === '' ? v : `${v}[${member}]`) as CellKey;
    return run.model.base.has(key) ? run.model.base.get(key) : undefined;
  });
  const changes: Change[] = handoff.changes.map((c) => ({ ...c, cell: c.cell.replace(/\[\]$/, '') as CellKey }));
  const priced = await priceHandoff(run, changes, handoff.rows);

  const year1 = years[0]?.saving ?? 0;
  const detail: Detail = {
    ...base,
    headline: { value: years[hYear - 1]?.saving ?? 0, unit: '$M/yr', label: 'Run-rate' },
    kpis: [
      { id: 'gcc', label: 'GCC', value: gccPath[0] ?? 0, unit: 'FTE' },
      { id: 'year1', label: 'Year-1 saving', value: year1, unit: '$M', ...(year1 < 0 ? { tone: 'warn' as const } : {}) },
      { id: 'binding', label: 'Binding', value: groups.size, unit: 'units' },
    ],
    handoff: {
      rows: priced.rows.map((r) => ({ lever: r.lever, var: r.var, ...labelOf(run, r.var), from: r.from, to: r.to, rate: r.rate, rr: r.rr, capped: r.capped, kept: r.kept })),
      net: priced.net,
      assumed: priced.assumed,
      unmapped: [...unmapped, ...handoff.unmapped.filter((u) => !unmapped.includes(u))],
      warnings: [...warnings, ...handoff.warnings],
    },
    years,
    families,
    gccPath,
    npv,
    cumulative,
    binding,
    moves: moves.map((m) => ({ from: m.from, to: m.to, year: m.year, heads: m.heads })),
  };
  return {
    status: changes.length > 0 ? 'optimal' : 'feasible',
    changes,
    metrics: { cumulative, npv, year1, gcc_y1: gccPath[0] ?? 0 },
    seed: 0,
    detail,
  };
}

type BindingKindName = 'talent' | 'cap' | 'zone' | 'onshore';
