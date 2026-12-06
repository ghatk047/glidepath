/**
 * Savings quality (SQW-01): a tenant's own shares per lever, members of the data-only tenant dimension `lever_quality`
 * (@glidepath/domain LEVER_QUALITY_DIM). Inside withTenant.
 *
 * - `loadLeverQuality(tx)`: the tenant's members (RLS shows no other tenant's).
 * - `setLeverQuality(tx, ...)`: sets or resets axes of one lever as one structural change through `applyChangeset`
 *   (audited, versioned, on the tenant defaults), on the request's transaction.
 */
import { LEVER_QUALITY_DIM, applyChangeset, leverQualityChange } from '@glidepath/domain';
import type { ApplyOptions, ChangesetDraft, QualityAxis, UserId } from '@glidepath/domain';
import type { Member } from '@glidepath/spec';
import { loadDimensionMembers } from './repos/members';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import { createChangesetStore } from './write/changeset-store';

/** The current tenant's `lever_quality` members, `{ id: lever, label, ...axes }`. */
export async function loadLeverQuality(tx: TenantTx): Promise<readonly Member[]> {
  tenantScope(tx, 'loadLeverQuality');
  return (await loadDimensionMembers(tx, [LEVER_QUALITY_DIM])).members[LEVER_QUALITY_DIM] ?? [];
}

export interface SetLeverQualityInput<R = undefined> {
  /** The lever member key. */
  readonly lever: string;
  /** The lever's label. */
  readonly label: string;
  /** Axes to set (a share 0..1) or reset (null). */
  readonly patch: Partial<Record<QualityAxis, number | null>>;
  readonly actor: UserId;
  /** The pinned model's bundle: what `applyChangeset` checks a draft against. */
  readonly bundle: ApplyOptions<R>['bundle'];
  readonly recompute?: ApplyOptions<R>['recompute'];
  /** Idempotent retries (contract `clientRequestId`). */
  readonly clientRequestId?: string;
  readonly now?: () => string;
}

/** The changeset written; null when nothing changed (or a replay of an applied request). */
export async function setLeverQuality<R = undefined>(tx: TenantTx, input: SetLeverQualityInput<R>): Promise<{ changesetId: string | null }> {
  tenantScope(tx, 'setLeverQuality');
  const store = createChangesetStore(tx);
  const at = (input.now ?? (() => new Date().toISOString()))();
  const { current, base } = await store.transaction(async (t) => {
    const history = await t.changesSince(null, 0);
    return {
      current: (await t.loadMemberRows(LEVER_QUALITY_DIM, [input.lever])).get(input.lever) ?? null,
      base: history.length === 0 ? 0 : history[history.length - 1]!.base_scenario_version + 1,
    };
  });
  const change = leverQualityChange({ lever: input.lever, label: input.label, current, patch: input.patch });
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
