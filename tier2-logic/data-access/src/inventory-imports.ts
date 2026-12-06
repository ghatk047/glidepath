/**
 * INV-01: `inventory_import` (manual migration 0018), one row per file dropped on "Add data". Inside `withTenant` only.
 * Imports are tenant-wide data: every editor of the tenant sees them (unlike an ask, which is its author's own); RLS is
 * the tenant filter, and the explicit tenant filter here is its backstop. Business rules live in the domain; these
 * functions only store and select.
 */
import type { JsonValue } from '@glidepath/domain';
import { and, desc, eq } from 'drizzle-orm';
import { isUuid, iso, jsonb } from './repos/rows';
import { inventory_import } from './schema';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';

export const INVENTORY_KIND_VALUES = ['site', 'asset', 'licence', 'usage', 'offer'] as const;
export type InventoryKindValue = (typeof INVENTORY_KIND_VALUES)[number];
export const INVENTORY_STATUS_VALUES = ['queued', 'reading', 'ready', 'failed', 'applied', 'discarded'] as const;
export type InventoryStatusValue = (typeof INVENTORY_STATUS_VALUES)[number];

type JsonObject = { readonly [key: string]: JsonValue };

export interface InventoryImportRecord {
  readonly id: string;
  readonly created_by: string;
  readonly kind: InventoryKindValue | null;
  readonly file_name: string;
  readonly object_key: string | null;
  readonly status: InventoryStatusValue;
  readonly mapping: JsonObject;
  readonly preview: JsonObject;
  readonly error: JsonObject | null;
  readonly changeset_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface NewInventoryImport {
  readonly id?: string;
  readonly file_name: string;
  readonly object_key: string;
  readonly kind?: InventoryKindValue | null;
}

export interface InventoryImportPatch {
  readonly kind?: InventoryKindValue | null;
  readonly object_key?: string | null;
  readonly status?: InventoryStatusValue;
  readonly mapping?: JsonObject;
  readonly preview?: JsonObject;
  readonly error?: JsonObject | null;
  readonly changeset_id?: string | null;
}

const record = (r: typeof inventory_import.$inferSelect): InventoryImportRecord => ({
  id: r.id,
  created_by: r.created_by,
  kind: r.kind as InventoryKindValue | null,
  file_name: r.file_name,
  object_key: r.object_key,
  status: r.status as InventoryStatusValue,
  mapping: r.mapping as JsonObject,
  preview: r.preview as JsonObject,
  error: r.error as JsonObject | null,
  changeset_id: r.changeset_id,
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});

/** Insert a `queued` import by the scope's user. */
export async function createInventoryImport(tx: TenantTx, input: NewInventoryImport): Promise<InventoryImportRecord> {
  const { tenantId, userId } = tenantScope(tx, 'createInventoryImport');
  const [row] = await tx
    .insert(inventory_import)
    .values({
      tenant_id: tenantId,
      id: input.id ?? crypto.randomUUID(),
      created_by: userId,
      kind: input.kind ?? null,
      file_name: input.file_name,
      object_key: input.object_key,
      status: 'queued',
    })
    .returning();
  return record(row!);
}

/** One import of this tenant; another tenant's or an unknown id is null. */
export async function getInventoryImport(tx: TenantTx, id: string): Promise<InventoryImportRecord | null> {
  const { tenantId } = tenantScope(tx, 'getInventoryImport');
  if (!isUuid(id)) return null;
  const [row] = await tx.select().from(inventory_import).where(and(eq(inventory_import.tenant_id, tenantId), eq(inventory_import.id, id)));
  return row ? record(row) : null;
}

/** The tenant's recent imports, newest first. */
export async function listInventoryImports(tx: TenantTx, limit = 20): Promise<InventoryImportRecord[]> {
  const { tenantId } = tenantScope(tx, 'listInventoryImports');
  const rows = await tx
    .select()
    .from(inventory_import)
    .where(eq(inventory_import.tenant_id, tenantId))
    .orderBy(desc(inventory_import.created_at), desc(inventory_import.id))
    .limit(Math.max(1, Math.min(100, Math.trunc(limit))));
  return rows.map(record);
}

/** Change one import; null when there is none. `updated_at` moves with every change. */
export async function updateInventoryImport(tx: TenantTx, id: string, patch: InventoryImportPatch): Promise<InventoryImportRecord | null> {
  const { tenantId } = tenantScope(tx, 'updateInventoryImport');
  if (!isUuid(id)) return null;
  const set = {
    ...(patch.kind === undefined ? {} : { kind: patch.kind }),
    ...(patch.object_key === undefined ? {} : { object_key: patch.object_key }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.mapping === undefined ? {} : { mapping: jsonb(patch.mapping) }),
    ...(patch.preview === undefined ? {} : { preview: jsonb(patch.preview) }),
    ...(patch.error === undefined ? {} : { error: patch.error === null ? null : jsonb(patch.error) }),
    ...(patch.changeset_id === undefined ? {} : { changeset_id: patch.changeset_id }),
    updated_at: new Date(),
  };
  const [row] = await tx
    .update(inventory_import)
    .set(set)
    .where(and(eq(inventory_import.tenant_id, tenantId), eq(inventory_import.id, id)))
    .returning();
  return row ? record(row) : null;
}
