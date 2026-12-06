/**
 * A small dense linear-program solver for the quant solvers (QNT-02): two-phase tableau simplex with
 * Bland's rule (smallest-index entering column, smallest-index leaving basic variable on ratio ties), so it
 * never cycles and the same program always gives the same vertex. Meant for programs of a few hundred rows
 * and columns (the CVaR frontier's cutting-plane masters); no dependency. Pure.
 *
 *   maximise  c·x   subject to   a_i·x ≤ b_i (every row),   lower ≤ x ≤ upper
 *
 * Bounds default to [0, ∞); a lower bound may be −∞ (a free or upper-bounded variable).
 */

export interface LpRow {
  readonly a: readonly number[];
  readonly b: number;
}

export interface LinearProgram {
  /** Maximise `objective · x`. */
  readonly objective: readonly number[];
  readonly rows: readonly LpRow[];
  /** Per variable; default 0. May be −Infinity. */
  readonly lower?: readonly number[];
  /** Per variable; default +Infinity. */
  readonly upper?: readonly number[];
}

export type LpResult =
  | { readonly status: 'optimal'; readonly x: Float64Array; readonly value: number }
  | { readonly status: 'infeasible' | 'unbounded' | 'limit' };

/** Pivot and reduced-cost tolerance. */
const EPS = 1e-9;
/** Phase 1 ends infeasible when the artificial sum stays above this, relative to the right-hand sides. */
const FEAS_TOL = 1e-7;
/** Pivots per phase before the solver gives up (`limit`); Bland's rule terminates long before on its sizes. */
const MAX_PIVOTS = 100_000;
/** Relative width of a ratio tie (Bland: the smallest basic index wins among ties). */
const TIE = 1e-12;

/** How an original variable is written in the nonnegative columns: `offset + Σ sign · y[col]`. */
interface VarMap {
  readonly offset: number;
  readonly cols: readonly { readonly col: number; readonly sign: 1 | -1 }[];
}

interface Tableau {
  readonly m: number;
  readonly width: number;
  /** m rows × (width + 1), right-hand side last. */
  readonly t: Float64Array;
  readonly basis: Int32Array;
}

const at = (tab: Tableau, i: number, j: number): number => tab.t[i * (tab.width + 1) + j]!;

function pivot(tab: Tableau, r: number, e: number, d: Float64Array): void {
  const w = tab.width + 1;
  const { t } = tab;
  const p = t[r * w + e]!;
  for (let j = 0; j < w; j++) t[r * w + j] = t[r * w + j]! / p;
  for (let i = 0; i < tab.m; i++) {
    if (i === r) continue;
    const f = t[i * w + e]!;
    if (f === 0) continue;
    for (let j = 0; j < w; j++) t[i * w + j] = t[i * w + j]! - f * t[r * w + j]!;
  }
  const f = d[e]!;
  if (f !== 0) for (let j = 0; j < tab.width; j++) d[j] = d[j]! - f * t[r * w + j]!;
  tab.basis[r] = e;
}

/** The two phases of the simplex: finding a feasible vertex, then lowering the cost. */
export type LpPhase = 'feasible' | 'optimal';

/** Options of {@link solveLp}: a progress hook only; the result never depends on it. */
export interface LpOptions {
  /** Called every {@link PIVOT_REPORT} pivots with the phase and the pivots done in it. */
  readonly onPivot?: (phase: LpPhase, pivots: number) => void;
}

/** Pivots between two `onPivot` calls. */
export const PIVOT_REPORT = 50;
/** Most pivots a phase may take before the solver reports `limit` (exported for progress estimates). */
export const LP_MAX_PIVOTS = MAX_PIVOTS;

/** Maximises `cost · column values` from the tableau's basis over the `allowed` columns. */
function run(tab: Tableau, cost: Float64Array, allowed: Uint8Array, phase: LpPhase, onPivot?: LpOptions['onPivot']): 'optimal' | 'unbounded' | 'limit' {
  const { m, width } = tab;
  const d = Float64Array.from(cost);
  for (let i = 0; i < m; i++) {
    const cb = cost[tab.basis[i]!]!;
    if (cb === 0) continue;
    for (let j = 0; j < width; j++) d[j] = d[j]! - cb * at(tab, i, j);
  }
  for (let n = 0; n < MAX_PIVOTS; n++) {
    let e = -1;
    for (let j = 0; j < width; j++) {
      if (allowed[j] === 1 && d[j]! > EPS) {
        e = j;
        break;
      }
    }
    if (e < 0) return 'optimal';
    let r = -1;
    let best = Infinity;
    for (let i = 0; i < m; i++) {
      const a = at(tab, i, e);
      if (a <= EPS) continue;
      const ratio = at(tab, i, width) / a;
      if (r < 0 || ratio < best - TIE * (1 + Math.abs(best))) {
        r = i;
        best = ratio;
      } else if (Math.abs(ratio - best) <= TIE * (1 + Math.abs(best)) && tab.basis[i]! < tab.basis[r]!) {
        r = i;
      }
    }
    if (r < 0) return 'unbounded';
    pivot(tab, r, e, d);
    if (onPivot !== undefined && (n + 1) % PIVOT_REPORT === 0) onPivot(phase, n + 1);
  }
  return 'limit';
}

/** Solves `lp` (see the module comment). */
export function solveLp(lp: LinearProgram, options: LpOptions = {}): LpResult {
  const n = lp.objective.length;
  const lower = (j: number) => lp.lower?.[j] ?? 0;
  const upper = (j: number) => lp.upper?.[j] ?? Infinity;

  // Columns y ≥ 0 for the original variables.
  const maps: VarMap[] = [];
  const bounds: { col: number; width: number }[] = [];
  let ny = 0;
  for (let j = 0; j < n; j++) {
    const lo = lower(j);
    const hi = upper(j);
    if (lo > hi) return { status: 'infeasible' };
    if (Number.isFinite(lo)) {
      maps.push({ offset: lo, cols: [{ col: ny, sign: 1 }] });
      if (Number.isFinite(hi)) bounds.push({ col: ny, width: hi - lo });
      ny += 1;
    } else if (Number.isFinite(hi)) {
      maps.push({ offset: hi, cols: [{ col: ny, sign: -1 }] });
      ny += 1;
    } else {
      // A free variable: y⁺ − y⁻, two columns.
      maps.push({ offset: 0, cols: [{ col: ny, sign: 1 }, { col: ny + 1, sign: -1 }] });
      ny += 1 + 1;
    }
  }

  // Rows A y ≤ r: the program's rows, then the finite upper bounds.
  const rowsA: Float64Array[] = [];
  const rhs: number[] = [];
  for (const row of lp.rows) {
    const a = new Float64Array(ny);
    let r = row.b;
    for (let j = 0; j < n; j++) {
      const c = row.a[j] ?? 0;
      if (c === 0) continue;
      const v = maps[j]!;
      r -= c * v.offset;
      for (const { col, sign } of v.cols) a[col] = a[col]! + c * sign;
    }
    rowsA.push(a);
    rhs.push(r);
  }
  for (const { col, width } of bounds) {
    const a = new Float64Array(ny);
    a[col] = 1;
    rowsA.push(a);
    rhs.push(width);
  }

  const m = rowsA.length;
  const artRows: number[] = [];
  for (let i = 0; i < m; i++) if (rhs[i]! < 0) artRows.push(i);
  const width = ny + m + artRows.length;
  const tab: Tableau = { m, width, t: new Float64Array(m * (width + 1)), basis: new Int32Array(m) };
  const w = width + 1;
  let scale = 1;
  artRows.forEach((i, k) => {
    tab.t[i * w + ny + m + k] = 1;
  });
  for (let i = 0; i < m; i++) {
    const neg = rhs[i]! < 0;
    const s = neg ? -1 : 1;
    for (let j = 0; j < ny; j++) tab.t[i * w + j] = s * rowsA[i]![j]!;
    tab.t[i * w + ny + i] = neg ? -1 : 1;
    tab.t[i * w + width] = s * rhs[i]!;
    scale = Math.max(scale, Math.abs(rhs[i]!));
    tab.basis[i] = neg ? ny + m + artRows.indexOf(i) : ny + i;
  }

  const allowed = new Uint8Array(width).fill(1);
  if (artRows.length > 0) {
    const cost1 = new Float64Array(width);
    for (let k = 0; k < artRows.length; k++) cost1[ny + m + k] = -1;
    const s1 = run(tab, cost1, allowed, 'feasible', options.onPivot);
    if (s1 === 'limit') return { status: 'limit' };
    let infeas = 0;
    for (let i = 0; i < m; i++) if (tab.basis[i]! >= ny + m) infeas += at(tab, i, width);
    if (infeas > FEAS_TOL * scale) return { status: 'infeasible' };
    // Drive the artificials out of the basis; a row with nothing else is redundant and keeps its artificial at 0.
    const none = new Float64Array(width);
    for (let i = 0; i < m; i++) {
      if (tab.basis[i]! < ny + m) continue;
      for (let j = 0; j < ny + m; j++) {
        if (Math.abs(at(tab, i, j)) > EPS) {
          pivot(tab, i, j, none);
          break;
        }
      }
    }
    for (let k = 0; k < artRows.length; k++) allowed[ny + m + k] = 0;
  }

  const cost = new Float64Array(width);
  for (let j = 0; j < n; j++) {
    const c = lp.objective[j]!;
    for (const { col, sign } of maps[j]!.cols) cost[col] = cost[col]! + c * sign;
  }
  const s2 = run(tab, cost, allowed, 'optimal', options.onPivot);
  if (s2 !== 'optimal') return { status: s2 };

  const y = new Float64Array(width);
  for (let i = 0; i < m; i++) y[tab.basis[i]!] = at(tab, i, width);
  const x = new Float64Array(n);
  let value = 0;
  for (let j = 0; j < n; j++) {
    const v = maps[j]!;
    let xj = v.offset;
    for (const { col, sign } of v.cols) xj += sign * y[col]!;
    // Clean round-off past a finite bound.
    x[j] = Math.min(upper(j), Math.max(lower(j), xj));
    value += lp.objective[j]! * x[j]!;
  }
  return { status: 'optimal', x, value };
}
