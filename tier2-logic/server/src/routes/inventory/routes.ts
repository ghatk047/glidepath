import { randomUUID } from 'node:crypto';
import {
  InventoryApplyRequest,
  InventoryImport,
  InventoryImportParams,
  InventoryImportRequest,
  InventoryKindParams,
  InventoryMappingRequest,
  InventoryParams,
  InventoryTemplate,
  InventoryView,
  problemTypes,
} from '@glidepath/api-contract';
import type { InventoryApplyResponse } from '@glidepath/api-contract';
import {
  createInventoryImport,
  getInventoryImport,
  loadInventorySummary,
  replaceInventory,
  updateInventoryImport,
} from '@glidepath/data-access';
import type { InventoryImportRecord, ObjectStore } from '@glidepath/data-access';
import { INVENTORY_KINDS, templateCsv } from '@glidepath/domain';
import type { InvMember, InventoryKind, JsonObject, UserId } from '@glidepath/domain';
import { TabularFormatError, checkTabular, tabularFormatOf } from '@glidepath/excel';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { importMaxBytes } from '../excel/limits';
import { safeFileName } from '../excel/routes';
import { BundleError } from '../read/bundle';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { registerStudyImportRoutes } from '../studies/imports';
import { guarded } from '../write/errors';
import { afterCommit } from '../write/hub';
import type { SessionHub } from '../write/hub';
import { pinnedModel } from '../write/support';

/** The worker's queue of the import job (`QUEUE_INVENTORY`). */
export const INVENTORY_QUEUE = 'excel.inventory';

export type InventoryEnqueue = (queue: string, payload: { tenantId: string; userId: string; importId: string }) => Promise<string | null>;

export interface InventoryRoutesDeps {
  /** The spec bundle of the pinned model version: what the save's changeset is checked against. */
  specBundle: SpecBundleSource;
  /** The tenant's object store (ADR-025): `imports/inventory/<id>/`. */
  objects: (who: { readonly tenantId: string; readonly userId: string }) => ObjectStore;
  /** Sends the job after the row has committed (pg-boss). */
  enqueue: InventoryEnqueue;
  /** Largest file, bytes (IMPORT_MAX_BYTES); default the Excel upload cap. */
  maxUploadBytes?: number;
  newId?: () => string;
  /** UAT-09: told when a Footprint upload changed the caller's draft. */
  hub?: SessionHub;
  /** The clock of the study data's plan year (tests). */
  now?: () => Date;
}

const NO_IMPORT = 'No such import in this tenant. Drop the file again.';
const PRIVATE = { 'cache-control': 'private, no-cache', vary: 'Cookie' } as const;
const CONTENT_TYPE = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv' } as const;

type Json = { readonly [key: string]: unknown };
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** The import as the wire shape: the row's own columns and the worker's preview, read leniently. */
export function toImport(row: InventoryImportRecord): InventoryImport {
  const p = obj(row.preview);
  const ready = row.status === 'ready' || row.status === 'applied';
  const hasCounts = typeof p.members === 'number';
  const err = row.error;
  return checked('inventory import', InventoryImport, {
    id: row.id,
    status: row.status,
    stage: row.status === 'queued' ? null : (['read', 'detect', 'check'] as const).find((s) => s === p.stage) ?? null,
    kind: row.kind,
    fileName: row.file_name,
    score: typeof p.score === 'number' ? p.score : null,
    mapping: arr(p.matched).map((m) => ({ column: str(obj(m).column) ?? '', field: str(obj(m).field) ?? '', auto: obj(m).auto === true })),
    fields: arr(p.fields).map((f) => ({ id: str(obj(f).id) ?? '', label: str(obj(f).label) ?? '', required: obj(f).required === true })),
    headers: arr(p.headers).filter((h): h is string => typeof h === 'string'),
    missing: arr(p.missing).filter((m): m is string => typeof m === 'string'),
    preview:
      ready && hasCounts
        ? {
            rows: num(p.rows),
            kept: num(p.kept),
            members: num(p.members),
            rejected: arr(p.rejected).map((r) => ({ row: num(obj(r).row, 1), reason: str(obj(r).reason) ?? '' })),
            rejectedCount: num(p.rejectedCount),
            totals: Object.fromEntries(Object.entries(obj(p.totals)).filter((e): e is [string, number] => typeof e[1] === 'number')),
            replaces: num(p.replaces),
          }
        : null,
    error: err === null ? null : { title: str(err.title) ?? 'The file could not be checked', detail: str(err.detail) ?? '' },
    changesetId: row.changeset_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

const tooLarge = (name: string, max: number): ApiError =>
  new ApiError({ status: 413, title: 'Payload too large', detail: `${name} is larger than the ${max} byte limit. Upload a smaller file or one sheet at a time.` });

/** An uploaded file, checked: an accepted type, within the cap, and readable as what its name says. */
export function decodeUpload(name: string, contentBase64: string, maxBytes: number): { bytes: Uint8Array; format: 'xlsx' | 'csv' } {
  if (tabularFormatOf(name) === null) throw new ApiError({ status: 415, title: 'Unsupported media type', detail: `${name}: only .xlsx and .csv files are accepted.` });
  if (Math.floor((contentBase64.length * 3) / 4) - 2 > maxBytes) throw tooLarge(name, maxBytes);
  const bytes = new Uint8Array(Buffer.from(contentBase64, 'base64'));
  if (bytes.byteLength > maxBytes) throw tooLarge(name, maxBytes);
  try {
    return { bytes, format: checkTabular(name, bytes) };
  } catch (err) {
    if (err instanceof TabularFormatError) throw new ApiError({ status: 422, title: 'Unprocessable file', detail: `${name}: ${err.reason}` });
    throw err;
  }
}

const who = (c: Context<AppEnv>) => ({ tenantId: c.get('tenant').tenantId as string, userId: c.get('tenant').userId as string });

const queue = (c: Context<AppEnv>, deps: InventoryRoutesDeps, importId: string): void =>
  afterCommit(c, async () => {
    const w = who(c);
    const id = await deps.enqueue(INVENTORY_QUEUE, { ...w, importId });
    if (id === null) {
      // the queue refused: end the row failed so nothing waits for ever
      c.get('log').warn('inventory import was not accepted by the queue', { importId });
    }
  });

/** The raw file and the checked members are removed from the bucket (a save or a discard). */
async function dropFiles(c: Context<AppEnv>, deps: InventoryRoutesDeps, row: InventoryImportRecord): Promise<void> {
  const store = deps.objects(who(c));
  if (row.object_key !== null) await store.delete('imports', row.object_key);
  await store.delete('imports', `inventory/${row.id}/members.json`);
}

/** Stores the file, creates the queued row and queues the check once the transaction commits. */
export async function startInventoryImport(
  c: Context<AppEnv>,
  deps: InventoryRoutesDeps,
  input: { name: string; contentBase64: string; kind?: InventoryKind | undefined },
): Promise<InventoryImportRecord> {
  const { bytes, format } = decodeUpload(input.name, input.contentBase64, deps.maxUploadBytes ?? importMaxBytes());
  const id = (deps.newId ?? randomUUID)();
  const key = `inventory/${id}/${safeFileName(input.name)}`;
  await deps.objects(who(c)).put('imports', key, bytes, { contentType: CONTENT_TYPE[format] });
  const row = await createInventoryImport(c.get('tenant').tx, { id, file_name: input.name.slice(0, 200), object_key: key, ...(input.kind === undefined ? {} : { kind: input.kind }) });
  queue(c, deps, id);
  return row;
}

/** The members the check left for a ready import; 422 when the import cannot be saved. */
export async function checkedMembers(c: Context<AppEnv>, deps: InventoryRoutesDeps, row: InventoryImportRecord): Promise<{ kind: InventoryKind; members: InvMember[] }> {
  const p = obj(row.preview);
  if (row.status !== 'ready' || row.kind === null || arr(p.missing).length > 0 || typeof p.members !== 'number') throw cannot(row);
  const stored = await deps.objects(who(c)).get('imports', `inventory/${row.id}/members.json`);
  if (stored === null) throw new ApiError({ status: 422, title: 'Validation failed', detail: 'The checked data is gone. Drop the file again.', type: problemTypes.validation });
  const doc = JSON.parse(new TextDecoder().decode(stored.bytes)) as { kind: InventoryKind; members: InvMember[] };
  if (doc.kind !== row.kind) throw cannot(row);
  return doc;
}

/**
 * Saves a checked import: the kind's members are replaced as one changeset (`replaceInventory` → `applyChangeset`) and the
 * files are deleted. `requireChange`: an upload that changes nothing is a 422 and is left as it was.
 */
export async function applyInventoryImport(
  c: Context<AppEnv>,
  deps: InventoryRoutesDeps,
  row: InventoryImportRecord,
  clientRequestId: string,
  options: { requireChange?: boolean } = {},
): Promise<{ changesetId: string | null; kind: InventoryKind; rows: number }> {
  const doc = await checkedMembers(c, deps, row);
  const kind = row.kind as InventoryKind;
  const t = c.get('tenant');
  const pin = await pinnedModel(t.tx, t.tenantId);
  const bundle = await deps.specBundle(pin.semver);
  if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
  const res = await replaceInventory(t.tx, {
    kind,
    members: doc.members,
    fileName: row.file_name,
    actor: t.userId as string as UserId,
    bundle,
    clientRequestId,
  });
  if (options.requireChange === true && res.changesetId === null) {
    throw new ApiError({ status: 422, title: 'Validation failed', detail: 'This file matches the data held now: nothing to save.', type: problemTypes.validation });
  }
  await updateInventoryImport(t.tx, row.id, { status: 'applied', changeset_id: res.changesetId, object_key: null });
  await dropFiles(c, deps, row);
  return { changesetId: res.changesetId, kind, rows: doc.members.length };
}

/** Drops an import that was never saved: the row ends `discarded` and its files go. */
export async function discardInventoryImport(c: Context<AppEnv>, deps: InventoryRoutesDeps, row: InventoryImportRecord): Promise<InventoryImportRecord> {
  if (row.status === 'applied' || row.status === 'discarded') throw cannot(row);
  const next = await updateInventoryImport(c.get('tenant').tx, row.id, { status: 'discarded', object_key: null });
  await dropFiles(c, deps, row);
  return next ?? row;
}

/**
 * `/api/t/:tenant/inventory` (INV-01, contract `inventoryRoutes`): the shared data upload. A dropped file is stored in the
 * tenant's `imports` bucket and checked by the worker (`excel.inventory`); these routes start it, read it, re-check it
 * with the person's column choices, and save or discard it. Saving replaces the kind's members as one changeset through
 * applyChangeset (tenant data, no scenario) and deletes the raw file. Editors write; every member reads.
 */
export function registerInventoryRoutes(app: Hono<AppEnv>, deps: InventoryRoutesDeps): void {
  const send = (c: Context<AppEnv>, body: unknown, status: 200 | 202 = 200): Response => c.json(body as never, status, PRIVATE);

  async function rowOf(c: Context<AppEnv>): Promise<InventoryImportRecord> {
    const { id } = InventoryImportParams.parse(c.req.param());
    const row = await getInventoryImport(c.get('tenant').tx, id);
    if (row === null) throw ApiError.notFound(NO_IMPORT);
    return row;
  }

  app.get('/api/t/:tenant/inventory', async (c) => {
    InventoryParams.parse(c.req.param());
    return send(c, checked('inventory', InventoryView, { kinds: await loadInventorySummary(c.get('tenant').tx) }));
  });

  app.get('/api/t/:tenant/inventory/:kind/template', (c) => {
    const { kind } = InventoryKindParams.parse(c.req.param());
    return send(c, checked('inventory template', InventoryTemplate, { fileName: `${kind}-template.csv`, csv: templateCsv(kind as InventoryKind) }));
  });

  app.post('/api/t/:tenant/inventory/imports', (c) =>
    guarded(c, async () => {
      InventoryParams.parse(c.req.param());
      const req = InventoryImportRequest.parse(await c.req.json());
      return send(c, toImport(await startInventoryImport(c, deps, req)), 202);
    }),
  );

  app.get('/api/t/:tenant/inventory/imports/:id', async (c) => send(c, toImport(await rowOf(c))));

  app.post('/api/t/:tenant/inventory/imports/:id/mapping', (c) =>
    guarded(c, async () => {
      const row = await rowOf(c);
      const req = InventoryMappingRequest.parse(await c.req.json());
      if (row.status !== 'ready' && row.status !== 'failed') throw cannot(row);
      if (row.object_key === null) throw cannot(row);
      const kind = req.kind ?? row.kind;
      if (kind !== null && !(INVENTORY_KINDS as readonly string[]).includes(kind)) throw ApiError.badRequest(`${kind} is not a kind of data.`);
      // a person's choices replace the earlier ones; a field set to '' means "no column"
      const next = await updateInventoryImport(c.get('tenant').tx, row.id, {
        status: 'queued',
        ...(kind === null ? {} : { kind }),
        mapping: req.mapping as JsonObject,
        error: null,
      });
      queue(c, deps, row.id);
      return send(c, toImport(next ?? row));
    }),
  );

  app.post('/api/t/:tenant/inventory/imports/:id/apply', (c) =>
    guarded(c, async () => {
      const row = await rowOf(c);
      const { clientRequestId } = InventoryApplyRequest.parse(await c.req.json());
      const res = await applyInventoryImport(c, deps, row, clientRequestId);
      const body: InventoryApplyResponse = { changesetId: res.changesetId as never, kind: res.kind, rows: res.rows };
      return send(c, body);
    }),
  );

  app.post('/api/t/:tenant/inventory/imports/:id/discard', (c) =>
    guarded(c, async () => send(c, toImport(await discardInventoryImport(c, deps, await rowOf(c))))),
  );

  // UAT-09: the study cards' upload reuses this import (same job, same save).
  registerStudyImportRoutes(app, deps);
}

const cannot = (row: InventoryImportRecord): ApiError =>
  new ApiError({
    status: 422,
    title: 'Validation failed',
    detail:
      row.status === 'applied'
        ? 'This file was already saved.'
        : row.status === 'discarded'
          ? 'This file was discarded.'
          : row.status === 'ready'
            ? 'Match the missing columns before saving.'
            : `This file is ${row.status}; wait for the check to finish.`,
    type: problemTypes.validation,
  });
