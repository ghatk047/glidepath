/**
 * INV-01: the shared inventory (data-only dimensions `inv_site`, `inv_asset`, `inv_licence`, `inv_usage`, `inv_offer`).
 * Inside `withTenant`. Reads are plain selects; the one write replaces a dimension as one changeset through
 * `applyChangeset` (tenant data, no scenario), so it is audited and versioned like any other write.
 */
import { KIND_DIMENSION, applyChangeset, importNote, inventoryHash, toChangeset } from '@glidepath/domain';
import type { ApplyOptions, ChangesetDraft, InvMember, InventoryKind, JsonObject, UserId } from '@glidepath/domain';
import { and, desc, eq, sql } from 'drizzle-orm';
import { dimension_member, inventory_import } from './schema';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import { createChangesetStore } from './write/changeset-store';

const isObject = (v: unknown): v is JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The active members of one inventory kind, as the importer aggregates them. */
export async function loadInventoryMembers(tx: TenantTx, kind: InventoryKind): Promise<InvMember[]> {
  const { tenantId } = tenantScope(tx, 'loadInventoryMembers');
  const rows = await tx
    .select({ key: dimension_member.member_key, label: dimension_member.label, attrs: dimension_member.attrs })
    .from(dimension_member)
    .where(and(eq(dimension_member.tenant_id, tenantId), eq(dimension_member.dim_key, KIND_DIMENSION[kind]), eq(dimension_member.active, true)));
  return rows.map((r) => ({ key: r.key, label: r.label, attrs: isObject(r.attrs) ? r.attrs : {} }));
}

export interface InventoryKindSummary {
  readonly kind: InventoryKind;
  readonly rows: number;
  /** When and by whom the kind was last saved, and from which file; null for a kind with no saved import. */
  readonly at: string | null;
  readonly by: string | null;
  readonly file: string | null;
}

/** What the tenant holds of every kind: its member count and the import it came from. */
export async function loadInventorySummary(tx: TenantTx): Promise<InventoryKindSummary[]> {
  const { tenantId } = tenantScope(tx, 'loadInventorySummary');
  const counts = await tx
    .select({ dim: dimension_member.dim_key, n: sql<number>`count(*)::int` })
    .from(dimension_member)
    .where(and(eq(dimension_member.tenant_id, tenantId), eq(dimension_member.active, true)))
    .groupBy(dimension_member.dim_key);
  const byDim = new Map(counts.map((c) => [c.dim, c.n]));
  const applied = await tx
    .select({ kind: inventory_import.kind, at: inventory_import.updated_at, file: inventory_import.file_name, by: sql<string | null>`(select name from app_user u where u.id = ${inventory_import.created_by})` })
    .from(inventory_import)
    .where(and(eq(inventory_import.tenant_id, tenantId), eq(inventory_import.status, 'applied')))
    .orderBy(desc(inventory_import.updated_at));
  return (Object.keys(KIND_DIMENSION) as InventoryKind[]).map((kind) => {
    const last = applied.find((a) => a.kind === kind);
    return {
      kind,
      rows: byDim.get(KIND_DIMENSION[kind]) ?? 0,
      at: last === undefined ? null : last.at.toISOString(),
      by: last?.by ?? null,
      file: last?.file ?? null,
    };
  });
}

/** `sha256:` hash of the canonical members of each inventory dimension (a study run pins these). */
export async function loadInventoryHashes(tx: TenantTx): Promise<Record<string, string>> {
  tenantScope(tx, 'loadInventoryHashes');
  const out: Record<string, string> = {};
  for (const kind of Object.keys(KIND_DIMENSION) as InventoryKind[]) out[KIND_DIMENSION[kind]] = inventoryHash(await loadInventoryMembers(tx, kind));
  return out;
}

export interface ReplaceInventoryInput<R = undefined> {
  readonly kind: InventoryKind;
  readonly members: readonly InvMember[];
  readonly fileName: string;
  readonly actor: UserId;
  /** The pinned model's bundle: what `applyChangeset` checks a draft against. */
  readonly bundle: ApplyOptions<R>['bundle'];
  readonly recompute?: ApplyOptions<R>['recompute'];
  readonly clientRequestId?: string;
  readonly now?: () => string;
}

/** Members a save of `members` would remove or replace (the current count of the kind). */
export async function countInventoryMembers(tx: TenantTx, kind: InventoryKind): Promise<number> {
  const { tenantId } = tenantScope(tx, 'countInventoryMembers');
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(dimension_member)
    .where(and(eq(dimension_member.tenant_id, tenantId), eq(dimension_member.dim_key, KIND_DIMENSION[kind]), eq(dimension_member.active, true)));
  return row?.n ?? 0;
}

/**
 * Replace a kind's members with the imported set: one changeset (origin `api`, note `inventory:<kind> <file>`, no
 * scenario). null `changesetId` when nothing changed or a replayed request.
 */
export async function replaceInventory<R = undefined>(tx: TenantTx, input: ReplaceInventoryInput<R>): Promise<{ changesetId: string | null; changes: number }> {
  const { tenantId } = tenantScope(tx, 'replaceInventory');
  const dim = KIND_DIMENSION[input.kind];
  const store = createChangesetStore(tx);
  const at = (input.now ?? (() => new Date().toISOString()))();
  const stored = await tx
    .select({ key: dimension_member.member_key, label: dimension_member.label, attrs: dimension_member.attrs, sort: dimension_member.sort, active: dimension_member.active })
    .from(dimension_member)
    .where(and(eq(dimension_member.tenant_id, tenantId), eq(dimension_member.dim_key, dim)));
  const current = new Map<string, JsonObject>(stored.map((r) => [r.key, { label: r.label, attrs: isObject(r.attrs) ? r.attrs : {}, sort: r.sort, active: r.active }]));
  const base = await store.transaction(async (t) => {
    const history = await t.changesSince(null, 0);
    return history.length === 0 ? 0 : history[history.length - 1]!.base_scenario_version + 1;
  });
  const changes = toChangeset(dim, current, input.members, importNote(input.kind, input.fileName));
  if (changes.length === 0) return { changesetId: null, changes: 0 };
  const draft: ChangesetDraft = { origin: 'api', scenario_id: null, base_scenario_version: base, changes };
  const applied = await applyChangeset(store, draft, {
    actor: input.actor,
    bundle: input.bundle,
    now: () => at,
    ...(input.recompute === undefined ? {} : { recompute: input.recompute }),
    ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
  });
  return { changesetId: applied.replayed ? null : applied.changesetId, changes: changes.length };
}
