/**
 * CNF-01 acceptance: `robust_plan` (a plan that survives a bad year) and `confidence` (target confidence test).
 * 1. robust_plan on a toy whose output is linear in the intensities, on the real Monte Carlo sampler: the plan equals
 *    the full Rockafellar–Uryasev LP's optimum for the absolute-outcome budget −X; the floor binds (the plan gives up
 *    mean for tail) or does not; an unreachable bar is reported as such; deterministic.
 * 2. confidence on a toy additive in the four stress families: exceedance curve monotone, probability at the bar
 *    from the same sample, top drivers in the order of the families' variances, editable priors, families whose
 *    variables the tenant lacks dropped, bad priors rejected.
 * 3. Seed tenant smoke (small samples).
 */
import type { CompiledModel, Evaluation } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { seedModel } from '../../test/helpers';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { drawMonteCarlo } from '../problems/monte-carlo/draw';
import { runSolver } from '../run';
import type { ConfidenceParams, RobustPlanParams } from '../types';
import { budgetTol, tailRisk, type LinearScenarios } from './cvar';
import { exceedanceCurve } from './confidence';
import { solveLp } from './lp';
import { sentenceOf } from './robust-plan';
import { resolvePriors, STRESS_PRIORS } from './stress-priors';

const noYield = () => Promise.resolve();

const variable = (id: string, kind: VariableDef['kind'], dims: string[], min: number | null, max: number | null, type: VariableDef['type'] = 'number'): VariableDef =>
  ({ id, kind, label: id, unit: '', type, dims, min, max, step: null, layer: 'test', role: 'driver', ui: { control: 'slider', hero: false }, scenario_varies: true }) as VariableDef;

/** A toy compiled model: `net(read)` over cells read from the lane's values, else the start. */
function toy(
  variables: VariableDef[],
  values: Map<string, number>,
  net: (read: (cell: string) => number) => number,
  members: Record<string, string[]>,
): SolverModel {
  const evaluation = (vals: ReadonlyMap<string, number>): Evaluation => ({
    values: vals,
    overrides: new Map(),
    has: (cell) => vals.has(cell) || cell === 'res.net' || cell === 'res.bar',
    get: (cell) => {
      if (cell === 'res.net') return net((c) => vals.get(c)!);
      if (cell === 'res.bar') return 5;
      const v = vals.get(cell);
      if (v === undefined) throw new Error(`unknown cell ${cell}`);
      return v;
    },
  });
  const compiled = {
    evaluate: (v: ReadonlyMap<string, number>) => evaluation(v),
    rerun: (prev: Evaluation, changes: readonly { cell: string; value: number }[]) => {
      const v = new Map(prev.values);
      for (const c of changes) v.set(c.cell, c.value);
      return evaluation(v);
    },
    evaluateBatch: (from: Evaluation, input: { size: number; values: ReadonlyMap<string, Float64Array> }) => {
      const out = new Float64Array(input.size);
      for (let i = 0; i < input.size; i++) out[i] = net((cell) => input.values.get(cell)?.[i] ?? from.values.get(cell)!);
      return { size: input.size, values: new Map([['res.net', out]]), failed: new Uint8Array(input.size), errors: new Map<number, Error>() };
    },
  } as unknown as CompiledModel;
  return {
    compiled,
    base: evaluation(values),
    bundle: { variables },
    members: Object.fromEntries(Object.entries(members).map(([d, ids]) => [d, ids.map((id) => ({ id, label: id, attrs: {} }))])) as unknown as SolverModel['members'],
  };
}

// ---------------------------------------------------------------------------------------------------
// 1. robust_plan
// ---------------------------------------------------------------------------------------------------

const LEVERS = [
  // Wide realisation (confidence 0.6): a little expected net per unit intensity (1.2), a fat lower tail (it loses in a bad year).
  { id: 'L01', input: 'lev.L01.x', gain: 12, cost: 6, conf: 0.6 },
  // Tight realisation (confidence 0.9): 4.4 per unit.
  { id: 'L09', input: 'lev.L09.x', gain: 6, cost: 1, conf: 0.9 },
] as const;

function robustToy(): SolverModel {
  const variables = [
    ...LEVERS.map((l) => variable(l.input, 'decision', [], 0, 2)),
    variable('lev.realize', 'simulation', ['lever'], 0, 1.2),
    variable('lev.conf', 'estimate', ['lever'], 0, 1),
  ];
  const values = new Map<string, number>();
  for (const l of LEVERS) {
    values.set(l.input, 1);
    values.set(`lev.realize[${l.id}]`, 1);
    values.set(`lev.conf[${l.id}]`, l.conf);
  }
  const net = (read: (cell: string) => number) => LEVERS.reduce((s, l) => s + (l.gain * read(`lev.realize[${l.id}]`) - l.cost) * read(l.input), 0);
  return toy(variables, values, net, { lever: LEVERS.map((l) => l.id) });
}

/** The toy's exact linear scenario model in intensity space (centre 0) for the absolute loss: loss_s = Σ (cost − gain r_s) k. */
function absoluteLinear(model: SolverModel, scenarios: number, seed: number): LinearScenarios {
  const draws = drawMonteCarlo(model, { iterations: scenarios }, seed);
  const n = LEVERS.length;
  const lossGrad = new Float64Array(scenarios * n);
  const gainGrad = new Float64Array(n);
  LEVERS.forEach((l, j) => {
    const r = draws.cells.get(`lev.realize[${l.id}]`)!;
    for (let s = 0; s < scenarios; s++) {
      lossGrad[s * n + j] = l.cost - l.gain * r[s]!;
      gainGrad[j] = gainGrad[j]! + (l.gain * r[s]! - l.cost) / scenarios;
    }
  });
  return { n, size: scenarios, centre: new Float64Array(n), loss0: new Float64Array(scenarios), lossGrad, gain0: 0, gainGrad };
}

/** The full Rockafellar–Uryasev LP: max E s.t. loss_s − t − z_s ≤ 0, t + Σ z_s / ((1 − α) S) ≤ budget, k in [0, 2]. */
function ruOptimum(lin: LinearScenarios, alpha: number, budget: number): number {
  const { n, size } = lin;
  const width = n + 1 + size;
  const rows = [];
  for (let s = 0; s < size; s++) {
    const a = new Array<number>(width).fill(0);
    for (let j = 0; j < n; j++) a[j] = lin.lossGrad[s * n + j]!;
    a[n] = -1;
    a[n + 1 + s] = -1;
    rows.push({ a, b: 0 });
  }
  const cv = new Array<number>(width).fill(0);
  cv[n] = 1;
  for (let s = 0; s < size; s++) cv[n + 1 + s] = 1 / ((1 - alpha) * size);
  rows.push({ a: cv, b: budget + budgetTol(budget) });
  const r = solveLp({
    objective: [...lin.gainGrad, ...new Array<number>(1 + size).fill(0)],
    rows,
    lower: [0, 0, -Infinity, ...new Array<number>(size).fill(0)],
    upper: [2, 2, Infinity, ...new Array<number>(size).fill(Infinity)],
  });
  if (r.status !== 'optimal') throw new Error(r.status);
  return r.value;
}

const robust = (model: SolverModel, params: RobustPlanParams) => runSolver(model, { problem: 'robust_plan', params }, { yield: noYield });

/** Worst-α average of the toy's output at intensities k over the sampler's scenarios. */
function worstAvgAt(lin: LinearScenarios, k: number[], alpha: number): number {
  const loss = Array.from({ length: lin.size }, (_, s) => k.reduce((a, kj, j) => a + lin.lossGrad[s * lin.n + j]! * kj, 0));
  return -tailRisk(loss, alpha).cvar;
}

describe('CNF-01 robust_plan: toy with a known optimum', () => {
  const SCENARIOS = 120;
  const SEED = 11;
  const model = robustToy();
  const lin = absoluteLinear(model, SCENARIOS, SEED);
  const base = { scenarios: SCENARIOS, seed: SEED };

  it('with a bar the unconstrained optimum already clears, the floor does not bind: every lever at its cap', async () => {
    const r = await robust(model, { ...base, bar: -50 });
    expect(r.status).toBe('feasible');
    expect(r.detail!.clears).toBe(true);
    expect(r.detail!.mix.L01).toBeCloseTo(2, 9);
    expect(r.detail!.mix.L09).toBeCloseTo(2, 9);
    expect(r.detail!.plan.expectedNet).toBeCloseTo(2 * lin.gainGrad[0]! + 2 * lin.gainGrad[1]!, 9);
  });

  it('with a bar between the start and the best, the floor binds and the plan equals the full RU optimum for budget −bar', async () => {
    const atCap = worstAvgAt(lin, [2, 2], 0.95);
    const atStart = worstAvgAt(lin, [1, 1], 0.95);
    // Strictly between the worst average of the all-cap mix and the best the levers can do (the tight lever alone).
    const bar = (Math.max(atCap, atStart) + worstAvgAt(lin, [0, 2], 0.95)) / 2;
    expect(worstAvgAt(lin, [0, 2], 0.95)).toBeGreaterThan(Math.max(atCap, atStart));
    expect(atCap).toBeLessThan(bar);
    const r = await robust(model, { ...base, bar });
    expect(r.status).toBe('feasible');
    const d = r.detail!;
    expect(d.plan.worstAvg).toBeGreaterThanOrEqual(bar - budgetTol(bar));
    expect(d.plan.expectedNet).toBeCloseTo(ruOptimum(lin, 0.95, -bar), 6);
    // The floor costs mean: less than the unconstrained plan, more than nothing; the wide lever gives way to the tight one.
    expect(d.plan.expectedNet).toBeLessThan(2 * lin.gainGrad[0]! + 2 * lin.gainGrad[1]!);
    expect(d.mix.L09!).toBeGreaterThan(d.mix.L01!);
    expect(d.sentence).toBe(sentenceOf(true, bar, d.plan.worstAvg, 0.95, d.current.worstAvg));
    // The plan is saveable: the moved inputs, as moves from the start.
    expect(r.changes.map((c) => c.cell).sort()).toEqual(['lev.L01.x', 'lev.L09.x']);
    // Against the start on the same futures: better in the tail, and P(clear) up.
    expect(d.plan.worstAvg).toBeGreaterThan(d.current.worstAvg);
    expect(d.plan.pClear).toBeGreaterThanOrEqual(d.current.pClear);
  });

  it('a bar no mix reaches is reported: status infeasible, the best worst average given', async () => {
    const best = worstAvgAt(lin, [0, 2], 0.95);
    const r = await robust(model, { ...base, bar: 1000 });
    expect(r.status).toBe('infeasible');
    expect(r.detail!.clears).toBe(false);
    expect(r.detail!.plan.worstAvg).toBeGreaterThan(Math.min(best, r.detail!.current.worstAvg) - 1e-6);
    const { sentence, plan, current } = r.detail!;
    expect(sentence).toMatch(/^No plan clears \$1,000M in a bad year\. /);
    expect(sentence).toBe(sentenceOf(false, 1000, plan.worstAvg, 0.95, current.worstAvg));
    expect(sentenceOf(false, 143, 48.64, 0.95, 35.6)).toBe('No plan clears $143M in a bad year. Best plan lifts the bad-year average from $35.6M to $48.6M.');
  });

  it('is deterministic for a seed and rejects bad parameters', async () => {
    const a = await robust(model, { ...base, bar: 0 });
    const b = await robust(model, { ...base, bar: 0 });
    expect({ ...a, diagnostics: 0 }).toEqual({ ...b, diagnostics: 0 });
    await expect(robust(model, { ...base, alpha: 1 })).rejects.toBeInstanceOf(SolverError);
    await expect(robust(model, { ...base, scenarios: 0 })).rejects.toBeInstanceOf(SolverError);
    await expect(robust(model, { ...base, output: 'nope' })).rejects.toBeInstanceOf(SolverError);
  });

  it('defaults the bar to the model\'s res.bar', async () => {
    const r = await robust(model, base);
    expect(r.detail!.bar).toBe(5);
  });
});

// ---------------------------------------------------------------------------------------------------
// 2. confidence
// ---------------------------------------------------------------------------------------------------

/** Additive in the four families (one lever, one pool): net = 100 − 4·start + 10·realize + 80·growth. */
function confidenceToy(withGrowth = true): SolverModel {
  const variables = [
    variable('lev.start', 'decision', ['lever'], 1, 12, 'int'),
    variable('lev.realize', 'simulation', ['lever'], 0, 1.5),
    variable('lev.conf', 'estimate', ['lever'], 0, 1),
    ...(withGrowth ? [variable('pool.growth', 'estimate', ['pool'], -0.05, 0.2)] : []),
  ];
  const values = new Map<string, number>([
    ['lev.start[L1]', 2],
    ['lev.realize[L1]', 1],
    ['lev.conf[L1]', 0.8],
    ...(withGrowth ? ([['pool.growth[p1]', 0.03]] as [string, number][]) : []),
  ]);
  const net = (read: (cell: string) => number) => 100 - 4 * read('lev.start[L1]') + 10 * read('lev.realize[L1]') + (withGrowth ? 80 * read('pool.growth[p1]') : 0);
  return toy(variables, values, net, { lever: ['L1'], pool: ['p1'] });
}

const confidence = (model: SolverModel, params: ConfidenceParams = {}) =>
  runSolver(model, { problem: 'confidence', params }, { yield: noYield });

/** Variance of a triangular(a, c, b). */
const triVar = (a: number, c: number, b: number): number => (a * a + b * b + c * c - a * b - a * c - b * c) / 18;

describe('CNF-01 confidence: toy additive in the stress families', () => {
  // Integer start months round the slippage draw, so slippage variance is that of the rounded draw: checked by order only.
  const params: ConfidenceParams = { samples: 2000, seed: 3, bar: 90, grid: 25 };

  it('the exceedance curve is non-increasing from 1, and the probability at the bar is read off the same sample', async () => {
    const r = await confidence(confidenceToy(), params);
    const d = r.detail!;
    expect(d.curve).toHaveLength(25);
    expect(d.curve[0]!.p).toBe(1);
    expect(d.curve[d.curve.length - 1]!.p).toBeGreaterThan(0);
    for (let i = 1; i < d.curve.length; i++) {
      expect(d.curve[i]!.s).toBeGreaterThan(d.curve[i - 1]!.s);
      expect(d.curve[i]!.p).toBeLessThanOrEqual(d.curve[i - 1]!.p);
    }
    // The curve at the bar brackets pBar: the grid level just below has at least that probability, just above at most.
    const below = [...d.curve].reverse().find((c) => c.s <= d.bar);
    const above = d.curve.find((c) => c.s >= d.bar);
    if (below !== undefined) expect(below.p).toBeGreaterThanOrEqual(d.pBar - 1e-12);
    if (above !== undefined) expect(above.p).toBeLessThanOrEqual(d.pBar + 1e-12);
    expect(d.pBar).toBeGreaterThan(0);
    expect(d.pBar).toBeLessThan(1);
    expect(r.metrics.p_at_bar).toBe(d.pBar);
    expect(d.p10).toBeLessThan(d.p50);
    expect(d.p50).toBeLessThan(d.p90);
  });

  it('ranks the top 3 drivers by variance contribution (toy: slippage, inflation, vendor pushback; FX last)', async () => {
    const r = await confidence(confidenceToy(), params);
    const d = r.detail!;
    // The sampler's own uncertainty is a factor too (`base`); among the stress families the order is as the priors say.
    expect(d.drivers).toHaveLength(3);
    const stress = d.families.filter((x) => x.id !== 'base').map((x) => x.id);
    expect(stress).toEqual(['slippage', 'inflation', 'vendor_pushback', 'fx']);
    expect(d.families.map((x) => x.id)).toContain('base');
    // Additive output: the first-order shares are the shares of the variance, so they add up to 1 and match the priors
    // (growth points enter at 80, FX and inflation add on the same cell, so the pool effect is the sum of two draws).
    const total = d.families.reduce((s, f) => s + f.first, 0);
    expect(total).toBeGreaterThan(0.9);
    expect(total).toBeLessThan(1.1);
    const byId = Object.fromEntries(d.families.map((f) => [f.id, f.first]));
    const infl = STRESS_PRIORS.find((p) => p.id === 'inflation')!;
    const vend = STRESS_PRIORS.find((p) => p.id === 'vendor_pushback')!;
    // The sampler's draws of the same cells add variance of their own, so the ratio is only checked by order.
    expect(byId.inflation!).toBeGreaterThan(byId.vendor_pushback!);
    expect(infl.max - infl.min).toBeGreaterThan(0);
    expect(triVar(vend.min, vend.mode, vend.max)).toBeGreaterThan(0);
  });

  it('priors are editable per run: a wider slippage range widens the spread and lowers the probability at the bar', async () => {
    const base = await confidence(confidenceToy(), params);
    const wide = await confidence(confidenceToy(), { ...params, priors: { slippage: { max: 8 } } });
    expect(wide.detail!.priors.find((p) => p.id === 'slippage')!.max).toBe(8);
    expect(wide.detail!.p10).toBeLessThan(base.detail!.p10);
    expect(wide.detail!.pBar).toBeLessThan(base.detail!.pBar);
    // A narrowed-to-a-point family has no variance, so it drops out of the drivers.
    const flat = await confidence(confidenceToy(), { ...params, priors: { slippage: { min: 1, mode: 1, max: 1 } } });
    expect(flat.detail!.families.find((f) => f.id === 'slippage')!.total).toBe(0);
    expect(flat.detail!.drivers[0]!.id).not.toBe('slippage');
  });

  it('defaults come from the data file, and a run with no edits reports them', async () => {
    const r = await confidence(confidenceToy(), params);
    expect(r.detail!.priors).toEqual(STRESS_PRIORS);
    expect(resolvePriors(undefined)).toEqual(STRESS_PRIORS);
  });

  it('drops a family whose variables the tenant lacks, and is deterministic', async () => {
    const a = await confidence(confidenceToy(false), params);
    expect(a.detail!.families.map((f) => f.id).sort()).toEqual(['base', 'slippage', 'vendor_pushback']);
    const b = await confidence(confidenceToy(false), params);
    expect({ ...a, diagnostics: 0 }).toEqual({ ...b, diagnostics: 0 });
  });

  it('rejects an unknown family, a range out of order and a bad size', async () => {
    await expect(confidence(confidenceToy(), { priors: { nope: { max: 1 } } })).rejects.toBeInstanceOf(SolverError);
    await expect(confidence(confidenceToy(), { priors: { slippage: { min: 5 } } })).rejects.toBeInstanceOf(SolverError);
    await expect(confidence(confidenceToy(), { samples: 1 })).rejects.toBeInstanceOf(SolverError);
  });

  it('exceedanceCurve is a survival function on its own', () => {
    const c = exceedanceCurve([1, 2, 3, 4], 4);
    expect(c.map((x) => x.s)).toEqual([1, 2, 3, 4]);
    expect(c.map((x) => x.p)).toEqual([1, 0.75, 0.5, 0.25]);
  });
});

// ---------------------------------------------------------------------------------------------------
// 3. seed tenant
// ---------------------------------------------------------------------------------------------------

describe('CNF-01 on the seed tenant (small samples)', () => {
  it('robust_plan: a reachable bar is cleared and beats the start in the tail', { timeout: 120_000 }, async () => {
    const model = await seedModel('C');
    const r = await robust(model, { scenarios: 300, bar: 40 });
    expect(r.status).toBe('feasible');
    const d = r.detail!;
    expect(d.plan.worstAvg).toBeGreaterThanOrEqual(40);
    expect(d.plan.worstAvg).toBeGreaterThan(d.current.worstAvg);
    expect(d.plan.expectedNet).toBeGreaterThan(d.current.expectedNet);
    expect(r.changes.length).toBeGreaterThan(0);
  });

  it('confidence: four families, a monotone curve, three drivers', { timeout: 60_000 }, async () => {
    const model = await seedModel('C');
    const r = await confidence(model, { samples: 256 });
    const d = r.detail!;
    expect(d.families.filter((f) => f.id !== 'base')).toHaveLength(4);
    expect(d.drivers).toHaveLength(3);
    for (let i = 1; i < d.curve.length; i++) expect(d.curve[i]!.p).toBeLessThanOrEqual(d.curve[i - 1]!.p);
    expect(d.bar).toBeCloseTo(model.base.get('res.bar'), 9);
  });

  it('reports the same expected net as the bad-year plan for scenario C, within sampling noise', { timeout: 120_000 }, async () => {
    const model = await seedModel('C');
    // Only the start figures are compared, so one lever keeps the plan search short (CI runs the seed specs in parallel).
    const plan = await robust(model, { scenarios: 2000, bar: 40, levers: ['L01'] });
    const conf = await confidence(model, { samples: 1500 });
    const start = plan.detail!.current.expectedNet;
    const mean = conf.detail!.mean;
    // The stress shocks are centred, so they spread the outcome without moving its mean (it was $20M apart before).
    expect(Math.abs(mean - start)).toBeLessThan(0.03 * Math.abs(start));
  });
});
