/* eslint-disable no-magic-numbers -- solver defaults and numerical method settings of QNT-02, documented one by one */
/**
 * `cvar_frontier` defaults (QNT-02). Every one is a default only: `CvarFrontierParams` overrides the first
 * group per run. The method settings tune the sequential linearisation (see `frontier.ts`) and are not
 * business numbers.
 */
import type { CellKey } from '@glidepath/engine';
import { MONTE_CARLO_DEFAULTS } from '../problems/monte-carlo/defaults';
import type { CvarFrontierMethod } from '../types';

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
