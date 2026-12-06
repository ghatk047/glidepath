/* eslint-disable no-magic-numbers -- progress shares and method constants of RMO-11, documented one by one in the header */
/**
 * RMO-11: the uncertainty set of the worst-case plan. Pure.
 *
 * A family is one kind of thing that can go against us (`robust-sets.json`: rates, adoption, delays, cost growth,
 * one-time cost), a lo and a hi value of a common shock to every cell of its target variables. A point of the set
 * has each family at lo, at its centre (no shock: scale 1, add 0) or at hi, with at most `atOnce` (Γ) families off
 * centre: "at most Γ things go wrong at once" (a Bertsimas–Sim style budget). The points are the lanes the worst-case
 * plan is solved on; shocks compose onto a cell in family order, are rounded for an integer input and kept in the
 * registry range, as `confidence.ts` does.
 */
import type { CellKey } from '@glidepath/engine';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { splitCell } from '../problems/monte-carlo/draw';
import type { RobustFamily, RobustSetParams } from '../types';
import data from './robust-sets.json';

/** Families a run may use (method cap). */
export const MAX_FAMILIES = 6;
/** Most families off centre at once (method cap). */
export const MAX_AT_ONCE = 3;
const PERCENT = 100;

export const ROBUST_SET_DEFAULTS = data.defaults as { readonly atOnce: number; readonly giveShare: number };
type FamilyDef = Omit<RobustFamily, 'text' | 'reach'>;
export const ROBUST_FAMILIES = data.families as readonly FamilyDef[];

/** How far a family's adverse side is from its centre. */
export const reachOf = (f: Pick<RobustFamily, 'effect' | 'lo' | 'hi' | 'symmetric'>): number => round(f.symmetric ? Math.max(f.hi - centreOf(f), centreOf(f) - f.lo) : f.hi - centreOf(f), 6);

const round = (x: number, places = 4): number => Math.round(x * 10 ** places) / 10 ** places;
const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `robust_plan: ${message}`);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** The no-shock value of a family. */
export const centreOf = (f: Pick<RobustFamily, 'effect'>): number => (f.effect === 'scale' ? 1 : 0);

const magnitude = (x: number): string => String(round(x, 2));

/** The reach of a family as the chip shows it: `±15%`, `+3 mo`, `+2 pts`, `+25%` (a one-sided family shows its adverse side). */
export function reachText(f: Pick<RobustFamily, 'effect' | 'unit' | 'lo' | 'hi' | 'symmetric'>): string {
  const c = centreOf(f);
  const up = f.hi - c;
  const down = c - f.lo;
  const amount = (x: number): string => (f.unit === '%' ? `${magnitude(x * PERCENT)}%` : f.unit === 'pts' ? `${magnitude(x * PERCENT)} pts` : `${magnitude(x)} mo`);
  if (f.symmetric) return `±${amount(Math.max(up, down))}`;
  if (up > 0) return `+${amount(up)}`;
  return `-${amount(down)}`;
}

/** A family of the registry as a regular expression over variable ids when its target holds a `*` segment. */
function matcher(target: string): (id: string) => boolean {
  if (!target.includes('*')) return (id) => id === target;
  const source = target.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`^${source.join('[^.]+')}$`);
  return (id) => re.test(id);
}

/** A resolved family and the cells it moves. */
export interface ResolvedFamily extends RobustFamily {
  readonly cells: readonly CellKey[];
}

/** The cells of `model` a family's targets name. */
function cellsOf(model: SolverModel, f: Pick<RobustFamily, 'targets'>): CellKey[] {
  const tests = f.targets.map(matcher);
  const out: CellKey[] = [];
  for (const key of model.base.values.keys()) if (tests.some((t) => t(splitCell(key).id))) out.push(key);
  return out;
}

/** Checks one edit of a family against its bounds and the centre. */
function checkedEdit(f: FamilyDef, lo: number, hi: number): void {
  const c = centreOf(f);
  if (!finite(lo) || !finite(hi) || !(lo <= c && c <= hi)) throw bad(`${f.id} needs lo ≤ ${c} ≤ hi`);
  const { lo: bLo, hi: bHi } = f.bounds;
  const within = (x: number): boolean => x >= bLo - 1e-9 && x <= bHi + 1e-9;
  if (!within(hi - c) || !within(c - lo)) throw bad(`${f.id} reach is outside ${bLo}..${bHi}`);
}

/**
 * The families as this tenant's model has them, with a run's edits applied: ids and bounds checked, a family none of
 * whose target variables the model has dropped, at most MAX_FAMILIES kept. A symmetric family keeps its lo and hi
 * equally far from the centre.
 */
export function resolveFamilies(model: SolverModel, set?: RobustSetParams, defaults: readonly FamilyDef[] = ROBUST_FAMILIES): ResolvedFamily[] {
  for (const id of Object.keys(set?.families ?? {})) if (!defaults.some((d) => d.id === id)) throw bad(`unknown family ${id}`);
  const out: ResolvedFamily[] = [];
  for (const d of defaults) {
    const cells = cellsOf(model, d);
    if (cells.length === 0) continue;
    const e = set?.families?.[d.id];
    let lo = e?.lo ?? d.lo;
    let hi = e?.hi ?? d.hi;
    if (e !== undefined) {
      const c = centreOf(d);
      if (e.reach !== undefined) {
        if (!finite(e.reach) || e.reach < 0) throw bad(`${d.id} reach must be zero or more`);
        hi = round(c + e.reach, 6);
        if (d.symmetric) lo = round(c - e.reach, 6);
        else lo = Math.min(lo, c);
      } else if (d.symmetric && (e.lo === undefined) !== (e.hi === undefined)) {
        if (e.hi !== undefined) lo = c - (e.hi - c);
        else hi = c + (c - lo);
      }
      checkedEdit(d, lo, hi);
    }
    const f = { ...d, lo, hi };
    out.push({ ...f, reach: reachOf(f), text: reachText(f), cells });
  }
  if (out.length === 0) throw new SolverError('BAD_MODEL', "robust_plan: the model has none of the worst-case families' variables");
  return out.slice(0, MAX_FAMILIES);
}

/** A point of the set: the shock value of every family (its centre when it is not off centre). */
export type Point = readonly number[];

/** Γ checked to 1..MAX_AT_ONCE. */
export function atOnceOf(set?: RobustSetParams): number {
  const g = set?.atOnce ?? ROBUST_SET_DEFAULTS.atOnce;
  if (!Number.isSafeInteger(g) || g < 1 || g > MAX_AT_ONCE) throw bad(`at once ${String(g)} is not an integer in 1..${MAX_AT_ONCE}`);
  return g;
}

/**
 * Every combination where each family is at lo, centre or hi with at most `atOnce` off centre. An extreme equal to the
 * centre is not a separate point. Order: the centre, then single families in family order (lo before hi), then pairs,
 * and so on, so results are deterministic.
 */
export function setPoints(families: readonly Pick<RobustFamily, 'effect' | 'lo' | 'hi'>[], atOnce: number): Point[] {
  const centre = families.map(centreOf);
  const levels = families.map((f, i) => [f.lo, f.hi].filter((v) => v !== centre[i]));
  const points: Point[] = [centre];
  const subsets = (from: number, size: number): number[][] =>
    size === 0 ? [[]] : families.flatMap((_, i) => (i < from ? [] : subsets(i + 1, size - 1).map((rest) => [i, ...rest])));
  for (let size = 1; size <= Math.min(atOnce, families.length); size++) {
    for (const subset of subsets(0, size)) {
      let combos: number[][] = [[]];
      for (const i of subset) combos = combos.flatMap((c) => levels[i]!.map((v) => [...c, v]));
      for (const combo of combos) {
        const p = [...centre];
        subset.forEach((i, j) => (p[i] = combo[j]!));
        points.push(p);
      }
    }
  }
  return points;
}

/** The lanes of `points`: every shocked cell's value in each (see the header). Cells no family moves stay at their start. */
export function laneCells(model: SolverModel, families: readonly ResolvedFamily[], points: readonly Point[]): Map<CellKey, Float64Array> {
  const vars = new Map(model.bundle.variables.map((v) => [v.id, v]));
  const steps = new Map<CellKey, { family: number }[]>();
  families.forEach((f, i) => {
    for (const cell of f.cells) steps.set(cell, [...(steps.get(cell) ?? []), { family: i }]);
  });
  const cells = new Map<CellKey, Float64Array>();
  for (const [cell, list] of [...steps].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const v = vars.get(splitCell(cell).id);
    const start = model.base.get(cell);
    const lane = new Float64Array(points.length);
    points.forEach((p, m) => {
      let x = start;
      for (const s of list) x = families[s.family]!.effect === 'scale' ? x * p[s.family]! : x + p[s.family]!;
      if (v?.type === 'int') x = Math.round(x);
      if (v?.min != null && x < v.min) x = v.min;
      if (v?.max != null && x > v.max) x = v.max;
      lane[m] = x;
    });
    cells.set(cell, lane);
  }
  return cells;
}

/** Number of families off centre at `p`. */
export const offCentre = (families: readonly Pick<RobustFamily, 'effect'>[], p: Point): number => p.filter((v, i) => v !== centreOf(families[i]!)).length;
