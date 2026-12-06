/**
 * CNF-01: `confidence`, the target confidence test.
 *
 * The start point (the plan) is stressed by independent stress families (`stress-priors.json`: slippage, vendor
 * pushback, FX, inflation). Each family is one common shock drawn from its triangular prior (min / mode / max,
 * editable per run) and applied to every cell of its target variables: `scale` multiplies the cell, `add` adds to
 * it; families on the same cell compose in list order; the result is rounded for an integer input and kept in the
 * registry range. FX has no input of its own in the IT cost model, so the data maps it onto the cost growth input
 * it shares with inflation (see the priors file); no engine formula is involved.
 *
 * The base uncertainty of the Monte Carlo sampler (SOL-06: lever realisation, start slip, pool growth, ...) is drawn
 * too (`drawMonteCarlo`, 2N futures: the A and B draw of every row), and the stress families are layered on top of
 * the sampled value of a cell, so the mean agrees with the bad-year plan's expected net (`robust_plan`) up to
 * sampling noise. The base draw of a row is one more Saltelli factor ({@link BASE_ID}), reported with the families.
 *
 * The stress shocks are centred on the mean of their prior (`add`: x + d − mean, `scale`: x · d / mean): the families
 * add spread around the expected case and do not move it, so one scenario has one expected net across the app.
 *
 * Design: a Saltelli design of N rows over the k families (plus the base factor) (as `sobol`: scrambled Halton uniforms, matrices A, B and
 * A_B^i), so one engine run gives both answers. The 2N outputs of A and B are the sample of the exceedance curve
 * P(output ≥ s) (a survival function over an evenly spaced grid of s: non-increasing by construction), the
 * probability at the bar and the percentiles; Jansen's estimators (`jansen`, QNT-03) on the same outputs give the
 * first-order and total variance contributions of each family, whose three largest totals are the top drivers.
 * Rows with a failed lane are left out. Pure: the model and the engine only.
 */
import type { CellKey } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { SolverCancelled, SolverError } from '../errors';
import type { SolverModel } from '../model';
import { drawMonteCarlo, inverse, splitCell } from '../problems/monte-carlo/draw';
import { percentile } from '../problems/monte-carlo/stats';
import type { ProblemSolver, SolverRun } from '../run';
import type { ConfidenceParams, DriverRow, ExceedancePoint, SolverOutcome, StressPrior } from '../types';
import { CONFIDENCE_DEFAULTS as DEFAULTS } from './defaults';
import { ScrambledHalton } from './halton';
import { jansen, type SaltelliOutputs } from './sobol';
import { resolvePriors } from './stress-priors';

const AB = 2;
/** Points of a triangular range (min, mode, max): its mean is their average. */
const TRIANGLE_POINTS = 3;
/** Percentiles reported (numpy-style, in percent). */
const P_LO = 10;
const P_MID = 50;
const P_HI = 90;
/** Minimum grid points of a curve. */
const MIN_GRID = 2;

/** The Saltelli factor of the sampler's own uncertainty, ranked with the stress families. */
export const BASE_ID = 'base';
const BASE_LABEL = 'Model uncertainty';

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `confidence: ${message}`);
const isCount = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;
const engineCell = (cell: CellKey): CellKey => cell.replace(/\[\]$/, '');

/** A family and the cells it moves. */
interface Family {
  readonly prior: StressPrior;
  /** Mean of the triangular prior: the shock is centred on it (see the header). */
  readonly mean: number;
  readonly cells: ReadonlySet<CellKey>;
}

/** Every cell a family moves, with how each family's draw composes onto it (list order). */
interface CellPlan {
  readonly cell: CellKey;
  readonly start: number;
  readonly steps: readonly { readonly family: number; readonly effect: 'scale' | 'add' }[];
  readonly clip: (x: number) => number;
}

function plan(model: SolverModel, priors: readonly StressPrior[], sampled: ReadonlyMap<CellKey, unknown>): { families: Family[]; cells: CellPlan[] } {
  const vars = new Map(model.bundle.variables.map((v) => [v.id, v]));
  const byCell = new Map<CellKey, { family: number; effect: 'scale' | 'add' }[]>();
  const families: Family[] = [];
  for (const prior of priors) {
    const cells = new Set<CellKey>();
    for (const t of prior.targets) {
      for (const key of model.base.values.keys()) {
        if (splitCell(key).id !== t.variable) continue;
        cells.add(key);
      }
    }
    if (cells.size === 0) continue; // a family whose variables this tenant does not have
    const f = families.length;
    families.push({ prior, mean: (prior.min + prior.mode + prior.max) / TRIANGLE_POINTS, cells });
    for (const t of prior.targets) {
      for (const key of cells) {
        if (splitCell(key).id !== t.variable) continue;
        const list = byCell.get(key) ?? [];
        list.push({ family: f, effect: t.effect });
        byCell.set(key, list);
      }
    }
  }
  if (families.length === 0) throw new SolverError('BAD_MODEL', 'confidence: the model has none of the stress families\' variables');
  const clipOf = (v: VariableDef | undefined) => (raw: number): number => {
    let x = raw;
    if (v?.type === 'int') x = Math.round(x);
    if (v?.min != null && x < v.min) x = v.min;
    if (v?.max != null && x > v.max) x = v.max;
    return x;
  };
  for (const cell of sampled.keys()) if (!byCell.has(cell)) byCell.set(cell, []);
  const cells = [...byCell].sort(([a], [b]) => (a < b ? -1 : 1)).map(([cell, steps]): CellPlan => ({
    cell,
    start: model.base.get(cell),
    steps,
    clip: clipOf(vars.get(splitCell(cell).id)),
  }));
  return { families, cells };
}

interface Settings {
  readonly samples: number;
  readonly seed: number;
  readonly output: CellKey;
  readonly bar: number;
  readonly grid: number;
  readonly priors: readonly StressPrior[];
}

function settings(run: SolverRun<'confidence'>, p: ConfidenceParams | undefined): Settings {
  const samples = p?.samples ?? DEFAULTS.samples;
  const seed = p?.seed ?? DEFAULTS.seed;
  const grid = p?.grid ?? DEFAULTS.grid;
  const output = engineCell(p?.output ?? DEFAULTS.output);
  if (!isCount(samples, MIN_GRID)) throw bad(`samples ${String(samples)} is not an integer ≥ ${MIN_GRID}`);
  if (!isCount(seed, 0)) throw bad(`seed ${String(seed)} is not a non-negative integer`);
  if (!isCount(grid, MIN_GRID)) throw bad(`grid ${String(grid)} is not an integer ≥ ${MIN_GRID}`);
  if (!run.model.base.has(output)) throw bad(`output ${output} is not a cell of the model`);
  const bar = p?.bar ?? (run.model.base.has(DEFAULTS.barCell) ? run.model.base.get(DEFAULTS.barCell) : Number.NaN);
  if (!Number.isFinite(bar)) throw bad('bar: give the bar, the model has no default one');
  return { samples, seed, output, bar, grid, priors: resolvePriors(p?.priors) };
}

/** Share of `sorted` (ascending) that is ≥ s. */
function exceedance(sorted: Float64Array, s: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < s) lo = mid + 1;
    else hi = mid;
  }
  return (sorted.length - lo) / sorted.length;
}

/** The exceedance curve over `grid` evenly spaced levels between the smallest and the largest output. */
export function exceedanceCurve(values: ArrayLike<number>, grid: number): ExceedancePoint[] {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length === 0) return [];
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  return Array.from({ length: grid }, (_, i) => {
    const s = lo + ((hi - lo) * i) / (grid - 1);
    return { s, p: exceedance(sorted, s) };
  });
}

/** Families by total index, then the three leading ones. */
export function rankDrivers(families: readonly { id: string; label: string }[], first: ArrayLike<number>, total: ArrayLike<number>): DriverRow[] {
  return families
    .map((f, i): DriverRow => ({ id: f.id, label: f.label, first: first[i]!, total: total[i]! }))
    .sort((a, b) => b.total - a.total || 0);
}

class Test {
  readonly k: number;
  readonly N: number;
  readonly out: SaltelliOutputs;
  readonly valid: Int32Array;
  count = 0;
  done = 0;
  lanes = 0;
  firstError: unknown;
  /** Running P(≥ bar) numerator over the valid rows (A and B). */
  constructor(
    readonly families: readonly Family[],
    readonly cells: readonly CellPlan[],
    readonly s: Settings,
    /** The sampler's draws, 2N per sampled cell (A in 0..N-1, B in N..2N-1); the base factor is the last one. */
    readonly base: ReadonlyMap<CellKey, Float64Array>,
  ) {
    this.k = families.length + (base.size > 0 ? 1 : 0);
    this.N = s.samples;
    this.out = { k: this.k, yA: new Float64Array(this.N), yB: new Float64Array(this.N), yAB: new Float64Array(this.k * this.N) };
    this.valid = new Int32Array(this.N);
  }

  get rows(): Int32Array {
    return this.valid.subarray(0, this.count);
  }

  /** The pooled outputs of A and B over the valid rows. */
  pooled(): Float64Array {
    const out = new Float64Array(AB * this.count);
    this.rows.forEach((j, r) => {
      out[AB * r] = this.out.yA[j]!;
      out[AB * r + 1] = this.out.yB[j]!;
    });
    return out;
  }

  async evaluate(run: SolverRun<'confidence'>, onBatch: (fraction: number) => void): Promise<void> {
    const { k, N } = this;
    const nf = this.families.length;
    const hasBase = this.base.size > 0;
    const per = k + AB;
    const rowsPerBatch = Math.max(1, Math.floor(DEFAULTS.batchSize / per));
    const halton = new ScrambledHalton(AB * nf, this.s.seed, 'confidence:halton');
    const u = new Float64Array(AB * nf);
    const dA = new Float64Array(nf);
    const dB = new Float64Array(nf);
    const tri = (f: number, x: number) => {
      const p = this.families[f]!.prior;
      return inverse({ type: 'triangular', min: p.min, mode: p.mode, max: p.max }, x, undefined);
    };
    for (let start = 0; start < N; start += rowsPerBatch) {
      const end = Math.min(N, start + rowsPerBatch);
      const size = (end - start) * per;
      // Draw of family f in lane m of row j: A in lane 0, B in lane 1, A_B^i = A with i from B.
      const draws = this.families.map(() => new Float64Array(size));
      // Row index of the sampler's draw in each lane: A and B of the row; only the base factor's lane takes B's.
      const baseRow = new Int32Array(size);
      for (let j = start; j < end; j++) {
        halton.point(j + 1, u);
        for (let f = 0; f < nf; f++) {
          dA[f] = tri(f, u[f]!);
          dB[f] = tri(f, u[nf + f]!);
        }
        const at = (j - start) * per;
        for (let f = 0; f < nf; f++) {
          const lane = draws[f]!;
          lane.fill(dA[f]!, at, at + per);
          lane[at + 1] = dB[f]!;
          lane[at + AB + f] = dB[f]!;
        }
        baseRow.fill(j, at, at + per);
        baseRow[at + 1] = N + j;
        if (hasBase) baseRow[at + AB + nf] = N + j;
      }
      const values = new Map<CellKey, Float64Array>();
      for (const c of this.cells) {
        const lane = new Float64Array(size);
        const sampled = this.base.get(c.cell);
        for (let m = 0; m < size; m++) {
          let x = sampled === undefined ? c.start : sampled[baseRow[m]!]!;
          for (const st of c.steps) {
            const d = draws[st.family]![m]!;
            const mean = this.families[st.family]!.mean;
            x = st.effect === 'scale' ? (mean === 0 ? x * d : (x * d) / mean) : x + d - mean;
          }
          lane[m] = c.clip(x);
        }
        values.set(c.cell, lane);
      }
      const res = await run.evaluateBatch({ size, values });
      this.lanes += size;
      const y = res.values.get(this.s.output) ?? new Float64Array(size).fill(run.model.base.get(this.s.output));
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
        for (let f = 0; f < k; f++) this.out.yAB[f * N + j] = y[at + AB + f]!;
        this.valid[this.count] = j;
        this.count += 1;
      }
      this.done = end;
      onBatch(end / N);
    }
  }
}

function outcomeOf(run: SolverRun<'confidence'>, t: Test): SolverOutcome<'confidence'> {
  const { s } = t;
  const pooled = t.pooled();
  const sorted = Float64Array.from(pooled).sort();
  const e = jansen(t.out, t.rows);
  const meta = [...t.families.map((f) => ({ id: f.prior.id, label: f.prior.label })), ...(t.k > t.families.length ? [{ id: BASE_ID, label: BASE_LABEL }] : [])];
  const families = rankDrivers(meta, e.first, e.total);
  const drivers = families.slice(0, DEFAULTS.drivers);
  const pBar = exceedance(sorted, s.bar);
  const p10 = percentile(sorted, P_LO);
  const p50 = percentile(sorted, P_MID);
  const p90 = percentile(sorted, P_HI);
  return {
    status: 'feasible',
    changes: [],
    metrics: {
      [s.output]: run.model.base.get(s.output),
      bar: s.bar,
      p_at_bar: pBar,
      mean: e.mean,
      p10,
      p50,
      p90,
      samples: t.count,
      evaluations: t.lanes,
    },
    seed: s.seed,
    detail: {
      output: s.output,
      samples: t.count,
      seed: s.seed,
      bar: s.bar,
      pBar,
      mean: e.mean,
      p10,
      p50,
      p90,
      curve: exceedanceCurve(pooled, s.grid),
      priors: t.families.map((f) => f.prior),
      drivers,
      families,
    },
  };
}

/** The `confidence` problem (registered in `PROBLEMS`). */
export const confidenceProblem: ProblemSolver<'confidence'> = async (run, params) => {
  const s = settings(run, params);
  // The sampler's own uncertainty first, so a cell it draws and a family stresses is stressed from the drawn value.
  const base = drawMonteCarlo(run.model, { iterations: AB * s.samples }, s.seed).cells;
  const { families, cells } = plan(run.model, s.priors, base);
  const t = new Test(families, cells, s, base);
  try {
    await t.evaluate(run, (f) => {
      run.progress(f, `${t.done}/${t.N} samples`);
      if (t.count < AB) return;
      run.trace(() => {
        const pooled = t.pooled();
        const sorted = Float64Array.from(pooled).sort();
        const p = exceedance(sorted, s.bar);
        return {
          iter: Math.ceil(t.done / Math.max(1, Math.floor(DEFAULTS.batchSize / (t.k + AB)))),
          objective: p,
          bestSoFar: p,
          constraints: [{ name: 'p_at_bar', value: p, limit: null }],
          samples: t.lanes,
          note: `${t.done}/${t.N} samples`,
        };
      });
    });
  } catch (err) {
    if (err instanceof SolverCancelled && t.count > 0) run.partial(outcomeOf(run, t));
    throw err;
  }
  if (t.count === 0) throw t.firstError ?? new SolverError('BAD_MODEL', 'confidence: every design row failed');
  const outcome = outcomeOf(run, t);
  const p = outcome.detail!.pBar;
  run.trace(() => ({ iter: t.done, objective: p, bestSoFar: p, constraints: [{ name: 'p_at_bar', value: p, limit: null }], samples: t.lanes, note: `curve of ${t.count * AB} futures` }), true);
  run.progress(1);
  return outcome;
};
