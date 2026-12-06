import { z } from 'zod';
import { ScenarioRecipe } from './builder';
import { IsoDate, MemberKey, OneLine, ScenarioId } from './ids';

/**
 * Sourcing module (SRC-03, features F5-F8 of `docs/backlog/SRC.md`): tier-2 views over the seeded
 * lines and the tenant dimensions `vendor`, `contract`, `benchmark` and `sourcing_param`.
 *
 * - `GET  /api/t/:tenant/sourcing/vendors?scenario=`     `VendorSpend`       (F5 spend cube)
 * - `GET  /api/t/:tenant/sourcing/renewals?scenario=`    `RenewalCalendar`   (F6 renewal calendar)
 * - `GET  /api/t/:tenant/sourcing/benchmarks?scenario=`  `BenchmarkGap`      (F7 should-cost)
 * - `GET  /api/t/:tenant/sourcing/params[?scenario=]`    `SourcingParams`    (editable parameters)
 * - `GET  /api/t/:tenant/sourcing/members?dim=`          `SourcingMembers`   (contract / benchmark rows to edit)
 * - `POST /api/t/:tenant/sourcing/consolidation`         `ConsolidationResult` (F8 optimizer)
 * - `POST /api/t/:tenant/sourcing/renewal-plan`          `RenewalPlan`         (CRT-01 renewal timeline + optimizer)
 * - `GET  /api/t/:tenant/sourcing/strategies/catalog?scenarioId=`  `StrategyCatalog`     (SSS-01 towers, blocks, limits)
 * - `POST /api/t/:tenant/sourcing/strategies/compare`    `StrategyComparison`  (SSS-01 2-4 strategies, P10/P50/P90)
 * - `POST /api/t/:tenant/sourcing/strategies/recipe`     `StrategyRecipeResult` (SSS-01 a strategy as a builder recipe)
 *
 * Units: money is `$M` (millions of US dollars, the model's unit); a `share`, `cut` or `rate` is a
 * fraction (0.08 = 8%); HHI is on the 0..10 000 scale (sum of squared percentage shares). Every number
 * is computed by tier 2; tier 1 renders them as they come and does no arithmetic.
 */

/** A fraction in [0, 1]. */
const Fraction = z.number().min(0).max(1);
/** Money in $M. */
const Money = z.number();
/** Calendar month, `YYYY-MM`. */
export const IsoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be YYYY-MM');
export type IsoMonth = z.infer<typeof IsoMonth>;

/** Key of a `sourcing_param` member (e.g. `discount_rate`, `concentration_cap`). */
export const SourcingParamKey = MemberKey;
export type SourcingParamKey = z.infer<typeof SourcingParamKey>;

/** `?scenario=` of the sourcing reads: the scenario whose levers and members are read. */
export const SourcingQuery = z.object({ scenario: ScenarioId });
export type SourcingQuery = z.infer<typeof SourcingQuery>;

/** `?scenario=` is optional on the params read: absent = the tenant's committed members. */
export const SourcingParamsQuery = z.object({ scenario: ScenarioId.optional() });
export type SourcingParamsQuery = z.infer<typeof SourcingParamsQuery>;

// ---------------------------------------------------------------------------
// F5 · Vendor spend cube
// ---------------------------------------------------------------------------

/** One vendor: third-party spend of the in-scope, non-memo lines naming it. */
export const VendorSpendRow = z.object({
  /** Vendor name as the lines carry it. */
  vendor: OneLine,
  /** The `vendor` dimension member it maps to; `null` for tail vendors with no member. */
  vendorKey: MemberKey.nullable(),
  /** `vendor.preferred` of the member (false when `vendorKey` is null). */
  preferred: z.boolean(),
  /** An aggregate bucket such as "Various" (`vendor_bucket` member): listed after every named vendor and left out of HHI, top-5 share and the vendor count. */
  aggregate: z.boolean(),
  /** Annual spend, $M (sum of qty x unit cost over its lines). */
  spend: Money,
  /** spend / third-party total. */
  share: Fraction,
  /** Running share in the order of `vendors` (descending spend). */
  cumulativeShare: Fraction,
  /** Number of lines naming the vendor. */
  lineCount: z.number().int().nonnegative(),
  /** `pool` members its lines sit in. */
  pools: z.array(MemberKey),
  /** `lever` members whose allocation touches its lines. */
  levers: z.array(MemberKey),
  /** Share of its spend on lines tagged addressable or partly addressable. */
  addressableShare: Fraction,
});
export type VendorSpendRow = z.infer<typeof VendorSpendRow>;

export const VendorSpendTotals = z.object({
  /** Third-party spend, $M (reconciles to the third-party baseline). */
  thirdPartySpend: Money,
  /** Herfindahl-Hirschman index of vendor shares, 0..10 000. */
  hhi: z.number().min(0).max(10_000),
  /** Share of the five largest vendors. */
  top5Share: Fraction,
  /** Share of preferred vendors. */
  preferredShare: Fraction,
  vendorCount: z.number().int().nonnegative(),
});
export type VendorSpendTotals = z.infer<typeof VendorSpendTotals>;

/** `GET /api/t/:tenant/sourcing/vendors?scenario=`. `vendors` sorted by spend, descending. */
export const VendorSpend = z.object({
  scenarioId: ScenarioId,
  /** `year` member the spend is taken from (the baseline year). */
  year: MemberKey,
  vendors: z.array(VendorSpendRow),
  totals: VendorSpendTotals,
});
export type VendorSpend = z.infer<typeof VendorSpend>;

// ---------------------------------------------------------------------------
// F6 · Renewal calendar
// ---------------------------------------------------------------------------

/**
 * Status of a renewal from its notice deadline (thresholds are `sourcing_param` members):
 * `overdue` deadline passed, `act_now` inside the act window, `plan` inside the plan window, `later`.
 */
export const RenewalStatus = z.enum(['overdue', 'act_now', 'plan', 'later']);
export type RenewalStatus = z.infer<typeof RenewalStatus>;

export const RenewalRow = z.object({
  /** `contract` member key. */
  contract: MemberKey,
  vendor: OneLine,
  vendorKey: MemberKey.nullable(),
  category: OneLine,
  /** Annual contract value, $M. */
  annualValue: Money,
  renewalMonth: IsoMonth,
  noticeDeadline: IsoDate,
  /** Days from `asOf` to the notice deadline; negative once it has passed. */
  daysToDeadline: z.number().int(),
  status: RenewalStatus,
  /** Cost of the contract's escalator if it renews unchanged, $M a year. */
  escalatorExposure: Money,
  /** Negotiation target cut, a fraction. */
  targetCut: Fraction,
  /** Saving of that cut that lands in the plan year (from the renewal month on), $M. */
  capture: Money,
});
export type RenewalRow = z.infer<typeof RenewalRow>;

export const RenewalMonth = z.object({
  month: IsoMonth,
  renewals: z.number().int().nonnegative(),
  annualValue: Money,
  capture: Money,
});
export type RenewalMonth = z.infer<typeof RenewalMonth>;

export const RenewalTotals = z.object({
  contracts: z.number().int().nonnegative(),
  annualValue: Money,
  escalatorExposure: Money,
  capture: Money,
  /** Count of renewals per status (every status present, zero allowed). */
  byStatus: z.object({
    overdue: z.number().int().nonnegative(),
    act_now: z.number().int().nonnegative(),
    plan: z.number().int().nonnegative(),
    later: z.number().int().nonnegative(),
  }),
});
export type RenewalTotals = z.infer<typeof RenewalTotals>;

/** `GET /api/t/:tenant/sourcing/renewals?scenario=`. `renewals` sorted by notice deadline. */
export const RenewalCalendar = z.object({
  scenarioId: ScenarioId,
  /** The date days and statuses are counted from (tier 2's today). */
  asOf: IsoDate,
  /** `iyear` / `year` member of the plan year the capture is counted in. */
  planYear: MemberKey,
  renewals: z.array(RenewalRow),
  totals: RenewalTotals,
  /** One entry per month of the window, in order, months without renewals included. */
  byMonth: z.array(RenewalMonth),
});
export type RenewalCalendar = z.infer<typeof RenewalCalendar>;

// ---------------------------------------------------------------------------
// F7 · Should-cost benchmarks
// ---------------------------------------------------------------------------

export const BenchmarkPercentile = z.enum(['p25', 'median', 'p75']);
export type BenchmarkPercentile = z.infer<typeof BenchmarkPercentile>;

/** One benchmarked line: unit cost against the benchmark's percentiles. */
export const BenchmarkRow = z.object({
  /** `benchmark` member key. */
  benchmark: MemberKey,
  /** `line` member key. */
  line: MemberKey,
  label: OneLine,
  pool: MemberKey,
  /** Unit of quantity, e.g. "FTE", "TB-month", "seat". */
  unit: OneLine,
  qty: z.number(),
  /** $ per unit (not $M). */
  unitCost: z.number(),
  p25: z.number(),
  median: z.number(),
  p75: z.number(),
  /** The percentile the gap is measured against (a `sourcing_param`). */
  percentile: BenchmarkPercentile,
  /** max(0, unitCost - chosen percentile), $ per unit. */
  gapPerUnit: z.number().nonnegative(),
  /** gapPerUnit x qty, $M. */
  opportunity: Money,
  /** The part of the opportunity judged capturable, $M. */
  capturable: Money,
});
export type BenchmarkRow = z.infer<typeof BenchmarkRow>;

export const BenchmarkTotals = z.object({
  opportunity: Money,
  capturable: Money,
  /** Savings the scenario's levers already take on the benchmarked pools, $M. */
  leverSavings: Money,
  /** capturable - leverSavings (negative = the levers already go further than the benchmark). */
  headroom: Money,
});
export type BenchmarkTotals = z.infer<typeof BenchmarkTotals>;

/** `GET /api/t/:tenant/sourcing/benchmarks?scenario=`. `rows` sorted by opportunity, descending. */
export const BenchmarkGap = z.object({
  scenarioId: ScenarioId,
  rows: z.array(BenchmarkRow),
  totals: BenchmarkTotals,
});
export type BenchmarkGap = z.infer<typeof BenchmarkGap>;

// ---------------------------------------------------------------------------
// Sourcing parameters (`sourcing_param` members)
// ---------------------------------------------------------------------------

/** One `sourcing_param` member: the same shape as a registry entry. Edited through a changeset. */
export const SourcingParam = z
  .object({
    key: SourcingParamKey,
    label: OneLine,
    /** Panel the parameter belongs to, e.g. "consolidation", "renewals", "business case". */
    group: OneLine,
    value: z.number(),
    /** Display unit, e.g. "%", "$M", "months"; empty when unitless. */
    unit: z.string(),
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    /** The member's `sort` (its place in the dimension); a structural change on the member writes it back. */
    sort: z.number().int(),
  })
  .refine((p) => p.min <= p.value && p.value <= p.max, {
    message: 'value must lie in [min, max]',
    path: ['value'],
  });
export type SourcingParam = z.infer<typeof SourcingParam>;

/** `GET /api/t/:tenant/sourcing/params`. */
export const SourcingParams = z.object({ params: z.array(SourcingParam) });
export type SourcingParams = z.infer<typeof SourcingParams>;

// ---------------------------------------------------------------------------
// Editable sourcing members (`contract`, `benchmark`) as stored rows
// ---------------------------------------------------------------------------

/** The data-only sourcing dimensions whose members the UI edits row by row. */
export const SourcingMemberDim = z.enum(['contract', 'benchmark']);
export type SourcingMemberDim = z.infer<typeof SourcingMemberDim>;

/** `?dim=` of `GET /sourcing/members`. */
export const SourcingMembersQuery = z.object({ dim: SourcingMemberDim });
export type SourcingMembersQuery = z.infer<typeof SourcingMembersQuery>;

/**
 * One stored member row: exactly what a structural change on it carries as `value`
 * (`{ label, attrs, sort, active }`), plus its key. `attrs` is every attribute the member holds.
 */
export const SourcingMember = z.object({
  key: MemberKey,
  label: z.string(),
  attrs: z.record(z.string(), z.json()),
  sort: z.number().int(),
  active: z.boolean(),
});
export type SourcingMember = z.infer<typeof SourcingMember>;

/** `GET /api/t/:tenant/sourcing/members?dim=`: the tenant's members of `dim`, active or not, in member order. */
export const SourcingMembers = z.object({
  dim: SourcingMemberDim,
  members: z.array(SourcingMember),
});
export type SourcingMembers = z.infer<typeof SourcingMembers>;

// ---------------------------------------------------------------------------
// F8 · Vendor consolidation optimizer
// ---------------------------------------------------------------------------

/**
 * `POST /api/t/:tenant/sourcing/consolidation`: run the optimizer on the scenario's spend cube.
 * `params` overrides `sourcing_param` values for this run only (what-if, nothing is written);
 * absent keys take the members' values. Only pools listed as `consolidation_scope` members are considered.
 */
export const ConsolidationRequest = z.object({
  scenarioId: ScenarioId,
  params: z.record(SourcingParamKey, z.number()).optional(),
});
export type ConsolidationRequest = z.infer<typeof ConsolidationRequest>;

/** One move of tail spend to a preferred vendor. */
export const ConsolidationMove = z.object({
  from: OneLine,
  fromKey: MemberKey.nullable(),
  to: OneLine,
  toKey: MemberKey.nullable(),
  /** `pool` member the spend moves in (a move stays inside one pool the receiving vendor already serves). */
  pool: MemberKey,
  /** Annual spend moved, $M. */
  spendMoved: Money,
  /** Annual saving of the move, $M. */
  annualSaving: Money,
  /** One-time transition cost, $M. */
  oneTimeCost: Money,
  /** Months for the saving to repay the one-time cost; 0 when there is none, null when never. */
  paybackMonths: z.number().nonnegative().nullable(),
  /** Net benefit over the business-case horizon, $M: NPV of the savings at the discount rate less the one-time cost. */
  netBenefit: Money,
});
export type ConsolidationMove = z.infer<typeof ConsolidationMove>;

export const ConsolidationTotals = z.object({
  spendMoved: Money,
  annualSaving: Money,
  oneTimeCost: Money,
  paybackMonths: z.number().nonnegative().nullable(),
  vendorsBefore: z.number().int().nonnegative(),
  vendorsAfter: z.number().int().nonnegative(),
});
export type ConsolidationTotals = z.infer<typeof ConsolidationTotals>;

/** A constraint that stopped the optimizer going further: a `sourcing_param` and its limit. */
export const ConsolidationBinding = z.object({
  param: SourcingParamKey,
  label: OneLine,
  value: z.number(),
});
export type ConsolidationBinding = z.infer<typeof ConsolidationBinding>;

/** The optimizer's answer. `moves` ranked by net benefit, descending. */
export const ConsolidationResult = z.object({
  scenarioId: ScenarioId,
  moves: z.array(ConsolidationMove),
  totals: ConsolidationTotals,
  hhiBefore: z.number().min(0).max(10_000),
  hhiAfter: z.number().min(0).max(10_000),
  /** Largest single vendor share after the moves. */
  topVendorShareAfter: Fraction,
  binding: z.array(ConsolidationBinding),
  /** The parameter values the run used (members merged with the request's overrides). */
  params: z.record(SourcingParamKey, z.number()),
  /** True when the optimizer's search finished inside its budget: no plan of moves does better. */
  exact: z.boolean(),
});
export type ConsolidationResult = z.infer<typeof ConsolidationResult>;

// ---------------------------------------------------------------------------
// CRT-01 · Renewal plan (timeline + optimizer)
// ---------------------------------------------------------------------------

/**
 * `POST /api/t/:tenant/sourcing/renewal-plan`: sequence the renewals of the scenario's contracts. `today` (a date) is the
 * day notice periods are counted from; absent = the first day of the as-of month of the `sourcing_param` members, like the
 * renewal calendar. Computes; writes nothing (contract terms are edited as structural changes on `contract` members).
 */
export const RenewalPlanRequest = z.object({ scenarioId: ScenarioId, today: IsoDate.optional() });
export type RenewalPlanRequest = z.infer<typeof RenewalPlanRequest>;

export const RenewalAction = z.enum(['renegotiate', 'exit', 'terminate_early', 'locked', 'none']);
export type RenewalAction = z.infer<typeof RenewalAction>;

/** One contract of the plan. Money in $M, dates `YYYY-MM-DD`. */
export const RenewalPlanRow = z.object({
  /** `contract` member key. */
  contract: MemberKey,
  label: OneLine,
  action: RenewalAction,
  /** For `locked`: a data flag (`flag`) or its term running past the plan year (`timing`). */
  lockReason: z.enum(['flag', 'timing']).nullable(),
  annualValue: Money,
  /** Plan-year saving the levers earn on its pools if it were free from January. */
  saving: Money,
  /** When to serve notice or open the renegotiation; null for a hard-locked contract. */
  noticeBy: IsoDate.nullable(),
  /** The term end the notice refers to (rolled forward for an auto-renewal that missed notice). */
  termEnd: IsoDate,
  /** The first day the saving can start; null for a hard-locked contract. */
  effective: IsoDate.nullable(),
  /** Terms an auto-renewing contract rolled into because its notice date had passed. */
  rolledTerms: z.number().int().nonnegative(),
  /** In-year saving captured in the plan year, before the fee. */
  captured: Money,
  /** Early-termination fee (0 unless `terminate_early`). */
  fee: Money,
  net: Money,
  /** Saving the timing pushes out of the plan year. */
  deferred: Money,
});
export type RenewalPlanRow = z.infer<typeof RenewalPlanRow>;

export const RenewalPlanTotals = z.object({
  /** Annual value of the contracts locked for the plan year. */
  lockedSpend: Money,
  /** Their keys, sorted. */
  lockedContracts: z.array(MemberKey),
  /** What the levers would earn with no contract timing. */
  unconstrained: Money,
  /** In-year saving captured, before fees. */
  captured: Money,
  fees: Money,
  net: Money,
  deferred: Money,
});
export type RenewalPlanTotals = z.infer<typeof RenewalPlanTotals>;

/** The plan. `rows` in notice-by order, hard-locked contracts last. */
export const RenewalPlan = z.object({
  scenarioId: ScenarioId,
  today: IsoDate,
  /** The plan's calendar year (the tenant's target year). */
  year: z.number().int(),
  rows: z.array(RenewalPlanRow),
  totals: RenewalPlanTotals,
  /** The scenario's gross bar (`res.bar`); null when the model has none. */
  bar: Money.nullable(),
  /** First month the run-rate reaches the bar: 1 = January of `year`, above 12 = after it; null = not within the horizon. */
  hitMonth: z.number().int().positive().nullable(),
  /** `YYYY-MM` of `hitMonth`. */
  hitDate: IsoMonth.nullable(),
  /** The bar less the run-rate at the end of the plan year (0 once reached). */
  gap: Money.nonnegative(),
  /** Run-rate by month from January of `year`, annualised, gross of fees. */
  runRate: z.array(Money),
});
export type RenewalPlan = z.infer<typeof RenewalPlan>;

// ---------------------------------------------------------------------------
// SSS-01 · Sourcing strategy simulator
// ---------------------------------------------------------------------------

/** The four building blocks of a strategy. */
export const StrategyBlockType = z.enum(['panel', 'tail_to_panel', 'captive', 'rebid']);
export type StrategyBlockType = z.infer<typeof StrategyBlockType>;

/** Most and fewest strategies a comparison takes, and the most blocks one strategy holds. */
export const STRATEGY_MIN = 2;
export const STRATEGY_MAX = 4;
export const STRATEGY_BLOCKS_MAX = 6;
/** Bounds of the Monte Carlo draws a request may ask for. */
export const STRATEGY_DRAWS_MIN = 200;
export const STRATEGY_DRAWS_MAX = 5000;
/** Months of the plan horizon a block can start in. */
export const STRATEGY_START_MAX = 36;
/** The largest share of a tower a captive block takes. */
export const STRATEGY_CAPTIVE_SHARE_MAX = 0.8;

/** `GET .../sourcing/strategies/catalog?scenarioId=`. */
export const StrategyCatalogQuery = z.object({ scenarioId: ScenarioId });
export type StrategyCatalogQuery = z.infer<typeof StrategyCatalogQuery>;

/** A preferred vendor of a tower. */
export const StrategyPreferred = z.object({
  vendor: OneLine,
  vendorKey: MemberKey.nullable(),
  /** Its spend in the tower, $M a year. */
  spend: Money,
});
export type StrategyPreferred = z.infer<typeof StrategyPreferred>;

/** A tower: a third-party pool with its spend. */
export const StrategyTower = z.object({
  pool: MemberKey,
  label: OneLine,
  spend: Money,
  preferred: z.array(StrategyPreferred),
});
export type StrategyTower = z.infer<typeof StrategyTower>;

/** One uncertain parameter of a block type with the tenant's scale applied: `mode` is the default of its stepper. */
export const StrategyParam = z.object({
  key: z.string().min(1),
  label: OneLine,
  unit: z.string(),
  lo: z.number(),
  mode: z.number(),
  hi: z.number(),
  step: z.number().positive(),
});
export type StrategyParam = z.infer<typeof StrategyParam>;

export const StrategyBlockKind = z.object({
  type: StrategyBlockType,
  label: OneLine,
  params: z.array(StrategyParam),
  /** Captive only: the share's default and largest value. */
  share: z.object({ default: Fraction, max: Fraction }).nullable(),
});
export type StrategyBlockKind = z.infer<typeof StrategyBlockKind>;

export const StrategyCatalog = z.object({
  scenarioId: ScenarioId,
  towers: z.array(StrategyTower),
  blocks: z.array(StrategyBlockKind),
  limits: z.object({
    strategies: z.tuple([z.number().int(), z.number().int()]),
    blocks: z.number().int(),
  }),
});
export type StrategyCatalog = z.infer<typeof StrategyCatalog>;

/** One block of a strategy. `keep` is for a panel, `share` for a captive; `params` replaces the mode of a parameter. */
export const StrategyBlockInput = z.object({
  type: StrategyBlockType,
  pool: MemberKey,
  start: z.number().int().min(1).max(STRATEGY_START_MAX).optional(),
  keep: z.array(OneLine).max(200).optional(),
  share: z.number().min(0).max(STRATEGY_CAPTIVE_SHARE_MAX).optional(),
  params: z.record(z.string().min(1), z.number()).optional(),
});
export type StrategyBlockInput = z.infer<typeof StrategyBlockInput>;

export const StrategyInput = z.object({
  id: z.string().trim().min(1).max(40),
  name: OneLine,
  blocks: z.array(StrategyBlockInput).min(1).max(STRATEGY_BLOCKS_MAX),
});
export type StrategyInput = z.infer<typeof StrategyInput>;

/** `POST .../sourcing/strategies/compare`: 2-4 strategies over the scenario's spend cube. Computes; writes nothing. */
export const StrategyCompareRequest = z.object({
  scenarioId: ScenarioId,
  strategies: z
    .array(StrategyInput)
    .min(STRATEGY_MIN)
    .max(STRATEGY_MAX)
    .refine((s) => new Set(s.map((x) => x.id)).size === s.length, { message: 'strategy ids must be distinct' }),
  draws: z.number().int().min(STRATEGY_DRAWS_MIN).max(STRATEGY_DRAWS_MAX).optional(),
});
export type StrategyCompareRequest = z.infer<typeof StrategyCompareRequest>;

export const StrategyPercentiles = z.object({ p10: z.number(), p50: z.number(), p90: z.number() });
export type StrategyPercentiles = z.infer<typeof StrategyPercentiles>;

export const StrategyTotals = z.object({
  net: Money,
  npv: Money,
  savings: Money,
  transition: Money,
  dualRun: Money,
});
export type StrategyTotals = z.infer<typeof StrategyTotals>;

export const StrategyConcentration = z.object({
  thirdPartyBefore: Money,
  thirdPartyAfter: Money,
  hhiBefore: z.number().min(0).max(10_000),
  hhiAfter: z.number().min(0).max(10_000),
  topVendor: OneLine.nullable(),
  topShareAfter: Fraction,
  vendorsBefore: z.number().int().nonnegative(),
  vendorsAfter: z.number().int().nonnegative(),
  /** Pools where a vendor ends above `concentration_cap_pct`: reported, not enforced. */
  capBreaches: z.array(z.object({ pool: MemberKey, vendor: OneLine, share: Fraction })),
});
export type StrategyConcentration = z.infer<typeof StrategyConcentration>;

export const StrategyBlockResult = z.object({
  type: StrategyBlockType,
  pool: MemberKey,
  start: z.number().int().min(1),
  /** Spend that moves a year, $M (a rebid: the tower's spend). */
  moved: Money,
  annualSaving: Money,
  oneTime: Money,
  dualRunCost: Money,
  /** Captive: the cost of doing the work in house, $M a year. */
  internalCostAdded: Money,
});
export type StrategyBlockResult = z.infer<typeof StrategyBlockResult>;

export const StrategyResult = z.object({
  id: z.string(),
  name: OneLine,
  /** The modes, with a switch priced at its probability and no overrun. */
  point: StrategyTotals,
  range: z.object({
    net: StrategyPercentiles,
    npv: StrategyPercentiles,
    savings: StrategyPercentiles,
    transition: StrategyPercentiles,
    dualRun: StrategyPercentiles,
  }),
  years: z.array(z.object({ year: z.number().int().min(1), net: StrategyPercentiles })),
  /** P50 over the draws of the cumulative net at the end of each month, $M. */
  monthlyNetP50: z.array(Money),
  concentration: StrategyConcentration,
  /** Spend-weighted chance that knowledge transfer fails. */
  ktRisk: Fraction,
  /** Share of draws with at least one knowledge-transfer overrun. */
  pOverrun: Fraction,
  blocks: z.array(StrategyBlockResult),
  warnings: z.array(z.string()),
});
export type StrategyResult = z.infer<typeof StrategyResult>;

/** The table rows a "best" dot is given on. */
export const StrategyRowId = z.enum(['net', 'npv', 'savings', 'transition', 'dualRun', 'ktRisk', 'hhi', 'topVendor']);
export type StrategyRowId = z.infer<typeof StrategyRowId>;

export const StrategyComparison = z.object({
  scenarioId: ScenarioId,
  horizonMonths: z.number().int().positive(),
  draws: z.number().int().positive(),
  strategies: z.array(StrategyResult).min(STRATEGY_MIN).max(STRATEGY_MAX),
  /** Best strategy id per row, in tier 2's ordering (a row where all tie has none). */
  best: z.partialRecord(StrategyRowId, z.string()),
  /** Drawing extents (tier 1 does no maths): the net whisker's scale and the cumulative lines' value range, zero included. */
  extent: z.object({
    net: z.object({ lo: z.number(), hi: z.number() }),
    cumulative: z.object({ lo: z.number(), hi: z.number() }),
  }),
});
export type StrategyComparison = z.infer<typeof StrategyComparison>;

/** `POST .../sourcing/strategies/recipe`: the builder recipe of one strategy. The UI then calls builder/preview and builder/save. */
export const StrategyRecipeRequest = z.object({
  scenarioId: ScenarioId,
  strategy: StrategyInput,
  name: OneLine,
});
export type StrategyRecipeRequest = z.infer<typeof StrategyRecipeRequest>;

export const StrategyRecipeResult = z.object({
  recipe: ScenarioRecipe,
  /** Blocks that set nothing on the lever inputs, and why. */
  unmapped: z.array(z.object({ type: StrategyBlockType, pool: MemberKey, reason: z.string() })),
  /** One per value clamped to the registry's range. */
  warnings: z.array(z.string()),
});
export type StrategyRecipeResult = z.infer<typeof StrategyRecipeResult>;
