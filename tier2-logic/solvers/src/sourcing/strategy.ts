/**
 * SSS-01 · sourcing strategy simulator: an ordered list of building blocks (consolidate to a panel, move the tail to the
 * panel, move a share of a tower to the captive, rebid a tower) over the spend cube, with a month-by-month timeline
 * (transition, dual running, savings) and a seeded Monte Carlo over the uncertain parameters. Pure, deterministic, no IO;
 * every number comes from the spend cube, the `sourcing_param` members and the defaults the caller passes in
 * (domain `strategy-defaults.json`).
 *
 * Model
 * - The state is a spend matrix S[vendor][pool] ($M a year) over the third-party pools. Blocks run in order, each on the
 *   state the earlier ones left, and each takes its own run-rate saving out of the pool's vendors (pro rata), so a later
 *   block never counts the same dollar twice. The geometry (moved spend, the spend a saving applies to) is fixed on the
 *   point run (the modes); draws vary rates, costs and timings only.
 * - A block with moved spend x (a year) has monthly m = x / 12. From its start month it spends T transition months
 *   (one-time cost x * transition_cost_pct, spread evenly), then D dual-running months (m * dual_share each), then saves
 *   annualSaving / 12 a month until the horizon. When knowledge transfer fails in a draw, D grows by overrun_months.
 * - Rebid: the discount applies whether or not the incumbent is switched; the process cost always; transition, dual
 *   running and knowledge transfer only when switched. The point run prices the switch at its probability (expected
 *   cost) and times the savings by the likelier outcome; a draw switches or not.
 * - Draws are common random numbers: the uniform of (block type, pool, parameter) at draw n does not depend on the
 *   strategy, so strategies sharing a block share its draws and reordering them changes nothing.
 */
import { Stream } from '../problems/monte-carlo/rng';
import { percentile } from '../problems/monte-carlo/stats';
import { CONSOLIDATION_PARAMS, SPEND_EPS, consolidate, hhiOfTotals } from './consolidation';
import type { ConsolidationParamRow, ConsolidationVendor } from './consolidation';

export const STRATEGY_BLOCK_TYPES = ['panel', 'tail_to_panel', 'captive', 'rebid'] as const;
export type StrategyBlockType = (typeof STRATEGY_BLOCK_TYPES)[number];

/** Unit conversions and method limits. */
const MONTHS_PER_YEAR = 12;
const PERCENT = 100;
/** A switch at least this likely is the point run's timing; fewer strategies than this have nothing to rank. */
const LIKELY = 0.5;
const MIN_STRATEGIES = 2;
/** The row names of the comparison, in table order. */
export const STRATEGY_ROWS = ['net', 'npv', 'savings', 'transition', 'dualRun', 'ktRisk', 'hhi', 'topVendor'] as const;
export type StrategyRow = (typeof STRATEGY_ROWS)[number];
/** Rows where a higher value is better; the others are better lower. */
const HIGHER_IS_BETTER: ReadonlySet<StrategyRow> = new Set(['net', 'npv', 'savings']);

/** An uncertain parameter: a triangle, optionally scaled by a tenant `sourcing_param` (`scale` = its key). */
export interface StrategyTriangle {
  readonly label: string;
  readonly unit: string;
  readonly step: number;
  /** Months and counts: a draw is rounded to a whole number. */
  readonly integer?: boolean;
  readonly scale?: string;
  readonly lo: number;
  readonly mode: number;
  readonly hi: number;
}

export interface StrategyBlockDefaults {
  readonly label: string;
  readonly triangles: Readonly<Record<string, StrategyTriangle>>;
  /** Scalars: `kt_fail_prob`, and for a rebid `switch_prob` and `process_cost_pct`. */
  readonly scalars: Readonly<Record<string, number>>;
  /** Captive only: the default and the largest share of a tower. */
  readonly share?: { readonly default: number; readonly max: number };
}

export interface StrategyDefaults {
  readonly settings: { readonly horizonMonths: number; readonly draws: number; readonly seed: number; readonly percentiles: readonly number[] };
  readonly blocks: Readonly<Record<StrategyBlockType, StrategyBlockDefaults>>;
}

/** Triangle parameters each block type reads, and the scalars. */
const TRIANGLE_KEYS: Readonly<Record<StrategyBlockType, readonly string[]>> = {
  panel: ['rate', 'volume_discount_pct', 'transition_cost_pct', 'transition_months', 'dual_run_months', 'dual_share', 'overrun_months'],
  tail_to_panel: ['rate', 'transition_cost_pct', 'transition_months', 'dual_run_months', 'dual_share', 'overrun_months'],
  captive: ['captive_cost_ratio', 'transition_cost_pct', 'transition_months', 'dual_run_months', 'dual_share', 'overrun_months'],
  rebid: ['rebid_discount_pct', 'transition_cost_pct', 'transition_months', 'dual_run_months', 'dual_share', 'overrun_months'],
};
const SCALAR_KEYS: Readonly<Record<StrategyBlockType, readonly string[]>> = {
  panel: ['kt_fail_prob'],
  tail_to_panel: ['kt_fail_prob'],
  captive: ['kt_fail_prob'],
  rebid: ['kt_fail_prob', 'switch_prob', 'process_cost_pct'],
};

export interface StrategyBlock {
  readonly type: StrategyBlockType;
  readonly pool: string;
  /** 1-based month the block starts in; default 1. */
  readonly start?: number;
  /** Panel: the preferred vendors that stay. */
  readonly keep?: readonly string[];
  /** Captive: the share of the tower's spend that moves. */
  readonly share?: number;
  /** Replaces the mode of a triangle parameter (must lie in its [lo, hi]). */
  readonly params?: Readonly<Record<string, number>>;
}

export interface StrategySpec {
  readonly id: string;
  readonly name: string;
  readonly blocks: readonly StrategyBlock[];
}

export interface StrategyInput {
  readonly vendors: readonly ConsolidationVendor[];
  /** The tenant's `sourcing_param` members. */
  readonly params: readonly ConsolidationParamRow[];
  readonly defaults: StrategyDefaults;
  readonly strategies: readonly StrategySpec[];
  /** Absent: `defaults.settings.draws`. */
  readonly draws?: number;
  readonly seed?: number;
}

/** A request the simulator cannot run: `violations` names each problem. */
export class StrategyError extends Error {
  constructor(readonly violations: readonly string[]) {
    super(violations.join('; '));
    this.name = 'StrategyError';
  }
}

export interface Percentiles {
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
}

export interface StrategyTotals {
  readonly net: number;
  readonly npv: number;
  readonly savings: number;
  readonly transition: number;
  readonly dualRun: number;
}

export interface StrategyConcentration {
  readonly thirdPartyBefore: number;
  readonly thirdPartyAfter: number;
  readonly hhiBefore: number;
  readonly hhiAfter: number;
  readonly topVendor: string | null;
  readonly topShareAfter: number;
  readonly vendorsBefore: number;
  readonly vendorsAfter: number;
  readonly capBreaches: readonly { readonly pool: string; readonly vendor: string; readonly share: number }[];
}

export interface StrategyBlockResult {
  readonly type: StrategyBlockType;
  readonly pool: string;
  readonly start: number;
  /** Spend that moves (a rebid: the pool's spend), $M a year. */
  readonly moved: number;
  readonly annualSaving: number;
  readonly oneTime: number;
  readonly dualRunCost: number;
  readonly internalCostAdded: number;
  /** What a saved strategy sets on the lever inputs (see domain `strategy-defaults.json` leverMap). */
  readonly metrics: {
    readonly movedShareOfTail: number;
    readonly rate: number;
    readonly share: number;
    readonly shareOfPool: number;
  };
}

export interface StrategyResult {
  readonly id: string;
  readonly name: string;
  readonly point: StrategyTotals;
  readonly range: { readonly net: Percentiles; readonly npv: Percentiles; readonly savings: Percentiles; readonly transition: Percentiles; readonly dualRun: Percentiles };
  readonly years: readonly { readonly year: number; readonly net: Percentiles }[];
  /** P50 over the draws of the cumulative net at the end of each month, $M. */
  readonly monthlyNetP50: readonly number[];
  readonly concentration: StrategyConcentration;
  readonly ktRisk: number;
  readonly pOverrun: number;
  readonly blocks: readonly StrategyBlockResult[];
  readonly warnings: readonly string[];
}

export interface StrategyComparisonResult {
  readonly horizonMonths: number;
  readonly draws: number;
  readonly strategies: readonly StrategyResult[];
  /** The best strategy id of each row (absent when every strategy ties). */
  readonly best: Readonly<Partial<Record<StrategyRow, string>>>;
  /** Drawing extents so the screen does no maths: the net whisker (lowest P10 to highest P90) and the cumulative lines (zero included). */
  readonly extent: { readonly net: { readonly lo: number; readonly hi: number }; readonly cumulative: { readonly lo: number; readonly hi: number } };
}

// ---------------------------------------------------------------------------------------------- parameters

/** A triangle parameter as the run uses it: the tenant scale applied, the override as the mode. */
export interface ResolvedTriangle {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly step: number;
  readonly integer: boolean;
  readonly lo: number;
  readonly mode: number;
  readonly hi: number;
}

/** The triangles of a block type with the tenant's scale applied (no overrides): what the catalog shows. */
export function blockTriangles(type: StrategyBlockType, defaults: StrategyDefaults, params: readonly ConsolidationParamRow[]): ResolvedTriangle[] {
  const def = defaults.blocks[type];
  if (!def) throw new StrategyError([`no defaults for block type ${type}`]);
  const byKey = new Map(params.map((p) => [p.key, p.value]));
  return TRIANGLE_KEYS[type].map((key) => {
    const t = def.triangles[key];
    if (!t) throw new StrategyError([`strategy defaults for ${type} lack the parameter ${key}`]);
    let k = 1;
    if (t.scale !== undefined) {
      const v = byKey.get(t.scale);
      if (v === undefined) throw new StrategyError([`sourcing_param ${t.scale} is missing: add it to the tenant's parameters`]);
      k = v;
    }
    return { key, label: t.label, unit: t.unit, step: t.step, integer: t.integer === true, lo: t.lo * k, mode: t.mode * k, hi: t.hi * k };
  });
}

/** A parameter value is inside a triangle's bounds up to float noise. */
const BOUND_TOLERANCE = 1e-9;

function resolveBlock(b: StrategyBlock, defaults: StrategyDefaults, params: readonly ConsolidationParamRow[], where: string, issues: string[]): Map<string, ResolvedTriangle> {
  const tri = new Map(blockTriangles(b.type, defaults, params).map((t) => [t.key, t]));
  for (const [key, value] of Object.entries(b.params ?? {})) {
    const t = tri.get(key);
    if (!t) issues.push(`${where}: ${key} is not a parameter of ${b.type}`);
    else if (!Number.isFinite(value) || value < t.lo - BOUND_TOLERANCE || value > t.hi + BOUND_TOLERANCE) issues.push(`${where}: ${key} = ${value} is outside [${t.lo}, ${t.hi}]`);
    else tri.set(key, { ...t, mode: value });
  }
  return tri;
}

/** Triangle inverse CDF at uniform u for (lo, mode, hi); a collapsed triangle gives its mode. */
export function triangleInverse(u: number, lo: number, mode: number, hi: number): number {
  if (hi <= lo) return mode;
  return u < (mode - lo) / (hi - lo) ? lo + Math.sqrt(u * (hi - lo) * (mode - lo)) : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode));
}

// ---------------------------------------------------------------------------------------------- state

interface State {
  readonly pools: readonly string[];
  readonly names: readonly string[];
  readonly keys: readonly (string | null)[];
  readonly preferred: readonly boolean[];
  readonly named: readonly boolean[];
  spend: number[][];
}

const cloneState = (s: State): State => ({ ...s, spend: s.spend.map((r) => [...r]) });
const vendorTotals = (s: State): number[] => s.spend.map((r) => r.reduce((a, b) => a + b, 0));
const grandTotal = (s: State): number => s.spend.reduce((a, r) => a + r.reduce((x, y) => x + y, 0), 0);
const poolSpend = (s: State, p: number): number => s.spend.reduce((a, r) => a + r[p]!, 0);

function buildState(vendors: readonly ConsolidationVendor[]): State {
  const pools: string[] = [];
  for (const v of vendors) for (const p of Object.keys(v.spendByPool)) if (!pools.includes(p)) pools.push(p);
  return {
    pools,
    names: vendors.map((v) => v.vendor),
    keys: vendors.map((v) => v.vendorKey),
    preferred: vendors.map((v) => v.preferred),
    named: vendors.map((v) => !v.aggregate),
    spend: vendors.map((v) => pools.map((p) => Math.max(0, v.spendByPool[p] ?? 0))),
  };
}

function toVendors(s: State): ConsolidationVendor[] {
  return s.names.map((vendor, i) => ({
    vendor,
    vendorKey: s.keys[i]!,
    preferred: s.preferred[i]!,
    aggregate: !s.named[i]!,
    spendByPool: Object.fromEntries(s.pools.flatMap((p, j) => (s.spend[i]![j]! > SPEND_EPS ? [[p, s.spend[i]![j]!]] : []))),
  }));
}

/** Takes `saving` out of the pool's vendors in proportion to their spend there. */
function takeSaving(s: State, p: number, saving: number): void {
  const total = poolSpend(s, p);
  if (total <= SPEND_EPS || saving <= 0) return;
  const k = Math.max(0, total - saving) / total;
  for (const row of s.spend) row[p] = row[p]! * k;
}

// ---------------------------------------------------------------------------------------------- blocks

/** What the point run fixes for a block: the spend its parameters act on. */
interface Geometry {
  readonly b: StrategyBlock;
  readonly p: number;
  readonly start: number;
  /** Moved spend a year (a rebid: the pool's spend). */
  readonly x: number;
  /** Panel: the kept vendors' spend in the pool before the move. */
  readonly kept: number;
  readonly tri: ReadonlyMap<string, ResolvedTriangle>;
  readonly scalars: Readonly<Record<string, number>>;
  readonly share: number;
  readonly active: boolean;
}


/** What one run (the point, or a draw) takes for a block. */
interface Sample {
  readonly v: Readonly<Record<string, number>>;
  /** Weight of the switch-dependent costs: 1 for a draw that switches, 0 for one that does not, the probability on the point. */
  readonly sw: number;
  /** Timing follows the switched path. */
  readonly switched: boolean;
  readonly ktFail: boolean;
}

interface Flows {
  readonly saving: Float64Array;
  readonly transition: Float64Array;
  readonly dual: Float64Array;
}

const clampMonth = (m: number, horizon: number): number => Math.min(horizon, Math.max(0, m));

function annualSaving(g: Geometry, v: Readonly<Record<string, number>>): number {
  const t = g.b.type;
  if (t === 'panel') return g.x * v['rate']! + g.kept * v['volume_discount_pct']!;
  if (t === 'tail_to_panel') return g.x * v['rate']!;
  if (t === 'captive') return g.x * (1 - v['captive_cost_ratio']!);
  return g.x * v['rebid_discount_pct']!;
}

/** The block's monthly flows for a sample, added into `flows`; returns its one-time and dual-running costs. */
function addFlows(g: Geometry, s: Sample, flows: Flows, horizon: number): { saving: number; oneTime: number; dual: number } {
  if (!g.active) return { saving: 0, oneTime: 0, dual: 0 };
  const rebid = g.b.type === 'rebid';
  const T = Math.max(0, Math.round(s.v['transition_months']!));
  const overrun = s.ktFail ? Math.max(0, Math.round(s.v['overrun_months']!)) : 0;
  const D = s.switched ? Math.max(0, Math.round(s.v['dual_run_months']!)) + overrun : 0;
  const saving = annualSaving(g, s.v);
  const process = rebid ? g.x * g.scalars['process_cost_pct']! : 0;
  const oneTime = g.x * s.v['transition_cost_pct']! * s.sw + process;
  const dualMonthly = ((g.x / MONTHS_PER_YEAR) * s.v['dual_share']!) * s.sw;
  const first = g.start - 1; // zero-based index of the start month
  const spread = Math.max(1, T);
  for (let m = first; m < Math.min(horizon, first + spread); m++) flows.transition[m] = flows.transition[m]! + oneTime / spread;
  for (let m = clampMonth(first + T, horizon); m < clampMonth(first + T + D, horizon); m++) flows.dual[m] = flows.dual[m]! + dualMonthly;
  for (let m = clampMonth(first + T + D, horizon); m < horizon; m++) flows.saving[m] = flows.saving[m]! + saving / MONTHS_PER_YEAR;
  return { saving, oneTime, dual: dualMonthly * Math.max(0, Math.min(horizon, first + T + D) - Math.min(horizon, first + T)) };
}

/** Runs the point state through the blocks: fixes each block's geometry and the end state. */
function pointRun(
  start: State,
  spec: StrategySpec,
  input: StrategyInput,
  issues: string[],
  warnings: string[],
): { end: State; geometry: Geometry[] } {
  const st = cloneState(start);
  const geometry: Geometry[] = [];
  spec.blocks.forEach((b, i) => {
    const where = `${spec.id} block ${i + 1} (${b.type} ${b.pool})`;
    const p = st.pools.indexOf(b.pool);
    if (p < 0) {
      issues.push(`${where}: ${b.pool} is not a third-party pool with spend`);
      return;
    }
    const def = input.defaults.blocks[b.type];
    const tri = resolveBlock(b, input.defaults, input.params, where, issues);
    const scalars: Record<string, number> = {};
    for (const k of SCALAR_KEYS[b.type]) {
      const v = def.scalars[k];
      if (v === undefined) throw new StrategyError([`strategy defaults for ${b.type} lack ${k}`]);
      scalars[k] = v;
    }
    const mode = (k: string): number => tri.get(k)!.mode;
    const startMonth = b.start ?? 1;
    if (startMonth < 1 || startMonth > input.defaults.settings.horizonMonths || !Number.isInteger(startMonth)) issues.push(`${where}: start ${startMonth} is outside the horizon`);
    let x = 0;
    let kept = 0;
    let share = 0;
    if (b.type === 'panel') {
      const keep = b.keep ?? [];
      if (keep.length === 0) issues.push(`${where}: keep names no vendor`);
      const idx = keep.map((name) => st.names.indexOf(name));
      keep.forEach((name, j) => {
        const v = idx[j]!;
        if (v < 0) issues.push(`${where}: ${name} has no spend in the cube`);
        else if (!st.preferred[v]) issues.push(`${where}: ${name} is not a preferred vendor`);
      });
      if (idx.some((v) => v < 0 || !st.preferred[v]) || keep.length === 0) return;
      const keepSet = new Set(idx);
      const exits = st.spend.flatMap((row, v) => (st.preferred[v] && st.named[v] && !keepSet.has(v) && row[p]! > SPEND_EPS ? [v] : []));
      x = exits.reduce((a, v) => a + st.spend[v]![p]!, 0);
      kept = [...keepSet].reduce((a, v) => a + st.spend[v]![p]!, 0);
      if (x > SPEND_EPS) {
        // Receivers in proportion to their spend in the pool; with none there, to their spend overall.
        const weight = (v: number): number => (kept > SPEND_EPS ? st.spend[v]![p]! : vendorTotals(st)[v]!);
        const sum = [...keepSet].reduce((a, v) => a + weight(v), 0);
        const w = [...keepSet].map((v) => (sum > SPEND_EPS ? weight(v) / sum : 1 / keepSet.size));
        for (const v of exits) st.spend[v]![p] = 0;
        [...keepSet].forEach((v, j) => (st.spend[v]![p] = st.spend[v]![p]! + x * w[j]!));
        takeSaving(st, p, annualSaving({ b, p, start: startMonth, x, kept, tri, scalars, share, active: true }, Object.fromEntries([...tri].map(([k, t]) => [k, t.mode]))));
      } else warnings.push(`${where}: no preferred vendor leaves the pool, so nothing moves`);
    } else if (b.type === 'tail_to_panel') {
      const out = consolidate({ vendors: toVendors(st), eligiblePools: [b.pool], params: input.params });
      for (const m of out.moves) {
        const from = st.names.indexOf(m.from);
        const to = st.names.indexOf(m.to);
        st.spend[from]![p] = st.spend[from]![p]! - m.spendMoved;
        st.spend[to]![p] = st.spend[to]![p]! + m.spendMoved;
      }
      x = out.moves.reduce((a, m) => a + m.spendMoved, 0);
      if (x > SPEND_EPS) takeSaving(st, p, x * mode('rate'));
      else warnings.push(`${where}: the consolidation moves nothing in this pool`);
    } else if (b.type === 'captive') {
      const max = def.share?.max ?? 1;
      share = b.share ?? def.share?.default ?? 0;
      if (!Number.isFinite(share) || share < 0 || share > max) issues.push(`${where}: share ${share} is outside [0, ${max}]`);
      x = share * poolSpend(st, p);
      for (const row of st.spend) row[p] = row[p]! * (1 - share);
      if (x <= SPEND_EPS) warnings.push(`${where}: a zero share moves nothing`);
    } else {
      x = poolSpend(st, p);
      if (x > SPEND_EPS) takeSaving(st, p, x * mode('rebid_discount_pct'));
      else warnings.push(`${where}: the pool has no spend`);
    }
    geometry.push({ b, p, start: startMonth, x, kept, tri, scalars, share, active: x > SPEND_EPS });
  });
  return { end: st, geometry };
}

// ---------------------------------------------------------------------------------------------- results

function aggregate(
  flows: Flows,
  horizon: number,
  discount: number | undefined,
): { net: number; npv: number; savings: number; transition: number; dual: number; years: number[]; cumulative: Float64Array } {
  const years = Array.from({ length: horizon / MONTHS_PER_YEAR }, () => 0);
  const cumulative = new Float64Array(horizon);
  let savings = 0;
  let transition = 0;
  let dual = 0;
  let run = 0;
  for (let m = 0; m < horizon; m++) {
    const net = flows.saving[m]! - flows.transition[m]! - flows.dual[m]!;
    years[Math.floor(m / MONTHS_PER_YEAR)]! += net;
    savings += flows.saving[m]!;
    transition += flows.transition[m]!;
    dual += flows.dual[m]!;
    run += net;
    cumulative[m] = run;
  }
  const npv = years.reduce((a, n, y) => a + (discount === undefined || discount === 0 ? n : n / (1 + discount) ** (y + 1)), 0);
  return { net: run, npv, savings, transition, dual, years, cumulative };
}

const emptyFlows = (h: number): Flows => ({ saving: new Float64Array(h), transition: new Float64Array(h), dual: new Float64Array(h) });

function concentration(before: State, after: State, cap: number | undefined): StrategyConcentration {
  const tb = grandTotal(before);
  const ta = grandTotal(after);
  const vb = vendorTotals(before);
  const va = vendorTotals(after);
  let top = -1;
  after.names.forEach((_, i) => {
    if (after.named[i] && (top < 0 || va[i]! > va[top]!)) top = i;
  });
  const breaches: { pool: string; vendor: string; share: number }[] = [];
  if (cap !== undefined)
    after.pools.forEach((pool, p) => {
      const total = poolSpend(after, p);
      if (total <= SPEND_EPS) return;
      after.names.forEach((vendor, i) => {
        const share = after.spend[i]![p]! / total;
        if (after.named[i] && share > cap + BOUND_TOLERANCE) breaches.push({ pool, vendor, share });
      });
    });
  return {
    thirdPartyBefore: tb,
    thirdPartyAfter: ta,
    hhiBefore: hhiOfTotals(vb, before.named, tb),
    hhiAfter: hhiOfTotals(va, after.named, ta),
    topVendor: top >= 0 && va[top]! > SPEND_EPS ? after.names[top]! : null,
    topShareAfter: top >= 0 && ta > 0 ? Math.min(1, va[top]! / ta) : 0,
    vendorsBefore: vb.filter((t, i) => before.named[i] && t > SPEND_EPS).length,
    vendorsAfter: va.filter((t, i) => after.named[i] && t > SPEND_EPS).length,
    capBreaches: breaches,
  };
}

const spread = (values: Float64Array, levels: readonly number[]): Percentiles => {
  const sorted = Float64Array.from(values).sort();
  const [lo, mid, hi] = levels.map((q) => percentile(sorted, q * PERCENT)) as [number, number, number];
  return { p10: lo, p50: mid, p90: hi };
};

/**
 * Compares 2 to 4 strategies (the caller bounds the count; the simulator takes any number) over the spend cube. Throws
 * `StrategyError` for an unknown pool, a `keep` vendor that is not preferred or has no spend in the cube, an empty
 * `keep`, a parameter or share out of range, or defaults that lack a parameter.
 */
export function compareStrategies(input: StrategyInput): StrategyComparisonResult {
  const { defaults } = input;
  const horizon = defaults.settings.horizonMonths;
  const draws = input.draws ?? defaults.settings.draws;
  const seed = input.seed ?? defaults.settings.seed;
  const levels = defaults.settings.percentiles;
  const tenant = new Map(input.params.map((r) => [r.key, r.value]));
  const discount = tenant.get(CONSOLIDATION_PARAMS.discountRate);
  const cap = tenant.get(CONSOLIDATION_PARAMS.concentrationCap);
  const start = buildState(input.vendors);

  const issues: string[] = [];
  const warnings = new Map<string, string[]>();
  const runs = input.strategies.map((s) => {
    const w: string[] = [];
    warnings.set(s.id, w);
    return pointRun(start, s, input, issues, w);
  });
  if (issues.length > 0) throw new StrategyError(issues);

  // Common random numbers: one uniform vector per (block type, pool, parameter), shared by every strategy.
  const streams = new Map<string, Float64Array>();
  const uniforms = (type: string, pool: string, param: string): Float64Array => {
    const name = `${type}|${pool}|${param}`;
    let u = streams.get(name);
    if (!u) streams.set(name, (u = new Stream(seed, name).uniforms(draws)));
    return u;
  };

  const results = input.strategies.map((spec, si): StrategyResult => {
    const { end, geometry } = runs[si]!;
    const pointFlows = emptyFlows(horizon);
    const blocks: StrategyBlockResult[] = [];
    let ktNumerator = 0;
    let ktDenominator = 0;
    for (const g of geometry) {
      const v = Object.fromEntries([...g.tri].map(([k, t]) => [k, t.mode]));
      const p = g.b.type === 'rebid' ? g.scalars['switch_prob']! : 1;
      const f = addFlows(g, { v, sw: p, switched: p >= LIKELY, ktFail: false }, pointFlows, horizon);
      const tail = start.names.reduce((a, _, i) => (start.named[i] && !start.preferred[i] ? a + start.spend[i]![g.p]! : a), 0);
      const poolBefore = poolSpend(start, g.p);
      const rate = g.b.type === 'rebid' ? v['rebid_discount_pct']! : (v['rate'] ?? 0);
      blocks.push({
        type: g.b.type,
        pool: g.b.pool,
        start: g.start,
        moved: g.x,
        annualSaving: f.saving,
        oneTime: f.oneTime,
        dualRunCost: f.dual,
        internalCostAdded: g.b.type === 'captive' ? g.x * v['captive_cost_ratio']! : 0,
        metrics: {
          movedShareOfTail: tail > SPEND_EPS ? Math.min(1, g.x / tail) : 0,
          rate,
          share: g.share,
          shareOfPool: poolBefore > SPEND_EPS ? Math.min(1, g.x / poolBefore) : 0,
        },
      });
      ktNumerator += g.x * g.scalars['kt_fail_prob']! * p;
      ktDenominator += g.x;
    }
    const point = aggregate(pointFlows, horizon, discount);

    const net = new Float64Array(draws);
    const npv = new Float64Array(draws);
    const sav = new Float64Array(draws);
    const trn = new Float64Array(draws);
    const dul = new Float64Array(draws);
    const yearly = point.years.map(() => new Float64Array(draws));
    const cumulative = new Float64Array(draws * horizon);
    let overruns = 0;
    for (let n = 0; n < draws; n++) {
      const flows = emptyFlows(horizon);
      let overran = false;
      for (const g of geometry) {
        const type = g.b.type;
        const v: Record<string, number> = {};
        for (const [k, t] of g.tri) {
          const x = triangleInverse(uniforms(type, g.b.pool, k)[n]!, t.lo, t.mode, t.hi);
          v[k] = t.integer ? Math.round(x) : x;
        }
        const switched = type === 'rebid' ? uniforms(type, g.b.pool, 'switch_prob')[n]! < g.scalars['switch_prob']! : true;
        const ktFail = switched && uniforms(type, g.b.pool, 'kt_fail_prob')[n]! < g.scalars['kt_fail_prob']!;
        if (ktFail && g.active && Math.round(v['overrun_months']!) > 0) overran = true;
        addFlows(g, { v, sw: switched ? 1 : 0, switched, ktFail }, flows, horizon);
      }
      const a = aggregate(flows, horizon, discount);
      net[n] = a.net;
      npv[n] = a.npv;
      sav[n] = a.savings;
      trn[n] = a.transition;
      dul[n] = a.dual;
      a.years.forEach((y, i) => (yearly[i]![n] = y));
      cumulative.set(a.cumulative, n * horizon);
      if (overran) overruns += 1;
    }
    const monthly = Array.from({ length: horizon }, (_, m) => {
      const col = new Float64Array(draws);
      for (let n = 0; n < draws; n++) col[n] = cumulative[n * horizon + m]!;
      col.sort();
      return percentile(col, levels[1]! * PERCENT);
    });
    return {
      id: spec.id,
      name: spec.name,
      point: { net: point.net, npv: point.npv, savings: point.savings, transition: point.transition, dualRun: point.dual },
      range: { net: spread(net, levels), npv: spread(npv, levels), savings: spread(sav, levels), transition: spread(trn, levels), dualRun: spread(dul, levels) },
      years: yearly.map((y, i) => ({ year: i + 1, net: spread(y, levels) })),
      monthlyNetP50: monthly,
      concentration: concentration(start, end, cap),
      ktRisk: ktDenominator > SPEND_EPS ? ktNumerator / ktDenominator : 0,
      pOverrun: draws > 0 ? overruns / draws : 0,
      blocks,
      warnings: warnings.get(spec.id) ?? [],
    };
  });

  const cumulative = results.flatMap((r) => r.monthlyNetP50);
  return {
    horizonMonths: horizon,
    draws,
    strategies: results,
    best: bestOf(results),
    extent: {
      net: { lo: Math.min(...results.map((r) => r.range.net.p10)), hi: Math.max(...results.map((r) => r.range.net.p90)) },
      cumulative: { lo: Math.min(0, ...cumulative), hi: Math.max(0, ...cumulative) },
    },
  };
}

/** The value a row ranks on: P50 for the ranges, the point value of concentration and risk. */
function rowValue(r: StrategyResult, row: StrategyRow): number {
  switch (row) {
    case 'net':
    case 'npv':
    case 'savings':
    case 'transition':
      return r.range[row].p50;
    case 'dualRun':
      return r.range.dualRun.p50;
    case 'ktRisk':
      return r.ktRisk;
    case 'hhi':
      return r.concentration.hhiAfter;
    case 'topVendor':
      return r.concentration.topShareAfter;
  }
}

/** Best strategy of each row (first on a tie); a row where all strategies tie has no best. */
function bestOf(results: readonly StrategyResult[]): Partial<Record<StrategyRow, string>> {
  const best: Partial<Record<StrategyRow, string>> = {};
  for (const row of STRATEGY_ROWS) {
    const values = results.map((r) => rowValue(r, row));
    if (values.length < MIN_STRATEGIES || values.every((v) => Math.abs(v - values[0]!) <= SPEND_EPS)) continue;
    const target = HIGHER_IS_BETTER.has(row) ? Math.max(...values) : Math.min(...values);
    best[row] = results[values.findIndex((v) => v === target)]!.id;
  }
  return best;
}
