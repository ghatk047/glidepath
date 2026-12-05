/**
 * QNT-02 linear core: VaR / CVaR of equally likely scenarios (one Rockafellar–Uryasev estimator, fractional
 * (1 − α) S handled exactly), the supporting cuts, and the CVaR-constrained subproblems:
 * - a two-asset toy with five discrete scenarios whose optimum is known in closed form (α = 0.7, so
 *   (1 − α) S = 1.5 is fractional and a "mean of the worst ⌊(1 − α) S⌋" estimator would disagree);
 * - random instances where the cutting-plane LP must match the full Rockafellar–Uryasev LP (S scenario rows);
 * - the frontier of the toy is monotone; projected subgradient lands near the LP optimum.
 */
import { describe, expect, it } from 'vitest';
import { Stream } from '../problems/monte-carlo/rng';
import {
  cutAt,
  cvarAt,
  gainAt,
  lossesAt,
  maxGainBox,
  maxGainLp,
  maxGainPg,
  minRiskLp,
  minRiskPg,
  tailRisk,
  tailWeights,
  type Box,
  type LinearScenarios,
} from './cvar';
import { solveLp } from './lp';

const box = (lo: number[], hi: number[]): Box => ({ lo: Float64Array.from(lo), hi: Float64Array.from(hi) });

/** A linear model from per-scenario loss rows (centre 0, no constant) and a gain vector. */
function linear(lossRows: number[][], gain: number[], loss0?: number[]): LinearScenarios {
  const n = gain.length;
  return {
    n,
    size: lossRows.length,
    centre: new Float64Array(n),
    loss0: Float64Array.from(loss0 ?? lossRows.map(() => 0)),
    lossGrad: Float64Array.from(lossRows.flat()),
    gain0: 0,
    gainGrad: Float64Array.from(gain),
  };
}

describe('QNT-02 VaR and CVaR of equally likely scenarios', () => {
  it('integer tail: losses 1..10 at α = 0.8 give VaR 8 and CVaR 9.5 (mean of the worst two)', () => {
    const t = tailRisk([3, 1, 4, 10, 5, 9, 2, 6, 8, 7], 0.8);
    expect(t.var).toBe(8);
    expect(t.cvar).toBeCloseTo(9.5, 12);
  });

  it('fractional tail: losses 1..10 at α = 0.75 ((1 − α) S = 2.5) give CVaR (10 + 9 + 0.5 · 8) / 2.5 = 9.2', () => {
    const losses = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const t = tailRisk(losses, 0.75);
    expect(t.var).toBe(8);
    expect(t.cvar).toBeCloseTo(9.2, 12);
    const w = tailWeights(losses, 0.75);
    expect(w.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
    expect(w.reduce((s, x, i) => s + x * losses[i]!, 0)).toBeCloseTo(9.2, 12);
    expect([...w.slice(7)]).toEqual([expect.closeTo(0.2, 12), expect.closeTo(0.4, 12), expect.closeTo(0.4, 12)]);
  });

  it('α·S an integer up to round-off picks that integer (0.95 · 20 = 19): VaR 19, CVaR 20', () => {
    const losses = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(tailRisk(losses, 0.95)).toEqual({ var: 19, cvar: 20 });
  });

  it('(1 − α) S < 1: CVaR is the worst loss; ties at VaR share the remaining weight', () => {
    expect(tailRisk([1, 5, 2], 0.9)).toEqual({ var: 5, cvar: 5 });
    const losses = [3, 7, 7, 1];
    const w = tailWeights(losses, 0.5);
    expect([...w]).toEqual([0, 0.5, 0.5, 0]);
    expect(tailRisk(losses, 0.5).cvar).toBe(7);
    const tied = [2, 2, 2, 2];
    expect(tailRisk(tied, 0.6).cvar).toBe(2);
    expect(tailWeights(tied, 0.6).reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
  });

  it('cuts support CVaR: equal at the point, below it everywhere else', () => {
    const lin = linear(
      [
        [2, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 3],
      ],
      [1, 2],
    );
    const at = [0.5, 0.2];
    const c = cutAt(lin, at, 0.7);
    const plane = (x: number[]) => c.constant + c.coef[0]! * x[0]! + c.coef[1]! * x[1]!;
    expect(plane(at)).toBeCloseTo(cvarAt(lin, at, 0.7), 12);
    for (const x of [[0, 0], [1, 1], [0.1, 0.9], [0.9, 0.1], [0.5, 1 / 3]]) expect(plane(x)).toBeLessThanOrEqual(cvarAt(lin, x, 0.7) + 1e-12);
    expect(lossesAt(lin, [1, 1])[4]).toBe(3);
    expect(gainAt(lin, [1, 1])).toBe(3);
  });
});

/**
 * The toy: assets A and B, intensities in [0, 1]², gains 1 and 2 per unit. Five equally likely scenarios:
 * A loses 2 per unit in scenario 1, B loses 3 per unit in scenario 5, nothing elsewhere. At α = 0.7,
 * (1 − α) S = 1.5, so CVaR = (worst + ½ · second worst) / 1.5. For a budget b ≤ 2 the optimum sits on the
 * kink 2 kA = 3 kB: kA = b / 2, kB = b / 3, E = 7b / 6. At b = 3 the budget is slack: (1, 1), E = 3,
 * CVaR = (3 + ½ · 2) / 1.5 = 8 / 3.
 */
const toy = linear(
  [
    [2, 0],
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 3],
  ],
  [1, 2],
);
const unit = box([0, 0], [1, 1]);
const ALPHA = 0.7;
const origin = new Float64Array(2);

describe('QNT-02 toy with a known optimum (2 assets, 5 scenarios, fractional tail)', () => {
  it.each([0.3, 0.6, 1, 1.5])('LP: budget %s gives kA = b/2, kB = b/3, E = 7b/6, CVaR = b', (b) => {
    const r = maxGainLp(toy, unit, ALPHA, b, origin);
    expect(r.converged).toBe(true);
    expect(r.x[0]).toBeCloseTo(b / 2, 9);
    expect(r.x[1]).toBeCloseTo(b / 3, 9);
    expect(gainAt(toy, r.x)).toBeCloseTo((7 * b) / 6, 9);
    expect(cvarAt(toy, r.x, ALPHA)).toBeCloseTo(b, 9);
  });

  it('LP: a slack budget gives the box corner (1, 1), E 3, CVaR 8/3', () => {
    const r = maxGainLp(toy, unit, ALPHA, 3, origin);
    expect([...r.x]).toEqual([expect.closeTo(1, 12), expect.closeTo(1, 12)]);
    expect(cvarAt(toy, r.x, ALPHA)).toBeCloseTo(8 / 3, 12);
    expect([...maxGainBox(toy, unit)]).toEqual([1, 1]);
  });

  it('min CVaR over the box is 0 at the origin (LP and projected subgradient)', () => {
    const r = minRiskLp(toy, unit, ALPHA, Float64Array.from([1, 1]));
    expect(r.converged).toBe(true);
    expect(cvarAt(toy, r.x, ALPHA)).toBeCloseTo(0, 9);
    const pg = minRiskPg(toy, unit, ALPHA, Float64Array.from([1, 1]));
    expect(cvarAt(toy, pg.x, ALPHA)).toBeLessThan(0.02);
  });

  it('the frontier is monotone: E rises with the budget, every point meets its budget', () => {
    let prev = -Infinity;
    for (let b = 0; b <= 3; b += 0.25) {
      const r = maxGainLp(toy, unit, ALPHA, b, origin);
      const e = gainAt(toy, r.x);
      expect(e).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(cvarAt(toy, r.x, ALPHA)).toBeLessThanOrEqual(b + 1e-9);
      prev = e;
    }
  });

  it('projected subgradient lands within 2 % of the LP optimum and meets the budget', () => {
    for (const b of [0.6, 1.2]) {
      const r = maxGainPg(toy, unit, ALPHA, b, origin);
      expect(cvarAt(toy, r.x, ALPHA)).toBeLessThanOrEqual(b + 1e-9);
      expect(gainAt(toy, r.x)).toBeGreaterThan(0.98 * ((7 * b) / 6));
    }
  });

  it('a start that does not beat itself is kept (PG with no budget room); a zero box returns the start', () => {
    const r = maxGainPg(toy, unit, ALPHA, 0, origin, 10);
    expect([...r.x]).toEqual([0, 0]);
    const point = box([0.5, 0.5], [0.5, 0.5]);
    const at = Float64Array.from([0.5, 0.5]);
    expect([...maxGainPg(toy, point, ALPHA, 10, at).x]).toEqual([0.5, 0.5]);
    expect([...minRiskPg(toy, point, ALPHA, at).x]).toEqual([0.5, 0.5]);
    // Flat gain and flat risk: no direction to move.
    const flat = linear([[0], [0]], [0]);
    expect([...maxGainPg(flat, box([0], [1]), 0.5, 1, Float64Array.from([0.5])).x]).toEqual([0.5]);
    expect([...minRiskPg(flat, box([0], [1]), 0.5, Float64Array.from([0.5])).x]).toEqual([0.5]);
    expect([...maxGainBox(flat, box([0], [1]))]).toEqual([0]);
  });
});

/** The full Rockafellar–Uryasev LP: max gain s.t. loss_s − t − z_s ≤ 0, t + Σ z_s / ((1 − α) S) ≤ b, x in the box, z ≥ 0. */
function fullRu(lin: LinearScenarios, b: Box, alpha: number, budget: number): number {
  const { n, size } = lin;
  const width = n + 1 + size;
  const rows = [];
  for (let s = 0; s < size; s++) {
    const a = new Array<number>(width).fill(0);
    let rhs = -lin.loss0[s]!;
    for (let j = 0; j < n; j++) {
      a[j] = lin.lossGrad[s * n + j]!;
      rhs += lin.lossGrad[s * n + j]! * lin.centre[j]!;
    }
    a[n] = -1;
    a[n + 1 + s] = -1;
    rows.push({ a, b: rhs });
  }
  const cv = new Array<number>(width).fill(0);
  cv[n] = 1;
  for (let s = 0; s < size; s++) cv[n + 1 + s] = 1 / ((1 - alpha) * size);
  rows.push({ a: cv, b: budget });
  const objective = [...lin.gainGrad, ...new Array<number>(1 + size).fill(0)];
  const lower = [...b.lo, -Infinity, ...new Array<number>(size).fill(0)];
  const upper = [...b.hi, Infinity, ...new Array<number>(size).fill(Infinity)];
  const r = solveLp({ objective, rows, lower, upper });
  if (r.status !== 'optimal') throw new Error(r.status);
  return r.value - lin.gainGrad.reduce((s, g, j) => s + g * lin.centre[j]!, 0) + lin.gain0;
}

describe('QNT-02 cutting planes match the full Rockafellar–Uryasev LP on random instances', () => {
  it('8 seeded instances (n = 3, S = 37, α from 0.8 to 0.97): same optimum within 1e-7', () => {
    for (let inst = 0; inst < 8; inst++) {
      const rng = new Stream(inst, 'cvar-ru');
      const n = 3;
      const size = 37;
      const alpha = 0.8 + 0.17 * rng.uniform();
      const lossGrad = Float64Array.from({ length: size * n }, () => 4 * rng.uniform() - 1);
      const loss0 = Float64Array.from({ length: size }, () => rng.uniform() - 0.5);
      const lin: LinearScenarios = {
        n,
        size,
        centre: Float64Array.from([0.5, 0.5, 0.5]),
        loss0,
        lossGrad,
        gain0: 1,
        gainGrad: Float64Array.from({ length: n }, () => rng.uniform()),
      };
      const b = box([0, 0, 0], [1, 1.5, 2]);
      const start = minRiskLp(lin, b, alpha, lin.centre).x;
      const floor = cvarAt(lin, start, alpha);
      const budget = floor + (0.5 + rng.uniform()) * Math.abs(floor) + 0.1;
      const cp = maxGainLp(lin, b, alpha, budget, start);
      expect(cp.converged).toBe(true);
      expect(gainAt(lin, cp.x)).toBeCloseTo(fullRu(lin, b, alpha, budget), 7);
      expect(cvarAt(lin, cp.x, alpha)).toBeLessThanOrEqual(budget + 1e-8);
      // And min CVaR by cuts equals the full LP's smallest feasible budget: the RU program at that budget is feasible.
      expect(() => fullRu(lin, b, alpha, floor + 1e-7)).not.toThrow();
      expect(() => fullRu(lin, b, alpha, floor - 1e-4)).toThrow('infeasible');
    }
  });
});
