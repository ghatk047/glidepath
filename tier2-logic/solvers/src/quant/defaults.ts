/* eslint-disable no-magic-numbers -- solver defaults and numerical method settings of QNT-02 and QNT-03, documented one by one */
/**
 * `cvar_frontier` defaults (QNT-02) and `sobol` defaults (QNT-03). Every one is a default only: the problem's
 * params override the first group per run. The method settings tune the numerics (see `frontier.ts`,
 * `sobol.ts`) and are not business numbers.
 */
import type { CellKey } from '@glidepath/engine';
import { MONTE_CARLO_DEFAULTS } from '../problems/monte-carlo/defaults';
import type { CvarFrontierMethod, SobolSampler } from '../types';

export interface CvarFrontierDefaults {
  /** Frontier points (risk budgets). */
  readonly points: number;
  /** Monte Carlo scenarios in the set. */
  readonly scenarios: number;
  /** Seed of the scenario set when the caller gives none: the Monte Carlo default, so a run is reproducible. */
  readonly seed: number;
  /** Tail level of VaR and CVaR. */
  readonly alpha: number;
  /** Cell maximised. */
  readonly output: CellKey;
  readonly method: CvarFrontierMethod;
  /** Most outer (re-linearisation) iterations per anchor or frontier point. */
  readonly outerIterations: number;
  /** First trust radius of a phase, as a fraction of each lever's intensity range. */
  readonly trustInit: number;
  /** The trust radius never grows past this fraction of the range. */
  readonly trustMax: number;
  /** A phase stops when its trust radius falls below this fraction of the range. */
  readonly trustMin: number;
  /** Finite-difference step of the per-scenario gradients, as a fraction of each lever's intensity range. */
  readonly fdStep: number;
  /** A phase stops when an accepted step improves its objective by less than this, relative to 1 + |objective|. */
  readonly convergeTol: number;
  /** Bisection steps of the line search back to the budget when a step overshoots it. */
  readonly lineSteps: number;
}

export const CVAR_FRONTIER_DEFAULTS: CvarFrontierDefaults = {
  points: 8,
  scenarios: 1000,
  seed: MONTE_CARLO_DEFAULTS.seed,
  alpha: 0.95,
  output: 'res.net',
  method: 'lp',
  outerIterations: 12,
  trustInit: 0.5,
  trustMax: 1,
  trustMin: 1 / 32,
  fdStep: 1e-3,
  convergeTol: 1e-6,
  lineSteps: 6,
};

export interface SobolDefaults {
  /** Cell analysed. */
  readonly output: CellKey;
  /** Uncertain inputs analysed when the caller names none (the largest one-at-a-time swings). */
  readonly top: number;
  /** Base sample size N: the run costs N × (inputs + 2) engine lanes (49,152 for 10 inputs, under a second on the seed tenant). */
  readonly samples: number;
  /** Bootstrap resamples of the confidence intervals. */
  readonly bootstrap: number;
  /** Confidence level of the intervals. */
  readonly confidence: number;
  /** Seed of the design and the bootstrap when the caller gives none: the Monte Carlo default, so a run is reproducible. */
  readonly seed: number;
  readonly sampler: SobolSampler;
  /** Engine lanes per batch (whole design rows of A, B and every A_B^i; a cancel lands between batches). */
  readonly batchSize: number;
  /** Quantiles of an input's distribution the screening swing is taken between (low, high). */
  readonly screenLow: number;
  readonly screenHigh: number;
  /** Inputs whose running indices a trace event reports (the leading ones by total index). */
  readonly traceInputs: number;
}

export const SOBOL_DEFAULTS: SobolDefaults = {
  output: 'res.net',
  top: 10,
  samples: 4096,
  bootstrap: 500,
  confidence: 0.95,
  seed: MONTE_CARLO_DEFAULTS.seed,
  sampler: 'halton',
  batchSize: 2000,
  screenLow: 0.05,
  screenHigh: 0.95,
  traceInputs: 5,
};

/** `robust_plan` defaults (CNF-01): the bad-year plan. Method settings are those of `cvar_frontier`. */
export interface RobustPlanDefaults {
  /** Scenarios in the set ("~5,000 simulated futures"). */
  readonly scenarios: number;
  readonly seed: number;
  /** Tail level: 0.95 = the worst 5 %. */
  readonly alpha: number;
  readonly output: CellKey;
  /** The cell whose start value is the bar when the caller gives none: the gross bar to clear (formula graph `res.bar`). */
  readonly barCell: CellKey;
  readonly method: CvarFrontierMethod;
}

export const ROBUST_PLAN_DEFAULTS: RobustPlanDefaults = {
  scenarios: 5000,
  seed: MONTE_CARLO_DEFAULTS.seed,
  alpha: 0.95,
  output: 'res.net',
  barCell: 'res.bar',
  method: 'lp',
};

/** `confidence` defaults (CNF-01): the target confidence test. The stress ranges themselves are data (`stress-priors.json`). */
export interface ConfidenceDefaults {
  /** Base sample size N: 2N points on the exceedance curve, N × (families + 2) engine lanes. */
  readonly samples: number;
  readonly seed: number;
  readonly output: CellKey;
  /** The cell whose start value is the bar the probability is read at. */
  readonly barCell: CellKey;
  /** Points of the exceedance grid. */
  readonly grid: number;
  /** Leading drivers reported. */
  readonly drivers: number;
  /** Engine lanes per batch (whole design rows; a cancel lands between batches). */
  readonly batchSize: number;
}

export const CONFIDENCE_DEFAULTS: ConfidenceDefaults = {
  samples: 1500,
  seed: MONTE_CARLO_DEFAULTS.seed,
  output: 'res.net',
  barCell: 'res.bar',
  grid: 41,
  drivers: 3,
  batchSize: 2000,
};
