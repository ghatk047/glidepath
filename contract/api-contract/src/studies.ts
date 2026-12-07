import { z } from 'zod';
import { InventoryKind } from './inventory';
import { ChangesetId, ClientRequestId, JobId, ScenarioId, TenantSlug, Timestamp, Version } from './ids';
import { Problem } from './problem';

/**
 * Studies (STU-01): five evidence studies (network, devices, licences, leaseback, footprint), one shell, one hand-off.
 * Each study is a solver problem; its result reaches the plan only through lever inputs written into the caller's own
 * draft by the generic apply route.
 *
 * - `GET  /api/t/:tenant/studies?scenarioId`        → `StudiesView` (tiles and the study-backed amount)
 * - `POST /api/t/:tenant/solver-runs/:id/apply` `SolverApplyRequest` → `SolverApplyResponse`; 409 when the plan moved
 *
 * Runs use the solver routes (`solver-runs/quick`, `GET`, `DELETE`). A study's run params carry `data` (see
 * `StudyData`); a study's result detail carries the base of `StudyDetailBase`.
 */

export const StudyId = z.enum(['tel', 'dev', 'lic', 'slb', 'loc']);
export type StudyId = z.infer<typeof StudyId>;

/** Study → solver problem. A study is available once its problem is a `ProblemId`. */
export const STUDY_PROBLEM = {
  tel: 'network_design',
  dev: 'device_lifecycle',
  lic: 'licence_mix',
  slb: 'leaseback',
  loc: 'location_plan',
} as const satisfies Record<StudyId, string>;

/** Where a study's data comes from, and the hash of each inventory dimension it was solved on. */
export const StudyData = z.object({
  source: z.enum(['tenant', 'sample']),
  hashes: z.record(z.string(), z.string()).optional(),
});
export type StudyData = z.infer<typeof StudyData>;

export const StudiesQuery = z.object({ scenarioId: ScenarioId });
export type StudiesQuery = z.infer<typeof StudiesQuery>;
export const StudiesParams = z.object({ tenant: TenantSlug });

export const StudyHeadline = z.object({ value: z.number(), unit: z.string(), label: z.string() });
export type StudyHeadline = z.infer<typeof StudyHeadline>;

export const StudyDataKind = z.object({ kind: InventoryKind, rows: z.number().int().min(0), at: Timestamp.nullable() });

export const StudyRunFact = z.object({
  runId: JobId,
  at: Timestamp,
  status: z.enum(['queued', 'running', 'done', 'failed', 'cancelled']),
  sample: z.boolean(),
  headline: StudyHeadline.nullable(),
  /** The scenario or the data moved since the run. */
  stale: z.boolean(),
});

/** Where a card's data comes from: the tenant's rows, the labelled sample, or the model's own cells (Footprint). */
export const StudyDataSource = z.enum(['tenant', 'sample', 'model']);
export type StudyDataSource = z.infer<typeof StudyDataSource>;

/** The "In plan" toggle as tier 2 derives it (docs/architecture/13_study_data.md section 5). */
export const StudyParticipation = z.object({
  on: z.boolean(),
  state: z.enum(['off', 'on', 'out_of_date', 'running', 'moved']),
  /** Run whose write is in place. */
  appliedRunId: JobId.nullable(),
  /** Queued or running run of this study on the scenario, newer than the applied one. */
  runId: JobId.nullable(),
});
export type StudyParticipation = z.infer<typeof StudyParticipation>;

export const StudyTile = z.object({
  study: StudyId,
  problem: z.string(),
  title: z.string(),
  /** False until the study's solver is in this build. */
  available: z.boolean(),
  data: z.array(StudyDataKind),
  /** Every required kind of data is there. */
  ready: z.boolean(),
  run: StudyRunFact.nullable(),
  inPlan: z.boolean(),
  /** Optional so web fixtures keep type-checking; the server always fills both. */
  source: StudyDataSource.optional(),
  participation: StudyParticipation.optional(),
});
export type StudyTile = z.infer<typeof StudyTile>;

export const StudyBacked = z.object({
  /** Run-rate of the levers a study sets, from the engine. */
  amount: z.number(),
  /** Total run-rate (`res.tot_rr`). */
  of: z.number(),
  levers: z.array(z.object({ lever: z.string(), study: StudyId, runId: JobId })),
});
export type StudyBacked = z.infer<typeof StudyBacked>;

export const StudiesView = z.object({ tiles: z.array(StudyTile), backed: StudyBacked });
export type StudiesView = z.infer<typeof StudiesView>;

/** What every study's result detail carries (the shared base of step 3 and 4). */
export const StudyDetailBase = z.object({
  sample: z.boolean(),
  headline: StudyHeadline,
  kpis: z.array(z.object({ id: z.string(), label: z.string(), value: z.number(), unit: z.string(), tone: z.enum(['pos', 'warn']).optional() })).max(3),
  handoff: z.object({
    rows: z.array(
      z.object({
        lever: z.string(),
        var: z.string(),
        label: z.string(),
        unit: z.string(),
        from: z.number(),
        to: z.number(),
        /** The input is a share (shown as a percent). */
        rate: z.boolean(),
        /** The lever's run-rate (`lev.rr`, $M) before and after the run's changes; null for cash. */
        rr: z.object({ from: z.number(), to: z.number() }).nullable(),
        /** The study's figure was clamped to the input's range. */
        capped: z.enum(['max', 'min']).nullable(),
        /** The study has no move for this input: nothing is written. */
        kept: z.boolean(),
      }),
    ),
    /** `res.net` ($M) before and after all the run's changes; null for cash. */
    net: z.object({ from: z.number(), to: z.number() }).nullable(),
    /** Sum of the levers' run-rates the plan assumes now ($M, tier 2); null for cash. */
    assumed: z.number().nullable(),
    unmapped: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  basis: z.object({ node: z.string(), label: z.string(), value: z.number(), covered: z.number() }).nullable(),
});
export type StudyDetailBase = z.infer<typeof StudyDetailBase>;

export const SolverRunApplyParams = z.object({ tenant: TenantSlug, id: JobId });

export const SolverApplyRequest = z.object({ clientRequestId: ClientRequestId });
export type SolverApplyRequest = z.infer<typeof SolverApplyRequest>;

export const SolverApplyResponse = z.object({
  changesetId: ChangesetId,
  /** The scenario now holding the change: the caller's own draft. */
  scenarioId: ScenarioId,
  forkedFrom: ScenarioId.optional(),
  /** Net savings of the scenario before and after the write, from the engine. */
  net: z.object({ from: z.number().nullable(), to: z.number().nullable() }),
});
export type SolverApplyResponse = z.infer<typeof SolverApplyResponse>;

/** 409 of an apply: the scenario moved since the run (the person runs the study again). */
export const SolverApplyConflict = Problem.extend({
  status: z.literal(409),
  conflict: z.literal(true),
  serverVersion: Version,
});
export type SolverApplyConflict = z.infer<typeof SolverApplyConflict>;

// ---------------------------------------------------------------------------
// DEV-17 · Device lifecycle (`device_lifecycle`)
// ---------------------------------------------------------------------------

export const DeviceOption = z.enum(['buy', 'lease', 'daas']);
export type DeviceOption = z.infer<typeof DeviceOption>;

/**
 * Params of the device lifecycle study. `catalog` and `basis` are tier 2's to fill (the study's data files and registry:
 * the stored spec then pins them); tier 1 sends what the person chose. Absent fields take the catalog's illustrative defaults.
 */
export const DeviceLifecycleParams = z.object({
  data: StudyData,
  catalog: z.record(z.string(), z.unknown()).optional(),
  basis: z.object({ node: z.string(), label: z.string() }).optional(),
  horizon: z.union([z.literal(3), z.literal(5)]).optional(),
  options: z.array(DeviceOption).min(1).max(3).optional(),
  fill: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
  maxRefreshShare: z.number().min(0.1).max(1).optional(),
  /** Today's refresh cycle per class, in years. */
  cycles: z.record(z.string(), z.number().int().min(2).max(8)).optional(),
  discountRate: z.number().min(0).max(0.3).optional(),
  energyPrice: z.number().min(0).max(5).optional(),
  loadedHourly: z.number().min(0).max(10_000).optional(),
  draws: z.number().int().min(0).max(5000).optional(),
  seed: z.number().int().optional(),
});
export type DeviceLifecycleParams = z.infer<typeof DeviceLifecycleParams>;

const DevicePolicy = z.object({ option: DeviceOption, cycle: z.number(), eac: z.number() });

/** What one class costs and saves: `eac` is dollars per device-year, `saving` and `sparesCost` are $M a year. */
export const DeviceClassRow = z.object({
  class: z.string(),
  label: z.string(),
  icon: z.string(),
  family: z.string(),
  count: z.number(),
  today: DevicePolicy,
  best: DevicePolicy,
  saving: z.number(),
  spares: z.number().int().min(0),
  sparesCost: z.number(),
});
export type DeviceClassRow = z.infer<typeof DeviceClassRow>;

export const DeviceLifecycleDetail = StudyDetailBase.extend({
  problem: z.literal('device_lifecycle'),
  /** By saving, largest first. */
  classes: z.array(DeviceClassRow),
  /** Fleet cost by year in $M, today's policy against the best. */
  years: z.array(z.object({ year: z.number().int(), today: z.number(), best: z.number() })),
  /** P10, P50 and P90 of the saving a year, $M. */
  range: z.object({ p10: z.number(), p50: z.number(), p90: z.number() }),
});
export type DeviceLifecycleDetail = z.infer<typeof DeviceLifecycleDetail>;

// ---------------------------------------------------------------------------
// LIC-20 · Licence entitlement (`licence_mix`)
// ---------------------------------------------------------------------------

export const LicenceMove = z.enum(['harvest', 'downgrade', 'rebundle', 'metric']);
export type LicenceMove = z.infer<typeof LicenceMove>;

/**
 * Params of the licence study. `catalog` and `basis` are tier 2's to fill (the study's data files and registry: the stored
 * spec then pins them); tier 1 sends what the person chose. `sampleUsage` reads the tenant's licences against an
 * illustrative usage picture when it has uploaded no usage.
 */
export const LicenceMixParams = z.object({
  data: StudyData,
  catalog: z.record(z.string(), z.unknown()).optional(),
  basis: z.object({ node: z.string(), label: z.string() }).optional(),
  /** Share of seats kept above what is used. */
  buffer: z.number().min(0).max(0.2).optional(),
  moves: z.array(LicenceMove).max(4).optional(),
  respectRenewals: z.boolean().optional(),
  sampleUsage: z.boolean().optional(),
  /** Calendar year of the plan (tier 2 fills it): a renewal after it lands next year. */
  planYear: z.number().int().optional(),
});
export type LicenceMixParams = z.infer<typeof LicenceMixParams>;

export const LicenceStepMove = z.enum(['harvest', 'downgrade', 'rebundle', 'metric', 'compliance']);
export type LicenceStepMove = z.infer<typeof LicenceStepMove>;

const LicenceCount = z.object({ item: z.string(), kind: z.enum(['edition', 'bundle', 'metric']), n: z.number() });

/** What one product owns and the cheapest compliant mix holds: money in $M a year, seats as counts. */
export const LicenceProductRow = z.object({
  publisher: z.string(),
  product: z.string(),
  owned: z.array(LicenceCount),
  best: z.array(LicenceCount),
  saving: z.number(),
  /** `YYYY-MM` of the next renewal, null when none is known. */
  renewal: z.string().nullable(),
});
export type LicenceProductRow = z.infer<typeof LicenceProductRow>;

export const LicenceMixDetail = StudyDetailBase.extend({
  problem: z.literal('licence_mix'),
  /** Entitlement cost today and at the cheapest compliant mix, $M a year. */
  today: z.number(),
  best: z.number(),
  /** Each move's share of the saving, $M; `compliance` is the cost of the seats the estate lacks (negative). */
  steps: z.array(z.object({ move: LicenceStepMove, saving: z.number() })),
  complianceGap: z.object({ seats: z.number(), cost: z.number() }),
  /** The saving that lands in the plan year at each product's renewal, $M. */
  inYear: z.number(),
  /** By saving, largest first. */
  products: z.array(LicenceProductRow),
});
export type LicenceMixDetail = z.infer<typeof LicenceMixDetail>;

// ---------------------------------------------------------------------------
// TEL-16 · Network design (`network_design`)
// ---------------------------------------------------------------------------

export const NetworkTier = z.enum(['gold', 'silver', 'bronze']);
export type NetworkTier = z.infer<typeof NetworkTier>;

/**
 * Params of the network design study. `catalog` and `basis` are tier 2's to fill (the study's data files and registry: the
 * stored spec then pins them); tier 1 sends what the person chose. `latencyScale` is the screen's Tight | Normal | Relaxed
 * (× 0.75, × 1, × 1.5 of each site kind's target); `latencyMs` sets a kind's target outright.
 */
export const NetworkDesignParams = z.object({
  data: StudyData,
  catalog: z.record(z.string(), z.unknown()).optional(),
  basis: z.object({ node: z.string(), label: z.string() }).optional(),
  /** Redundancy per site kind (the kind's id): it overrides a site's own and the kind's default tier. */
  tiers: z.record(z.string(), NetworkTier).optional(),
  maxCarriers: z.number().int().min(1).max(5).optional(),
  latencyMs: z.record(z.string(), z.number().min(1).max(1000)).optional(),
  latencyScale: z.union([z.literal(0.75), z.literal(1), z.literal(1.5)]).optional(),
  mbpsPerUser: z.record(z.string(), z.number().min(0).max(100)).optional(),
  carrierCap: z.number().min(0.2).max(1).optional(),
});
export type NetworkDesignParams = z.infer<typeof NetworkDesignParams>;

export const NetworkRole = z.enum(['primary', 'backup', 'second']);
export type NetworkRole = z.infer<typeof NetworkRole>;

/** One link of a site's design: `monthly` is dollars a month after the carrier's volume discount. */
export const NetworkLink = z.object({ carrier: z.string(), tech: z.string(), mbps: z.number(), monthly: z.number(), role: NetworkRole });
export type NetworkLink = z.infer<typeof NetworkLink>;

export const NetworkSiteRow = z.object({
  site: z.string(),
  label: z.string(),
  kind: z.string(),
  region: z.string(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  tier: NetworkTier,
  /** The hub the site reaches the core through (absent for a hub itself). */
  hub: z.string().optional(),
  links: z.array(NetworkLink),
});
export type NetworkSiteRow = z.infer<typeof NetworkSiteRow>;

/** Money in `NetworkDesignDetail` is $M a year, except a link's `monthly` (dollars a month). */
export const NetworkDesignDetail = StudyDetailBase.extend({
  problem: z.literal('network_design'),
  /** Where the prices come from: the tenant's quotes or the illustrative book. */
  prices: z.enum(['tenant', 'sample']),
  /** Today's bill, the designed run cost, the gap between them and the install cost of the new links. */
  bill: z.number(),
  designed: z.number(),
  gap: z.number(),
  oneTime: z.number(),
  /** Sites whose circuits today fail their tier, with a short reason. */
  atRisk: z.array(z.object({ site: z.string(), label: z.string(), reason: z.string() })),
  /** Sites no design could serve with the carriers allowed. */
  unserved: z.array(z.object({ site: z.string(), label: z.string() })),
  /** Each carrier's share of the designed spend and its cost, largest first. */
  carriers: z.array(z.object({ carrier: z.string(), share: z.number(), cost: z.number() })),
  /** The site kinds present, with the redundancy used for each. */
  kinds: z.array(z.object({ kind: z.string(), label: z.string(), tier: NetworkTier, sites: z.number().int() })),
  /** At most the first 1,000 sites, largest first; `siteTotal` counts them all. */
  sites: z.array(NetworkSiteRow),
  siteTotal: z.number().int(),
  /** The core mesh between hubs. */
  core: z.array(z.object({ from: z.string(), to: z.string(), carrier: z.string(), tech: z.string(), mbps: z.number() })),
});
export type NetworkDesignDetail = z.infer<typeof NetworkDesignDetail>;

// ---------------------------------------------------------------------------
// SLB-15 · Asset leaseback (`leaseback`)
// ---------------------------------------------------------------------------

export const LeasebackEnd = z.enum(['buyback', 'refresh']);
export type LeasebackEnd = z.infer<typeof LeasebackEnd>;

/**
 * Params of the leaseback study. `catalog` and `basis` are tier 2's to fill (the study's data files: the stored spec then
 * pins them); tier 1 sends what the person chose. `cashTarget` is `'max'` or an amount in $M. `covenant.ebitdar` and
 * `covenant.netDebt` ($M) and `taxRate` set a finance fact the model does not hold (or override it).
 */
export const LeasebackParams = z.object({
  data: StudyData,
  catalog: z.record(z.string(), z.unknown()).optional(),
  basis: z.object({ node: z.string(), label: z.string() }).optional(),
  terms: z.array(z.union([z.literal(24), z.literal(36), z.literal(48)])).min(1).max(3).optional(),
  ends: z.array(LeasebackEnd).min(1).max(2).optional(),
  cashTarget: z.union([z.literal('max'), z.number().min(0).max(1_000_000)]).optional(),
  maxBookLoss: z.number().min(0).max(1_000_000).nullable().optional(),
  covenant: z
    .object({
      /** Net debt over EBITDAR the plan is held to; null: none (the default, a covenant is the tenant's own term). */
      cap: z.number().min(0).max(20).nullable().optional(),
      leaseIsDebt: z.boolean().optional(),
      ebitdar: z.number().min(0).max(10_000_000).optional(),
      netDebt: z.number().min(-10_000_000).max(10_000_000).optional(),
    })
    .optional(),
  /** Asset families offered for sale; end-user kit is opt-in. */
  families: z.array(z.string()).max(8).optional(),
  taxRate: z.number().min(0).max(0.6).optional(),
  discountRate: z.number().min(0).max(0.3).optional(),
  haircut: z.number().min(0).max(0.5).optional(),
  carveOut: z
    .object({ enabled: z.boolean(), families: z.array(z.string()).max(8).optional(), haircut: z.number().min(0).max(0.6).optional(), servicePremium: z.number().min(0).max(1).optional() })
    .optional(),
});
export type LeasebackParams = z.infer<typeof LeasebackParams>;

/** One plan's figures, all in $M except `implicitRate` (a fraction; null when the flows have no rate). */
export const LeasebackPlan = z.object({
  cashNow: z.number(),
  npv: z.number(),
  pnlY1: z.number(),
  /** Net debt over EBITDAR after the plan; null when the model and the person gave no EBITDAR and net debt. */
  leverage: z.number().nullable(),
  itRunDelta: z.number(),
  implicitRate: z.number().nullable(),
});
export type LeasebackPlan = z.infer<typeof LeasebackPlan>;

export const LeasebackChoice = z.object({ option: z.enum(['hold', 'leaseback']), term: z.number().int().optional(), end: LeasebackEnd.optional() });

export const LeasebackFact = z.object({ value: z.number().nullable(), source: z.enum(['model', 'set', 'default', 'missing']) });

export const LeasebackDetail = StudyDetailBase.extend({
  problem: z.literal('leaseback'),
  plans: z.object({ hold: LeasebackPlan, leaseback: LeasebackPlan, carveOut: LeasebackPlan.optional() }),
  /** Owned cohorts by class and age band, largest value first (money in $M, `count` as units). */
  cohorts: z.array(
    z.object({ class: z.string(), label: z.string(), icon: z.string(), band: z.string(), count: z.number(), nbv: z.number(), fmv: z.number(), choice: LeasebackChoice, cash: z.number(), npv: z.number() }),
  ),
  /** Net debt over EBITDAR on the model's own basis, before and after the plan; null without EBITDAR or net debt. `cap` null: none set. */
  leverage: z.object({ before: z.number(), after: z.number(), cap: z.number().nullable() }).nullable(),
  /** The model's average coupon on fixed-rate debt (a fraction), to set the plan's implied rate against; null when it has none. */
  debtRate: z.number().nullable(),
  /** The finance facts used and where each came from (the screen lets the person set a missing one). */
  finance: z.object({ ebitdar: LeasebackFact, netDebt: LeasebackFact, taxRate: LeasebackFact }),
  /** Share of the owned estate (by fair value) the leaseback plan sells. */
  soldShare: z.number(),
  /** Optimality gap of the choice in the objective's unit ($M), and the most cash the limits allow ($M). */
  gap: z.number(),
  maxCash: z.number(),
  /** False when the cash target cannot be met (the plan then shows the most cash the limits allow). */
  feasible: z.boolean(),
  /** Families the carve-out priced, and the ones without a service price. */
  carveFamilies: z.array(z.string()),
});
export type LeasebackDetail = z.infer<typeof LeasebackDetail>;

// ---------------------------------------------------------------------------
// LOC-24 · Footprint (`location_plan`)
// ---------------------------------------------------------------------------

export const LocationChannel = z.enum(['employee_onshore', 'contractor_onshore', 'si_offshore', 'captive', 'vendor_nearshore', 'vendor_offshore']);
export type LocationChannel = z.infer<typeof LocationChannel>;

/**
 * Params of the footprint study. It reads no upload: today's heads come from the scenario's own cells (the data map of the
 * study) and the locations are the catalog's, so there is no `data`. `catalog` is tier 2's to fill (the study's data files with
 * the tenant's effective benchmarks resolved: the stored spec then pins them); tier 1 sends what the person chose. `locations`
 * lists the included locations (the home location is always in); `overrides` change a location's figures for this run;
 * `split` sets the share of each channel's heads that sits in a family (each channel's shares over the families add up to 1).
 */
export const LocationPlanParams = z.object({
  catalog: z.record(z.string(), z.unknown()).optional(),
  horizon: z.union([z.literal(3), z.literal(4), z.literal(5)]).optional(),
  locations: z.array(z.string().min(1)).max(8).optional(),
  concentrationCap: z.number().min(0.2).max(1).optional(),
  allowSeverance: z.boolean().optional(),
  demandGrowth: z.number().min(-0.1).max(0.2).optional(),
  overrides: z
    .record(
      z.string(),
      z.object({
        rate: z.record(z.string(), z.number().min(0).max(10_000_000)).optional(),
        wageInflation: z.number().min(-0.05).max(0.5).optional(),
        attrition: z.number().min(0).max(0.9).optional(),
        talentShare: z.number().min(0).max(1).optional(),
      }),
    )
    .optional(),
  split: z.record(z.string(), z.record(z.string(), z.number().min(0).max(1))).optional(),
});
export type LocationPlanParams = z.infer<typeof LocationPlanParams>;

export const LocationBindingKind = z.enum(['talent', 'cap', 'zone', 'onshore']);

/** Today's heads of the scenario by role family and location, read from the model (the Today step; also inside a result). */
export const FootprintToday = z.object({
  locations: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      country: z.string(),
      channel: LocationChannel,
      home: z.boolean(),
      /** Benchmarks the location's figures are linked to (rate by family, wage inflation), with the tenant's override applied. */
      linked: z.object({ rate: z.record(z.string(), z.string()), wageInflation: z.string().nullable() }),
      rate: z.record(z.string(), z.number()),
      wageInflation: z.number(),
      attrition: z.number(),
      talentShare: z.number(),
    }),
  ),
  families: z.array(z.object({ family: z.string(), label: z.string(), icon: z.string(), today: z.record(z.string(), z.number()), split: z.record(z.string(), z.number()) })),
  total: z.number(),
  /** Cells the model lacked (their channel counts 0 heads). */
  warnings: z.array(z.string()),
});
export type FootprintToday = z.infer<typeof FootprintToday>;

export const FootprintTodayRequest = z.object({ scenarioId: ScenarioId, split: LocationPlanParams.shape.split });
export type FootprintTodayRequest = z.infer<typeof FootprintTodayRequest>;

export const LocationPlanDetail = StudyDetailBase.extend({
  problem: z.literal('location_plan'),
  horizon: z.number().int().min(3).max(5),
  /** The locations of this run, in the catalog's order, with the same facts as `FootprintToday`. */
  locations: FootprintToday.shape.locations,
  /** Per year: cost, the status quo's cost and their gap ($M), and heads by location. */
  years: z.array(z.object({ year: z.number().int().min(1), cost: z.number(), statusQuo: z.number(), saving: z.number(), heads: z.record(z.string(), z.number()) })),
  /** Today's total heads by location. */
  today: z.record(z.string(), z.number()),
  families: z.array(z.object({ family: z.string(), label: z.string(), icon: z.string(), today: z.record(z.string(), z.number()), end: z.record(z.string(), z.number()) })),
  /** Per year, the change of heads in captive locations (the first year against today). */
  gccPath: z.array(z.number()),
  /** Net present value of the saving at the discount rate, and the plain sum, $M. */
  npv: z.number(),
  cumulative: z.number(),
  binding: z.array(z.object({ kind: LocationBindingKind, ref: z.string(), label: z.string(), years: z.array(z.number().int()) })),
  moves: z.array(z.object({ from: z.string(), to: z.string(), year: z.number().int().min(1), heads: z.number() })),
  /** Tier 2's reason when no plan could be made (an LP that overran or limits that leave no footprint). */
  message: z.string().optional(),
});
export type LocationPlanDetail = z.infer<typeof LocationPlanDetail>;
