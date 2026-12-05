/**
 * QNT-03 acceptance: `sobol` through `runSolver`.
 * 1. Ishigami function: first-order and total indices within tolerance of the analytical values, intervals that
 *    contain them; an additive model's indices are its variance shares and sum to 1.
 * 2. The estimator core (Jansen) on known numbers, the bootstrap, the scrambled Halton sequence, the quantile of a
 *    Monte Carlo marginal.
 * 3. Deterministic for a seed; the trace changes nothing; parameters, failed lanes, cancel, trace.
 * 4. Smoke on the seed tenant (engine batch mode, small sample count).
 */
import { REFERENCE_DECISION_BOUNDS } from '@glidepath/spec';
import type { BatchInput, CompiledModel, Evaluation } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { beforeAll, describe, expect, it } from 'vitest';
import { seedModel } from '../../test/helpers';
import { withDecisionBounds } from '../decision-sets';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { cellQuantile, drawMonteCarlo, resolveDists } from '../problems/monte-carlo/draw';
import { Stream } from '../problems/monte-carlo/rng';
import { runSolver, type RunOptions } from '../run';
import type { SolverTrace } from '../trace';
import type { MonteCarloDist, SobolParams, SolverResult } from '../types';
import { SOBOL_DEFAULTS } from './defaults';
import { ScrambledHalton, primes } from './halton';
import { bootstrapIntervals, inputLabel, jansen, type SaltelliOutputs } from './sobol';

const noYield = () => Promise.resolve();

// ---------------------------------------------------------------------------------------------------
// A toy model: output `y` = f(inputs), each input a scalar variable
// ---------------------------------------------------------------------------------------------------

interface ToyInput {
  readonly id: string;
  readonly min: number | null;
  readonly max: number | null;
  readonly start?: number;
  readonly type?: VariableDef['type'];
  /** A registry distribution (`variable_def.dist`): makes the input part of the Monte Carlo set. */
  readonly dist?: MonteCarloDist;
}

interface ToyOptions {
  /** Fails a lane (its output NaN, an error recorded). */
  readonly fail?: (read: (id: string) => number) => boolean;
  /** Counts engine batches. */
  readonly batches?: { n: number };
}

function toyModel(inputs: readonly ToyInput[], f: (read: (id: string) => number) => number, opts: ToyOptions = {}): SolverModel {
  const variables = inputs.map(
    (x) =>
      ({
        id: x.id,
        kind: 'estimate',
        label: `${x.id} label`,
        unit: '',
        type: x.type ?? 'number',
        dims: [],
        min: x.min,
        max: x.max,
        step: null,
        layer: 'test',
        role: 'driver',
        ui: { control: 'slider', hero: false },
        scenario_varies: true,
        ...(x.dist === undefined ? {} : { dist: x.dist }),
      }) as VariableDef,
  );
  const values = new Map(inputs.map((x) => [x.id, x.start ?? 0]));
  const evaluation = (vals: ReadonlyMap<string, number>): Evaluation => ({
    values: vals,
    overrides: new Map(),
    has: (cell) => vals.has(cell) || cell === 'y',
    get: (cell) => {
      if (cell === 'y') return f((c) => vals.get(c)!);
      const v = vals.get(cell);
      if (v === undefined) throw new Error(`unknown cell ${cell}`);
      return v;
    },
  });
  const base = evaluation(values);
  const compiled = {
    evaluate: (v: ReadonlyMap<string, number>) => evaluation(v),
    evaluateBatch: (from: Evaluation, input: BatchInput) => {
      if (opts.batches) opts.batches.n += 1;
      const out = new Float64Array(input.size);
      const failed = new Uint8Array(input.size);
      const errors = new Map<number, Error>();
      for (let i = 0; i < input.size; i++) {
        const read = (cell: string) => input.values.get(cell)?.[i] ?? from.values.get(cell)!;
        if (opts.fail?.(read)) {
          failed[i] = 1;
          out[i] = Number.NaN;
          errors.set(i, new Error(`toy lane ${i} failed`));
        } else out[i] = f(read);
      }
      return { size: input.size, values: new Map([['y', out]]), failed, errors };
    },
  } as unknown as CompiledModel;
  return { compiled, base, bundle: { variables }, members: {} as SolverModel['members'] };
}

const sobol = (model: SolverModel, params: SobolParams = {}, options: RunOptions = {}) =>
  runSolver(model, { problem: 'sobol', params: { output: 'y', ...params } }, { yield: noYield, ...options });

const withoutMs = (r: SolverResult<'sobol'>) => ({ ...r, diagnostics: { ...r.diagnostics, ms: 0 } });

// Ishigami: f = sin x1 + a sin² x2 + b x3⁴ sin x1, x_i ~ U(−π, π); analytical indices (Saltelli et al. 2008).
const A = 7;
const B = 0.1;
const PI4 = Math.PI ** 4;
const V = (A * A) / 8 + (B * PI4) / 5 + (B * B * PI4 * PI4) / 18 + 0.5;
const V1 = 0.5 * (1 + (B * PI4) / 5) ** 2;
const V2 = (A * A) / 8;
/** The x1·x3 interaction: b² π⁸ (1/18 − 1/50). */
const V13 = (8 * B * B * PI4 * PI4) / 225;
const ISHIGAMI = {
  first: { x1: V1 / V, x2: V2 / V, x3: 0 },
  total: { x1: (V1 + V13) / V, x2: V2 / V, x3: V13 / V },
};
const ishigamiModel = (opts: ToyOptions = {}) =>
  toyModel(
    ['x1', 'x2', 'x3'].map((id) => ({ id, min: -Math.PI, max: Math.PI })),
    (x) => Math.sin(x('x1')) + A * Math.sin(x('x2')) ** 2 + B * x('x3') ** 4 * Math.sin(x('x1')),
    opts,
  );

const rowOf = (r: SolverResult<'sobol'>, input: string) => r.detail!.rows.find((row) => row.input === input)!;

describe('QNT-03 Sobol indices on the Ishigami function (Saltelli sampling, Jansen estimators)', () => {
  let r: SolverResult<'sobol'>;
  beforeAll(async () => {
    r = await sobol(ishigamiModel(), { inputs: ['x1', 'x2', 'x3'], samples: 8192, bootstrap: 300, seed: 7 });
  });

  it('the analytical values are the textbook ones (S1 0.314, S2 0.442, S3 0, ST1 0.558, ST2 0.442, ST3 0.244)', () => {
    expect(ISHIGAMI.first.x1).toBeCloseTo(0.3139, 4);
    expect(ISHIGAMI.first.x2).toBeCloseTo(0.4424, 4);
    expect(ISHIGAMI.total.x1).toBeCloseTo(0.5576, 4);
    expect(ISHIGAMI.total.x3).toBeCloseTo(0.2437, 4);
  });

  it('first-order and total indices within 0.02 of the analytical values', () => {
    for (const x of ['x1', 'x2', 'x3'] as const) {
      const row = rowOf(r, x);
      expect(Math.abs(row.first - ISHIGAMI.first[x]), `S ${x} = ${row.first}`).toBeLessThan(0.02);
      expect(Math.abs(row.total - ISHIGAMI.total[x]), `ST ${x} = ${row.total}`).toBeLessThan(0.02);
    }
  });

  it('bootstrap intervals bracket the estimate and the analytical value, and are narrow at N = 8192', () => {
    for (const x of ['x1', 'x2', 'x3'] as const) {
      const row = rowOf(r, x);
      for (const [est, ci, truth] of [
        [row.first, row.firstCi, ISHIGAMI.first[x]],
        [row.total, row.totalCi, ISHIGAMI.total[x]],
      ] as const) {
        expect(ci.lo).toBeLessThanOrEqual(est);
        expect(ci.hi).toBeGreaterThanOrEqual(est);
        expect(ci.lo - 0.005).toBeLessThanOrEqual(truth);
        expect(ci.hi + 0.005).toBeGreaterThanOrEqual(truth);
        expect(ci.hi - ci.lo).toBeLessThan(0.1);
      }
    }
  });

  it('rows sorted by total index, labels from the registry; detail and metrics describe the run', () => {
    expect(r.detail!.rows.map((row) => row.input)).toEqual(['x1', 'x2', 'x3']);
    expect(r.detail!.rows.map((row) => row.label)).toEqual(['x1 label', 'x2 label', 'x3 label']);
    expect(r.detail).toMatchObject({ output: 'y', samples: 8192, bootstrap: 300, confidence: SOBOL_DEFAULTS.confidence, seed: 7 });
    expect(r.metrics).toMatchObject({ inputs: 3, samples: 8192, samples_requested: 8192, failed: 0, evaluations: 8192 * 5 });
    expect(r.metrics.variance).toBeCloseTo(V, 0);
    expect(r.status).toBe('feasible');
    expect(r.changes).toEqual([]);
    expect(r.diagnostics.seed).toBe(7);
  });

  it('sum checks: Σ S_i ≤ 1 ≤ Σ S_Ti (interactions), S_i ≤ S_Ti per input up to sampling error', () => {
    expect(r.metrics.sum_first).toBeLessThan(1);
    expect(r.metrics.sum_total).toBeGreaterThan(1);
    expect(r.metrics.sum_first).toBeCloseTo(ISHIGAMI.first.x1 + ISHIGAMI.first.x2, 1);
    for (const row of r.detail!.rows) expect(row.first).toBeLessThanOrEqual(row.total + 0.01);
  });

  it('seeded uniforms (sampler random) land within 0.05 too', async () => {
    const u = await sobol(ishigamiModel(), { inputs: ['x1', 'x2', 'x3'], samples: 8192, bootstrap: 50, seed: 7, sampler: 'random' });
    for (const x of ['x1', 'x2', 'x3'] as const) {
      expect(Math.abs(rowOf(u, x).first - ISHIGAMI.first[x])).toBeLessThan(0.05);
      expect(Math.abs(rowOf(u, x).total - ISHIGAMI.total[x])).toBeLessThan(0.05);
    }
  });
});

describe('QNT-03 additive model: indices are the variance shares', () => {
  it('y = Σ a_i x_i with x_i ~ U(0, 1): S_i = S_Ti = a_i² / Σ a², Σ S_i = 1', async () => {
    const a = { p: 3, q: 2, r: 1, s: 0 };
    const model = toyModel(
      Object.keys(a).map((id) => ({ id, min: 0, max: 1 })),
      (x) => 10 + Object.entries(a).reduce((t, [id, w]) => t + w * x(id), 0),
    );
    const r = await sobol(model, { inputs: Object.keys(a), samples: 2048, bootstrap: 100 });
    const norm = Object.values(a).reduce((t, w) => t + w * w, 0);
    for (const [id, w] of Object.entries(a)) {
      const row = rowOf(r, id);
      expect(row.first).toBeCloseTo((w * w) / norm, 2);
      expect(row.total).toBeCloseTo((w * w) / norm, 2);
    }
    expect(r.metrics.sum_first).toBeCloseTo(1, 2);
    expect(r.metrics.sum_total).toBeCloseTo(1, 2);
    // An input with no effect: total exactly 0 (f(A) = f(A_B^i)), first-order 0 up to the estimator's noise.
    expect(rowOf(r, 's').total).toBe(0);
    expect(rowOf(r, 's').first).toBeCloseTo(0, 2);
  });

  it('an output that does not move has every index 0 (no NaN)', async () => {
    const model = toyModel([{ id: 'p', min: 0, max: 1 }], () => 4);
    const r = await sobol(model, { inputs: ['p'], samples: 16, bootstrap: 5 });
    expect(r.detail!.rows[0]).toMatchObject({ first: 0, total: 0, firstCi: { lo: 0, hi: 0 }, totalCi: { lo: 0, hi: 0 } });
    expect(r.metrics.variance).toBe(0);
  });
});

describe('QNT-03 estimator core, bootstrap, sequence and marginals', () => {
  // Two inputs, three rows: f(A), f(B), f(A_B^1), f(A_B^2).
  const o: SaltelliOutputs = {
    k: 2,
    yA: Float64Array.from([1, 2, 3]),
    yB: Float64Array.from([2, 4, 6]),
    yAB: Float64Array.from([1, 3, 5, 2, 2, 4]),
  };

  it('Jansen: S_i = (V − ½ mean (f_B − f_ABi)²) / V, S_Ti = ½ mean (f_A − f_ABi)² / V, V of the pooled outputs', () => {
    const e = jansen(o);
    const pooled = [1, 2, 3, 2, 4, 6];
    const mean = pooled.reduce((a, b) => a + b) / 6;
    const v = pooled.reduce((a, b) => a + (b - mean) ** 2, 0) / 6;
    expect(e.mean).toBeCloseTo(mean, 12);
    expect(e.variance).toBeCloseTo(v, 12);
    const sq = (x: number[]) => x.reduce((a, b) => a + b * b, 0) / x.length;
    expect(e.first[0]).toBeCloseTo((v - 0.5 * sq([2 - 1, 4 - 3, 6 - 5])) / v, 12);
    expect(e.first[1]).toBeCloseTo((v - 0.5 * sq([2 - 2, 4 - 2, 6 - 4])) / v, 12);
    expect(e.total[0]).toBeCloseTo((0.5 * sq([1 - 1, 2 - 3, 3 - 5])) / v, 12);
    expect(e.total[1]).toBeCloseTo((0.5 * sq([1 - 2, 2 - 2, 3 - 4])) / v, 12);
    // A row list (repeats allowed) is the same as the rows it names.
    const twice = jansen(o, [0, 0, 1, 1, 2, 2]);
    expect(twice.first[0]).toBeCloseTo(e.first[0]!, 12);
    expect(jansen(o, []).variance).toBe(0);
  });

  it('bootstrap: seeded, lo ≤ hi, narrower with more rows', () => {
    const big: SaltelliOutputs = { k: 1, yA: new Float64Array(400), yB: new Float64Array(400), yAB: new Float64Array(400) };
    const s = new Stream(3, 'test');
    for (let j = 0; j < 400; j++) {
      big.yA[j] = s.uniform();
      big.yB[j] = s.uniform();
      big.yAB[j] = big.yB[j]! + 0.1 * s.uniform();
    }
    const all = Int32Array.from({ length: 400 }, (_, j) => j);
    const ci = bootstrapIntervals(big, all, 200, 0.9, 1);
    expect(ci).toEqual(bootstrapIntervals(big, all, 200, 0.9, 1));
    expect(ci.first[0]!.lo).toBeLessThanOrEqual(ci.first[0]!.hi);
    const few = bootstrapIntervals(big, all.subarray(0, 40), 200, 0.9, 1);
    expect(few.first[0]!.hi - few.first[0]!.lo).toBeGreaterThan(ci.first[0]!.hi - ci.first[0]!.lo);
    expect(bootstrapIntervals(big, all, 200, 0.9, 2)).not.toEqual(ci);
  });

  it('scrambled Halton: primes as bases, values inside (0, 1), each projection evenly spread, seeded', () => {
    expect(primes(6)).toEqual([2, 3, 5, 7, 11, 13]);
    const h = new ScrambledHalton(6, 1);
    const n = 1024;
    const bins = Array.from({ length: 6 }, () => new Array<number>(16).fill(0));
    const u = new Float64Array(6);
    for (let i = 1; i <= n; i++) {
      h.point(i, u);
      for (let d = 0; d < 6; d++) {
        expect(u[d]! > 0 && u[d]! < 1).toBe(true);
        bins[d]![Math.floor(u[d]! * 16)]! += 1;
      }
    }
    // A low-discrepancy projection: every bin within a few points of n / 16 (iid uniforms would stray by ~8).
    for (const b of bins) for (const c of b) expect(Math.abs(c - n / 16)).toBeLessThanOrEqual(3);
    expect(Array.from(new ScrambledHalton(6, 1).point(5, new Float64Array(6)))).toEqual(Array.from(h.point(5, new Float64Array(6))));
    expect(Array.from(new ScrambledHalton(6, 2).point(5, new Float64Array(6)))).not.toEqual(Array.from(h.point(5, new Float64Array(6))));
    expect(() => h.point(0, u)).toThrow(SolverError);
    expect(() => new ScrambledHalton(0, 1)).toThrow(SolverError);
  });

  it('cellQuantile is the Monte Carlo draw of a cell for the same uniform (uncorrelated cells of the seed tenant)', async () => {
    const model = await seedModel('C');
    const draws = drawMonteCarlo(model, { iterations: 50 }, 11);
    const dists = resolveDists(model, {});
    for (const cell of ['pool.growth[cloud]', 'lev.start[L03]']) {
      const u = new Stream(11, `cell:${cell}`).uniforms(50);
      const q = cellQuantile(model, cell, dists.get(cell)!);
      expect(Array.from(u, (x) => q(x))).toEqual(Array.from(draws.cells.get(cell)!));
    }
    // A realisation draw (confidence beta) is inside the registry range; an unknown cell is refused.
    const real = cellQuantile(model, 'lev.realize[L01]', dists.get('lev.realize[L01]')!);
    expect(real(0.5)).toBeGreaterThan(0);
    expect(() => cellQuantile(model, 'nope[x]', dists.get('lev.realize[L01]')!)).toThrow(SolverError);
  });

  it('labels: member labels before the registry label; the id when a label is missing', () => {
    const model = { members: { lever: [{ id: 'L01', label: 'Demand\nmanagement' }] } } as unknown as SolverModel;
    const v = { label: 'Realisation', dims: ['lever'] } as unknown as VariableDef;
    expect(inputLabel(model, v, 'lev.realize[L01]')).toBe('Demand management · Realisation');
    expect(inputLabel(model, v, 'lev.realize[L99]')).toBe('L99 · Realisation');
    expect(inputLabel(model, undefined, 'x')).toBe('x');
  });
});

describe('QNT-03 determinism, inputs, parameters, failed lanes, cancel, trace', () => {
  it('the same seed gives the same result (bit for bit), another seed other numbers; the trace changes nothing', async () => {
    const p = { inputs: ['x1', 'x2', 'x3'], samples: 256, bootstrap: 50, seed: 5 };
    const a = await sobol(ishigamiModel(), p);
    const b = await sobol(ishigamiModel(), p, { onTrace: () => undefined });
    expect(withoutMs(b)).toEqual(withoutMs(a));
    const c = await sobol(ishigamiModel(), { ...p, seed: 6 });
    expect(rowOf(c, 'x1').first).not.toBe(rowOf(a, 'x1').first);
  });

  it('inputs absent: the top uncertain inputs (registry distributions) by one-at-a-time swing, ranked by total index', async () => {
    const u = (id: string) => ({ id, min: 0, max: 1, start: 0.5, dist: { type: 'uniform', min: 0, max: 1 } as MonteCarloDist });
    const model = toyModel([u('a'), u('b'), u('c'), u('d'), { id: 'e', min: 0, max: 1 }], (x) => 5 * x('a') + x('b') + 3 * x('d') + 9 * x('e'));
    const r = await sobol(model, { top: 2, samples: 512, bootstrap: 20 });
    // `e` has no distribution, so it is not uncertain; `c` does not move the output.
    expect(r.detail!.rows.map((row) => row.input)).toEqual(['a', 'd']);
    expect(rowOf(r, 'a').total).toBeCloseTo(25 / 34, 1);
    // 2 screening lanes per candidate, then N (k + 2).
    expect(r.metrics.evaluations).toBe(2 * 4 + 512 * 4);
    // Fewer candidates than top: every one of them.
    expect((await sobol(model, { top: 10, samples: 64, bootstrap: 5 })).detail!.rows).toHaveLength(4);
    // A named input without a distribution is uniform over its registry range; the wire form of a cell is accepted.
    const named = await sobol(model, { inputs: ['e[]', 'a'], output: 'y[]' as never, samples: 256, bootstrap: 5 });
    expect(named.detail!.rows.map((row) => row.input)).toEqual(['e', 'a']);
    expect(named.detail!.output).toBe('y');
  });

  it('rejects bad parameters with BAD_PARAMS, a model without uncertain inputs with BAD_MODEL', async () => {
    const model = ishigamiModel();
    const bad = async (params: SobolParams, code = 'BAD_PARAMS') => {
      const e = await sobol(model, params).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(e, JSON.stringify(params)).toBeInstanceOf(SolverError);
      expect((e as SolverError).code, JSON.stringify(params)).toBe(code);
    };
    await bad({ output: 'nope' });
    await bad({ top: 0 });
    await bad({ samples: 1 });
    await bad({ bootstrap: 0 });
    await bad({ confidence: 1 });
    await bad({ seed: -1 });
    await bad({ sampler: 'grid' as never });
    await bad({ batchSize: 0 });
    await bad({ inputs: [] });
    await bad({ inputs: ['x1', 'x1'] });
    await bad({ inputs: ['x9'] });
    await bad({ inputs: ['y'] });
    await bad({}, 'BAD_MODEL');
    const open = toyModel([{ id: 'p', min: null, max: 1 }], (x) => x('p'));
    await expect(sobol(open, { inputs: ['p'] })).rejects.toThrow('no registry min/max');
  });

  it('an integer input without a distribution draws whole values within its range', async () => {
    const seen = new Set<number>();
    const model = toyModel([{ id: 'n', min: 1, max: 3, start: 2, type: 'int' }], (x) => {
      seen.add(x('n'));
      return x('n') ** 2;
    });
    await sobol(model, { inputs: ['n'], samples: 64, bootstrap: 5 });
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });

  it('rows a lane of which the engine failed are left out and counted; every row failing raises', async () => {
    const r = await sobol(ishigamiModel({ fail: (x) => x('x1') > 2.5 }), { inputs: ['x1', 'x2', 'x3'], samples: 512, bootstrap: 20 });
    expect(r.metrics.failed).toBeGreaterThan(0);
    expect(r.metrics.samples).toBe(512 - r.metrics.failed!);
    expect(r.detail!.samples).toBe(r.metrics.samples);
    await expect(sobol(ishigamiModel({ fail: () => true }), { inputs: ['x1'], samples: 8 })).rejects.toThrow('toy lane');
  });

  it('evaluates in engine batches of whole rows; a cancel lands between batches and returns the indices so far', async () => {
    const batches = { n: 0 };
    const p = { inputs: ['x1', 'x2', 'x3'], samples: 1000, bootstrap: 20, batchSize: 500 };
    await sobol(ishigamiModel({ batches }), p);
    expect(batches.n).toBe(Math.ceil(1000 / Math.floor(500 / 5)));

    const ac = new AbortController();
    const r = await sobol(ishigamiModel(), p, {
      signal: ac.signal,
      onTrace: (e) => {
        if (e.iter === 3) ac.abort();
      },
    });
    expect(r.status).toBe('cancelled');
    expect(r.detail!.samples).toBe(300);
    expect(r.detail!.rows).toHaveLength(3);
    expect(r.detail!.rows.every((row) => row.firstCi.lo <= row.firstCi.hi)).toBe(true);
    // Cancelled before any row: no partial result.
    const early = new AbortController();
    early.abort();
    const none = await sobol(ishigamiModel(), p, { signal: early.signal });
    expect(none).toMatchObject({ status: 'cancelled', metrics: {} });
    expect(none.detail).toBeUndefined();
  });

  it('streams a bounded trace: running indices per batch, sum of first-order indices against 1, samples; a final event', async () => {
    const events: SolverTrace[] = [];
    const progress: number[] = [];
    const r = await sobol(
      ishigamiModel(),
      { inputs: ['x1', 'x2', 'x3'], samples: 1000, bootstrap: 20, batchSize: 500 },
      { onTrace: (e) => events.push(e), progress: (f) => progress.push(f), progressIntervalMs: 0 },
    );
    expect(events).toHaveLength(10 + 1);
    events.slice(0, -1).forEach((e, i) => {
      expect(e.iter).toBe(i + 1);
      expect(e.samples).toBe((i + 1) * 500);
      expect(e.note).toBe(`${(i + 1) * 100}/1000 samples`);
      expect(e.constraints[0]).toMatchObject({ name: 'sum_first', limit: 1 });
      expect(e.constraints.map((c) => c.name)).toEqual(['sum_first', 'variance', expect.stringMatching(/^first /), expect.stringMatching(/^total /), expect.any(String), expect.any(String), expect.any(String), expect.any(String)]);
      expect(e.objective).toBe(e.bestSoFar);
    });
    const last = events.at(-1)!;
    expect(last.note).toBe('indices of 3 inputs from 1000 samples');
    expect(last.objective).toBe(r.detail!.rows[0]!.total);
    expect(progress.at(-1)).toBe(1);
    for (let i = 1; i < progress.length; i++) expect(progress[i]!).toBeGreaterThanOrEqual(progress[i - 1]!);
    // traceLimit bounds the stream (the final event comes on top).
    const few: SolverTrace[] = [];
    await sobol(ishigamiModel(), { inputs: ['x1', 'x2', 'x3'], samples: 1000, bootstrap: 5, batchSize: 500 }, { onTrace: (e) => few.push(e), traceLimit: 2 });
    expect(few).toHaveLength(3);
  });
});

describe('QNT-03 smoke on the seed tenant (engine batch mode, small sample count)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = withDecisionBounds(await seedModel('C'), REFERENCE_DECISION_BOUNDS);
  });

  it('ranks the Monte Carlo set and returns indices for the top inputs of res.net, evaluated in engine batches', async () => {
    let batches = 0;
    const counted: SolverModel = {
      ...model,
      compiled: new Proxy(model.compiled, {
        get(target, prop) {
          if (prop === 'evaluateBatch') {
            return (from: Evaluation, input: BatchInput) => {
              batches += 1;
              return target.evaluateBatch(from, input);
            };
          }
          const v = Reflect.get(target, prop) as unknown;
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      }),
    };
    const t0 = performance.now();
    const r = await runSolver(counted, { problem: 'sobol', params: { top: 4, samples: 128, bootstrap: 50, batchSize: 400 } });
    const ms = performance.now() - t0;
    const rows = r.detail!.rows;
    expect(rows).toHaveLength(4);
    expect(r.detail!.output).toBe('res.net');
    expect(rows.map((row) => row.total)).toEqual([...rows.map((row) => row.total)].sort((a, b) => b - a));
    const uncertain = new Set(resolveDists(model, {}).keys());
    for (const row of rows) {
      expect(uncertain.has(row.input)).toBe(true);
      expect(row.label.length).toBeGreaterThan(0);
      expect(row.label).not.toMatch(/\n/);
      expect(Number.isFinite(row.first) && Number.isFinite(row.total)).toBe(true);
      expect(row.total).toBeGreaterThanOrEqual(-0.05);
    }
    expect(r.metrics.variance).toBeGreaterThan(0);
    expect(r.metrics['res.net']).toBe(model.base.get('res.net'));
    // One screening batch, then batches of 66 rows × 6 lanes.
    expect(batches).toBe(1 + Math.ceil(128 / Math.floor(400 / 6)));
    expect(r.metrics.evaluations).toBe(2 * uncertain.size + 128 * 6);
    expect(ms).toBeLessThan(20_000);
  }, 60_000);

  it('named inputs, a decision input among them (uniform over its registry range)', async () => {
    const r = await runSolver(model, {
      problem: 'sobol',
      params: { inputs: ['lev.realize[L03]', 'pool.growth[cloud]', 'lev.L01.cut'], samples: 64, bootstrap: 20 },
    });
    expect(r.detail!.rows.map((row) => row.input).sort()).toEqual(['lev.L01.cut', 'lev.realize[L03]', 'pool.growth[cloud]']);
    expect(r.metrics.evaluations).toBe(64 * 5);
  }, 60_000);
});
