/** UAT-06: study data views, the Excel round trip and the participation toggle (docs/architecture/13_study_data.md). */
import { z } from 'zod';
import { InventoryFailure, InventoryKind, InventoryRejected } from './inventory';
import { SolverApplyConflict, StudyDataSource, StudyId } from './studies';
import { ChangesetId, ClientRequestId, JobId, ScenarioId, TenantSlug, Timestamp } from './ids';

/** How a value is shown; tier 1 formats, never computes. `usd_m` is $M, `usd` is dollars. */
export const StudyDataUnit = z.enum(['count', 'fte', 'usd_m', 'usd', 'years', 'mbps', 'pct', 'text']);
export type StudyDataUnit = z.infer<typeof StudyDataUnit>;

export const StudyDataParams = z.object({ tenant: TenantSlug, study: StudyId });
export const StudyImportParams = z.object({ tenant: TenantSlug, study: StudyId, id: JobId });
export const StudyScenarioQuery = z.object({ scenarioId: ScenarioId });

export const StudyDataColumn = z.object({
  id: z.string(),
  label: z.string(),
  unit: StudyDataUnit,
  /** Summed into group and total rows. */
  total: z.boolean(),
});
export type StudyDataColumn = z.infer<typeof StudyDataColumn>;

export const StudyDataCell = z.union([z.number(), z.string(), z.null()]);
export type StudyDataCell = z.infer<typeof StudyDataCell>;

export const StudyDataLine = z.object({
  id: z.string(),
  label: z.string(),
  sub: z.string().optional(),
  values: z.record(z.string(), StudyDataCell),
  /** UAT-11: columns that may be typed over on this row. */
  edit: z.array(z.string()).optional(),
});
export type StudyDataLine = z.infer<typeof StudyDataLine>;

export const StudyDataGroup = z.object({
  id: z.string(),
  label: z.string(),
  /** 24-unit stroke paths from the catalog (classes.json, site-kinds.json, families.json). */
  icon: z.string().optional(),
  values: z.record(z.string(), StudyDataCell),
  /** At most 12; the rest are folded into an "Other" line and counted here. */
  lines: z.array(StudyDataLine).max(13),
  moreLines: z.number().int().min(0),
  edit: z.array(z.string()).optional(),
});
export type StudyDataGroup = z.infer<typeof StudyDataGroup>;

export const StudyDataTile = z.object({
  id: z.string(),
  label: z.string(),
  value: z.number(),
  unit: StudyDataUnit,
  /** This tile is the measure the reconciliation ties to the model. */
  ties: z.boolean(),
});
export type StudyDataTile = z.infer<typeof StudyDataTile>;

export const StudyReconcile = z.object({
  measure: z.object({ id: z.string(), label: z.string(), unit: StudyDataUnit }),
  itemised: z.number(),
  /** The model node(s) the measure ties to, spec ids verbatim (summed); null when the model holds none (Leaseback). */
  model: z.object({ ids: z.array(z.string()).min(1), label: z.string(), value: z.number() }).nullable(),
  /** model.value - itemised; null when model is null. Never forced to 0. */
  remainder: z.number().nullable(),
  /** itemised / model.value; null when model is null or model.value <= 0. */
  covered: z.number().nullable(),
  /** Σ groups against the total of the measure column; `ok` false is a bug. */
  internal: z.object({ groups: z.number(), total: z.number(), ok: z.boolean() }),
  /** Devices/Leaseback on tenant data: the other card's figure for the shared register (end-user book value). */
  sharedTie: z.object({ study: StudyId, label: z.string(), value: z.number(), same: z.boolean() }).nullable(),
  note: z.string().nullable(),
});
export type StudyReconcile = z.infer<typeof StudyReconcile>;

export const StudyDataViewQuery = z.object({
  scenarioId: ScenarioId,
  /** Footprint only: the run's family split, as JSON text (the shape of `FootprintTodayRequest.split`). */
  split: z.string().max(20_000).optional(),
});
export type StudyDataViewQuery = z.infer<typeof StudyDataViewQuery>;

export const StudyDataView = z.object({
  study: StudyId,
  source: StudyDataSource,
  kinds: z.array(z.object({ kind: InventoryKind, rows: z.number().int().min(0), at: Timestamp.nullable(), editable: z.boolean() })),
  /** Other studies that read the same editable kind (an upload here changes them too). */
  shared: z.array(StudyId),
  columns: z.array(StudyDataColumn),
  groups: z.array(StudyDataGroup),
  totals: z.record(z.string(), StudyDataCell),
  tiles: z.array(StudyDataTile).min(1).max(5),
  reconcile: StudyReconcile,
  /** Calendar year ages are measured from. */
  asOf: z.number().int(),
  /** Members behind the view (what the Data sheet holds). */
  members: z.number().int().min(0),
  warnings: z.array(z.string()),
});
export type StudyDataView = z.infer<typeof StudyDataView>;

/** UAT-11: one figure typed over. `line` absent: the group row. */
export const StudyDataEditRequest = z.object({
  scenarioId: ScenarioId,
  group: z.string().min(1).max(200),
  line: z.string().max(400).optional(),
  column: z.string().min(1).max(40),
  value: z.number().finite().min(0).max(1e12),
  clientRequestId: ClientRequestId,
});
export type StudyDataEditRequest = z.infer<typeof StudyDataEditRequest>;

/** UAT-11: every line of a study, searched and paged by tier 2. */
export const StudyDataLinesQuery = z.object({
  scenarioId: ScenarioId,
  q: z.string().max(80).optional(),
  page: z.coerce.number().int().min(1).optional(),
});
export type StudyDataLinesQuery = z.infer<typeof StudyDataLinesQuery>;

export const StudyDataFlatLine = StudyDataLine.extend({ group: z.string(), groupLabel: z.string() });
export type StudyDataFlatLine = z.infer<typeof StudyDataFlatLine>;

export const StudyDataLines = z.object({
  study: StudyId,
  source: StudyDataSource,
  columns: z.array(StudyDataColumn),
  lines: z.array(StudyDataFlatLine).max(100),
  /** Lines the search found, and lines in all. */
  matched: z.number().int().min(0),
  total: z.number().int().min(0),
  /** Sums over what the search found, not only the page. */
  totals: z.record(z.string(), StudyDataCell),
  page: z.number().int().min(1),
  pages: z.number().int().min(1),
});
export type StudyDataLines = z.infer<typeof StudyDataLines>;

export const StudyWorkbook = z.object({ fileName: z.string(), contentBase64: z.string().min(1) });
export type StudyWorkbook = z.infer<typeof StudyWorkbook>;

export const StudyImportRequest = z.object({
  scenarioId: ScenarioId,
  name: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(1),
});
export type StudyImportRequest = z.infer<typeof StudyImportRequest>;

export const StudyDeltaLine = z.object({
  group: z.string(),
  label: z.string(),
  status: z.enum(['added', 'changed', 'removed']),
  /** Units (heads for Footprint, owned for Licences) before and after; null when absent on that side. */
  before: z.number().nullable(),
  after: z.number().nullable(),
});
export type StudyDeltaLine = z.infer<typeof StudyDeltaLine>;

export const StudyDelta = z.object({
  /** What the apply replaces. */
  from: StudyDataSource,
  added: z.number().int().min(0),
  changed: z.number().int().min(0),
  removed: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  lines: z.array(StudyDeltaLine).max(50),
  moreLines: z.number().int().min(0),
  tiles: z.array(z.object({ id: z.string(), label: z.string(), unit: StudyDataUnit, before: z.number(), after: z.number() })),
  reconcile: z.object({ before: StudyReconcile, after: StudyReconcile }),
  rejected: z.object({ count: z.number().int().min(0), first: z.array(InventoryRejected).max(20) }),
  /** Studies whose numbers this apply also changes (shared register). */
  alsoChanges: z.array(StudyId),
});
export type StudyDelta = z.infer<typeof StudyDelta>;

export const StudyImport = z.object({
  id: JobId,
  study: StudyId,
  status: z.enum(['checking', 'ready', 'failed', 'applied', 'discarded']),
  fileName: z.string(),
  delta: StudyDelta.nullable(),
  /** Required columns the file lacks (status failed). */
  missing: z.array(z.string()),
  error: InventoryFailure.nullable(),
});
export type StudyImport = z.infer<typeof StudyImport>;

export const StudyImportApplyRequest = z.object({ scenarioId: ScenarioId, clientRequestId: ClientRequestId });
export type StudyImportApplyRequest = z.infer<typeof StudyImportApplyRequest>;

export const StudyImportApplyResponse = z.object({
  changesetIds: z.array(ChangesetId).min(1),
  /** The scenario to show next: unchanged for inventory; the caller's draft for Footprint. */
  scenarioId: ScenarioId,
  forkedFrom: ScenarioId.optional(),
});
export type StudyImportApplyResponse = z.infer<typeof StudyImportApplyResponse>;

export const StudyParticipationRequest = z.object({ scenarioId: ScenarioId, on: z.boolean(), clientRequestId: ClientRequestId });
export type StudyParticipationRequest = z.infer<typeof StudyParticipationRequest>;

export const StudyParticipationResponse = z.object({
  /** `running`: a worker run was queued (202); call again with on: true when the tile's run is done. */
  state: z.enum(['on', 'off', 'running']),
  scenarioId: ScenarioId,
  forkedFrom: ScenarioId.optional(),
  runId: JobId.nullable(),
  changesetId: ChangesetId.nullable(),
  net: z.object({ from: z.number().nullable(), to: z.number().nullable() }),
});
export type StudyParticipationResponse = z.infer<typeof StudyParticipationResponse>;

export const StudyParticipationConflict = SolverApplyConflict;
