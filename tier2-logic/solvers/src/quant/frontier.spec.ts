/**
 * QNT-02 acceptance: `cvar_frontier` through `runSolver`.
 * 1. Toy with a known optimum: a two-lever model whose output is linear in the intensities, on the real
 *    Monte Carlo sampler. Every frontier point must equal the full Rockafellar–Uryasev LP's optimum for its
 *    budget on the same scenarios (an independent formulation: S scenario rows, no cuts); projected subgradient
 *    lands close.
 * 2. Frontier points carry lever mix, E[net], VaR95, CVaR95 and the efficient flag; the frontier is monotone,
 *    every point meets its budget, the flags are right (and `efficientFlags` on dominated points).
 * 3. Deterministic for a seed; bounds from the registry (decision-set bounds, stretch caps, user caps).
 * 4. Smoke on the seed tenant with a small sample count; parameters, failed lanes, cancel, trace.
 */
import { REFERENCE_DECISION_BOUNDS } from '@glidepath/spec';
import type { CompiledModel, Evaluation } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { beforeAll, describe, expect, it } from 'vitest';
import { seedModel } from '../../test/helpers';
import { decisionSet, withDecisionBounds } from '../decision-sets';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { drawMonteCarlo } from '../problems/monte-carlo/draw';
import { runSolver, type RunOptions } from '../run';
import type { SolverTrace } from '../trace';
import type { CvarFrontierParams, CvarRisk, SolverResult } from '../types';
import type { LinearScenarios } from './cvar';
import { budgetTol } from './cvar';
import { efficientFlags, intensityValue, leverIntensities, savedValue } from './frontier';
import { solveLp } from './lp';

const noYield = () => Promise.resolve();

// ---------------------------------------------------------------------------------------------------
// A toy model: output = Σ_l (gain_l · realisation_l − cost_l) · input_l (linear in each input)
// ---------------------------------------------------------------------------------------------------

interface ToyLever {
  readonly id: string;
  /** Variable id of its one intensity input. */
  readonly input: string;
  readonly gain: number;
  readonly cost: number;
  readonly conf: number;
  readonly base: number;
  readonly max: number | null;
  readonly min?: number | null;
  readonly type?: 'number' | 'int';
}

const variable = (id: string, kind: VariableDef['kind'], dims: string[], min: number | null, max: number | null, type: VariableDef['type'] = 'number'): VariableDef =>
  ({ id, kind, label: id, unit: '', type, dims, min, max, step: null, layer: 'test', role: 'driver', ui: { control: 'slider', hero: false }, scenario_varies: true }) as VariableDef;

interface ToyOptions {
  readonly levers?: readonly ToyLever[];
  /** Members of the lever dimension (default: the levers' ids). */
  readonly members?: readonly string[];
  /** Fails a lane (its output NaN, an error recorded). */
  readonly fail?: (read: (cell: string) => number) => boolean;
  readonly caps?: ReadonlyMap<string, number>;
}

const TOY_LEVERS: readonly ToyLever[] = [
  // Labour family: wide realisation (confidence 0.6), 4 of expected net per unit intensity.
  { id: 'L01', input: 'lev.L01.x', gain: 10, cost: 2, conf: 0.6, base: 1, max: 2 },
  // Technology family (independent of L01): tight realisation (confidence 0.9), 4.4 per unit.
  { id: 'L09', input: 'lev.L09.x', gain: 6, cost: 1, conf: 0.9, base: 1, max: 2 },
];

function toyModel(opts: ToyOptions = {}): SolverModel {
  const levers = opts.levers ?? TOY_LEVERS;
  const variables = [
    ...levers.map((l) => variable(l.input, 'decision', [], l.min === undefined ? 0 : l.min, l.max, l.type)),
    variable('lev.realize', 'simulation', ['lever'], 0, 1.2),
    variable('lev.conf', 'estimate', ['lever'], 0, 1),
  ];
  const values = new Map<string, number>();
  for (const l of levers) {
    values.set(l.input, l.base);
    values.set(`lev.realize[${l.id}]`, 1);
    values.set(`lev.conf[${l.id}]`, l.conf);
  }
  const net = (read: (cell: string) => number) => levers.reduce((s, l) => s + (l.gain * read(`lev.realize[${l.id}]`) - l.cost) * read(l.input), 0);
  const evaluation = (vals: ReadonlyMap<string, number>): Evaluation => ({
    values: vals,
    overrides: new Map(),
    has: (cell) => vals.has(cell) || cell === 'res.net',
    get: (cell) => {
      if (cell === 'res.net') return net((c) => vals.get(c)!);
      const v = vals.get(cell);
      if (v === undefined) throw new Error(`unknown cell ${cell}`);
      return v;
    },
  });
  const base = evaluation(values);
  const compiled = {
    evaluate: (v: ReadonlyMap<string, number>) => evaluation(v),
    rerun: (prev: Evaluation, changes: readonly { cell: string; value: number }[]) => {
      const v = new Map(prev.values);
      for (const c of changes) v.set(c.cell, c.value);
      return evaluation(v);
    },
    evaluateBatch: (from: Evaluation, input: { size: number; values: ReadonlyMap<string, Float64Array> }) => {
      const out = new Float64Array(input.size);
      const failed = new Uint8Array(input.size);
      const errors = new Map<number, Error>();
      for (let i = 0; i < input.size; i++) {
        const read = (cell: string) => input.values.get(cell)?.[i] ?? from.values.get(cell)!;
        if (opts.fail?.(read)) {
          failed[i] = 1;
          out[i] = Number.NaN;
          errors.set(i, new Error(`toy lane ${i} failed`));
        } else out[i] = net(read);
      }
      return { size: input.size, values: new Map([['res.net', out]]), failed, errors };
    },
  } as unknown as CompiledModel;
  return {
    compiled,
    base,
    bundle: { variables },
    members: { lever: (opts.members ?? levers.map((l) => l.id)).map((id) => ({ id, label: id, attrs: {} })) } as unknown as SolverModel['members'],
    ...(opts.caps === undefined ? {} : { caps: opts.caps }),
  };
}

const frontier = (model: SolverModel, params: CvarFrontierParams = {}, options: RunOptions = {}) =>
  runSolver(model, { problem: 'cvar_frontier', params }, { yield: noYield, ...options });

/** The full Rockafellar–Uryasev LP: max E s.t. loss_s − t − z_s ≤ 0, t + Σ z_s / ((1 − α) S) ≤ budget, k in the box. */
function ruOptimum(lin: LinearScenarios, lo: number[], hi: number[], alpha: number, budget: number): number {
  const { n, size } = lin;
  const width = n + 1 + size;
  const rows = [];
  for (let s = 0; s < size; s++) {
    const a = new Array<number>(width).fill(0);
    for (let j = 0; j < n; j++) a[j] = lin.lossGrad[s * n + j]!;
    a[n] = -1;
    a[n + 1 + s] = -1;
    rows.push({ a, b: -lin.loss0[s]! });
  }
  const cv = new Array<number>(width).fill(0);
  cv[n] = 1;
  for (let s = 0; s < size; s++) cv[n + 1 + s] = 1 / ((1 - alpha) * size);
  rows.push({ a: cv, b: budget + budgetTol(budget) });
  const r = solveLp({
    objective: [...lin.gainGrad, ...new Array<number>(1 + size).fill(0)],
    rows,
    lower: [...lo, -Infinity, ...new Array<number>(size).fill(0)],
    upper: [...hi, Infinity, ...new Array<number>(size).fill(Infinity)],
  });
  if (r.status !== 'optimal') throw new Error(r.status);
  return r.value + lin.gain0;
}

/** The toy's exact linear scenario model in intensity space (centre 0): loss_s = Σ gain_l (1 − r_ls) k_l. */
function toyLinear(model: SolverModel, scenarios: number, seed: number): LinearScenarios {
  const draws = drawMonteCarlo(model, { iterations: scenarios }, seed);
  const n = TOY_LEVERS.length;
  const lossGrad = new Float64Array(scenarios * n);
  const gainGrad = new Float64Array(n);
  TOY_LEVERS.forEach((l, j) => {
    const r = draws.cells.get(`lev.realize[${l.id}]`)!;
    for (let s = 0; s < scenarios; s++) {
      lossGrad[s * n + j] = l.gain * (1 - r[s]!);
      gainGrad[j] = gainGrad[j]! + (l.gain * r[s]! - l.cost) / scenarios;
    }
  });
  return { n, size: scenarios, centre: new Float64Array(n), loss0: new Float64Array(scenarios), lossGrad, gain0: 0, gainGrad };
}

const withoutMs = <P extends 'cvar_frontier'>(r: SolverResult<P>) => ({ ...r, diagnostics: { ...r.diagnostics, ms: 0 } });

// ---------------------------------------------------------------------------------------------------

describe('QNT-02 acceptance 1: toy with a known optimum (linear output, real Monte Carlo scenarios)', () => {
  // Small enough that the full RU program (one row per scenario) solves quickly with the dense simplex.
  const SCENARIOS = 120;
  const SEED = 11;
  let model: SolverModel;
  let result: SolverResult<'cvar_frontier'>;
  let lin: LinearScenarios;
  beforeAll(async () => {
    model = toyModel();
    result = await frontier(model, { scenarios: SCENARIOS, seed: SEED, points: 6 });
    lin = toyLinear(model, SCENARIOS, SEED);
  });

  it('every point equals the full Rockafellar–Uryasev LP optimum for its budget (method lp)', { timeout: 60_000 }, () => {
    const pts = result.detail!.points;
    expect(pts).toHaveLength(6);
    for (const p of pts) {
      expect(p.expectedNet).toBeCloseTo(ruOptimum(lin, [0, 0], [2, 2], 0.95, p.budget), 6);
      expect(p.cvar95).toBeLessThanOrEqual(p.budget + budgetTol(p.budget));
    }
    // The ends: min CVaR is every lever off; the max-E end is every lever at its cap (both add expected net).
    expect(pts[0]!.mix).toEqual({ L01: expect.closeTo(0, 9), L09: expect.closeTo(0, 9) });
    expect(pts[5]!.mix).toEqual({ L01: expect.closeTo(2, 9), L09: expect.closeTo(2, 9) });
    expect(pts[5]!.expectedNet).toBeCloseTo(lin.gainGrad[0]! * 2 + lin.gainGrad[1]! * 2, 9);
    // The low-risk lever (L09, confidence 0.9) comes in before the wide one.
    expect(pts[1]!.mix.L09!).toBeGreaterThan(pts[1]!.mix.L01!);
  });

  it('projected subgradient lands within 1 % of the LP frontier and meets every budget', async () => {
    const pg = await frontier(model, { scenarios: SCENARIOS, seed: SEED, points: 6, method: 'projected_gradient' });
    pg.detail!.points.forEach((p, i) => {
      const lp = result.detail!.points[i]!;
      expect(p.budget).toBeCloseTo(lp.budget, 6);
      expect(p.cvar95).toBeLessThanOrEqual(p.budget + budgetTol(p.budget));
      expect(p.expectedNet).toBeGreaterThanOrEqual(lp.expectedNet - 0.01 * Math.max(1, Math.abs(lp.expectedNet)));
    });
  });

  it('VaR95 and CVaR95 are the Rockafellar–Uryasev measures of the shortfall at each mix', () => {
    const draws = drawMonteCarlo(model, { iterations: SCENARIOS }, SEED);
    const p = result.detail!.points[3]!;
    const losses = Array.from({ length: SCENARIOS }, (_, s) =>
      TOY_LEVERS.reduce((t, l) => t + l.gain * (1 - draws.cells.get(`lev.realize[${l.id}]`)![s]!) * p.mix[l.id]!, 0),
    );
    const sorted = [...losses].sort((a, b) => a - b);
    const v = sorted[Math.ceil(0.95 * SCENARIOS - 1e-9) - 1]!;
    expect(p.var95).toBeCloseTo(v, 9);
    expect(p.cvar95).toBeCloseTo(v + losses.reduce((t, l) => t + Math.max(0, l - v), 0) / (0.05 * SCENARIOS), 9);
  });
});

describe('QNT-02 acceptance 2: frontier points, monotone, budgets met, efficient flags', () => {
  let result: SolverResult<'cvar_frontier'>;
  beforeAll(async () => {
    result = await frontier(toyModel(), { scenarios: 300, seed: 3, points: 5 });
  });

  it('returns points with budget, lever mix, E[net], VaR95, CVaR95, efficient flag and changes, plus the current plan', () => {
    const d = result.detail!;
    expect(d).toMatchObject({ alpha: 0.95, scenarios: 300, seed: 3 });
    for (const p of d.points) {
      expect(Object.keys(p).sort()).toEqual(['budget', 'changes', 'cvar95', 'efficient', 'expectedNet', 'mix', 'var95']);
      expect(Object.keys(p.mix)).toEqual(['L01', 'L09']);
      expect(p.var95).toBeLessThanOrEqual(p.cvar95 + 1e-12);
    }
    expect(d.current).not.toBeNull();
    // The current plan (every intensity 1) is dominated by the frontier: some point has more E for no more CVaR.
    const cur = d.current!;
    expect(d.points.some((p) => p.expectedNet >= cur.expectedNet - 1e-9 && p.cvar95 <= cur.cvar95 + 1e-9)).toBe(true);
    expect(result.status).toBe('feasible');
    expect(result.changes).toEqual([]);
    expect(result.diagnostics.seed).toBe(3);
    expect(result.metrics).toMatchObject({ points: 5, scenarios: 300, current_expected_net: cur.expectedNet, current_cvar: cur.cvar95 });
  });

  it('is monotone: budgets ascend, E[net] never falls, every point meets its budget; all efficient here', () => {
    const pts = result.detail!.points;
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i]!.budget).toBeGreaterThan(pts[i - 1]!.budget);
      expect(pts[i]!.expectedNet).toBeGreaterThanOrEqual(pts[i - 1]!.expectedNet);
      expect(pts[i]!.cvar95).toBeGreaterThanOrEqual(pts[i - 1]!.cvar95 - 1e-9);
    }
    for (const p of pts) expect(p.cvar95).toBeLessThanOrEqual(p.budget + budgetTol(p.budget));
    expect(pts.every((p) => p.efficient)).toBe(true);
  });

  it('changes are the lever-intensity inputs at each mix, as moves from the start point', () => {
    for (const p of result.detail!.points) {
      for (const c of p.changes) {
        const lever = c.cell.split('.')[1]!;
        expect(c.value).toBeCloseTo(p.mix[lever]!, 12);
      }
    }
  });

  it('efficientFlags: a point beaten on E for no more CVaR is not efficient; ties are', () => {
    const r = (expectedNet: number, cvar95: number): CvarRisk => ({ expectedNet, cvar95, var95: 0 });
    expect(efficientFlags([r(1, 1), r(2, 2), r(1.5, 2), r(2, 2), r(3, 1.5)])).toEqual([true, false, false, false, true]);
    expect(efficientFlags([r(1, 1), r(1, 1)])).toEqual([true, true]);
  });
});

describe('QNT-02 acceptance 3: deterministic for a seed; bounds from the registry', () => {
  it('the same seed gives the same result (bit for bit), another seed another scenario set', async () => {
    const model = toyModel();
    const a = await frontier(model, { scenarios: 200, seed: 5, points: 3 });
    const b = await frontier(model, { scenarios: 200, seed: 5, points: 3 });
    expect(withoutMs(b)).toEqual(withoutMs(a));
    const c = await frontier(model, { scenarios: 200, seed: 6, points: 3 });
    expect(c.detail!.points[1]!.budget).not.toBe(a.detail!.points[1]!.budget);
  });

  it('intensity bounds: every input of a lever within its decision bounds, widened to keep 1', async () => {
    const model = toyModel({
      levers: [
        // Registry max 1.5 on a start of 1: k ≤ 1.5.
        { id: 'L01', input: 'lev.L01.x', gain: 10, cost: 2, conf: 0.6, base: 1, max: 1.5 },
        // A start already past its registry max (1.2 > 0.8): k ≤ 1, the start kept.
        { id: 'L09', input: 'lev.L09.x', gain: 6, cost: 1, conf: 0.9, base: 1.2, max: 0.8 },
        // A registry min of 0.5 is the floor: k = 0 is the min, k = (3 − 0.5) / (2 − 0.5) the max.
        { id: 'L10', input: 'lev.L10.x', gain: 6, cost: 1, conf: 0.9, base: 2, max: 3, min: 0.5 },
        // An open min: the floor reads as 0 (as the builder) but the decision set cannot move below the start, so k ≥ 1.
        { id: 'L11', input: 'lev.L11.x', gain: 6, cost: 1, conf: 0.9, base: 2, max: 3, min: null },
      ],
    });
    const levers = leverIntensities(model);
    expect(levers.map((l) => [l.lever, l.lo, l.hi])).toEqual([
      ['L01', 0, 1.5],
      ['L09', 0, 1],
      ['L10', 0, expect.closeTo(2.5 / 1.5, 12)],
      ['L11', 1, 1.5],
    ]);
    expect(levers[2]!.cells[0]!.floor).toBe(0.5);
    expect(levers[3]!.cells[0]!.floor).toBe(0);
    const r = await frontier(model, { scenarios: 150, seed: 2, points: 3 });
    for (const p of r.detail!.points) {
      levers.forEach((l) => {
        expect(p.mix[l.lever]!).toBeGreaterThanOrEqual(l.lo - 1e-12);
        expect(p.mix[l.lever]!).toBeLessThanOrEqual(l.hi + 1e-12);
      });
      for (const c of p.changes) {
        const d = decisionSet(model, 'lever_intensity').find((x) => x.cell === c.cell)!;
        expect(c.value).toBeLessThanOrEqual(Math.max(d.hi, d.value) + 1e-12);
        expect(c.value).toBeGreaterThanOrEqual(d.lo - 1e-12);
      }
    }
  });

  it('user caps narrow a bound but never widen it past the registry max (the builder saves within it); a lever at its floor does not move; levers outside the members come after them', async () => {
    const model = toyModel({
      levers: [
        { id: 'L01', input: 'lev.L01.x', gain: 10, cost: 2, conf: 0.6, base: 1, max: 2 },
        { id: 'L02', input: 'lev.L02.x', gain: 1, cost: 0, conf: 0.5, base: 0, max: 1 },
        { id: 'L99', input: 'lev.L99.x', gain: 1, cost: 0, conf: 0.5, base: 1, max: 1 },
      ],
      members: ['L01', 'L02'],
      caps: new Map([['lev.L01.x', 3]]),
    });
    // A cap of 3 above the registry max 2: k stops at 2, the most the builder saves (bug fix: it was 3, an unsaveable mix).
    expect(leverIntensities(model).map((l) => [l.lever, l.hi])).toEqual([
      ['L01', 2],
      ['L99', 1],
    ]);
    // A cap below the registry max still narrows it.
    expect(leverIntensities({ ...model, caps: new Map([['lev.L01.x', 1.5]]) }).map((l) => [l.lever, l.hi])[0]).toEqual(['L01', 1.5]);
    expect(() => leverIntensities(model, ['L02'])).toThrow(/at its floor/);
    expect(leverIntensities(model, ['L99', 'L01']).map((l) => l.lever)).toEqual(['L99', 'L01']);
  });

  it('intensity → input as the builder: exactly the start at 1, floor + k (start − floor), integers rounded when saved', () => {
    const d = { value: 170, type: 'int' } as const;
    const c = { d: d as never, floor: 0 };
    expect(intensityValue(c, 1)).toBe(170);
    expect(intensityValue(c, 0.5)).toBe(85);
    expect(intensityValue(c, 1.003)).toBeCloseTo(170.51, 9);
    expect(savedValue(c, 1.003)).toBe(171);
    expect(savedValue({ d: { value: 0.25, type: 'number' } as never, floor: 0 }, 1.4)).toBeCloseTo(0.35, 12);
  });
});

describe('QNT-02 parameters, failed lanes, cancel, trace', () => {
  it('rejects bad parameters with BAD_PARAMS', async () => {
    const model = toyModel();
    const bad = async (params: CvarFrontierParams) => {
      const e = await frontier(model, params).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e, JSON.stringify(params)).toBeInstanceOf(SolverError);
      expect((e as SolverError).code).toBe('BAD_PARAMS');
    };
    await bad({ points: 1 });
    await bad({ points: 2.5 });
    await bad({ scenarios: 0 });
    await bad({ seed: -1 });
    await bad({ alpha: 0 });
    await bad({ alpha: 1 });
    await bad({ alpha: Number.NaN });
    await bad({ output: 'res.nope' });
    await bad({ method: 'simplex' as never });
    await bad({ levers: [] });
    await bad({ levers: ['L01', 'L01'] });
    await bad({ levers: ['L42'] });
  });

  it('a model without lever-intensity inputs is BAD_MODEL', async () => {
    const model = toyModel({ levers: [{ id: 'L01', input: 'lev.L01.x', gain: 1, cost: 0, conf: 0.5, base: 0, max: 1 }] });
    await expect(frontier(model, { scenarios: 10 })).rejects.toMatchObject({ code: 'BAD_MODEL' });
  });

  it('a named subset of levers: the others keep their start values', async () => {
    const r = await frontier(toyModel(), { scenarios: 120, seed: 1, points: 2, levers: ['L09'] });
    for (const p of r.detail!.points) {
      expect(Object.keys(p.mix)).toEqual(['L09']);
      expect(p.changes.every((c) => c.cell === 'lev.L09.x')).toBe(true);
    }
  });

  it('scenarios whose lanes the engine fails are left out and counted; a failed plan lane or every scenario failing raises', async () => {
    const lossy = toyModel({ fail: (read) => read('lev.realize[L01]') < 0.15 });
    const r = await frontier(lossy, { scenarios: 300, seed: 4, points: 3 });
    expect(r.detail!.scenarios).toBeLessThan(300);
    expect(r.detail!.scenarios).toBeGreaterThan(200);
    expect(r.metrics.scenarios).toBe(r.detail!.scenarios);
    for (const p of r.detail!.points) expect(Number.isFinite(p.cvar95) && Number.isFinite(p.expectedNet)).toBe(true);

    await expect(frontier(toyModel({ fail: (read) => read('lev.realize[L01]') === 1 }), { scenarios: 20 })).rejects.toThrow('failed');
    await expect(frontier(toyModel({ fail: (read) => read('lev.realize[L01]') !== 1 }), { scenarios: 20 })).rejects.toThrow('toy lane');
  });

  it('a cancel lands between batches and returns the points so far', async () => {
    const ac = new AbortController();
    const r = await frontier(
      toyModel(),
      { scenarios: 200, seed: 1, points: 6 },
      {
        signal: ac.signal,
        onTrace: (e) => {
          if (e.note?.startsWith('point 3/')) ac.abort();
        },
      },
    );
    expect(r.status).toBe('cancelled');
    const pts = r.detail!.points;
    expect(pts.length).toBeGreaterThanOrEqual(2);
    expect(pts.length).toBeLessThan(6);
    expect(r.metrics.points).toBe(pts.length);
  });

  it('streams a bounded trace: iteration, E[net], incumbent, CVaR against the budget, samples; a final event', async () => {
    const events: SolverTrace[] = [];
    const progress: number[] = [];
    const r = await frontier(toyModel(), { scenarios: 200, seed: 1, points: 4 }, { onTrace: (e) => events.push(e), progress: (f) => progress.push(f), progressIntervalMs: 0 });
    expect(events.length).toBeGreaterThan(4);
    for (let i = 1; i < events.length; i++) expect(events[i]!.iter).toBeGreaterThanOrEqual(events[i - 1]!.iter);
    for (const e of events) {
      expect(Number.isFinite(e.objective) && Number.isFinite(e.bestSoFar)).toBe(true);
      expect(e.constraints[0]!.name).toBe('cvar');
      expect(e.samples).toBeGreaterThan(0);
      expect(e.note).toMatch(/^[^\n]+$/);
    }
    const sweep = events.filter((e) => e.note?.startsWith('point 2/'));
    expect(sweep.length).toBeGreaterThan(0);
    expect(sweep[0]!.constraints[0]!.limit).toBeCloseTo(r.detail!.points[1]!.budget, 12);
    expect(events.find((e) => e.note?.startsWith('min CVaR'))!.constraints[0]!.limit).toBeNull();
    const last = events[events.length - 1]!;
    expect(last.note).toBe('frontier of 4 points');
    expect(last.objective).toBe(r.detail!.points[3]!.expectedNet);
    expect(progress[progress.length - 1]).toBe(1);
    for (let i = 1; i < progress.length; i++) expect(progress[i]!).toBeGreaterThanOrEqual(progress[i - 1]!);
    // The trace changes nothing.
    const quiet = await frontier(toyModel(), { scenarios: 200, seed: 1, points: 4 });
    expect(withoutMs(quiet)).toEqual(withoutMs(r));
  });
});

describe('QNT-02 smoke on the seed tenant (small sample count)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = withDecisionBounds(await seedModel('C'), REFERENCE_DECISION_BOUNDS);
  });

  it('levers and intensity bounds from the reference decision bounds', () => {
    const levers = leverIntensities(model);
    expect(levers.map((l) => l.lever)).toEqual(model.members.lever!.map((m) => m.id));
    const hi = Object.fromEntries(levers.map((l) => [l.lever, l.hi]));
    // Bug fix: the reference bound takes lev.L01.cut 0.25 → 0.35, past its registry max 0.3, which the builder refuses to
    // save; k now stops at the registry max (0.25 → 0.3), so every frontier mix is saveable (was 1.4).
    expect(hi.L01).toBeCloseTo(1.2, 12);
    expect(hi.L05).toBe(1); // lev.L05.bf already at its cap
    expect(hi.L09).toBeCloseTo(300 / 170, 12);
    expect(levers.every((l) => l.lo === 0)).toBe(true);
  });

  it('runs 3 points on 120 scenarios: monotone, budgets met, current plan reported, integer inputs saved whole', async () => {
    const t0 = performance.now();
    const r = await frontier(model, { scenarios: 120, points: 3 });
    const ms = performance.now() - t0;
    const pts = r.detail!.points;
    expect(pts).toHaveLength(3);
    for (let i = 1; i < pts.length; i++) expect(pts[i]!.expectedNet).toBeGreaterThanOrEqual(pts[i - 1]!.expectedNet - 0.05);
    // Integer inputs (lev.L09.n) are rounded when saved, so a budget holds up to that rounding.
    for (const p of pts) expect(p.cvar95).toBeLessThanOrEqual(p.budget + 0.05);
    expect(pts[2]!.expectedNet).toBeGreaterThan(r.detail!.current!.expectedNet);
    const ints = new Set(model.bundle.variables.filter((v) => v.type === 'int').map((v) => v.id));
    const movable = new Set(decisionSet(model, 'lever_intensity').map((d) => d.cell));
    for (const p of pts) {
      for (const c of p.changes) {
        expect(movable.has(c.cell)).toBe(true);
        if (ints.has(c.cell)) expect(Number.isInteger(c.value)).toBe(true);
      }
    }
    expect(ms).toBeLessThan(30_000);
  }, 60_000);
});
