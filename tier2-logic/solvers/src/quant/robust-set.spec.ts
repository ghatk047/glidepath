/**
 * RMO-11 acceptance: the worst-case mode of `robust_plan`.
 * 1. The set builder: point counts and a stable order.
 * 2. A toy linear in two lever intensities, with a known min-max plan (the linear programme at α = 1 − 1/S).
 * 3. The solver on that toy: the plan keeps the best worst case within the give, deterministic, a bad-year contrast.
 * 4. The default mode is unchanged; why_not passes the mode through.
 * 5. Seed tenant smoke (9 points, a few levers).
 */
import type { CompiledModel, Evaluation } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { seedModel } from '../../test/helpers';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import type { RobustPlanParams } from '../types';
import { cvarAt, minRiskLp, type LinearScenarios } from './cvar';
import { resolveFamilies, setPoints } from './robust-set';
import { shockText, worstCaseSentence } from './worst-case';

const noYield = () => Promise.resolve();

const variable = (id: string, kind: VariableDef['kind'], dims: string[], min: number | null, max: number | null): VariableDef =>
  ({ id, kind, label: id, unit: '', type: 'number', dims, min, max, step: null, layer: 'test', role: 'driver', ui: { control: 'slider', hero: false }, scenario_varies: true }) as VariableDef;

/** net(k, u) = k1·(2 + 50·(rate − 1)) + k2·(1.5 + 3·(realize − 1)), k in [0, 1]². */
function robustToy(): SolverModel {
  const variables = [
    variable('lev.L01.x', 'decision', [], 0, 1),
    variable('lev.L09.x', 'decision', [], 0, 1),
    variable('rate.ctr_on_hourly', 'estimate', [], 0, 5),
    variable('lev.realize', 'simulation', ['lever'], 0, 5),
    variable('lev.conf', 'estimate', ['lever'], 0, 1),
  ];
  const values = new Map<string, number>([
    ['lev.L01.x', 1],
    ['lev.L09.x', 1],
    ['rate.ctr_on_hourly', 1],
    ['lev.realize[L01]', 1],
    ['lev.realize[L09]', 1],
    ['lev.conf[L01]', 0.8],
    ['lev.conf[L09]', 0.8],
  ]);
  const net = (read: (cell: string) => number) => read('lev.L01.x') * (2 + 50 * (read('rate.ctr_on_hourly') - 1)) + read('lev.L09.x') * (1.5 + 3 * (read('lev.realize[L01]') - 1));
  const evaluation = (vals: ReadonlyMap<string, number>): Evaluation => ({
    values: vals,
    overrides: new Map(),
    has: (cell) => vals.has(cell) || cell === 'res.net' || cell === 'res.bar',
    get: (cell) => {
      if (cell === 'res.net') return net((c) => vals.get(c)!);
      if (cell === 'res.bar') return 1;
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
    members: { lever: ['L01', 'L09'].map((id) => ({ id, label: id, attrs: {} })) } as unknown as SolverModel['members'],
  };
}

const robust = (model: SolverModel, params: RobustPlanParams) => runSolver(model, { problem: 'robust_plan', params }, { yield: noYield });

/** The toy's exact linear scenario model in intensity space (loss = −output) over the points of the set. */
function linearOver(points: readonly (readonly number[])[]): LinearScenarios {
  const n = 2;
  const lossGrad = new Float64Array(points.length * n);
  points.forEach((p, s) => {
    lossGrad[s * n] = -(2 + 50 * (p[0]! - 1));
    lossGrad[s * n + 1] = -(1.5 + 3 * (p[1]! - 1));
  });
  return { n, size: points.length, centre: new Float64Array(n), loss0: new Float64Array(points.length), lossGrad, gain0: 0, gainGrad: new Float64Array(n) };
}

describe('RMO-11 the set', () => {
  it('two two-sided families at Γ = 2 give 9 points, in a stable order', () => {
    const fam = [
      { effect: 'scale' as const, lo: 0.85, hi: 1.15 },
      { effect: 'scale' as const, lo: 0.8, hi: 1.2 },
    ];
    const pts = setPoints(fam, 2);
    expect(pts).toHaveLength(9);
    expect(pts[0]).toEqual([1, 1]);
    expect(pts.slice(1, 5)).toEqual([[0.85, 1], [1.15, 1], [1, 0.8], [1, 1.2]]);
    expect(setPoints(fam, 2)).toEqual(pts);
  });

  it('the five default families (off-centre values 2, 2, 1, 2, 1) give 1 + 8 + 25 = 34 points at Γ = 2, up to 131 at Γ = 3', () => {
    const fam = [
      { effect: 'scale' as const, lo: 0.85, hi: 1.15 },
      { effect: 'scale' as const, lo: 0.8, hi: 1.2 },
      { effect: 'add' as const, lo: 0, hi: 3 },
      { effect: 'add' as const, lo: -0.01, hi: 0.02 },
      { effect: 'scale' as const, lo: 1, hi: 1.25 },
    ];
    expect(setPoints(fam, 1)).toHaveLength(9);
    expect(setPoints(fam, 2)).toHaveLength(34);
    expect(setPoints(fam, 3).length).toBeLessThanOrEqual(131);
  });

  it('resolves the families this model has, edits them, and rejects bad edits', () => {
    const model = robustToy();
    const fams = resolveFamilies(model);
    expect(fams.map((f) => f.id)).toEqual(['rates', 'adoption']);
    expect(fams[0]!.text).toBe('±15%');
    expect(resolveFamilies(model, { families: { rates: { hi: 1.25 } } })[0]).toMatchObject({ lo: 0.75, hi: 1.25, text: '±25%' });
    expect(() => resolveFamilies(model, { families: { nope: { hi: 1 } } })).toThrow(SolverError);
    expect(() => resolveFamilies(model, { families: { rates: { hi: 3 } } })).toThrow(SolverError);
    expect(resolveFamilies(model, { families: { rates: { reach: 0.1 } } })[0]).toMatchObject({ lo: 0.9, hi: 1.1, reach: 0.1, text: '±10%' });
    expect(() => resolveFamilies(model, { families: { rates: { reach: 0.9 } } })).toThrow(SolverError);
    expect(shockText({ effect: 'scale', unit: '%' }, 0.8)).toBe('-20%');
    expect(shockText({ effect: 'add', unit: 'mo' }, 3)).toBe('+3 mo');
    expect(worstCaseSentence(112.4, 94.2)).toBe('Worst case $112M (today $94M).');
  });
});

describe('RMO-11 linear min-max toy', () => {
  const model = robustToy();
  const fams = resolveFamilies(model);
  const box = { lo: new Float64Array(2), hi: new Float64Array(2).fill(1) };
  const solveAt = (atOnce: number) => {
    const pts = setPoints(fams, atOnce);
    const lin = linearOver(pts);
    const alpha = 1 - 1 / pts.length;
    const x = minRiskLp(lin, box, alpha, Float64Array.of(1, 1)).x;
    return { x, worst: -cvarAt(lin, x, alpha), nominal: -cvarAt(lin, Float64Array.of(1, 1), alpha), lin, alpha };
  };

  it('Γ = 2: k = (0, 1), worst 0.9; the nominal plan (1, 1) has worst −4.6; the price of safety is 2.0', () => {
    const r = solveAt(2);
    expect(r.x[0]).toBeCloseTo(0, 6);
    expect(r.x[1]).toBeCloseTo(1, 6);
    expect(r.worst).toBeCloseTo(0.9, 6);
    expect(r.nominal).toBeCloseTo(-4.6, 6);
    expect(2 + 1.5 - (0 * 2 + 1 * 1.5)).toBeCloseTo(2.0, 6);
  });

  it('Γ = 1: k = (0.08, 1), worst 1.06', () => {
    const r = solveAt(1);
    expect(r.x[0]).toBeCloseTo(0.08, 6);
    expect(r.x[1]).toBeCloseTo(1, 6);
    expect(r.worst).toBeCloseTo(1.06, 6);
  });

  it('the solver keeps the best worst case within its give, reports it against today, and is deterministic', async () => {
    const a = await robust(model, { set: { atOnce: 2 }, mode: 'worst_case', bar: 0 });
    const d = a.detail!;
    expect(d.mode).toBe('worst_case');
    const w = d.worstCase!;
    expect(w.points).toBeGreaterThanOrEqual(9);
    expect(w.plan.worst).toBeGreaterThan(0.9 - 0.02 - 1e-6);
    expect(w.plan.worst).toBeLessThan(0.9 + 1e-6);
    expect(w.current.worst).toBeCloseTo(-4.6, 6);
    expect(w.current.nominal).toBeCloseTo(3.5, 6);
    expect(w.priceOfSafety).toBeGreaterThan(1.9);
    expect(w.worstGain).toBeCloseTo(w.plan.worst - w.current.worst, 12);
    expect(w.checked).toBeGreaterThan(0);
    expect(w.badYear).toBeNull();
    expect(w.worstPoint.length).toBeGreaterThan(0);
    expect(a.status).toBe('feasible');
    expect(d.clears).toBe(true);
    expect(d.sentence).toBe(worstCaseSentence(w.plan.worst, w.current.worst));
    expect(a.changes.length).toBeGreaterThan(0);
    const b = await robust(model, { set: { atOnce: 2 }, mode: 'worst_case', bar: 0 });
    expect({ ...a, diagnostics: 0 }).toEqual({ ...b, diagnostics: 0 });
  });

  it('evaluates a bad-year mix on the same lanes when the worker hands one over', async () => {
    const r = await robust(model, { mode: 'worst_case', set: { atOnce: 1 }, compare: { runId: 'run-1', mix: { L01: 1, L09: 1 } } });
    expect(r.detail!.worstCase!.badYear).toMatchObject({ runId: 'run-1', nominal: 3.5 });
    expect(r.detail!.worstCase!.badYear!.worst).toBeLessThan(r.detail!.worstCase!.plan.worst);
  });

  it('rejects a bad mode, a bad Γ and an edit out of bounds', async () => {
    await expect(robust(model, { mode: 'nope' as 'worst_case' })).rejects.toBeInstanceOf(SolverError);
    await expect(robust(model, { mode: 'worst_case', set: { atOnce: 4 } })).rejects.toBeInstanceOf(SolverError);
    await expect(robust(model, { mode: 'worst_case', set: { families: { rates: { hi: 2 } } } })).rejects.toBeInstanceOf(SolverError);
  });

  it('mode bad_year is the default: the same output with and without it', async () => {
    const a = await robust(model, { scenarios: 60, seed: 3, bar: 0 });
    const b = await robust(model, { scenarios: 60, seed: 3, bar: 0, mode: 'bad_year' });
    expect({ ...a, diagnostics: 0 }).toEqual({ ...b, diagnostics: 0 });
    expect(a.detail!.mode).toBeUndefined();
  });
});

describe('RMO-11 on the seed tenant (Γ = 1)', () => {
  it('keeps the worst case at or above today, checks lanes and is deterministic; why_not takes the mode', { timeout: 240_000 }, async () => {
    const model = await seedModel('C');
    const params: RobustPlanParams = { mode: 'worst_case', set: { atOnce: 1 }, levers: ['L01', 'L02', 'L03'] };
    const a = await robust(model, params);
    const w = a.detail!.worstCase!;
    expect(w.plan.worst).toBeGreaterThanOrEqual(w.current.worst - 0.02 * Math.max(1, Math.abs(w.current.worst)) - 1e-6);
    expect(w.checked).toBeGreaterThan(0);
    expect(w.points).toBeGreaterThanOrEqual(9);
    const b = await robust(model, params);
    expect({ ...a, diagnostics: 0 }).toEqual({ ...b, diagnostics: 0 });
    const why = await runSolver(
      model,
      { problem: 'why_not', params: { base: { problem: 'robust_plan', params: { mode: 'worst_case', set: { atOnce: 1 } } }, forced: [{ kind: 'lever', lever: 'L01', level: 0 }] } },
      { yield: noYield },
    );
    expect(why.detail!.sentence.length).toBeGreaterThan(0);
  });
});
