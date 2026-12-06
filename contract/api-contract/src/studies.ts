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
