// LIX-01: lever interaction effects — a pure view over the scenario's evaluation, the lever and pool members, the
// tenant's `lever_overlap` dials and the engine's own interaction per pair. Nothing in the engine or the spec moves
// (no golden value changes): the dials are data (defaults.json, the tenant's `lever_overlap` members).
//
// Basis: CY27 in-year (`lev.iy`, the basis of `res.net`).
//
// Saving of lever X on pool p, in-year:  s_X(p) = max(0, lev.eff[X, p]) × (lev.iy[X] / lev.rr[X])   (0 when rr = 0)
// (`lev.eff` is the run-rate saving by pool; a pool a lever only adds cost to is not a saving. The factor scales it to
// the year, as `lev.iy = lev.rr × ramp × realize`.)
//
// For a pair (A, B) and a factor f in 0..1 (the share of the smaller saving on a shared pool the other already captures):
//   base(A,B)       = Σ_p min(s_A(p), s_B(p))                 over the pools where both save
//   adjustment(A,B) = Σ_p f × min(s_A(p), s_B(p))             before the caps
// Caps, so the adjustment never exceeds what is there to overlap: the deduction on a pool is charged to the lever with the
// smaller saving there (the first on a tie) and never exceeds what that lever still has on the pool after the larger
// deductions of earlier pairs (pairs go in order of size, largest first: inclusion–exclusion at pair order, no
// triple terms), and a pair's total never exceeds min(lev.iy[A], lev.iy[B]). Then
//   adjusted net = res.net − Σ_pairs adjustment            (one-time cost to achieve is left as the engine has it).
//
// The engine already removes some overlap itself (sequential pools: L03/L04 shrink the pool L06 works on, L06 the one L07
// works on, ...). It is measured per pair by switching levers off in the engine, the others as in the scenario:
//   interaction(A,B) = net(both) − net(A only) − net(B only) + net(neither)       (≤ 0 when the model removes overlap)
// and shown as `engine = −interaction`: what is "already in the model". The dial is an ADDITIONAL overlap on top: `base`
// is taken from the engine's own pool savings, which already reflect that sequencing, so nothing is taken out twice.
import type { CompiledModel, Evaluation } from '@glidepath/engine';
import type { JsonObject, JsonValue, StructuralChange } from '../changeset';
import type { Member, TenantMembers } from '@glidepath/spec';
import { LEVER_OVERLAP_DIM } from '../validation';
import { LEVER_DIM, LEVER_FAMILY_ATTRIBUTE, leverGroupOf } from '../views/levers';
import { attrOf, inDisplayOrder, labelOf, membersOf, valueOf } from '../views/read';
import type { ViewEvaluation } from '../views/types';
import defaults from './defaults.json';
import type { InteractionPair, LeverInteractionsView } from './types';

/** The engine cells the view reads, verbatim from formula_graph.json. */
export const INTERACTION_CELLS = {
  inYear: 'lev.iy',
  runRate: 'lev.rr',
  byPool: 'lev.eff',
  on: 'lev.on',
  net: 'res.net',
} as const;

/** The pool dimension id. */
export const POOL_DIM = 'pool';

/** How many pairs `top` lists. */
export const TOP_OVERLAPS = 5;

const EPS = 1e-9;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

interface PairEntry {
  readonly a: string;
  readonly b: string;
  readonly factor: number;
}
interface DefaultsFile {
  readonly sharedPool: number;
  readonly noOverlapTags: readonly string[];
  readonly familyPairs: readonly PairEntry[];
  readonly leverPairs: readonly PairEntry[];
}
const DEFAULTS: DefaultsFile = defaults;

/** The member key of a pair: the two lever ids sorted and comma-joined (`L03,L06`). */
export function pairKey(a: string, b: string): string {
  return a <= b ? `${a},${b}` : `${b},${a}`;
}

const isPair = (e: PairEntry, x: string, y: string): boolean => (e.a === x && e.b === y) || (e.a === y && e.b === x);

/**
 * The default factor of a pair of levers that share a cost pool: `sharedPool`, then the entry of their two families
 * (`category`, verbatim), then of their two ids; 0 when either family's tag is in `noOverlapTags`.
 */
export function leverOverlapDefault(a: Member, b: Member): number {
  const fa = attrOf(a, LEVER_FAMILY_ATTRIBUTE);
  const fb = attrOf(b, LEVER_FAMILY_ATTRIBUTE);
  const tagOf = (f: string | undefined): string | undefined => (f === undefined ? undefined : leverGroupOf(f).tag);
  const avoid = [tagOf(fa), tagOf(fb)].some((t) => t !== undefined && DEFAULTS.noOverlapTags.includes(t));
  if (avoid) return 0;
  let factor = DEFAULTS.sharedPool;
  if (fa !== undefined && fb !== undefined) {
    const f = DEFAULTS.familyPairs.find((e) => isPair(e, fa, fb));
    if (f) factor = f.factor;
  }
  const l = DEFAULTS.leverPairs.find((e) => isPair(e, a.id, b.id));
  return clamp01(l ? l.factor : factor);
}

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);

/** The factor a `lever_overlap` member (`{ id, label, factor }`) or a stored row's attrs holds: a finite 0..1, else undefined. */
export function leverOverlapOf(source: Readonly<Record<string, unknown>> | JsonValue | undefined): number | undefined {
  if (source === null || source === undefined || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const v = (source as Readonly<Record<string, unknown>>)['factor'];
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : undefined;
}

// ---------------------------------------------------------------------------------- the change

export interface LeverOverlapChangeInput {
  readonly a: string;
  readonly b: string;
  /** The stored member row (`ChangesetTx.loadMemberRows` content), null when the tenant has no dial for the pair. */
  readonly current: JsonObject | null;
  /** The factor to set (0..1), or null to reset the pair to its default. */
  readonly factor: number | null;
}

/**
 * The structural change that sets or resets the tenant's dial for a pair on `lever_overlap`: `insert` for the first,
 * `set` after, `delete` on a reset. null when nothing changes. The stored row is the change's `old_value`, so a
 * concurrent edit is caught as stale.
 */
export function leverOverlapChange(input: LeverOverlapChangeInput): StructuralChange | null {
  const { a, b, current, factor } = input;
  const key = pairKey(a, b);
  const stored = leverOverlapOf(current === null || !isObject(current.attrs) ? undefined : current.attrs);
  if (factor === null) {
    if (current === null) return null;
    return { target: 'structural', key: LEVER_OVERLAP_DIM, member_key: key, op: 'delete', old_value: current, new_value: null, note: 'Lever overlap reset' };
  }
  if (stored === factor) return null;
  const sort = current !== null && typeof current.sort === 'number' ? current.sort : 0;
  return {
    target: 'structural',
    key: LEVER_OVERLAP_DIM,
    member_key: key,
    op: current === null ? 'insert' : 'set',
    old_value: current,
    new_value: { label: key.replace(',', ' × '), attrs: { factor }, sort, active: true },
    note: 'Lever overlap',
  };
}

// ---------------------------------------------------------------------------------- the engine's own interaction

/** Nets of `res.net` with the levers of each set switched off (the others as in the scenario); one number per set. */
export type NetsFn = (off: readonly (readonly string[])[]) => readonly number[];

/**
 * `NetsFn` over the engine: one batch, a lane per set, with `lev.on[lever]` of the set's levers at 0 and every other
 * input and pin as in `base`. A lane that fails reads NaN (the view then reports no interaction for the pair).
 */
export function engineNets(model: Pick<CompiledModel, 'evaluateBatch'>, base: Evaluation, levers: readonly string[]): NetsFn {
  return (off) => {
    const size = off.length;
    if (size === 0) return [];
    const vectors = new Map<string, Float64Array>();
    for (const l of levers) {
      const cell = `${INTERACTION_CELLS.on}[${l}]`;
      const v = new Float64Array(size).fill(base.has(cell) ? base.get(cell) : 0);
      off.forEach((set, i) => {
        if (set.includes(l)) v[i] = 0;
      });
      vectors.set(cell, v);
    }
    const out = model.evaluateBatch(base, { size, values: vectors });
    const lanes = out.values.get(INTERACTION_CELLS.net);
    const net = base.get(INTERACTION_CELLS.net);
    return Array.from({ length: size }, (_, i) => (out.failed[i] ? Number.NaN : lanes ? lanes[i]! : net));
  };
}

/** Engine interaction of every pair of `levers`: `−(net(both) − net(A only) − net(B only) + net(neither))`. */
export function engineInteractions(net: number, nets: NetsFn, levers: readonly string[]): Map<string, number> {
  const pairs: [string, string][] = [];
  for (let i = 0; i < levers.length; i++) for (let j = i + 1; j < levers.length; j++) pairs.push([levers[i]!, levers[j]!]);
  const singles = nets(levers.map((l) => [l]));
  const doubles = nets(pairs.map(([a, b]) => [a, b]));
  const offOf = new Map(levers.map((l, i) => [l, singles[i]!]));
  const out = new Map<string, number>();
  pairs.forEach(([a, b], i) => {
    // net(A only) = net with B off, net(B only) = net with A off, net(neither) = both off
    const interaction = net - offOf.get(b)! - offOf.get(a)! + doubles[i]!;
    out.set(pairKey(a, b), Number.isFinite(interaction) && Math.abs(interaction) > EPS ? -interaction : 0);
  });
  return out;
}

// ---------------------------------------------------------------------------------- the view

export interface LeverInteractionsArgs {
  readonly scenarioId: string;
  /** The scenario's evaluation (lev.iy, lev.rr, lev.eff by lever and pool; res.net). */
  readonly ev: ViewEvaluation;
  /** The tenant's members: `lever` (rows, labels, `order`, `category`) and `pool`. */
  readonly members: TenantMembers;
  /** The tenant's `lever_overlap` members (`{ id: 'A,B', factor }`); `[]` when it has none. */
  readonly overrides: readonly Member[];
  /** The engine's `res.net` with sets of levers off, see `engineNets`. */
  readonly nets: NetsFn;
}

interface Candidate {
  readonly a: Member;
  readonly b: Member;
  readonly pools: string[];
  readonly mins: number[];
  readonly base: number;
}

/**
 * s_X(p): the in-year saving of each lever on each pool (positive parts only), `pools` order. Shared by the overlap view
 * and the renewal plan (CRT-01).
 */
function leverSavingsByPool(
  ev: ViewEvaluation,
  levers: readonly Member[],
  pools: readonly string[],
  iyOf: ReadonlyMap<string, number>,
): Map<string, number[]> {
  const saving = new Map<string, number[]>();
  for (const l of levers) {
    const rr = valueOf(ev, INTERACTION_CELLS.runRate, l.id);
    const scale = Math.abs(rr) > EPS ? iyOf.get(l.id)! / rr : 0;
    saving.set(l.id, pools.map((p) => Math.max(0, valueOf(ev, INTERACTION_CELLS.byPool, `${l.id},${p}`)) * scale));
  }
  return saving;
}

/** The in-year saving of every lever that saves something, by pool: `lever id -> pool id -> $M` (CY27 in-year, as LIX-01). */
export function leverPoolSavings(ev: ViewEvaluation, members: TenantMembers): Map<string, Map<string, number>> {
  const pools = inDisplayOrder(membersOf(members, POOL_DIM)).map((p) => p.id);
  const all = inDisplayOrder(membersOf(members, LEVER_DIM));
  const iyOf = new Map(all.map((l) => [l.id, valueOf(ev, INTERACTION_CELLS.inYear, l.id)]));
  const levers = all.filter((l) => Math.abs(iyOf.get(l.id)!) > EPS);
  const saving = leverSavingsByPool(ev, levers, pools, iyOf);
  return new Map([...saving].map(([id, byPool]) => [id, new Map(pools.map((p, k) => [p, byPool[k]!]))]));
}

/** The overlap view of a scenario: the pairs, the adjustment per pair, the adjusted net and the top five overlaps. */
export function leverInteractions(args: LeverInteractionsArgs): LeverInteractionsView {
  const { ev, members, overrides } = args;
  const pools = inDisplayOrder(membersOf(members, POOL_DIM)).map((p) => p.id);
  const all = inDisplayOrder(membersOf(members, LEVER_DIM));
  const iyOf = new Map(all.map((l) => [l.id, valueOf(ev, INTERACTION_CELLS.inYear, l.id)]));
  const levers = all.filter((l) => Math.abs(iyOf.get(l.id)!) > EPS);
  const net = valueOf(ev, INTERACTION_CELLS.net);

  const saving = leverSavingsByPool(ev, levers, pools, iyOf);

  const dials = new Map<string, number>();
  for (const m of overrides) {
    const f = leverOverlapOf(m);
    if (f !== undefined) dials.set(m.id, f);
  }
  const engine = engineInteractions(net, args.nets, levers.map((l) => l.id));

  const candidates: Candidate[] = [];
  for (let i = 0; i < levers.length; i++) {
    for (let j = i + 1; j < levers.length; j++) {
      const a = levers[i]!;
      const b = levers[j]!;
      const sa = saving.get(a.id)!;
      const sb = saving.get(b.id)!;
      const shared: string[] = [];
      const mins: number[] = [];
      pools.forEach((p, k) => {
        const m = Math.min(sa[k]!, sb[k]!);
        if (m > EPS) {
          shared.push(p);
          mins.push(m);
        }
      });
      candidates.push({ a, b, pools: shared, mins, base: mins.reduce((s, x) => s + x, 0) });
    }
  }

  const resolved = candidates.map((c) => {
    const key = pairKey(c.a.id, c.b.id);
    const defaultFactor = c.pools.length > 0 ? leverOverlapDefault(c.a, c.b) : 0;
    const own = dials.get(key);
    return { c, key, defaultFactor, factor: own ?? defaultFactor, overridden: own !== undefined, engine: engine.get(key) ?? 0 };
  });

  // charge the deductions largest first against what each lever still has on each pool
  const budget = new Map<string, number[]>(levers.map((l) => [l.id, [...saving.get(l.id)!]]));
  const adjustment = new Map<string, number>();
  const bySize = [...resolved].sort((x, y) => y.factor * y.c.base - x.factor * x.c.base);
  for (const r of bySize) {
    const { c } = r;
    const sa = saving.get(c.a.id)!;
    const sb = saving.get(c.b.id)!;
    let total = 0;
    c.pools.forEach((p, n) => {
      const k = pools.indexOf(p);
      const charged = sa[k]! <= sb[k]! ? c.a.id : c.b.id;
      const left = budget.get(charged)!;
      const cut = Math.min(r.factor * c.mins[n]!, left[k]!);
      left[k] = left[k]! - cut;
      total += cut;
    });
    adjustment.set(r.key, Math.min(total, Math.max(0, Math.min(iyOf.get(c.a.id)!, iyOf.get(c.b.id)!))));
  }

  const pairs: InteractionPair[] = resolved
    .filter((r) => r.c.base > EPS || Math.abs(r.engine) > EPS || r.overridden)
    .map((r) => ({
      a: r.c.a.id,
      b: r.c.b.id,
      pools: r.c.pools,
      base: r.c.base,
      engine: r.engine,
      defaultFactor: r.defaultFactor,
      factor: r.factor,
      overridden: r.overridden,
      adjustment: adjustment.get(r.key) ?? 0,
    }));
  const total = [...adjustment.values()].reduce((s, x) => s + x, 0);
  const top = pairs
    .filter((p) => p.adjustment > EPS)
    .sort((x, y) => y.adjustment - x.adjustment)
    .slice(0, TOP_OVERLAPS)
    .map((p) => ({ a: p.a, b: p.b, adjustment: p.adjustment }));
  return {
    scenarioId: args.scenarioId,
    net,
    adjustment: total,
    adjustedNet: net - total,
    levers: levers.map((l) => ({ lever: l.id, label: labelOf(l) })),
    pairs,
    top,
  };
}
