/**
 * Public types of the solvers: `SolverResult`, `Change` and the parameters of every problem of
 * `docs/spec/solvers.json`, as in docs/architecture/03_engine_and_solvers.md §3.
 *
 * Shapes mirror `contract/api-contract` `solvers.ts` (CON-03) field for field, so tier 2's server maps a
 * result onto the wire without reshaping, with two deliberate differences: the solvers may not import the
 * contract (02 §1: solvers → engine, spec), so ids are plain strings; and cells are the engine's
 * `CellKey` (`res.net`, `lev.start[L03]`), not the contract's bracketed form (`res.net[]`). The server
 * converts between the two.
 */
import type { CellKey, Change as EngineChange } from '@glidepath/engine';
import { ProblemIds } from '@glidepath/spec/generated';
import type { ProblemId as SpecProblemId } from '@glidepath/spec/generated';

/**
 * Problems the product adds beyond `solvers.json` (read-only), as in the contract's `extensionProblems`:
 * `wave_plan`, the SRC epic's wave planner (SRC-14), then the QNT epic's `cvar_frontier` (QNT-02) and `sobol`
 * (QNT-03), then the CNF epic's `robust_plan` (bad-year plan) and `confidence` (target confidence test) (CNF-01),
 * then `why_not` (WHY-01): re-runs a chosen plan's problem with a decision forced and explains the cost.
 */
export const EXTENSION_PROBLEMS = ['wave_plan', 'cvar_frontier', 'sobol', 'robust_plan', 'confidence', 'why_not', 'device_lifecycle', 'licence_mix', 'network_design', 'leaseback', 'location_plan'] as const;

/** `solvers.json` problem ids, then {@link EXTENSION_PROBLEMS}. */
export type ProblemId = SpecProblemId | (typeof EXTENSION_PROBLEMS)[number];

/** Every problem id the package answers, in contract order. */
export const PROBLEM_IDS: readonly ProblemId[] = [...ProblemIds, ...EXTENSION_PROBLEMS];

export type { CellKey };

/** `solvers.json` `decision_variable_sets` keys: which inputs an optimiser may move. */
export type DecisionSetId = 'lever_intensity' | 'lever_timing' | 'lever_switch' | 'funding';

/** 03 §3 `SolverResult.status`. */
export type SolverStatus = 'optimal' | 'feasible' | 'infeasible' | 'unreachable' | 'cancelled';

/**
 * One move of a result: set an input cell. 03 §3 `Change`, the engine's variable `Change` (a solver never
 * pins a node), so it feeds `rerun` directly and becomes a changeset on a new scenario.
 */
export type Change = Extract<EngineChange, { readonly target: 'variable' }>;

/** A move with its effect on the problem's output, for the ranked move list (03 §3 `ranked`). */
export interface RankedMove {
  readonly cell: CellKey;
  readonly from: number;
  readonly to: number;
  /** Change of the ranked output caused by the move (see `rankMoves`). */
  readonly impact: number;
}

export interface BindingConstraint {
  /** A constraint id of `min_risk_mix.constraints`, with the member for per-VP rows, e.g. `per_vp[v1]`. */
  readonly constraint: string;
  readonly shadowPrice: number;
}

export interface SolverDiagnostics {
  /** Iterations (batches or steps) the solver ran. */
  readonly iterations: number;
  /** Wall time of the run. */
  readonly ms: number;
  /** Seed of a seeded run (Monte Carlo, multi-start). */
  readonly seed?: number;
}

// ---------------------------------------------------------------------------------------------------
// Parameters per problem (solvers.json `inputs` / `do`). Optional fields are tier 2's to default.
// ---------------------------------------------------------------------------------------------------

/** `[lo, hi]` with `lo <= hi`. */
export type Bounds = readonly [number, number];

/** `min_risk_mix.objective_options` keys. */
export type SolverObjective =
  | 'min_risk_exposure'
  | 'max_risk_adjusted_net'
  | 'min_one_time'
  | 'min_people_impact'
  | 'min_change';

/** `min_risk_mix.methods`: `explainable` (default in UI) or `production`. */
export type OptimiserMethod = 'explainable' | 'production';

/** `sensitivity.methods` keys. */
export type SensitivityMethod = 'tornado' | 'elasticity' | 'sobol' | 'spider';

/** `min_risk_mix.constraints` (the "(optional)" suffix dropped); `total` and `bounds` always apply. */
export type SolverConstraint =
  | { readonly id: 'total' }
  | { readonly id: 'per_vp'; readonly vps?: readonly string[] }
  | { readonly id: 'one_time_cap'; readonly value: number }
  | { readonly id: 'rate_share'; readonly value: number }
  | { readonly id: 'us_floor'; readonly value: number }
  | { readonly id: 'gcc_hiring'; readonly value: number }
  | { readonly id: 'eps'; readonly value: number };

/** `goal_seek`: solve one input cell so that `output` hits `target`. */
export interface GoalSeekParams {
  readonly var: CellKey;
  readonly output: CellKey;
  readonly target: number;
  /** Search range; absent = the variable's registry min/max. */
  readonly bounds?: Bounds;
}

/** `breakeven`: goal seek each lever-intensity input alone until `output` = `target`. */
export interface BreakevenParams {
  readonly output?: CellKey;
  readonly target?: number;
  /** Inputs to try; absent = the `lever_intensity` decision set. */
  readonly inputs?: readonly CellKey[];
}

/** `scenario_blend`: `x = from + λ (to − from)`; solve λ for `output` = `target`. */
export interface ScenarioBlendParams {
  readonly from: string;
  readonly to: string;
  readonly output?: CellKey;
  readonly target?: number;
}

/** Shared by `min_risk_mix`, `pareto` and `vp_feasible`. */
export interface OptimiserParams {
  readonly objective?: SolverObjective;
  readonly decisionSets?: readonly DecisionSetId[];
  readonly constraints?: readonly SolverConstraint[];
  readonly method?: OptimiserMethod;
  /** Multi-start seed; absent = a seeded default (reproducible). */
  readonly seed?: number;
  /** `min_people_impact`: weight `w` of an onshore contractor exit against a US employee exit; absent = 1. */
  readonly peopleWeight?: number;
}

export type MinRiskMixParams = OptimiserParams;
export type VpFeasibleParams = OptimiserParams;

/** `pareto`: ε-constraint sweep of `min_risk_mix` over bar levels `from..to` step `step`. */
export interface ParetoParams extends OptimiserParams {
  readonly axis?: 'risk' | 'one_time';
  readonly sweep?: { readonly from: number; readonly to: number; readonly step: number };
}

/** Where a distribution's draw lands: the value itself, a multiplier of the start value, or an offset to it. */
export type DistBasis = 'absolute' | 'relative' | 'shift';

/**
 * A Monte Carlo input distribution (04 §4: "Triangular, PERT, Normal, Lognormal or discrete on any input";
 * `variable_def.dist`). `basis` (default `absolute`) says how a draw `d` becomes the input: `d`,
 * `start × d` or `start + d`. `confidence_beta` is the spec's default realisation:
 * `scale × Beta(K·c/scale, K·(1 − c/scale))` with `c` the same member's cell of the `confidence` variable.
 */
export type MonteCarloDist =
  | { readonly type: 'triangular'; readonly min: number; readonly mode: number; readonly max: number; readonly basis?: DistBasis }
  | {
      readonly type: 'pert';
      readonly min: number;
      readonly mode: number;
      readonly max: number;
      /** Shape weight of the mode; absent = the classic PERT 4. */
      readonly lambda?: number;
      readonly basis?: DistBasis;
    }
  | { readonly type: 'normal'; readonly mean: number; readonly sd: number; readonly basis?: DistBasis }
  /** `exp(mu + sigma·Z)`. */
  | { readonly type: 'lognormal'; readonly mu: number; readonly sigma: number; readonly basis?: DistBasis }
  | { readonly type: 'uniform'; readonly min: number; readonly max: number; readonly basis?: DistBasis }
  | {
      readonly type: 'discrete';
      readonly values: readonly number[];
      /** Relative weights, one per value; absent = equally likely. */
      readonly weights?: readonly number[];
      readonly basis?: DistBasis;
    }
  | { readonly type: 'confidence_beta'; readonly concentration: number; readonly scale: number; readonly confidence: string };

/** `monte_carlo`: seeded batch run. */
export interface MonteCarloParams {
  readonly iterations?: number;
  readonly seed?: number;
  readonly outputs?: readonly CellKey[];
  /** Editable correlation groups (Gaussian copula) over `lever` members. */
  readonly correlation?: readonly { readonly levers: readonly string[]; readonly rho: number }[];
  /**
   * Distribution overrides by variable id (every cell of it) or cell key; `null` holds that input at its
   * start value. Precedence: cell, then variable, then `variable_def.dist`, then the 04 §4 defaults.
   */
  readonly dist?: Readonly<Record<string, MonteCarloDist | null>>;
  /** Histogram bins per output. */
  readonly bins?: number;
  /** Lanes per engine batch (a cancel lands between batches). */
  readonly batchSize?: number;
}

/** `sensitivity`. */
export interface SensitivityParams {
  readonly method: SensitivityMethod;
  readonly outputs: readonly CellKey[];
  readonly inputs?: readonly CellKey[];
  readonly range?: { readonly mode: 'registry' } | { readonly mode: 'relative'; readonly fraction: number };
  /** Sobol sample size N. */
  readonly samples?: number;
}

/** `stress_presets`: named shocks of `solvers.json`, by name (absent or empty = every shock). */
export interface StressPresetsParams {
  readonly presets?: readonly string[];
  /** Size of a shock by name, a multiplier on its moves from the start point (default 1, non-negative; the contract caps it). */
  readonly scales?: Readonly<Record<string, number>>;
}

/** `wave_plan` (SRC-14): start months (`lev.start`) under a quarterly one-time cap and launch capacity. */
export interface WavePlanParams {
  /** Start-month window (1 = Jan 2027); absent = the registry bounds of `lev.start`. */
  readonly window?: { readonly from: number; readonly to: number };
  /** Cap on one-time cost per quarter of 2027, $M. */
  readonly quarterlyOneTimeCap?: number;
  readonly maxLaunchesPerQuarter?: number;
  readonly objective?: 'net' | 'risk_adjusted';
  /** `lever` members the planner may move; absent = every active lever. */
  readonly levers?: readonly string[];
  /**
   * CAP-01: the change-capacity limit. `roles[].available` is FTE per month of the plan year (12 values, month 1..12);
   * each `demand` row is a lever's need of a role: `total` FTE-months spread evenly over `months` months, from `lag`
   * months after the lever starts. Absent = no capacity constraint (the result is as before CAP-01, byte for byte).
   */
  readonly capacity?: {
    readonly roles: readonly { readonly id: string; readonly available: readonly number[] }[];
    readonly demand: readonly { readonly lever: string; readonly role: string; readonly total: number; readonly months: number; readonly lag: number }[];
  };
}

/** `cvar_frontier` inner solver: Rockafellar–Uryasev LP (cutting planes) or projected subgradient. */
export type CvarFrontierMethod = 'lp' | 'projected_gradient';

/**
 * `cvar_frontier` (QNT-02; contract `CvarFrontierParams`): for each of `points` CVaR budgets, maximise
 * E[`output`] over lever intensities subject to CVaR at `alpha` of the shortfall ≤ budget, on a seeded
 * Monte Carlo scenario set. Absent fields take `CVAR_FRONTIER_DEFAULTS`.
 */
export interface CvarFrontierParams {
  /** Number of risk budgets (frontier points), ≥ 2. */
  readonly points?: number;
  /** Monte Carlo scenarios in the set. */
  readonly scenarios?: number;
  readonly seed?: number;
  /** Tail level in (0, 1), e.g. 0.95. */
  readonly alpha?: number;
  /** `lever` members the frontier may move; absent = every lever with lever-intensity inputs. */
  readonly levers?: readonly string[];
  /** Cell maximised; absent = `res.net`. */
  readonly output?: CellKey;
  readonly method?: CvarFrontierMethod;
}

/** RMO-11: a family of the worst-case set (see `quant/robust-sets.json`). */
export interface RobustFamily {
  readonly id: string;
  readonly label: string;
  /** `%` (a scale read as a share around 1), `mo` (months) or `pts` (an add read as percentage points). */
  readonly unit: '%' | 'mo' | 'pts';
  readonly effect: 'scale' | 'add';
  readonly targets: readonly string[];
  readonly lo: number;
  readonly hi: number;
  readonly symmetric: boolean;
  /** Stepper extents of `reach`. */
  readonly bounds: { readonly lo: number; readonly hi: number; readonly step: number };
  /** How far the adverse side is from the centre (the half-width of a symmetric family): what the stepper edits. */
  readonly reach: number;
  /** The reach as the chip shows it (`±15%`). */
  readonly text: string;
}

/** RMO-11: edits of the worst-case set; absent fields keep the defaults. */
export interface RobustSetParams {
  /** Per family: `reach` (the stepper's value; a symmetric family keeps lo and hi equally far from the centre), or lo / hi. */
  readonly families?: Readonly<Record<string, { readonly reach?: number; readonly lo?: number; readonly hi?: number }>>;
  /** Most families off centre at once (Γ), 1..3. */
  readonly atOnce?: number;
}

/** Where the Saltelli design's uniforms come from: a scrambled Halton sequence (default) or seeded uniforms. */
export type SobolSampler = 'halton' | 'random';

/**
 * `sobol` (QNT-03; contract `SobolParams`): first-order and total Sobol indices of `output` for `inputs` (absent:
 * the `top` uncertain inputs of the Monte Carlo set, ranked by their one-at-a-time swing), by Saltelli sampling
 * with Jansen estimators and bootstrap confidence intervals. Absent fields take `SOBOL_DEFAULTS`.
 */
export interface SobolParams {
  /** Cell analysed; absent = `res.net` (the wire form `res.net[]` is accepted too). */
  readonly output?: CellKey;
  /** Input cells; absent = the top `top` uncertain inputs. An input without a Monte Carlo distribution is uniform over its registry range. */
  readonly inputs?: readonly CellKey[];
  readonly top?: number;
  /** Base sample size N (rows of A and B); the run costs N × (inputs + 2) evaluations. */
  readonly samples?: number;
  /** Bootstrap resamples of the confidence intervals. */
  readonly bootstrap?: number;
  /** Confidence level of the intervals, in (0, 1). */
  readonly confidence?: number;
  readonly seed?: number;
  /** Solver setting, not in the contract: the source of the design's uniforms. */
  readonly sampler?: SobolSampler;
  /** Solver setting, not in the contract: lanes per engine batch (a cancel lands between batches). */
  readonly batchSize?: number;
}

/**
 * `robust_plan` (CNF-01; contract `RobustPlanParams`): the lever intensities that maximise E[`output`] subject to
 * the average of the worst `1 − alpha` of the outputs (CVaR of the absolute outcome) being at least `bar`, on a
 * seeded Monte Carlo scenario set. Absent fields take `ROBUST_PLAN_DEFAULTS`; an absent `bar` is the start
 * point's value of `barCell` (`res.bar`, the gross bar to clear).
 */
export interface RobustPlanParams {
  /** The floor X the worst-case average must clear, $M. */
  readonly bar?: number;
  readonly scenarios?: number;
  readonly seed?: number;
  /** Tail level in (0, 1): 0.95 looks at the worst 5 %. */
  readonly alpha?: number;
  readonly levers?: readonly string[];
  readonly output?: CellKey;
  readonly method?: CvarFrontierMethod;
  /** RMO-11: `worst_case` protects against every point of a drawn set (no probabilities); absent = `bad_year`. */
  readonly mode?: 'bad_year' | 'worst_case';
  /** RMO-11: the uncertainty set of the worst-case mode. */
  readonly set?: RobustSetParams;
  /** RMO-11, set by the worker (not the caller): the newest bad-year plan on this scenario, to contrast with. */
  readonly compare?: { readonly runId: string; readonly mix?: Readonly<Record<string, number>> };
}

/** How a stress family moves one variable: multiplies every cell by the draw, or adds it (a month, a growth point). */
export type StressEffect = 'scale' | 'add';

/** One stress family's expert prior: a triangular range min ≤ mode ≤ max of the draw (common shock to all its cells). */
export interface StressPrior {
  readonly id: string;
  /** Short label, one line. */
  readonly label: string;
  readonly unit: string;
  /** Variables the draw is applied to, and how. */
  readonly targets: readonly { readonly variable: string; readonly effect: StressEffect }[];
  readonly min: number;
  readonly mode: number;
  readonly max: number;
  /** Extent and step of the range editor (display data; the run itself accepts any min ≤ mode ≤ max). */
  readonly bounds: { readonly lo: number; readonly hi: number; readonly step: number };
}

/** A run's edit of one family's range (`min`, `mode`, `max`; absent = the default). */
export interface StressPriorEdit {
  readonly min?: number;
  readonly mode?: number;
  readonly max?: number;
}

/**
 * `confidence` (CNF-01; contract `ConfidenceParams`): stresses the start point with independent stress families
 * (default: slippage, vendor pushback, FX, inflation; `STRESS_PRIORS`), each drawn from its triangular prior
 * (`priors` edits a family's range). Reports the exceedance curve P(`output` ≥ s), the probability at the bar and
 * the leading drivers (Sobol indices over the families).
 */
export interface ConfidenceParams {
  /** Per family id: its edited range. */
  readonly priors?: Readonly<Record<string, StressPriorEdit>>;
  /** Base sample size N of the Saltelli design (2N points on the curve; the run costs N × (families + 2) lanes). */
  readonly samples?: number;
  readonly seed?: number;
  readonly output?: CellKey;
  /** The bar the probability is read at, $M; absent = the start point's `barCell` (`res.bar`). */
  readonly bar?: number;
  /** Points of the exceedance grid. */
  readonly grid?: number;
}

/**
 * `device_lifecycle` (DEV-17): the device refresh study. `catalog` (classes, defaults, hand-off map, sample mix) and
 * `basis` are tier 2's to fill from the study's data files and registry; `data` says where the fleet comes from.
 */
export interface DeviceLifecycleParams {
  readonly data: { readonly source: 'tenant' | 'sample'; readonly hashes?: Readonly<Record<string, string>> };
  readonly catalog?: object;
  readonly basis?: { readonly node: string; readonly label: string };
  readonly horizon?: number;
  readonly options?: readonly ('buy' | 'lease' | 'daas')[];
  readonly fill?: number;
  readonly maxRefreshShare?: number;
  /** Today's refresh cycle per class (years), replacing the catalog's. */
  readonly cycles?: Readonly<Record<string, number>>;
  readonly discountRate?: number;
  readonly energyPrice?: number;
  readonly loadedHourly?: number;
  readonly draws?: number;
  readonly seed?: number;
}

/**
 * `licence_mix` (LIC-20): the licence entitlement study. `catalog` (products, defaults, hand-off map, sample estate) and
 * `basis` are tier 2's to fill; `data` says where the estate comes from.
 */
export interface LicenceMixParams {
  readonly data: { readonly source: 'tenant' | 'sample'; readonly hashes?: Readonly<Record<string, string>> };
  readonly catalog?: object;
  readonly basis?: { readonly node: string; readonly label: string };
  readonly buffer?: number;
  readonly moves?: readonly ('harvest' | 'downgrade' | 'rebundle' | 'metric')[];
  readonly respectRenewals?: boolean;
  /** Read the tenant's licences against an illustrative usage picture (no usage uploaded). */
  readonly sampleUsage?: boolean;
  readonly planYear?: number;
}

/**
 * `network_design` (TEL-16): the network design study. `catalog` (kinds, price book, defaults, hand-off map, sample mix) and
 * `basis` are tier 2's to fill; `data` says where the sites come from.
 */
export interface NetworkDesignParams {
  readonly data: { readonly source: 'tenant' | 'sample'; readonly hashes?: Readonly<Record<string, string>> };
  readonly catalog?: object;
  readonly basis?: { readonly node: string; readonly label: string };
  readonly tiers?: Readonly<Record<string, 'gold' | 'silver' | 'bronze'>>;
  readonly maxCarriers?: number;
  readonly latencyMs?: Readonly<Record<string, number>>;
  readonly latencyScale?: number;
  readonly mbpsPerUser?: Readonly<Record<string, number>>;
  readonly carrierCap?: number;
}

/**
 * `leaseback` (SLB-15): the asset sale-and-leaseback study. `catalog` (asset classes, defaults, finance map, service prices,
 * hand-off map, sample) and `basis` are tier 2's to fill; `data` says where the asset register comes from.
 */
export interface LeasebackParams {
  readonly data: { readonly source: 'tenant' | 'sample'; readonly hashes?: Readonly<Record<string, string>> };
  readonly catalog?: object;
  readonly basis?: { readonly node: string; readonly label: string };
  readonly terms?: readonly number[];
  readonly ends?: readonly ('buyback' | 'refresh')[];
  /** `'max'`, or an amount of cash to raise, $M. */
  readonly cashTarget?: 'max' | number;
  readonly maxBookLoss?: number | null;
  readonly covenant?: { readonly cap?: number; readonly leaseIsDebt?: boolean; readonly leaseInEbitda?: boolean; readonly ebitda?: number; readonly netDebt?: number };
  readonly taxRate?: number;
  readonly discountRate?: number;
  readonly haircut?: number;
  readonly carveOut?: { readonly enabled: boolean; readonly families?: readonly string[]; readonly haircut?: number; readonly servicePremium?: number };
}

/** One leaseback plan's figures: $M, `implicitRate` a fraction (null when the flows have none), `headroom` null without EBITDA and net debt. */
export interface LeasebackPlanFigures {
  readonly cashNow: number;
  readonly npv: number;
  readonly pnlY1: number;
  readonly headroom: number | null;
  readonly itRunDelta: number;
  readonly implicitRate: number | null;
}

/** A finance fact of the leaseback study and where it came from. */
export interface LeasebackFact {
  readonly value: number | null;
  readonly source: 'model' | 'set' | 'default' | 'missing';
}

/**
 * `location_plan` (LOC-24): the delivery footprint study. `catalog` (locations with their benchmark links resolved, role
 * families, today's cells, defaults and hand-off pairs) is tier 2's to fill. It reads no upload: today's heads are the model's.
 */
export interface LocationPlanParams {
  readonly catalog?: object;
  /** Years, 3 to 5 (the contract's choices). */
  readonly horizon?: number;
  /** Included locations; the home location is always in. */
  readonly locations?: readonly string[];
  readonly concentrationCap?: number;
  readonly allowSeverance?: boolean;
  readonly demandGrowth?: number;
  readonly overrides?: Readonly<Record<string, { readonly rate?: Readonly<Record<string, number>>; readonly wageInflation?: number; readonly attrition?: number; readonly talentShare?: number }>>;
  readonly split?: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** The problems whose result is a chosen plan, so a "why not" can be asked of it (WHY-01). */
export const WHY_NOT_PROBLEMS = ['min_risk_mix', 'vp_feasible', 'wave_plan', 'robust_plan'] as const;
export type WhyNotProblemId = (typeof WHY_NOT_PROBLEMS)[number];

/** A decision the user would rather have: one input cell at a value, or a lever at a level of its decision range. */
export type ForcedDecision =
  | { readonly kind: 'cell'; readonly cell: CellKey; readonly value: number }
  /** `level` 0 = the lever's lever-intensity inputs at their floor (off), 1 = at the solver's cap for each input. */
  | { readonly kind: 'lever'; readonly lever: string; readonly level: number };

/** What the caller already holds of the original run, so `why_not` need not repeat it. */
export interface WhyNotOriginal {
  readonly status: Exclude<SolverStatus, 'cancelled'>;
  readonly changes: readonly Change[];
  readonly metrics: Readonly<Record<string, number>>;
}

/**
 * `why_not` (WHY-01; contract `WhyNotParams`): re-runs `base` (one of {@link WHY_NOT_PROBLEMS}) with `forced`
 * decisions pinned and reports what the alternative costs against the original. Without `original`, the original
 * is run too (same spec, same seed).
 */
export type WhyNotBase = { [P in WhyNotProblemId]: { readonly problem: P; readonly params: SolverParamsMap[P] } }[WhyNotProblemId];
export interface WhyNotParams {
  readonly base: WhyNotBase;
  readonly forced: readonly ForcedDecision[];
  readonly original?: WhyNotOriginal;
}

/** Parameters of each problem id. */
export interface SolverParamsMap {
  readonly goal_seek: GoalSeekParams;
  readonly breakeven: BreakevenParams;
  readonly scenario_blend: ScenarioBlendParams;
  readonly min_risk_mix: MinRiskMixParams;
  readonly pareto: ParetoParams;
  readonly vp_feasible: VpFeasibleParams;
  readonly monte_carlo: MonteCarloParams;
  readonly sensitivity: SensitivityParams;
  readonly stress_presets: StressPresetsParams;
  readonly wave_plan: WavePlanParams;
  readonly cvar_frontier: CvarFrontierParams;
  readonly sobol: SobolParams;
  readonly robust_plan: RobustPlanParams;
  readonly confidence: ConfidenceParams;
  readonly why_not: WhyNotParams;
  readonly device_lifecycle: DeviceLifecycleParams;
  readonly licence_mix: LicenceMixParams;
  readonly network_design: NetworkDesignParams;
  readonly leaseback: LeasebackParams;
  readonly location_plan: LocationPlanParams;
}

/** One problem and its parameters (`solver_run.spec`). */
export type SolverSpec = { [P in ProblemId]: { readonly problem: P; readonly params: SolverParamsMap[P] } }[ProblemId];

// ---------------------------------------------------------------------------------------------------
// Detail per problem: display series beyond the flat `metrics` (contract `SolverDetail`).
// ---------------------------------------------------------------------------------------------------

export interface SolverDetailMap {
  readonly goal_seek: {
    /** The solution, or the closest value within range when `unreachable`. */
    readonly value: number;
    readonly output: number;
    readonly reachable: boolean;
  };
  readonly breakeven: {
    readonly rows: readonly {
      readonly cell: CellKey;
      readonly current: number;
      readonly needed: number | null;
      readonly min: number | null;
      readonly max: number | null;
      readonly feasible: boolean;
      /**
       * When the row is not feasible: the value in its range (the registry range when it has none) whose output
       * comes closest to the target, and that output; null on a feasible row.
       */
      readonly best: number | null;
      readonly bestOutput: number | null;
    }[];
  };
  readonly scenario_blend: { readonly lambda: number | null };
  readonly min_risk_mix: Record<string, never>;
  readonly pareto: {
    readonly points: readonly {
      readonly bar: number;
      readonly net: number;
      readonly risk: number;
      readonly oneTime: number;
      readonly feasible: boolean;
      /** The moves at this point (the server saves them as a scenario when asked). */
      readonly changes: readonly Change[];
    }[];
  };
  readonly vp_feasible: { readonly coverage: readonly { readonly vp: string; readonly coverage: number }[] };
  readonly monte_carlo: {
    readonly iterations: number;
    readonly seed: number;
    readonly percentiles: readonly { readonly cell: CellKey; readonly p10: number; readonly p50: number; readonly p90: number }[];
    readonly probabilities: readonly { readonly cell: CellKey; readonly against: CellKey; readonly p: number }[];
    readonly histograms: readonly {
      readonly cell: CellKey;
      readonly bins: readonly { readonly lo: number; readonly hi: number; readonly count: number }[];
    }[];
    /**
     * Variance contribution by lever: `rho` = Spearman rank correlation of the lever's realisation with
     * the net, `share` = rho² / Σ rho² (shares sum to 1, or 0 when nothing correlates).
     */
    readonly contributions: readonly { readonly lever: string; readonly share: number; readonly rho: number }[];
  };
  readonly sensitivity: {
    readonly method: SensitivityMethod;
    readonly output: CellKey;
    readonly rows: readonly {
      readonly cell: CellKey;
      /** tornado / elasticity: colour class from the registry (SOL-07); not yet in the contract. */
      readonly category?: 'policy' | 'timing' | 'lever';
      /** tornado / elasticity: |high.output − low.output|, the sort key; not yet in the contract. */
      readonly swing?: number;
      readonly low: { readonly input: number; readonly output: number } | null;
      readonly high: { readonly input: number; readonly output: number } | null;
      readonly elasticity: number | null;
      readonly first: number | null;
      readonly total: number | null;
    }[];
  };
  readonly stress_presets: {
    readonly presets: readonly {
      readonly name: string;
      /** The scale the shock ran at (1 = as written). */
      readonly scale: number;
      readonly outputs: Readonly<Record<CellKey, number>>;
      readonly delta: Readonly<Record<CellKey, number>>;
    }[];
    /** Every shock the model knows, in spec order, with its definition (variable ids → value or shift). */
    readonly catalog: readonly {
      readonly name: string;
      readonly set?: Readonly<Record<string, number | string>>;
      readonly shift?: Readonly<Record<string, number>>;
    }[];
  };  readonly wave_plan: {
    readonly levers: readonly { readonly lever: string; readonly from: number; readonly to: number; readonly quarter: number }[];
    readonly quarters: readonly {
      readonly quarter: number;
      readonly oneTime: number;
      readonly launches: number;
      readonly cap: number | null;
      readonly launchCap: number | null;
    }[];
    /** CY27 net (`res.net`), $M, at the start point and under the plan. */
    readonly netBefore: number;
    readonly netAfter: number;
    /** CAP-01: present only when the run had a `capacity`. */
    readonly capacity?: {
      /** Levers that start later than in the same search without capacity (`from` = that month, `to` = the plan's). */
      readonly slips: readonly { readonly lever: string; readonly from: number; readonly to: number }[];
      /** Levers whose own load sits in a breached cell of an infeasible plan. */
      readonly unstaffable: readonly string[];
      /** Cells over the calendar under the plan: `month` 1..12. */
      readonly over: readonly { readonly role: string; readonly month: number; readonly load: number; readonly available: number }[];
      /** FTE-months past month 12 that the calendar does not cover: reported, not counted. */
      readonly spill: readonly { readonly lever: string; readonly role: string; readonly fteMonths: number }[];
      /** The objective of the plan found without the capacity constraint, and what the constraint costs: that less the plan's. */
      readonly objectiveUnconstrained: number;
      readonly costOfCapacity: number;
    };
  };
  readonly cvar_frontier: {
    readonly alpha: number;
    /** Scenarios the risk measures are taken over (the set's size less any lane the engine failed). */
    readonly scenarios: number;
    readonly seed: number;
    /** By budget, ascending. */
    readonly points: readonly CvarFrontierPoint[];
    /** The start point's own position (every intensity 1). */
    readonly current: CvarRisk | null;
  };
  readonly sobol: {
    readonly output: CellKey;
    /** Rows of the design the indices are estimated from (N less any row a lane of which the engine failed). */
    readonly samples: number;
    readonly bootstrap: number;
    readonly confidence: number;
    readonly seed: number;
    /** Sorted by `total`, largest first (ties in input order). */
    readonly rows: readonly SobolRow[];
  };
  readonly robust_plan: {
    readonly bar: number;
    readonly alpha: number;
    readonly scenarios: number;
    readonly seed: number;
    /** False when no mix of the levers lifts the worst-case average to the bar: `plan` is then the best reachable. */
    readonly clears: boolean;
    readonly plan: PlanFigures;
    /** The start point, on the same scenarios. */
    readonly current: PlanFigures;
    /** `lever` member → intensity (1 = the start point's values). */
    readonly mix: Readonly<Record<string, number>>;
    /** One line: what the plan clears in a bad year. */
    readonly sentence: string;
    /** RMO-11: absent = `bad_year`. */
    readonly mode?: 'worst_case';
    readonly worstCase?: WorstCaseDetail;
  };
  readonly why_not: {
    readonly inner: WhyNotProblemId;
    /** False when the forced decision breaks a limit of the problem. */
    readonly possible: boolean;
    /** The limit it breaks, one phrase; null when possible. */
    readonly breach: string | null;
    readonly forced: readonly { readonly kind: 'cell' | 'lever'; readonly key: string; readonly label: string; readonly from: number; readonly to: number; readonly text: string }[];
    readonly rows: readonly WhyNotRow[];
    /** The largest moves of other decisions against the original plan, largest first. */
    readonly shifts: readonly WhyNotShift[];
    /** One line: what the alternative costs. */
    readonly sentence: string;
  };
  readonly device_lifecycle: {
    readonly sample: boolean;
    readonly headline: { readonly value: number; readonly unit: string; readonly label: string };
    readonly kpis: readonly { readonly id: string; readonly label: string; readonly value: number; readonly unit: string; readonly tone?: 'pos' | 'warn' }[];
    readonly handoff: {
      readonly rows: readonly { readonly lever: string; readonly var: string; readonly label: string; readonly unit: string; readonly from: number; readonly to: number }[];
      readonly unmapped: readonly string[];
      readonly warnings: readonly string[];
    };
    readonly basis: { readonly node: string; readonly label: string; readonly value: number; readonly covered: number } | null;
    /** By saving, largest first. `eac` is dollars per device-year; `saving` and `sparesCost` are $M a year. */
    readonly classes: readonly {
      readonly class: string;
      readonly label: string;
      readonly icon: string;
      readonly family: string;
      readonly count: number;
      readonly today: { readonly option: 'buy' | 'lease' | 'daas'; readonly cycle: number; readonly eac: number };
      readonly best: { readonly option: 'buy' | 'lease' | 'daas'; readonly cycle: number; readonly eac: number };
      readonly saving: number;
      readonly spares: number;
      readonly sparesCost: number;
    }[];
    /** Fleet cost by year, $M, today's policy against the best. */
    readonly years: readonly { readonly year: number; readonly today: number; readonly best: number }[];
    /** P10, P50 and P90 of the saving per year, $M. */
    readonly range: { readonly p10: number; readonly p50: number; readonly p90: number };
  };
  readonly licence_mix: {
    readonly sample: boolean;
    readonly headline: { readonly value: number; readonly unit: string; readonly label: string };
    readonly kpis: readonly { readonly id: string; readonly label: string; readonly value: number; readonly unit: string; readonly tone?: 'pos' | 'warn' }[];
    readonly handoff: {
      readonly rows: readonly { readonly lever: string; readonly var: string; readonly label: string; readonly unit: string; readonly from: number; readonly to: number }[];
      readonly unmapped: readonly string[];
      readonly warnings: readonly string[];
    };
    readonly basis: { readonly node: string; readonly label: string; readonly value: number; readonly covered: number } | null;
    /** Entitlement cost today and at the cheapest compliant mix, $M a year. */
    readonly today: number;
    readonly best: number;
    /** Each move's share of the saving, $M; `compliance` is the (negative) cost of the seats the estate lacks. */
    readonly steps: readonly { readonly move: 'harvest' | 'downgrade' | 'rebundle' | 'metric' | 'compliance'; readonly saving: number }[];
    readonly complianceGap: { readonly seats: number; readonly cost: number };
    /** The saving that lands in the plan year at each product's renewal, $M. */
    readonly inYear: number;
    /** By saving, largest first. */
    readonly products: readonly {
      readonly publisher: string;
      readonly product: string;
      readonly owned: readonly { readonly item: string; readonly kind: 'edition' | 'bundle' | 'metric'; readonly n: number }[];
      readonly best: readonly { readonly item: string; readonly kind: 'edition' | 'bundle' | 'metric'; readonly n: number }[];
      readonly saving: number;
      readonly renewal: string | null;
    }[];
  };
  readonly network_design: {
    readonly sample: boolean;
    readonly headline: { readonly value: number; readonly unit: string; readonly label: string };
    readonly kpis: readonly { readonly id: string; readonly label: string; readonly value: number; readonly unit: string; readonly tone?: 'pos' | 'warn' }[];
    readonly handoff: {
      readonly rows: readonly { readonly lever: string; readonly var: string; readonly label: string; readonly unit: string; readonly from: number; readonly to: number }[];
      readonly unmapped: readonly string[];
      readonly warnings: readonly string[];
    };
    readonly basis: { readonly node: string; readonly label: string; readonly value: number; readonly covered: number } | null;
    readonly prices: 'tenant' | 'sample';
    /** Today's bill, the designed run cost, the gap and the install cost of the new links: $M a year (install: $M once). */
    readonly bill: number;
    readonly designed: number;
    readonly gap: number;
    readonly oneTime: number;
    readonly atRisk: readonly { readonly site: string; readonly label: string; readonly reason: string }[];
    readonly unserved: readonly { readonly site: string; readonly label: string }[];
    readonly carriers: readonly { readonly carrier: string; readonly share: number; readonly cost: number }[];
    readonly kinds: readonly { readonly kind: string; readonly label: string; readonly tier: 'gold' | 'silver' | 'bronze'; readonly sites: number }[];
    readonly sites: readonly {
      readonly site: string;
      readonly label: string;
      readonly kind: string;
      readonly region: string;
      readonly lat?: number;
      readonly lon?: number;
      readonly tier: 'gold' | 'silver' | 'bronze';
      /** The hub the site reaches the core through. */
      readonly hub?: string;
      readonly links: readonly { readonly carrier: string; readonly tech: string; readonly mbps: number; readonly monthly: number; readonly role: 'primary' | 'backup' | 'second' }[];
    }[];
    readonly siteTotal: number;
    readonly core: readonly { readonly from: string; readonly to: string; readonly carrier: string; readonly tech: string; readonly mbps: number }[];
  };
  readonly leaseback: {
    readonly sample: boolean;
    readonly headline: { readonly value: number; readonly unit: string; readonly label: string };
    readonly kpis: readonly { readonly id: string; readonly label: string; readonly value: number; readonly unit: string; readonly tone?: 'pos' | 'warn' }[];
    readonly handoff: {
      readonly rows: readonly { readonly lever: string; readonly var: string; readonly label: string; readonly unit: string; readonly from: number; readonly to: number }[];
      readonly unmapped: readonly string[];
      readonly warnings: readonly string[];
    };
    readonly basis: { readonly node: string; readonly label: string; readonly value: number; readonly covered: number } | null;
    /** Money in $M; `implicitRate` a fraction. */
    readonly plans: {
      readonly hold: LeasebackPlanFigures;
      readonly leaseback: LeasebackPlanFigures;
      readonly carveOut?: LeasebackPlanFigures;
    };
    readonly cohorts: readonly {
      readonly class: string;
      readonly label: string;
      readonly icon: string;
      readonly band: string;
      readonly count: number;
      readonly nbv: number;
      readonly fmv: number;
      readonly choice: { readonly option: 'hold' | 'leaseback'; readonly term?: number; readonly end?: 'buyback' | 'refresh' };
      readonly cash: number;
      readonly npv: number;
    }[];
    readonly covenant: { readonly cap: number; readonly ebitda: number; readonly netDebt: number; readonly netDebtAfter: number; readonly before: number; readonly after: number } | null;
    readonly finance: {
      readonly ebitda: LeasebackFact;
      readonly netDebt: LeasebackFact;
      readonly taxRate: LeasebackFact;
    };
    readonly soldShare: number;
    readonly gap: number;
    readonly maxCash: number;
    readonly feasible: boolean;
    readonly carveFamilies: readonly string[];
  };
  readonly location_plan: {
    readonly sample: boolean;
    readonly headline: { readonly value: number; readonly unit: string; readonly label: string };
    readonly kpis: readonly { readonly id: string; readonly label: string; readonly value: number; readonly unit: string; readonly tone?: 'pos' | 'warn' }[];
    readonly handoff: {
      readonly rows: readonly { readonly lever: string; readonly var: string; readonly label: string; readonly unit: string; readonly from: number; readonly to: number }[];
      readonly unmapped: readonly string[];
      readonly warnings: readonly string[];
    };
    readonly basis: null;
    readonly horizon: number;
    readonly locations: readonly {
      readonly id: string;
      readonly label: string;
      readonly country: string;
      readonly channel: string;
      readonly home: boolean;
      readonly linked: { readonly rate: Readonly<Record<string, string>>; readonly wageInflation: string | null };
      readonly rate: Readonly<Record<string, number>>;
      readonly wageInflation: number;
      readonly attrition: number;
      readonly talentShare: number;
    }[];
    /** Money in $M; heads by location id. */
    readonly years: readonly { readonly year: number; readonly cost: number; readonly statusQuo: number; readonly saving: number; readonly heads: Readonly<Record<string, number>> }[];
    readonly today: Readonly<Record<string, number>>;
    readonly families: readonly { readonly family: string; readonly label: string; readonly icon: string; readonly today: Readonly<Record<string, number>>; readonly end: Readonly<Record<string, number>> }[];
    readonly gccPath: readonly number[];
    readonly npv: number;
    readonly cumulative: number;
    readonly binding: readonly { readonly kind: 'talent' | 'cap' | 'zone' | 'onshore'; readonly ref: string; readonly label: string; readonly years: readonly number[] }[];
    readonly moves: readonly { readonly from: string; readonly to: string; readonly year: number; readonly heads: number }[];
    readonly message?: string;
  };
  readonly confidence: {
    readonly output: CellKey;
    readonly samples: number;
    readonly seed: number;
    readonly bar: number;
    /** P(output ≥ bar) on the curve. */
    readonly pBar: number;
    readonly mean: number;
    readonly p10: number;
    readonly p50: number;
    readonly p90: number;
    /** P(output ≥ s), s ascending over the grid (p non-increasing). */
    readonly curve: readonly ExceedancePoint[];
    /** The ranges the run used, by family. */
    readonly priors: readonly StressPrior[];
    /** The three families that drive the variance most, largest total index first. */
    readonly drivers: readonly DriverRow[];
    /** Every family's indices. */
    readonly families: readonly DriverRow[];
  };
}

/** One headline figure of a why-not: original, alternative and their difference, raw and formatted for its unit. */
export interface WhyNotRow {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly original: number | null;
  readonly alternative: number | null;
  readonly delta: number | null;
  readonly originalText: string;
  readonly alternativeText: string;
  readonly deltaText: string;
}

/** A decision the solver moved to make up for the forced one. */
export interface WhyNotShift {
  readonly cell: CellKey;
  readonly label: string;
  readonly from: number;
  readonly to: number;
  readonly fromText: string;
  readonly toText: string;
}

/** RMO-11: what a mix delivers over the points of the set ($M). */
export interface WorstCaseFigures {
  readonly worst: number;
  readonly average: number;
  /** The centre lane: nothing goes wrong. */
  readonly nominal: number;
}

/** RMO-11: the worst-case plan, against today's and the bad-year plan's on the same set. */
export interface WorstCaseDetail {
  readonly families: readonly Pick<RobustFamily, 'id' | 'label' | 'unit' | 'lo' | 'hi' | 'symmetric' | 'bounds' | 'reach' | 'text'>[];
  readonly atOnce: number;
  readonly points: number;
  /** Lanes the adversarial check evaluated. */
  readonly checked: number;
  readonly plan: WorstCaseFigures;
  readonly current: WorstCaseFigures;
  readonly badYear: { readonly runId: string; readonly worst: number; readonly nominal: number } | null;
  readonly worstPoint: readonly { readonly id: string; readonly label: string; readonly at: number; readonly text: string }[];
  /** Worst of the plan minus worst of today: what the plan lifts the worst case by. */
  readonly worstGain: number;
  /** Nominal of today minus nominal of the plan; negative when the plan is also better in the expected case. */
  readonly priceOfSafety: number;
}

/** What a lever mix delivers over the scenario set ($M). */
export interface PlanFigures {
  readonly expectedNet: number;
  /** Share of the scenarios whose output is at least the bar. */
  readonly pClear: number;
  /** Average of the worst `1 − alpha` of the outputs. */
  readonly worstAvg: number;
}

/** One point of an exceedance curve. */
export interface ExceedancePoint {
  /** Savings level s, $M. */
  readonly s: number;
  /** P(output ≥ s). */
  readonly p: number;
}

/** One driving assumption of the confidence test. */
export interface DriverRow {
  readonly id: string;
  readonly label: string;
  /** First-order Sobol index: share of the output's variance this family explains alone. */
  readonly first: number;
  /** Total Sobol index (with interactions). */
  readonly total: number;
}

/** A confidence interval. */
export interface SobolInterval {
  readonly lo: number;
  readonly hi: number;
}

/** One input's Sobol indices. */
export interface SobolRow {
  readonly input: CellKey;
  /** The input's member label(s) and registry label, one line. */
  readonly label: string;
  /** First-order index S_i (Jansen). */
  readonly first: number;
  /** Total index S_Ti (Jansen). */
  readonly total: number;
  readonly firstCi: SobolInterval;
  readonly totalCi: SobolInterval;
}

/** Risk measures of one lever mix over the scenario set ($M; VaR and CVaR of the shortfall, larger = riskier). */
export interface CvarRisk {
  /** Mean of the output over the scenarios. */
  readonly expectedNet: number;
  /** α-quantile of the shortfall. */
  readonly var95: number;
  /** Rockafellar–Uryasev CVaR at α of the shortfall. */
  readonly cvar95: number;
}

/** One point of the CVaR frontier. */
export interface CvarFrontierPoint extends CvarRisk {
  /** The CVaR budget this point was solved for. */
  readonly budget: number;
  /** `lever` member → intensity (1 = the start point's values). */
  readonly mix: Readonly<Record<string, number>>;
  /** False when another point has higher E[output] for no more CVaR. */
  readonly efficient: boolean;
  /** The lever-intensity inputs at this mix, as moves from the start point (the server saves them as a scenario when asked). */
  readonly changes: readonly Change[];
}

/** 03 §3 `SolverResult`, typed by problem. */
export interface SolverResult<P extends ProblemId = ProblemId> {
  readonly problem: P;
  readonly status: SolverStatus;
  /** The moves (decision inputs only for optimisers), to become a changeset on a new scenario. */
  readonly changes: readonly Change[];
  readonly ranked: readonly RankedMove[];
  readonly binding?: readonly BindingConstraint[];
  /** Headline numbers: net, risk, one-time, P(clear) … keyed by node id or a metric name. */
  readonly metrics: Readonly<Record<string, number>>;
  readonly diagnostics: SolverDiagnostics;
  readonly detail?: SolverDetailMap[P];
}

/** What a problem implementation returns; the framework adds `problem` and `diagnostics`. */
export interface SolverOutcome<P extends ProblemId = ProblemId> {
  readonly status: Exclude<SolverStatus, 'cancelled'>;
  readonly changes: readonly Change[];
  readonly ranked?: readonly RankedMove[];
  readonly binding?: readonly BindingConstraint[];
  readonly metrics?: Readonly<Record<string, number>>;
  readonly detail?: SolverDetailMap[P];
  readonly seed?: number;
}
