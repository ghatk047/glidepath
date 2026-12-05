/**
 * QNT-03: `sobol`, first-order and total Sobol indices of an output for its leading uncertain inputs.
 *
 * Inputs: the cells named in `inputs`, else the `top` uncertain inputs of the Monte Carlo set (SOL-06: every cell
 * with a distribution, `resolveDists`), ranked as a tornado over their distributions: each alone at its
 * `screenLow` and `screenHigh` quantiles in one engine batch, by |output(high) − output(low)|. An input draws from
 * its Monte Carlo marginal (`cellQuantile`: basis, integer rounding and registry clipping as the sampler does); an
 * input without one is uniform over its registry range. Sobol indices are defined for independent inputs, so the
 * marginals are sampled independently: the lever-family copula of the Monte Carlo run does not apply here.
 *
 * Design (Saltelli 2002/2010): two N × k matrices A and B of uniforms, mapped through the inputs' quantile
 * functions, and for each input i the matrix A_B^i (A with column i from B). Row j of A takes dimensions 0..k−1 and
 * row j of B dimensions k..2k−1 of point j + 1 of a scrambled Halton sequence (`halton.ts`; sampler `random`: seeded
 * uniforms instead). The output is evaluated at the N (k + 2) points in engine batches of whole rows (A, B and every
 * A_B^i of the same rows), so a cancel lands between batches with every row so far complete. A row a lane of which
 * the engine failed is left out of every estimate and counted.
 *
 * Estimators (Jansen 1999, as tabulated by Saltelli et al. 2010), with V the variance of the pooled outputs of A
 * and B: S_i = (V − ½ mean[(f(B) − f(A_B^i))²]) / V and S_Ti = ½ mean[(f(A) − f(A_B^i))²] / V. An output that does
 * not vary (V at round-off level) has every index 0. Confidence intervals: percentile bootstrap over the design's
 * rows (resampled with replacement, the indices re-estimated `bootstrap` times from a seeded stream of its own).
 * Estimates are reported as they come (a small index may come out slightly negative, a sum slightly above 1).
 *
 * Trace (QNT-01): one event per batch with the running estimates (the leading input's total index, the sum of the
 * first-order indices against its bound 1, the variance, the leading inputs' indices; `samples` = engine lanes so
 * far), computed only when the event passes, and a final one. Pure: the model and the engine only.
 */
import type { CellKey } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { SolverCancelled, SolverError } from '../errors';
import type { SolverModel } from '../model';
import { cellQuantile, resolveDists, splitCell } from '../problems/monte-carlo/draw';
import { Stream } from '../problems/monte-carlo/rng';
import { percentile } from '../problems/monte-carlo/stats';
import type { ProblemSolver, SolverRun } from '../run';
import type { SolverTrace } from '../trace';
import type { SobolInterval, SobolParams, SobolRow, SobolSampler, SolverOutcome } from '../types';
import { SOBOL_DEFAULTS as DEFAULTS } from './defaults';
import { ScrambledHalton } from './halton';

const SAMPLERS: readonly SobolSampler[] = ['halton', 'random'];
/** The two sample matrices, A and B: pooled outputs, dimensions of a design row, and the lanes A and B lead each row with. */
const AB = 2;
/** Lanes per screened input: its low and its high quantile. */
const SIDES = 2;
/** A two-sided interval leaves half the rest on each side. */
const TAILS = 2;
/** An output whose standard deviation is below this, relative to max(1, |mean|), does not vary: every index is 0. */
const FLAT_SD = 1e-12;
/** Fewest design rows a variance can be estimated from. */
const MIN_SAMPLES = 2;
const HALF = 0.5;
const PERCENT = 100;
/** Progress shares: the screening batch, the design; the bootstrap takes the rest. */
const SCREEN_SHARE = 0.05;
const DESIGN_END = 0.9;

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `sobol: ${message}`);
const isCount = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;
/** A cell as the wire names it (`res.net[]`) is the engine's `res.net`: a stored spec may carry either. */
const engineCell = (cell: CellKey): CellKey => cell.replace(/\[\]$/, '');

// ---------------------------------------------------------------------------------------------------
// The estimator core (no engine)
// ---------------------------------------------------------------------------------------------------

/** Outputs of a Saltelli design of N rows over k inputs. */
export interface SaltelliOutputs {
  readonly k: number;
  /** f(A), one per row. */
  readonly yA: Float64Array;
  /** f(B), one per row. */
  readonly yB: Float64Array;
  /** f(A_B^i) of row j at `yAB[i * N + j]`. */
  readonly yAB: Float64Array;
}

export interface SobolEstimate {
  /** S_i per input. */
  readonly first: Float64Array;
  /** S_Ti per input. */
  readonly total: Float64Array;
  /** Mean and (population) variance of the pooled outputs of A and B. */
  readonly mean: number;
  readonly variance: number;
}

/**
 * Jansen's estimators over the design rows `rows` (indices into the design, repeats allowed; absent = every row).
 * Every index is 0 for an output that does not vary.
 */
export function jansen(o: SaltelliOutputs, rows?: ArrayLike<number>): SobolEstimate {
  const N = o.yA.length;
  const n = rows === undefined ? N : rows.length;
  const row = rows === undefined ? (r: number) => r : (r: number) => rows[r]!;
  const first = new Float64Array(o.k);
  const total = new Float64Array(o.k);
  if (n === 0) return { first, total, mean: Number.NaN, variance: 0 };
  // Pooled mean and variance of f(A) and f(B), shifted by the first output for accuracy.
  const c = o.yA[row(0)]!;
  let s = 0;
  let s2 = 0;
  for (let r = 0; r < n; r++) {
    const j = row(r);
    const a = o.yA[j]! - c;
    const b = o.yB[j]! - c;
    s += a + b;
    s2 += a * a + b * b;
  }
  const m = s / (AB * n);
  const variance = Math.max(0, s2 / (AB * n) - m * m);
  const mean = c + m;
  const flat = FLAT_SD * Math.max(1, Math.abs(mean));
  if (!(variance > flat * flat)) return { first, total, mean, variance };
  for (let i = 0; i < o.k; i++) {
    const off = i * N;
    let sf = 0;
    let st = 0;
    for (let r = 0; r < n; r++) {
      const j = row(r);
      const ab = o.yAB[off + j]!;
      const dB = o.yB[j]! - ab;
      const dA = o.yA[j]! - ab;
      sf += dB * dB;
      st += dA * dA;
    }
    first[i] = (variance - (HALF * sf) / n) / variance;
    total[i] = (HALF * st) / n / variance;
  }
  return { first, total, mean, variance };
}

/**
 * Percentile bootstrap intervals at `confidence` of every input's indices: the design rows `rows` resampled with
 * replacement `reps` times from the stream `seed`/`sobol:bootstrap`, the indices re-estimated each time.
 */
export function bootstrapIntervals(
  o: SaltelliOutputs,
  rows: ArrayLike<number>,
  reps: number,
  confidence: number,
  seed: number,
): { readonly first: SobolInterval[]; readonly total: SobolInterval[] } {
  const n = rows.length;
  const s = new Stream(seed, 'sobol:bootstrap');
  const draws = new Int32Array(n);
  const F = Array.from({ length: o.k }, () => new Float64Array(reps));
  const T = Array.from({ length: o.k }, () => new Float64Array(reps));
  for (let b = 0; b < reps; b++) {
    for (let r = 0; r < n; r++) draws[r] = rows[Math.min(n - 1, Math.floor(s.uniform() * n))]!;
    const e = jansen(o, draws);
    for (let i = 0; i < o.k; i++) {
      F[i]![b] = e.first[i]!;
      T[i]![b] = e.total[i]!;
    }
  }
  const lo = (PERCENT * (1 - confidence)) / TAILS;
  const hi = (PERCENT * (1 + confidence)) / TAILS;
  const interval = (x: Float64Array): SobolInterval => {
    const sorted = x.sort();
    return { lo: percentile(sorted, lo), hi: percentile(sorted, hi) };
  };
  return { first: F.map(interval), total: T.map(interval) };
}

// ---------------------------------------------------------------------------------------------------
// Parameters and inputs
// ---------------------------------------------------------------------------------------------------

interface Settings {
  readonly output: CellKey;
  readonly top: number;
  readonly samples: number;
  readonly bootstrap: number;
  readonly confidence: number;
  readonly seed: number;
  readonly sampler: SobolSampler;
  readonly batchSize: number;
}

function settings(model: SolverModel, params: SobolParams | undefined): Settings {
  const p = params ?? {};
  const output = engineCell(p.output ?? DEFAULTS.output);
  const top = p.top ?? DEFAULTS.top;
  const samples = p.samples ?? DEFAULTS.samples;
  const bootstrap = p.bootstrap ?? DEFAULTS.bootstrap;
  const confidence = p.confidence ?? DEFAULTS.confidence;
  const seed = p.seed ?? DEFAULTS.seed;
  const sampler = p.sampler ?? DEFAULTS.sampler;
  const batchSize = p.batchSize ?? DEFAULTS.batchSize;
  if (!model.base.has(output)) throw bad(`output ${output} is not a cell of the model`);
  if (!isCount(top, 1)) throw bad(`top ${String(top)} is not a positive integer`);
  if (!isCount(samples, MIN_SAMPLES)) throw bad(`samples ${String(samples)} is not an integer ≥ ${MIN_SAMPLES}`);
  if (!isCount(bootstrap, 1)) throw bad(`bootstrap ${String(bootstrap)} is not a positive integer`);
  if (typeof confidence !== 'number' || !(confidence > 0 && confidence < 1)) throw bad(`confidence ${String(confidence)} is not in (0, 1)`);
  if (!isCount(seed, 0)) throw bad(`seed ${String(seed)} is not a non-negative integer`);
  if (!SAMPLERS.includes(sampler)) throw bad(`unknown sampler ${String(sampler)}`);
  if (!isCount(batchSize, 1)) throw bad(`batchSize ${String(batchSize)} is not a positive integer`);
  return { output, top, samples, bootstrap, confidence, seed, sampler, batchSize };
}

/** One analysed input: its cell, its quantile function and its label. */
export interface SobolInput {
  readonly cell: CellKey;
  readonly quantile: (u: number) => number;
  readonly label: string;
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The input's member label(s) and registry label, one line (`Demand management · Realisation multiplier`). */
export function inputLabel(model: SolverModel, v: VariableDef | undefined, cell: CellKey): string {
  const { id, member } = splitCell(cell);
  const name = oneLine(v?.label ?? '') || id;
  if (member === undefined || member === '') return name;
  const parts = member.split(',').map((m, i) => {
    const dim = v?.dims[i];
    const found = dim === undefined ? undefined : (model.members[dim] ?? []).find((x) => x.id === m);
    const label = found?.label;
    return (typeof label === 'string' ? oneLine(label) : '') || m;
  });
  return `${parts.join(', ')} · ${name}`;
}

/** Uniform over the registry range (integers rounded), for an input the Monte Carlo set does not sample. */
function registryQuantile(v: VariableDef, cell: CellKey): (u: number) => number {
  if (v.min === null || v.max === null) throw bad(`${cell} has no Monte Carlo distribution and no registry min/max`);
  const { min, max } = v;
  return (u) => {
    const x = min + (max - min) * u;
    return v.type === 'int' ? Math.min(max, Math.max(min, Math.round(x))) : x;
  };
}

/** The candidate inputs: `cells` (checked), else every cell of the Monte Carlo set, in its order. */
function candidates(model: SolverModel, cells: readonly CellKey[] | undefined, output: CellKey): SobolInput[] {
  const vars = new Map(model.bundle.variables.map((v) => [v.id, v]));
  const dists = resolveDists(model, {});
  const of = (cell: CellKey): SobolInput => {
    const v = vars.get(splitCell(cell).id);
    if (v === undefined || !model.base.values.has(cell)) throw bad(`${cell} is not an input cell of the model`);
    const dist = dists.get(cell);
    return { cell, quantile: dist === undefined ? registryQuantile(v, cell) : cellQuantile(model, cell, dist), label: inputLabel(model, v, cell) };
  };
  if (cells !== undefined) {
    if (cells.length === 0) throw bad('inputs: name at least one input or leave it out');
    const list = cells.map(engineCell);
    if (new Set(list).size !== list.length) throw bad('inputs: an input is listed twice');
    if (list.includes(output)) throw bad(`inputs: ${output} is the output`);
    return list.map(of);
  }
  const all = [...dists.keys()].map(of);
  if (all.length === 0) throw new SolverError('BAD_MODEL', 'sobol: the model has no uncertain inputs; name the inputs');
  return all;
}

/** Output values of a batch (the start value in every lane when the batch does not report the cell: it does not move). */
function outputOf(model: SolverModel, values: ReadonlyMap<CellKey, Float64Array>, output: CellKey, size: number): Float64Array {
  return values.get(output) ?? new Float64Array(size).fill(model.base.get(output));
}

/**
 * The `top` candidates by one-at-a-time swing over [screenLow, screenHigh] (one batch, two lanes each; a failed lane
 * swings 0), largest first, ties in candidate order. All of them when there are no more than `top`.
 */
async function screen(run: SolverRun<'sobol'>, list: readonly SobolInput[], s: Settings): Promise<{ inputs: SobolInput[]; lanes: number }> {
  const size = SIDES * list.length;
  const values = new Map<CellKey, Float64Array>();
  list.forEach((c, i) => {
    const lane = new Float64Array(size).fill(run.model.base.get(c.cell));
    lane[SIDES * i] = c.quantile(DEFAULTS.screenLow);
    lane[SIDES * i + 1] = c.quantile(DEFAULTS.screenHigh);
    values.set(c.cell, lane);
  });
  const res = await run.evaluateBatch({ size, values });
  const y = outputOf(run.model, res.values, s.output, size);
  const swing = list.map((_, i) => {
    const low = SIDES * i;
    return res.failed[low] === 1 || res.failed[low + 1] === 1 ? 0 : Math.abs(y[low + 1]! - y[low]!);
  });
  const order = list.map((_, i) => i).sort((a, b) => swing[b]! - swing[a]! || a - b);
  return { inputs: order.slice(0, s.top).map((i) => list[i]!), lanes: size };
}

// ---------------------------------------------------------------------------------------------------
// The design
// ---------------------------------------------------------------------------------------------------

/** The uniforms of design rows: A in [0, k), B in [k, 2k) of each row's 2k values. */
type Uniforms = (row: number, out: Float64Array) => void;

function uniformsOf(sampler: SobolSampler, k: number, seed: number): Uniforms {
  if (sampler === 'halton') {
    const h = new ScrambledHalton(AB * k, seed, 'sobol:halton');
    return (row, out) => void h.point(row + 1, out);
  }
  const s = new Stream(seed, 'sobol:uniform');
  return (_row, out) => {
    for (let d = 0; d < AB * k; d++) out[d] = s.uniform();
  };
}

class Design {
  readonly k: number;
  readonly N: number;
  readonly out: SaltelliOutputs;
  /** Rows estimated from (a row with a failed lane is not), in order. */
  readonly valid: Int32Array;
  count = 0;
  /** Rows evaluated (valid or not). */
  done = 0;
  lanes = 0;
  batches = 0;
  firstError: unknown;

  constructor(
    readonly inputs: readonly SobolInput[],
    readonly s: Settings,
  ) {
    this.k = inputs.length;
    this.N = s.samples;
    this.out = { k: this.k, yA: new Float64Array(this.N), yB: new Float64Array(this.N), yAB: new Float64Array(this.k * this.N) };
    this.valid = new Int32Array(this.N);
  }

  /** The rows estimated from so far. */
  get rows(): Int32Array {
    return this.valid.subarray(0, this.count);
  }

  /** Evaluates every row of the design, a batch of whole rows at a time. */
  async evaluate(run: SolverRun<'sobol'>, progress: (f: number) => void, onBatch: () => void): Promise<void> {
    const { k, N, inputs } = this;
    const per = k + AB;
    const rowsPerBatch = Math.max(1, Math.floor(this.s.batchSize / per));
    const next = uniformsOf(this.s.sampler, k, this.s.seed);
    const u = new Float64Array(AB * k);
    const xA = new Float64Array(k);
    const xB = new Float64Array(k);
    for (let start = 0; start < N; start += rowsPerBatch) {
      const end = Math.min(N, start + rowsPerBatch);
      const size = (end - start) * per;
      const lanes = inputs.map(() => new Float64Array(size));
      for (let j = start; j < end; j++) {
        next(j, u);
        for (let i = 0; i < k; i++) {
          xA[i] = inputs[i]!.quantile(u[i]!);
          xB[i] = inputs[i]!.quantile(u[k + i]!);
        }
        const at = (j - start) * per;
        for (let i = 0; i < k; i++) {
          const lane = lanes[i]!;
          lane.fill(xA[i]!, at, at + per);
          lane[at + 1] = xB[i]!;
          lane[at + AB + i] = xB[i]!;
        }
      }
      const res = await run.evaluateBatch({ size, values: new Map(inputs.map((c, i) => [c.cell, lanes[i]!])) });
      this.batches += 1;
      this.lanes += size;
      const y = outputOf(run.model, res.values, this.s.output, size);
      for (let j = start; j < end; j++) {
        const at = (j - start) * per;
        let failed = false;
        for (let m = 0; m < per && !failed; m++) failed = res.failed[at + m] === 1;
        if (failed) {
          this.firstError ??= [...res.errors.values()][0];
          continue;
        }
        this.out.yA[j] = y[at]!;
        this.out.yB[j] = y[at + 1]!;
        for (let i = 0; i < k; i++) this.out.yAB[i * N + j] = y[at + AB + i]!;
        this.valid[this.count] = j;
        this.count += 1;
      }
      this.done = end;
      progress(end / N);
      onBatch();
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// The problem
// ---------------------------------------------------------------------------------------------------

/** Input indices by total index, largest first (ties in input order). */
const byTotal = (e: SobolEstimate): number[] => Array.from(e.first, (_, i) => i).sort((a, b) => e.total[b]! - e.total[a]! || a - b);
const sum = (x: Float64Array): number => x.reduce((a, b) => a + b, 0);

/** The outcome of the rows evaluated so far: point estimates, bootstrap intervals, metrics. */
function outcomeOf(run: SolverRun<'sobol'>, d: Design, screenLanes: number): SolverOutcome<'sobol'> {
  const { s, inputs } = d;
  const rows = d.rows;
  const e = jansen(d.out, rows);
  const ci = bootstrapIntervals(d.out, rows, s.bootstrap, s.confidence, s.seed);
  const sorted: SobolRow[] = byTotal(e).map((i) => ({
    input: inputs[i]!.cell,
    label: inputs[i]!.label,
    first: e.first[i]!,
    total: e.total[i]!,
    firstCi: ci.first[i]!,
    totalCi: ci.total[i]!,
  }));
  return {
    status: 'feasible',
    changes: [],
    metrics: {
      [s.output]: run.model.base.get(s.output),
      mean: e.mean,
      variance: e.variance,
      sum_first: sum(e.first),
      sum_total: sum(e.total),
      inputs: d.k,
      samples: d.count,
      samples_requested: d.N,
      failed: d.done - d.count,
      evaluations: d.lanes + screenLanes,
    },
    seed: s.seed,
    detail: { output: s.output, samples: d.count, bootstrap: s.bootstrap, confidence: s.confidence, seed: s.seed, rows: sorted },
  };
}

/** A trace event of the running estimates (built only when the event passes). */
function traceOf(d: Design, screenLanes: number, iter: number, e: SobolEstimate, note: string): SolverTrace {
  const order = byTotal(e);
  const lead = order[0]!;
  return {
    iter,
    objective: e.total[lead]!,
    bestSoFar: e.total[lead]!,
    constraints: [
      { name: 'sum_first', value: sum(e.first), limit: 1 },
      { name: 'variance', value: e.variance, limit: null },
      ...order.slice(0, DEFAULTS.traceInputs).flatMap((i) => [
        { name: `first ${d.inputs[i]!.cell}`, value: e.first[i]!, limit: null },
        { name: `total ${d.inputs[i]!.cell}`, value: e.total[i]!, limit: null },
      ]),
    ],
    samples: d.lanes + screenLanes,
    note,
  };
}

/** The `sobol` problem (registered in `PROBLEMS`). */
export const sobolProblem: ProblemSolver<'sobol'> = async (run, params) => {
  const s = settings(run.model, params);
  const listed = candidates(run.model, params?.inputs, s.output);
  let inputs = listed;
  let screenLanes = 0;
  const screening = params?.inputs === undefined;
  if (screening) {
    const screened = await screen(run, listed, s);
    inputs = screened.inputs;
    screenLanes = screened.lanes;
    run.progress(SCREEN_SHARE, 'inputs ranked');
  }
  const from = screening ? SCREEN_SHARE : 0;
  const d = new Design(inputs, s);
  try {
    await d.evaluate(
      run,
      (f) => run.progress(from + (DESIGN_END - from) * f, `${d.done}/${d.N} samples`),
      () => {
        if (d.count === 0) return;
        run.trace(() => traceOf(d, screenLanes, d.batches, jansen(d.out, d.rows), `${d.done}/${d.N} samples`));
      },
    );
  } catch (err) {
    // A cancel returns the indices of the rows so far, with their intervals.
    if (err instanceof SolverCancelled && d.count > 0) run.partial(outcomeOf(run, d, screenLanes));
    throw err;
  }
  if (d.count === 0) throw d.firstError ?? new SolverError('BAD_MODEL', 'sobol: every design row failed');
  const outcome = outcomeOf(run, d, screenLanes);
  run.trace(() => traceOf(d, screenLanes, d.batches, jansen(d.out, d.rows), `indices of ${d.k} inputs from ${d.count} samples`), true);
  run.progress(1);
  return outcome;
};
