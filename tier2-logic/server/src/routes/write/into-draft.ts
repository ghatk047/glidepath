import type { ChangesetAuthor, ChangesetResult, ScenarioId } from '@glidepath/api-contract';
import { createChangesetStore } from '@glidepath/data-access';
import type { TenantTx } from '@glidepath/data-access';
import { applyChangeset, recomputeHook } from '@glidepath/domain';
import type { ApplyResult, Change, ChangesetDraft, RecomputeResult, UserId as DomainUserId } from '@glidepath/domain';
import type { ModelBundle } from '@glidepath/spec';
import { BundleError } from '../read/bundle';
import type { SpecBundleSource } from '../read/spec-source';
import type { SessionHub } from './hub';
import type { LruModelCache } from './model-cache';
import { authorOf, pinnedModel, toChangesetResult } from './support';

/**
 * STU-01: the write of a proposal into the caller's own draft, shared by "Ask the model" (ASK-01) and by the generic
 * `solver-runs/:id/apply` (every study, the worst-case plan). One changeset through applyChangeset with origin `api`, so a
 * locked preset forks into the caller's own draft (MUS-02). The caller names the version it started from; a scenario that
 * moved is a `ChangesetConflictError` (409) and nothing is written.
 */

export interface IntoDraftContext {
  readonly tx: TenantTx;
  readonly tenantId: string;
  readonly userId: string;
  readonly bundle: ModelBundle;
  readonly modelVersionId: string;
  readonly cache: LruModelCache;
}

/** The pinned model's bundle of the tenant, resolved once per request. */
export async function intoDraftContext(
  tx: TenantTx,
  who: { readonly tenantId: string; readonly userId: string },
  deps: { readonly specBundle: SpecBundleSource; readonly cache: LruModelCache },
): Promise<IntoDraftContext> {
  const pin = await pinnedModel(tx, who.tenantId);
  const bundle = await deps.specBundle(pin.semver);
  if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
  return { tx, tenantId: who.tenantId, userId: who.userId, bundle, modelVersionId: pin.id, cache: deps.cache };
}

export interface IntoDraftInput {
  readonly scenarioId: string;
  /** The version the proposal was made on. */
  readonly baseVersion: number;
  readonly changes: readonly Change[];
  /** Carried by the first change (the changeset has no note column of its own). */
  readonly note: string;
  readonly clientRequestId: string;
}

export interface IntoDraft {
  readonly res: ApplyResult<RecomputeResult>;
  /** The scenario now holding the change: the caller's own draft. */
  readonly scenarioId: string;
  readonly author: ChangesetAuthor | null;
  readonly result: ChangesetResult;
  /** Tell the open sessions (call after the transaction committed). */
  readonly notice: (hub: SessionHub) => Promise<void>;
}

export async function applyIntoDraft(ctx: IntoDraftContext, input: IntoDraftInput): Promise<IntoDraft> {
  const store = createChangesetStore(ctx.tx);
  const author = await authorOf(ctx.tx, ctx.userId);
  const draft: ChangesetDraft = {
    origin: 'api',
    scenario_id: input.scenarioId as ScenarioId as never,
    base_scenario_version: input.baseVersion,
    changes: input.changes.map((ch, i) => (i === 0 ? { ...ch, note: input.note } : ch)),
  };
  const res = await applyChangeset(store, draft, {
    actor: ctx.userId as string as DomainUserId,
    ...(author === null ? {} : { actorName: author.name }),
    bundle: ctx.bundle,
    recompute: recomputeHook({ tenantId: ctx.tenantId, modelVersionId: ctx.modelVersionId, bundle: ctx.bundle, cache: ctx.cache }),
    clientRequestId: input.clientRequestId,
  });
  if (res.scenarioId === null) throw new Error('a draft changeset answered no scenario');
  const result = await toChangesetResult(ctx.tx, res);
  return {
    res,
    scenarioId: res.scenarioId,
    author,
    result,
    notice: async (hub) => {
      if (res.replayed) return;
      await hub.changeApplied({
        tenantId: ctx.tenantId as never,
        kind: 'apply',
        result,
        origin: res.changeset.origin,
        author,
        changeCount: res.changeset.changes.length,
        tenantDefaults: false,
      });
    },
  };
}
