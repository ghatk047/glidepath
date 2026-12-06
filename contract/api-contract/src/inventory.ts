import { z } from 'zod';
import { ChangesetId, ClientRequestId, JobId, TenantSlug, Timestamp } from './ids';

/**
 * Shared data upload (INV-01): one importer for sites, assets, licences, usage and price quotes, which every Study reads.
 * The file is read by the worker job `inventory.import`; tier 2 recognises what it is, matches the columns, keeps only
 * aggregates (counts, no person-level row) and shows a preview. Saving replaces the kind's data as one changeset; the raw
 * file is deleted on save or discard.
 *
 * - `GET  /api/t/:tenant/inventory`                              → `InventoryView` (what the tenant holds per kind)
 * - `GET  /api/t/:tenant/inventory/:kind/template`               → `InventoryTemplate`: a .csv (text) with the kind's columns and two example rows
 * - `POST /api/t/:tenant/inventory/imports`  `InventoryImportRequest` → `InventoryImport` (202, queued)
 * - `GET  /api/t/:tenant/inventory/imports/:id`                   → `InventoryImport`
 * - `POST /api/t/:tenant/inventory/imports/:id/mapping` `InventoryMappingRequest` → `InventoryImport` (checked again)
 * - `POST /api/t/:tenant/inventory/imports/:id/apply` `InventoryApplyRequest`     → `InventoryApplyResponse`
 * - `POST /api/t/:tenant/inventory/imports/:id/discard`           → `InventoryImport`
 */

export const InventoryKind = z.enum(['site', 'asset', 'licence', 'usage', 'offer']);
export type InventoryKind = z.infer<typeof InventoryKind>;

export const InventoryStatus = z.enum(['queued', 'reading', 'ready', 'failed', 'applied', 'discarded']);
export type InventoryStatus = z.infer<typeof InventoryStatus>;

/** The stages a running import reports. */
export const InventoryStage = z.enum(['read', 'detect', 'check']);
export type InventoryStage = z.infer<typeof InventoryStage>;

/** The largest file the sheet accepts, in bytes of the decoded file (the server's `IMPORT_MAX_BYTES` also applies). */
export const INVENTORY_NAME_MAX = 200;

export const InventoryParams = z.object({ tenant: TenantSlug });
export const InventoryKindParams = z.object({ tenant: TenantSlug, kind: InventoryKind });
export const InventoryImportParams = z.object({ tenant: TenantSlug, id: JobId });

export const InventoryKindSummary = z.object({
  kind: InventoryKind,
  /** Members the tenant holds now (0 when empty). */
  rows: z.number().int().min(0),
  at: Timestamp.nullable(),
  by: z.string().nullable(),
  file: z.string().nullable(),
});
export type InventoryKindSummary = z.infer<typeof InventoryKindSummary>;

export const InventoryView = z.object({ kinds: z.array(InventoryKindSummary) });
export type InventoryView = z.infer<typeof InventoryView>;

export const InventoryImportRequest = z.object({
  name: z.string().trim().min(1).max(INVENTORY_NAME_MAX),
  /** The file, base64. */
  contentBase64: z.string().min(1),
  /** Skip detection: the person already knows what the file is. */
  kind: InventoryKind.optional(),
});
export type InventoryImportRequest = z.infer<typeof InventoryImportRequest>;

/** One matched column: the file's header and the field it fills. `auto` is false when the person chose it. */
export const InventoryColumn = z.object({ column: z.string(), field: z.string(), auto: z.boolean() });
export type InventoryColumn = z.infer<typeof InventoryColumn>;

/** A field of the kind's catalog, for the Columns step. */
export const InventoryField = z.object({ id: z.string(), label: z.string(), required: z.boolean() });
export type InventoryField = z.infer<typeof InventoryField>;

export const InventoryRejected = z.object({ row: z.number().int().min(1), reason: z.string() });
export type InventoryRejected = z.infer<typeof InventoryRejected>;

export const InventoryPreview = z.object({
  /** Source rows read. */
  rows: z.number().int().min(0),
  /** Source rows kept. */
  kept: z.number().int().min(0),
  /** Members after grouping. */
  members: z.number().int().min(0),
  /** The first 20 rejected rows, with the reason. */
  rejected: z.array(InventoryRejected),
  /** All rejected rows, counted. */
  rejectedCount: z.number().int().min(0),
  /** Counts of what the file holds (sites, users, devices, …), tier 2's names. */
  totals: z.record(z.string(), z.number()),
  /** Members of the kind the save replaces. */
  replaces: z.number().int().min(0),
});
export type InventoryPreview = z.infer<typeof InventoryPreview>;

export const InventoryFailure = z.object({ title: z.string(), detail: z.string() });

export const InventoryImport = z.object({
  id: JobId,
  status: InventoryStatus,
  stage: InventoryStage.nullable(),
  kind: InventoryKind.nullable(),
  fileName: z.string(),
  /** How well the headers looked like the kind (1 = every required field matched). */
  score: z.number().min(0).max(1).nullable(),
  /** The columns matched, and the fields of the kind (to pick the missing ones). */
  mapping: z.array(InventoryColumn),
  fields: z.array(InventoryField),
  /** The file's headers, for the pick lists. */
  headers: z.array(z.string()),
  /** Required fields no column was found for. */
  missing: z.array(z.string()),
  preview: InventoryPreview.nullable(),
  error: InventoryFailure.nullable(),
  changesetId: ChangesetId.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type InventoryImport = z.infer<typeof InventoryImport>;

export const InventoryMappingRequest = z.object({
  kind: InventoryKind.optional(),
  /** field id → the file's header. */
  mapping: z.record(z.string(), z.string()),
});
export type InventoryMappingRequest = z.infer<typeof InventoryMappingRequest>;

export const InventoryApplyRequest = z.object({ clientRequestId: ClientRequestId });
export type InventoryApplyRequest = z.infer<typeof InventoryApplyRequest>;

export const InventoryApplyResponse = z.object({
  changesetId: ChangesetId.nullable(),
  kind: InventoryKind,
  rows: z.number().int().min(0),
});
export type InventoryApplyResponse = z.infer<typeof InventoryApplyResponse>;

/** The template of a kind: a csv as text, for the page to offer as a download. */
export const InventoryTemplate = z.object({ fileName: z.string(), csv: z.string() });
export type InventoryTemplate = z.infer<typeof InventoryTemplate>;
