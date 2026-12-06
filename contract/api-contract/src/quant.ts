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
// robust_plan (CNF-01): a plan that survives a bad year
// ---------------------------------------------------------------------------

/** RMO-11: edits of the worst-case set: a family's `reach` (a symmetric family keeps lo and hi equally far from its centre), or lo / hi. */
export const RobustSetParams = z.object({
  families: z.record(z.string().min(1), z.object({ reach: z.number().min(0).optional(), lo: z.number().optional(), hi: z.number().optional() })).optional(),
  /** Most families off centre at once (Γ). */
  atOnce: z.number().int().min(1).max(3).optional(),
});
export type RobustSetParams = z.infer<typeof RobustSetParams>;

/**
 * Maximise E[`output`] over lever intensities subject to the average of the worst `1 − alpha` of the futures
 * (CVaR of the absolute outcome) being at least `bar`, on a seeded Monte Carlo set (5,000 futures by default).
 * An absent `bar` is the start scenario's gross bar to clear; tier 2 defaults every optional field. The plan
 * comes back as `SolverResult.changes`, so `save: true` on the run saves it as a scenario like any solver result.
 */
export const RobustPlanParams = z.object({
  /** The floor the worst-case average must clear, $M. */
  bar: z.number().optional(),
  scenarios: z.number().int().positive().optional(),
  seed: z.number().int().nonnegative().optional(),
  /** Tail level, e.g. 0.95 for the worst 5 %. */
  alpha: z.number().gt(0).lt(1).optional(),
  /** `lever` members the plan may move; absent = every lever in the decision set. */
  levers: z.array(MemberKey).min(1).optional(),
  output: CellKey.optional(),
  method: z.enum(['lp', 'projected_gradient']).optional(),
  /**
   * RMO-11: `worst_case` protects against every point of a drawn set, with no probabilities (`set`); absent =
   * `bad_year`, the Monte Carlo plan above.
   */
  mode: z.enum(['bad_year', 'worst_case']).optional(),
  set: RobustSetParams.optional(),
  /** RMO-11, set by tier 2 on a worst-case run: the bad-year plan the answer is contrasted with. Ignored from a caller. */
  compare: z.object({ runId: z.string().min(1) }).optional(),
});
export type RobustPlanParams = z.infer<typeof RobustPlanParams>;

/** RMO-11: one family of the worst-case set as this tenant's model has it (tier 2's data). */
export const RobustFamily = z.object({
  id: z.string().min(1),
  label: OneLine,
  unit: z.enum(['%', 'mo', 'pts']),
  lo: z.number(),
  hi: z.number(),
  symmetric: z.boolean(),
  /** Stepper extents of `reach`. */
  bounds: z.object({ lo: z.number(), hi: z.number(), step: z.number().positive() }),
  /** How far the adverse side is from the centre (the half-width of a symmetric family): the stepper's value. */
  reach: z.number(),
  /** The reach as the chip shows it (`±15%`, `+3 mo`). */
  text: OneLine,
});
export type RobustFamily = z.infer<typeof RobustFamily>;

/** RMO-11: `GET /api/t/:tenant/quant/robust-set?scenarioId`: the families and Γ a worst-case run starts from. */
export const RobustSet = z.object({ families: z.array(RobustFamily), atOnce: z.number().int().min(1).max(3) });
export type RobustSet = z.infer<typeof RobustSet>;
export const RobustSetQuery = z.object({ scenarioId: ScenarioId });
export type RobustSetQuery = z.infer<typeof RobustSetQuery>;

/** RMO-11: what a mix delivers over the points of the set, $M. */
export const WorstCaseFigures = z.object({ worst: z.number(), average: z.number(), nominal: z.number() });
export type WorstCaseFigures = z.infer<typeof WorstCaseFigures>;

export const WorstCaseDetail = z.object({
  families: z.array(RobustFamily),
  atOnce: z.number().int().min(1).max(3),
  points: z.number().int().positive(),
  /** Lanes the adversarial check evaluated. */
  checked: z.number().int().nonnegative(),
  plan: WorstCaseFigures,
  current: WorstCaseFigures,
  /** The newest bad-year plan of this scenario on the same set; null when there is none. */
  badYear: z.object({ runId: z.string().min(1), worst: z.number(), nominal: z.number() }).nullable(),
  /** The point of the set where the plan does worst: the families off centre and where. */
  worstPoint: z.array(z.object({ id: z.string().min(1), label: OneLine, at: z.number(), text: OneLine })),
  /** Worst of the plan minus worst of today: what the plan lifts the worst case by. */
  worstGain: z.number(),
  /** Nominal of today minus nominal of the plan; negative when the plan is also better in the expected case. */
  priceOfSafety: z.number(),
});
export type WorstCaseDetail = z.infer<typeof WorstCaseDetail>;

/** What a lever mix delivers over the futures, $M. */
export const PlanFigures = z.object({
  expectedNet: z.number(),
  /** Share of the futures whose output is at least the bar. */
  pClear: z.number().min(0).max(1),
  /** Average of the worst `1 − alpha` of the futures. */
  worstAvg: z.number(),
});
export type PlanFigures = z.infer<typeof PlanFigures>;

export const RobustPlanDetail = z.object({
  problem: z.literal('robust_plan'),
  bar: z.number(),
  alpha: z.number().gt(0).lt(1),
  scenarios: z.number().int().positive(),
  seed: z.number().int().nonnegative(),
  /** false when no mix of the levers lifts the worst-case average to the bar: `plan` is then the best reachable. */
  clears: z.boolean(),
  plan: PlanFigures,
  /** The start scenario, on the same futures. */
  current: PlanFigures,
  /** `lever` member key → intensity (1 = the start scenario's values). */
  mix: z.record(MemberKey, z.number()),
  /** One line: what the plan clears in a bad year (worst case mode: what its worst outcome is). */
  sentence: OneLine,
  /** RMO-11: absent = `bad_year`. */
  mode: z.literal('worst_case').optional(),
  worstCase: WorstCaseDetail.optional(),
});
export type RobustPlanDetail = z.infer<typeof RobustPlanDetail>;

// ---------------------------------------------------------------------------
// confidence (CNF-01): the target confidence test
// ---------------------------------------------------------------------------

/**
 * Stress the start scenario with slippage, vendor pushback, FX and inflation (tier 2's data: the families, their
 * target inputs and default ranges). `priors` edits a family's range by family id; absent fields keep the default.
 */
export const ConfidenceParams = z.object({
  priors: z.record(z.string().min(1), z.object({ min: z.number().optional(), mode: z.number().optional(), max: z.number().optional() })).optional(),
  /** Base sample size N: 2N points on the curve. */
  samples: z.number().int().min(2).optional(),
  seed: z.number().int().nonnegative().optional(),
  output: CellKey.optional(),
  /** The bar the probability is read at, $M; absent = the start scenario's gross bar. */
  bar: z.number().optional(),
  /** Points of the exceedance grid. */
  grid: z.number().int().min(2).optional(),
});
export type ConfidenceParams = z.infer<typeof ConfidenceParams>;

/** A stress family and the range it was run with. */
export const StressPrior = z.object({
  id: z.string().min(1),
  label: OneLine,
  /** A registry-style unit (`months`, `x`, `%`) for display. */
  unit: z.string(),
  min: z.number(),
  mode: z.number(),
  max: z.number(),
  /** Extent and step of the range editor. */
  bounds: z.object({ lo: z.number(), hi: z.number(), step: z.number().positive() }),
});
export type StressPrior = z.infer<typeof StressPrior>;

/** P(output ≥ s) at one savings level. */
export const ExceedancePoint = z.object({ s: z.number(), p: z.number().min(0).max(1) });
export type ExceedancePoint = z.infer<typeof ExceedancePoint>;

/** One family's share of the output's variance (Sobol indices). */
export const DriverRow = z.object({ id: z.string().min(1), label: OneLine, first: z.number(), total: z.number() });
export type DriverRow = z.infer<typeof DriverRow>;

export const ConfidenceDetail = z.object({
  problem: z.literal('confidence'),
  output: CellKey,
  samples: z.number().int().positive(),
  seed: z.number().int().nonnegative(),
  bar: z.number(),
  /** P(output ≥ bar). */
  pBar: z.number().min(0).max(1),
  mean: z.number(),
  p10: z.number(),
  p50: z.number(),
  p90: z.number(),
  /** s ascending over the grid; p non-increasing. */
  curve: z.array(ExceedancePoint),
  /** The ranges the run used. */
  priors: z.array(StressPrior),
  /** The three leading families by total index, largest first. */
  drivers: z.array(DriverRow),
  /** Every family's indices, largest total first. */
  families: z.array(DriverRow),
});
export type ConfidenceDetail = z.infer<typeof ConfidenceDetail>;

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
