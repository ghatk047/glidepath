/**
 * @glidepath/solvers: goal seek to Monte Carlo and Sobol, pure functions over a `CompiledModel`
 * (docs/architecture/03_engine_and_solvers.md §3). No IO.
 */

export const packageName = '@glidepath/solvers';

// SOL-01 framework: result and parameter types, decision sets, runSolver (abort, progress), ranked moves.
export type {
  BindingConstraint,
  Bounds,
  BreakevenParams,
  CellKey,
  Change,
  CvarFrontierMethod,
  CvarFrontierParams,
  CvarFrontierPoint,
  CvarRisk,
  DecisionSetId,
  GoalSeekParams,
  MinRiskMixParams,
  MonteCarloParams,
  OptimiserMethod,
  OptimiserParams,
  ParetoParams,
  ProblemId,
  RankedMove,
  ScenarioBlendParams,
  SensitivityMethod,
  SensitivityParams,
  SobolInterval,
  SobolParams,
  SobolRow,
  SobolSampler,
  SolverConstraint,
  SolverDetailMap,
  SolverDiagnostics,
  SolverObjective,
  SolverOutcome,
  SolverParamsMap,
  SolverResult,
  SolverSpec,
  SolverStatus,
  StressPresetsParams,
  VpFeasibleParams,
  WavePlanParams,
} from './types';
export { EXTENSION_PROBLEMS, PROBLEM_IDS } from './types';
export type { ReferenceScenario, SolverModel } from './model';
export { demandMonths } from './problems/demand-months';
export { ALL_VPS_KEY, referenceMetricKeys } from './problems/reference-points';
export {
  DECISION_SET_IDS,
  DECISION_SETS,
  clampToBounds,
  decisionSet,
  decisionSets,
  isHeld,
  withDecisionBounds,
} from './decision-sets';
export type { DecisionVariable } from './decision-sets';
export { runSolver, SolverRun } from './run';
export type { ProblemSolver, ProblemTable, RunOptions } from './run';
export { PROGRESS_INTERVAL_MS, ProgressThrottle, systemClock } from './progress';
export type { Clock, ProgressFn } from './progress';
// QNT-01: the solver trace protocol (iteration log).
export { TRACE_EVERY, TRACE_LIMIT, TraceThrottle, cleanTrace } from './trace';
export type { SolverTrace, TraceConstraint, TraceFn } from './trace';
export { rankMoves } from './ranked';
export type { RankOptions } from './ranked';
export { SolverCancelled, SolverError } from './errors';
export type { SolverErrorCode } from './errors';
export { PENDING_PROBLEMS, PROBLEMS } from './problems';
// SOL-07 tornado sensitivity.
export { TORNADO_CATEGORIES, defaultTornadoCategory, tornado } from './tornado';
export type { Tornado, TornadoCategory, TornadoItem, TornadoModel, TornadoOptions, TornadoPoint } from './tornado';

// SOL-02: goal seek and breakeven.
export { breakeven, goalSeek } from './goal-seek';
export { BREAKEVEN_OUTPUT, BREAKEVEN_TARGET } from './problems/goal-seek';
export { SCAN_POINTS, isMonotone, scanGrid, seek, seekScalar } from './problems/seek';
export type { SeekOptions, SeekReason, SeekResult, Seeker } from './problems/seek';

// SOL-06 Monte Carlo: the problem, its seeded draws and the 04 §4 defaults.
export type { DistBasis, MonteCarloDist } from './types';
export { MONTE_CARLO_DEFAULTS, drawMonteCarlo, monteCarlo, resolveDists, validateDist } from './problems/monte-carlo';
export type { MonteCarloDefaults, MonteCarloDraws, ProbabilityDef } from './problems/monte-carlo';
// SOL-03: scenario blend.
export { blend } from './blend';
export type { BlendEnd, BlendOptions } from './blend';
export { BLEND_METRICS, BLEND_OUTPUT, BLEND_TARGET, blendCells, blendChanges } from './problems/blend';
export type { BlendCell } from './problems/blend';
// SOL-04: minimum-risk lever mix.
export { minRiskMix } from './min-risk';
export {
  COST_FLOOR,
  DEFAULT_PEOPLE_WEIGHT,
  DEFAULT_SEED,
  FEASIBILITY_TOL,
  MAX_STEPS,
  MIN_RISK_DEFAULTS,
  STEP_DIVISIONS,
  riskExposure,
} from './problems/min-risk';
// SOL-05: VP-feasible plan (min-risk mix with per-VP bars; maximin VP coverage when infeasible).
export { vpFeasible } from './vp-feasible';
export { VP_COVERAGE, leximin, withPerVp } from './problems/vp-feasible';
// SRC-10: vendor consolidation optimizer (F8).
export {
  CONSOLIDATION_PARAMS,
  ConsolidationParamError,
  DEFAULT_NODE_LIMIT,
  SPEND_EPS,
  annuityFactor,
  consolidate,
  paybackMonths,
  resolveConsolidationParams,
} from './sourcing/consolidation';
export type {
  ConsolidationBindingResult,
  ConsolidationInput,
  ConsolidationMoveResult,
  ConsolidationOutcome,
  ConsolidationParamRow,
  ConsolidationVendor,
} from './sourcing/consolidation';
// QNT-02: CVaR efficient frontier over lever intensities, and its linear core.
export { CVAR_FRONTIER_DEFAULTS, SOBOL_DEFAULTS } from './quant/defaults';
export type { CvarFrontierDefaults, SobolDefaults } from './quant/defaults';
export { cvarFrontierProblem, efficientFlags, intensityValue, leverIntensities, savedValue } from './quant/frontier';
export type { IntensityCell, LeverIntensity } from './quant/frontier';
export { cutAt, cvarAt, gainAt, lossesAt, maxGainBox, maxGainLp, maxGainPg, minRiskLp, minRiskPg, tailRisk, tailWeights } from './quant/cvar';
export type { Box, LinearScenarios, SubproblemResult, TailRisk } from './quant/cvar';
export { solveLp } from './quant/lp';
export type { LinearProgram, LpPhase, LpResult, LpRow } from './quant/lp';
// QNT-03: Sobol indices (Saltelli design, Jansen estimators, bootstrap intervals) and its scrambled Halton sequence.
export { bootstrapIntervals, inputLabel, jansen, sobolProblem } from './quant/sobol';
export type { SaltelliOutputs, SobolEstimate, SobolInput } from './quant/sobol';
export { ScrambledHalton, primes } from './quant/halton';
export { cellQuantile } from './problems/monte-carlo/draw';
// CNF-01: the bad-year plan and the target confidence test.
export { ROBUST_PLAN_DEFAULTS, CONFIDENCE_DEFAULTS } from './quant/defaults';
export type { RobustPlanDefaults, ConfidenceDefaults } from './quant/defaults';
export { robustPlanProblem, sentenceOf } from './quant/robust-plan';
export { atOnceOf, resolveFamilies, ROBUST_FAMILIES, ROBUST_SET_DEFAULTS, setPoints } from './quant/robust-set';
export { worstCaseSentence } from './quant/worst-case';
export { confidenceProblem, exceedanceCurve, rankDrivers } from './quant/confidence';
export { STRESS_PRIORS, resolvePriors } from './quant/stress-priors';
// WHY-01: the "why not" explainer.
export { whyNotProblem, pinModel } from './why-not/why-not';
export { formatDelta, formatValue } from './why-not/format';
export { WHY_NOT_PROBLEMS } from './types';
export type { ForcedDecision, WhyNotBase, WhyNotOriginal, WhyNotParams, WhyNotProblemId, WhyNotRow, WhyNotShift } from './types';
// CRT-01: contract renewal plan (notice windows, auto-renew rollover, early termination, spend locked for the plan year).
export { HORIZON_MONTHS, RenewalPlanError, renewalPlan } from './sourcing/renewal-plan';
export type {
  RenewalAction,
  RenewalLockReason,
  RenewalPlanContract,
  RenewalPlanInput,
  RenewalPlanResult,
  RenewalPlanRow,
} from './sourcing/renewal-plan';
// SSS-01: sourcing strategy simulator (blocks over the spend cube, 36-month timeline, seeded Monte Carlo).
export { hhiOfTotals } from './sourcing/consolidation';
export { STRATEGY_BLOCK_TYPES, STRATEGY_ROWS, StrategyError, blockTriangles, compareStrategies, triangleInverse } from './sourcing/strategy';
export type {
  Percentiles,
  ResolvedTriangle,
  StrategyBlock,
  StrategyBlockDefaults,
  StrategyBlockResult,
  StrategyBlockType,
  StrategyComparisonResult,
  StrategyConcentration,
  StrategyDefaults,
  StrategyInput,
  StrategyResult,
  StrategyRow,
  StrategySpec,
  StrategyTotals,
  StrategyTriangle,
} from './sourcing/strategy';

// STU-01: the shared study hand-off (a study's figures onto the lever inputs they replace).
export { buildHandoff, type Current, type Figure, type Handoff, type HandoffRow, type HandoffTarget } from './studies/handoff';
export { deviceLifecycleProblem, deviceSampleRows, eacBuy, eacLease, eacDaas, bestOf, candidates, sparesFor, simulate, triangle } from './studies/devices';
export type { AssetRow, DeviceCatalog, DeviceClass } from './studies/devices';
export { analyseLicences, licenceMixProblem, sampleEstate } from './studies/licences';
export type { Analysis as LicenceAnalysis, LicenceCatalog, LicenceRow, UsageRow } from './studies/licences';
export { designNetwork, networkDesignProblem, sampleNetwork, setCount, expandBook, MAX_CARRIER_POOL, MAX_SETS } from './studies/network';
export type { NetworkCatalog, NetworkOffer, NetworkSite, NetworkDesign } from './studies/network';
export { leasebackProblem, leasebackSampleRows, optionFlows, solveChoice, irr, bandOf } from './studies/leaseback';
export type { LeasebackCatalog, Cohort as LeasebackCohort, Flows as LeasebackFlows, Finance as LeasebackFinance } from './studies/leaseback';
export { locationPlanProblem, planFootprint, todayHeads, overlapHours } from './studies/location';
export type { FootprintInput, FootprintPlan, LocationCatalog } from './studies/location';
// UAT-07: the study data view (effective dataset, grouped totals, the tie to the model, the upload delta).
export { editStudyData, effectiveMembers, footprintDelta, studyDataDelta, studyDataLines, studyDataView } from './studies/data';
export type { AssetViewCatalog, SampleModels, StudyDataInput, StudyDataLines, StudyDataView, StudyDelta, StudyEdit, StudyEditResult } from './studies/data';
