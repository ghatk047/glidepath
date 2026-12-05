/**
 * QNT-02 linear core: tail risk of equally likely scenarios and the CVaR-constrained subproblems the
 * frontier solves on a linear scenario model. Pure, on plain arrays (no engine).
 *
 * Measures (one estimator everywhere, Rockafellar–Uryasev): for losses L_1..L_S and level α,
 * VaR_α = the ⌈αS⌉-th smallest loss and CVaR_α = VaR_α + Σ_s max(0, L_s − VaR_α) / ((1 − α) S), which is
 * min_t F(t) of the RU function F(t) = t + Σ_s max(0, L_s − t) / ((1 − α) S); it equals the weighted tail
 * mean Σ_s w_s L_s with w_s = 1 / ((1 − α) S) on the losses above VaR and the remaining weight on those at it
 * (`tailWeights`), so a fractional (1 − α) S is handled exactly.
 *
 * Model: n decision variables x around a centre c, S scenarios; loss_s(x) = l0_s + g_s · (x − c) and
 * gain(x) = e0 + e · (x − c) (the mean of the scenarios' output). CVaR of linear losses is convex and
 * polyhedral in x, and Σ_s w_s(x̂) loss_s(x) with the tail weights of any point x̂ is a supporting plane of it
 * (equal at x̂, below elsewhere: the weights are feasible in CVaR's dual). That gives the cutting-plane form of
 * the RU linear program (Künzi-Bay and Mayer's aggregated cuts): a master LP over x alone, one row per cut,
 * instead of the RU program's S scenario rows; Kelley's method ends after finitely many cuts with the RU
 * program's optimum. The subproblems:
 * - `maxGainLp`: max gain(x) s.t. CVaR_α ≤ budget, x in a box (cutting planes; the master is `solveLp`);
 * - `minRiskLp`: min CVaR_α over the box (cutting planes on the epigraph variable);
 * - `maxGainPg` / `minRiskPg`: the same by projected (switching) subgradient steps, best iterate kept;
 * - `maxGainBox`: max gain over the box alone (closed form).
 */
import { solveLp, type LpRow } from './lp';

/** A linear scenario model around `centre` (see the module comment). */
export interface LinearScenarios {
  readonly n: number;
  readonly size: number;
  readonly centre: Float64Array;
  /** S losses at the centre. */
  readonly loss0: Float64Array;
  /** S × n loss gradients, row-major (scenario s at `s·n`). */
  readonly lossGrad: Float64Array;
  readonly gain0: number;
  /** n gradient of the mean output. */
  readonly gainGrad: Float64Array;
}

export interface Box {
  readonly lo: Float64Array;
  readonly hi: Float64Array;
}

export interface TailRisk {
  readonly var: number;
  readonly cvar: number;
}

/** A subproblem's answer: the point, the cuts or steps it took, and whether it met its stopping rule. */
export interface SubproblemResult {
  readonly x: Float64Array;
  readonly iterations: number;
  readonly converged: boolean;
}

/** Slack on ⌈αS⌉ so that α·S an integer up to round-off picks that integer. */
const QUANTILE_EPS = 1e-9;
/** A point meets a CVaR budget within CVAR_TOL · (1 + |budget|). */
export const CVAR_TOL = 1e-9;
/** Most cuts of one cutting-plane subproblem. */
export const MAX_CUTS = 200;
/** Bisection steps of the fallback when the cuts run out (largest feasible step toward the last master point). */
const BISECT_STEPS = 50;
/** Projected subgradient: step = PG_STEP · box diameter / √t. */
export const PG_STEP = 0.5;
/** Projected subgradient iterations per subproblem. */
export const PG_ITERATIONS = 1500;

const HALF = 0.5;

/** Budget slack of `budget`. */
export const budgetTol = (budget: number): number => CVAR_TOL * (1 + Math.abs(budget));

/** Index of VaR_α in ascending order: ⌈αS⌉ − 1, within 0..S − 1. */
function varIndex(size: number, alpha: number): number {
  return Math.min(size - 1, Math.max(0, Math.ceil(alpha * size - QUANTILE_EPS) - 1));
}

/** VaR_α and Rockafellar–Uryasev CVaR_α of equally likely `losses` (S ≥ 1). */
export function tailRisk(losses: ArrayLike<number>, alpha: number): TailRisk {
  const size = losses.length;
  const sorted = Float64Array.from(losses).sort();
  const v = sorted[varIndex(size, alpha)]!;
  let excess = 0;
  for (let s = 0; s < size; s++) excess += Math.max(0, losses[s]! - v);
  return { var: v, cvar: v + excess / ((1 - alpha) * size) };
}

/** The CVaR_α weights of `losses`: Σ w = 1 and Σ w_s L_s = CVaR_α (ties at VaR share the remainder). */
export function tailWeights(losses: ArrayLike<number>, alpha: number): Float64Array {
  const size = losses.length;
  const { var: v } = tailRisk(losses, alpha);
  const m = (1 - alpha) * size;
  const w = new Float64Array(size);
  let above = 0;
  let ties = 0;
  for (let s = 0; s < size; s++) {
    if (losses[s]! > v) {
      w[s] = 1 / m;
      above += 1;
    } else if (losses[s] === v) ties += 1;
  }
  const rest = Math.max(0, 1 - above / m) / ties;
  for (let s = 0; s < size; s++) if (losses[s] === v) w[s] = rest;
  return w;
}

/** Losses of the linear model at `x`. */
export function lossesAt(lin: LinearScenarios, x: ArrayLike<number>): Float64Array {
  const { n, size, centre, loss0, lossGrad } = lin;
  const out = new Float64Array(size);
  for (let s = 0; s < size; s++) {
    let l = loss0[s]!;
    for (let j = 0; j < n; j++) l += lossGrad[s * n + j]! * (x[j]! - centre[j]!);
    out[s] = l;
  }
  return out;
}

/** Gain (mean output) of the linear model at `x`. */
export function gainAt(lin: LinearScenarios, x: ArrayLike<number>): number {
  let g = lin.gain0;
  for (let j = 0; j < lin.n; j++) g += lin.gainGrad[j]! * (x[j]! - lin.centre[j]!);
  return g;
}

export const cvarAt = (lin: LinearScenarios, x: ArrayLike<number>, alpha: number): number => tailRisk(lossesAt(lin, x), alpha).cvar;

/** −∂CVaR at `x` (a descent direction of the tail): −Σ w_s g_s. */
function riskDescent(lin: LinearScenarios, w: Float64Array): Float64Array {
  const { n, size, lossGrad } = lin;
  const d = new Float64Array(n);
  for (let s = 0; s < size; s++) {
    const ws = w[s]!;
    if (ws === 0) continue;
    for (let j = 0; j < n; j++) d[j] = d[j]! - ws * lossGrad[s * n + j]!;
  }
  return d;
}

/** The supporting plane of CVaR_α at `x`: CVaR(y) ≥ constant + coef · y for every y, with equality at `x`. */
export function cutAt(lin: LinearScenarios, x: ArrayLike<number>, alpha: number): { coef: Float64Array; constant: number } {
  const w = tailWeights(lossesAt(lin, x), alpha);
  const coef = riskDescent(lin, w).map((d) => -d);
  let constant = 0;
  for (let s = 0; s < lin.size; s++) constant += w[s]! * lin.loss0[s]!;
  for (let j = 0; j < lin.n; j++) constant -= coef[j]! * lin.centre[j]!;
  return { coef, constant };
}

const clampTo = (box: Box, x: Float64Array): Float64Array => x.map((v, j) => Math.min(box.hi[j]!, Math.max(box.lo[j]!, v)));

/** Max gain over the box: each variable at its upper bound when its gain gradient is positive, lower when negative, centre-clamped when 0. */
export function maxGainBox(lin: LinearScenarios, box: Box): Float64Array {
  return lin.gainGrad.map((e, j) => (e > 0 ? box.hi[j]! : e < 0 ? box.lo[j]! : Math.min(box.hi[j]!, Math.max(box.lo[j]!, lin.centre[j]!))));
}

/** The point of the segment `from → to` farthest from `from` that meets the budget (CVaR is convex along it; `from` meets it). */
function farthestFeasible(lin: LinearScenarios, alpha: number, budget: number, from: Float64Array, to: Float64Array): Float64Array {
  const at = (t: number) => from.map((f, j) => f + t * (to[j]! - f));
  const tol = budgetTol(budget);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < BISECT_STEPS; i++) {
    const mid = HALF * (lo + hi);
    if (cvarAt(lin, at(mid), alpha) <= budget + tol) lo = mid;
    else hi = mid;
  }
  return at(lo);
}

/**
 * max gain(x) s.t. CVaR_α(x) ≤ budget, x in `box`, by Kelley's cutting planes from `start` (which must meet
 * the budget). Ends when the master's point meets the budget (the RU optimum); after MAX_CUTS it returns the
 * farthest point toward the last master point that meets the budget.
 */
export function maxGainLp(lin: LinearScenarios, box: Box, alpha: number, budget: number, start: Float64Array): SubproblemResult {
  const tol = budgetTol(budget);
  const rows: LpRow[] = [];
  const add = (x: ArrayLike<number>) => {
    const c = cutAt(lin, x, alpha);
    rows.push({ a: [...c.coef], b: budget - c.constant });
  };
  add(start);
  let last: Float64Array | undefined;
  for (let it = 1; it <= MAX_CUTS; it++) {
    const res = solveLp({ objective: [...lin.gainGrad], rows, lower: [...box.lo], upper: [...box.hi] });
    if (res.status !== 'optimal') return { x: last === undefined ? start : farthestFeasible(lin, alpha, budget, start, last), iterations: it, converged: false };
    last = res.x;
    if (cvarAt(lin, last, alpha) <= budget + tol) return { x: last, iterations: it, converged: true };
    add(last);
  }
  return { x: farthestFeasible(lin, alpha, budget, start, last!), iterations: MAX_CUTS, converged: false };
}

/** min CVaR_α(x) over `box` by Kelley's cutting planes on the epigraph (x, η) from `start`; the best point seen. */
export function minRiskLp(lin: LinearScenarios, box: Box, alpha: number, start: Float64Array): SubproblemResult {
  const { n } = lin;
  const rows: LpRow[] = [];
  const add = (x: ArrayLike<number>) => {
    const c = cutAt(lin, x, alpha);
    rows.push({ a: [...c.coef, -1], b: -c.constant });
  };
  let best = start;
  let bestRisk = cvarAt(lin, start, alpha);
  add(start);
  const objective = [...new Array<number>(n).fill(0), -1];
  const lower = [...box.lo, -Infinity];
  const upper = [...box.hi, Infinity];
  for (let it = 1; it <= MAX_CUTS; it++) {
    const res = solveLp({ objective, rows, lower, upper });
    if (res.status !== 'optimal') return { x: best, iterations: it, converged: false };
    const x = res.x.slice(0, n);
    const eta = res.x[n]!;
    const risk = cvarAt(lin, x, alpha);
    if (risk < bestRisk) {
      best = x;
      bestRisk = risk;
    }
    if (risk <= eta + budgetTol(eta)) return { x: best, iterations: it, converged: true };
    add(x);
  }
  return { x: best, iterations: MAX_CUTS, converged: false };
}

const norm = (d: Float64Array): number => Math.sqrt(d.reduce((s, v) => s + v * v, 0));

function diameter(box: Box): number {
  let s = 0;
  for (let j = 0; j < box.lo.length; j++) {
    const w = box.hi[j]! - box.lo[j]!;
    s += w * w;
  }
  return Math.sqrt(s);
}

/**
 * max gain(x) s.t. CVaR_α(x) ≤ budget over `box` by projected switching subgradient steps from `start` (a
 * step up the gain where the budget holds, down the tail where it does not; step PG_STEP · diameter / √t);
 * the best point meeting the budget (`start` if none beats it).
 */
export function maxGainPg(
  lin: LinearScenarios,
  box: Box,
  alpha: number,
  budget: number,
  start: Float64Array,
  iterations: number = PG_ITERATIONS,
): SubproblemResult {
  const tol = budgetTol(budget);
  const diam = diameter(box);
  let x = clampTo(box, start);
  let best = start;
  let bestGain = cvarAt(lin, start, alpha) <= budget + tol ? gainAt(lin, start) : -Infinity;
  let t = 0;
  while (t < iterations && diam > 0) {
    t += 1;
    const losses = lossesAt(lin, x);
    const feasible = tailRisk(losses, alpha).cvar <= budget + tol;
    if (feasible) {
      const g = gainAt(lin, x);
      if (g > bestGain) {
        bestGain = g;
        best = x;
      }
    }
    const d = feasible ? lin.gainGrad : riskDescent(lin, tailWeights(losses, alpha));
    const len = norm(d);
    if (len === 0) break;
    const step = (PG_STEP * diam) / Math.sqrt(t) / len;
    x = clampTo(box, x.map((v, j) => v + step * d[j]!));
  }
  return { x: best, iterations: t, converged: true };
}

/** min CVaR_α(x) over `box` by projected subgradient steps from `start`; the best point seen. */
export function minRiskPg(lin: LinearScenarios, box: Box, alpha: number, start: Float64Array, iterations: number = PG_ITERATIONS): SubproblemResult {
  const diam = diameter(box);
  let x = clampTo(box, start);
  let best = start;
  let bestRisk = cvarAt(lin, start, alpha);
  let t = 0;
  while (t < iterations && diam > 0) {
    t += 1;
    const losses = lossesAt(lin, x);
    const risk = tailRisk(losses, alpha).cvar;
    if (risk < bestRisk) {
      bestRisk = risk;
      best = x;
    }
    const d = riskDescent(lin, tailWeights(losses, alpha));
    const len = norm(d);
    if (len === 0) break;
    const step = (PG_STEP * diam) / Math.sqrt(t) / len;
    x = clampTo(box, x.map((v, j) => v + step * d[j]!));
  }
  return { x: best, iterations: t, converged: true };
}
