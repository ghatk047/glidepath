/**
 * Change capacity (CAP-01): a tenant's calendar and demand, members of the data-only tenant dimensions `capacity_role`
 * (one per role) and `lever_demand` (one per lever). Inside withTenant.
 *
 * - `loadCapacityRoles(tx)`, `loadLeverDemand(tx)`: the tenant's members (RLS shows no other tenant's).
 * - `setCapacityRole(tx, ...)`: sets, creates or deletes a role as structural changes through `applyChangeset` (audited,
 *   versioned, on the tenant defaults), on the request's transaction. The first write of a tenant on the default
 *   calendar copies it into the tenant's own rows.
 * - `setLeverDemand(tx, ...)`: sets or resets a lever's demand on a role the same way.
 */
import { CAPACITY_ROLE_DIM, LEVER_DEMAND_DIM, applyChangeset, capacityRoleChanges, leverDemandChange } from '@glidepath/domain';
import type { ApplyOptions, ChangesetDraft, DemandProfile, JsonObject, StructuralChange, UserId } from '@glidepath/domain';
import type { Member } from '@glidepath/spec';
import { loadDimensionMembers } from './repos/members';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import { createChangesetStore } from './write/changeset-store';

/** The current tenant's `capacity_role` members, `{ id: role, label, fte }`. */
export async function loadCapacityRoles(tx: TenantTx): Promise<readonly Member[]> {
  tenantScope(tx, 'loadCapacityRoles');
  return (await loadDimensionMembers(tx, [CAPACITY_ROLE_DIM])).members[CAPACITY_ROLE_DIM] ?? [];
}

/** The current tenant's `lever_demand` members, `{ id: lever, label, profile }`. */
export async function loadLeverDemand(tx: TenantTx): Promise<readonly Member[]> {
  tenantScope(tx, 'loadLeverDemand');
  return (await loadDimensionMembers(tx, [LEVER_DEMAND_DIM])).members[LEVER_DEMAND_DIM] ?? [];
}

interface WriteBase<R> {
  readonly actor: UserId;
  /** The pinned model's bundle: what `applyChangeset` checks a draft against. */
  readonly bundle: ApplyOptions<R>['bundle'];
  readonly recompute?: ApplyOptions<R>['recompute'];
  /** Idempotent retries (contract `clientRequestId`). */
  readonly clientRequestId?: string;
  readonly now?: () => string;
}

async function write<R>(
  tx: TenantTx,
  input: WriteBase<R>,
  build: (t: { loadMemberRows: (dim: string, keys: readonly string[]) => Promise<ReadonlyMap<string, JsonObject>> }) => Promise<StructuralChange[]>,
): Promise<{ changesetId: string | null }> {
  const store = createChangesetStore(tx);
  const at = (input.now ?? (() => new Date().toISOString()))();
  const { changes, base } = await store.transaction(async (t) => {
    const history = await t.changesSince(null, 0);
    return {
      changes: await build(t),
      base: history.length === 0 ? 0 : history[history.length - 1]!.base_scenario_version + 1,
    };
  });
  if (changes.length === 0) return { changesetId: null };
  const draft: ChangesetDraft = { origin: 'ui', scenario_id: null, base_scenario_version: base, changes };
  const applied = await applyChangeset(store, draft, {
    actor: input.actor,
    bundle: input.bundle,
    now: () => at,
    ...(input.recompute === undefined ? {} : { recompute: input.recompute }),
    ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
  });
  return { changesetId: applied.replayed ? null : applied.changesetId };
}

export interface SetCapacityRoleInput<R = undefined> extends WriteBase<R> {
  readonly role: string;
  readonly label?: string;
  /** The 12 months of available FTE. */
  readonly fte?: readonly number[];
  /** Delete the role. */
  readonly remove?: boolean;
}

/** The changeset written; null when nothing changed (or a replay of an applied request). */
export async function setCapacityRole<R = undefined>(tx: TenantTx, input: SetCapacityRoleInput<R>): Promise<{ changesetId: string | null }> {
  tenantScope(tx, 'setCapacityRole');
  const ids = ((await loadDimensionMembers(tx, [CAPACITY_ROLE_DIM])).members[CAPACITY_ROLE_DIM] ?? []).map((m) => m.id);
  return write(tx, input, async (t) => {
    const stored = ids.length === 0 ? new Map<string, JsonObject>() : await t.loadMemberRows(CAPACITY_ROLE_DIM, ids);
    return capacityRoleChanges({
      role: input.role,
      stored,
      usingDefaults: ids.length === 0,
      ...(input.label === undefined ? {} : { label: input.label }),
      ...(input.fte === undefined ? {} : { fte: input.fte }),
      ...(input.remove === true ? { remove: true } : {}),
    });
  });
}

export interface SetLeverDemandInput<R = undefined> extends WriteBase<R> {
  readonly lever: string;
  /** The lever's label. */
  readonly label: string;
  readonly role: string;
  /** What the lever has of the role now, the base of a partial patch. */
  readonly effective: DemandProfile | null;
  readonly patch: { readonly total?: number; readonly months?: number; readonly lag?: number } | 'reset';
}

/** The changeset written; null when nothing changed (or a replay of an applied request). */
export async function setLeverDemand<R = undefined>(tx: TenantTx, input: SetLeverDemandInput<R>): Promise<{ changesetId: string | null }> {
  tenantScope(tx, 'setLeverDemand');
  return write(tx, input, async (t) => {
    const current = (await t.loadMemberRows(LEVER_DEMAND_DIM, [input.lever])).get(input.lever) ?? null;
    const change = leverDemandChange({ lever: input.lever, label: input.label, current, role: input.role, effective: input.effective, patch: input.patch });
    return change === null ? [] : [change];
  });
}
