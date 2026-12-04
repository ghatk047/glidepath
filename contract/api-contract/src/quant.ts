import { z } from 'zod';
import { CellKey, MemberKey, OneLine, ScenarioId } from './ids';

/**
 * Quant solvers (NXT-02 for the QNT epic): two worker problems added to `extensionProblems` and run through the
 * existing solver-run routes (`POST /api/t/:tenant/solver-runs` with `spec.problem` `cvar_frontier` or `sobol`;
 * QNT-04's "POST /solve"), plus the `SolverTrace` iteration log that rides on WS `job` messages.
 *
 * This file is a leaf (ids only) so `solvers.ts` and `ws.ts` can both import it.
 * Optional parameters are tier 2's to default (seeded, from the registry and solver defaults), never tier 1's.
 */

// ---------------------------------------------------------------------------
// cvar_frontier (QNT-02)
// ---------------------------------------------------------------------------

/**
 * CVaR efficient frontier over lever intensities: for each of `points` risk budgets, maximise E[`output`]
 * subject to CVaR at `alpha` ≤ budget over a seeded Monte Carlo scenario set.
 */
export const CvarFrontierParams = z.object({
  /** Number of risk budgets (frontier points). */
  points: z.number().int().min(2).optional(),
  /** Monte Carlo scenarios in the set. */
  scenarios: z.number().int().positive().optional(),
  seed: z.number().int().nonnegative().optional(),
  /** Tail level, e.g. 0.95. */
  alpha: z.number().gt(0).lt(1).optional(),
  /** `lever` members the frontier may move; absent = every lever in the decision set. */
  levers: z.array(MemberKey).min(1).optional(),
  /** Cell maximised; absent = `res.net[]`. */
  output: CellKey.optional(),
  method: z.enum(['lp', 'projected_gradient']).optional(),
});
export type CvarFrontierParams = z.infer<typeof CvarFrontierParams>;

/** Risk measures of one lever mix ($M; VaR and CVaR as shortfall of `output`, larger = riskier). */
const riskShape = {
  expectedNet: z.number(),
  var95: z.number(),
  cvar95: z.number(),
};

export const FrontierPoint = z.object({
  /** The CVaR budget this point was solved for. */
  budget: z.number(),
  /** `lever` member key → intensity. */
  mix: z.record(MemberKey, z.number()),
  ...riskShape,
  /** false when another point has higher E[net] for no more CVaR. */
  efficient: z.boolean(),
  /** The scenario saved at this point, when the run saves. */
  scenarioId: ScenarioId.nullable(),
});
export type FrontierPoint = z.infer<typeof FrontierPoint>;

export const CvarFrontierDetail = z.object({
  problem: z.literal('cvar_frontier'),
  alpha: z.number().gt(0).lt(1),
  scenarios: z.number().int().positive(),
  seed: z.number().int().nonnegative(),
  points: z.array(FrontierPoint),
  /** The start scenario's own position, to mark on the scatter. */
  current: z.object(riskShape).nullable(),
});
export type CvarFrontierDetail = z.infer<typeof CvarFrontierDetail>;

// ---------------------------------------------------------------------------
// sobol (QNT-03)
// ---------------------------------------------------------------------------

/** Sobol indices by Saltelli sampling with Jansen estimators and bootstrap confidence intervals. */
export const SobolParams = z.object({
  /** Cell analysed; absent = `res.net[]`. */
  output: CellKey.optional(),
  /** Inputs to rank; absent = the top `top` of the tornado. */
  inputs: z.array(CellKey).min(1).optional(),
  top: z.number().int().positive().optional(),
  /** Base sample size N (the run costs N × (inputs + 2) evaluations). */
  samples: z.number().int().positive().optional(),
  bootstrap: z.number().int().positive().optional(),
  /** Confidence level of the intervals, e.g. 0.95. */
  confidence: z.number().gt(0).lt(1).optional(),
  seed: z.number().int().nonnegative().optional(),
});
export type SobolParams = z.infer<typeof SobolParams>;

export const SobolInterval = z.object({ lo: z.number(), hi: z.number() });

export const SobolRow = z.object({
  input: CellKey,
  label: OneLine,
  first: z.number(),
  total: z.number(),
  firstCi: SobolInterval,
  totalCi: SobolInterval,
});
export type SobolRow = z.infer<typeof SobolRow>;

export const SobolDetail = z.object({
  problem: z.literal('sobol'),
  output: CellKey,
  samples: z.number().int().positive(),
  bootstrap: z.number().int().positive(),
  confidence: z.number().gt(0).lt(1),
  seed: z.number().int().nonnegative(),
  /** Sorted by `total`, largest first (tier 2 sorts). */
  rows: z.array(SobolRow),
});
export type SobolDetail = z.infer<typeof SobolDetail>;

// ---------------------------------------------------------------------------
// SolverTrace (QNT-01)
// ---------------------------------------------------------------------------

export const TraceConstraint = z.object({
  name: z.string().min(1),
  value: z.number(),
  /** The bound it is held to; null for a reported quantity with no bound. */
  limit: z.number().nullable(),
});
export type TraceConstraint = z.infer<typeof TraceConstraint>;

/**
 * One iteration log row of a solver (min-risk, blend, Monte Carlo, frontier, Sobol), emitted at a bounded rate.
 * `samples` counts evaluations so far (for samples/sec); `note` is tier 2's one-line comment.
 */
export const SolverTrace = z.object({
  iter: z.number().int().nonnegative(),
  objective: z.number(),
  bestSoFar: z.number(),
  constraints: z.array(TraceConstraint),
  samples: z.number().int().nonnegative().optional(),
  note: OneLine.optional(),
});
export type SolverTrace = z.infer<typeof SolverTrace>;
