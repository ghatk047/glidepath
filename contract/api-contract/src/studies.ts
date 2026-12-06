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
    rows: z.array(z.object({ lever: z.string(), var: z.string(), label: z.string(), unit: z.string(), from: z.number(), to: z.number() })),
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
