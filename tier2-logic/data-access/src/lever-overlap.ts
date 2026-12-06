/**
 * Lever overlap dials (LIX-01): a tenant's own overlap factor per pair of levers, members of the data-only tenant
 * dimension `lever_overlap` (@glidepath/domain LEVER_OVERLAP_DIM). Inside withTenant.
 *
 * - `loadLeverOverlap(tx)`: the tenant's members (RLS shows no other tenant's).
 * - `setLeverOverlap(tx, ...)`: sets or resets the dial of one pair as one structural change through `applyChangeset`
 *   (audited, versioned, on the tenant defaults), on the request's transaction.
 */
import { LEVER_OVERLAP_DIM, applyChangeset, leverOverlapChange, pairKey } from '@glidepath/domain';
import type { ApplyOptions, ChangesetDraft, UserId } from '@glidepath/domain';
import type { Member } from '@glidepath/spec';
import { loadDimensionMembers } from './repos/members';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import { createChangesetStore } from './write/changeset-store';

/** The current tenant's `lever_overlap` members, `{ id: 'A,B', label, factor }`. */
export async function loadLeverOverlap(tx: TenantTx): Promise<readonly Member[]> {
  tenantScope(tx, 'loadLeverOverlap');
  return (await loadDimensionMembers(tx, [LEVER_OVERLAP_DIM])).members[LEVER_OVERLAP_DIM] ?? [];
}

export interface SetLeverOverlapInput<R = undefined> {
  /** The two lever ids of the pair, in either order. */
  readonly a: string;
  readonly b: string;
  /** The factor 0..1, or null to reset the pair to its default. */
  readonly factor: number | null;
  readonly actor: UserId;
  /** The pinned model's bundle: what `applyChangeset` checks a draft against. */
  readonly bundle: ApplyOptions<R>['bundle'];
  readonly recompute?: ApplyOptions<R>['recompute'];
  /** Idempotent retries (contract `clientRequestId`). */
  readonly clientRequestId?: string;
  readonly now?: () => string;
}

/** The changeset written; null when nothing changed (or a replay of an applied request). */
export async function setLeverOverlap<R = undefined>(tx: TenantTx, input: SetLeverOverlapInput<R>): Promise<{ changesetId: string | null }> {
  tenantScope(tx, 'setLeverOverlap');
  const store = createChangesetStore(tx);
  const at = (input.now ?? (() => new Date().toISOString()))();
  const key = pairKey(input.a, input.b);
  const { current, base } = await store.transaction(async (t) => {
    const history = await t.changesSince(null, 0);
    return {
      current: (await t.loadMemberRows(LEVER_OVERLAP_DIM, [key])).get(key) ?? null,
      base: history.length === 0 ? 0 : history[history.length - 1]!.base_scenario_version + 1,
    };
  });
  const change = leverOverlapChange({ a: input.a, b: input.b, current, factor: input.factor });
  if (change === null) return { changesetId: null };
  const draft: ChangesetDraft = { origin: 'ui', scenario_id: null, base_scenario_version: base, changes: [change] };
  const applied = await applyChangeset(store, draft, {
    actor: input.actor,
    bundle: input.bundle,
    now: () => at,
    ...(input.recompute === undefined ? {} : { recompute: input.recompute }),
    ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
  });
  return { changesetId: applied.replayed ? null : applied.changesetId };
}
