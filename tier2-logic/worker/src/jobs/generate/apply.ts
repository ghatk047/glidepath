import {
  dimensionMemberRow,
  type DraftStructuralChange,
  GENERATE_CONFIG,
  type GeneratedTenant,
  seedChangeset,
  tenantPlan,
  type ChangesetPart,
} from '@glidepath/ai';
import { createChangesetStore, schema, sql, type TenantTx } from '@glidepath/data-access';
import {
  applyChangeset,
  type ChangesetDraft,
  type JsonObject,
  type ModelCache,
  patchScenario,
  PRESET_KIND,
  recomputeHook,
  type ScenarioRow,
} from '@glidepath/domain';
import type { CompiledModel } from '@glidepath/engine';
import type { ModelBundle } from '@glidepath/spec';
import { GenerateJobError } from './types';

/** `line_item_lever` rows per insert, as the seed loader writes them. */
const CHUNK = 500;

/** One compiled model per members hash for the preset recomputes of one apply. */
function applyModelCache(): ModelCache<CompiledModel> {
  const models = new Map<string, CompiledModel>();
  return {
    getOrCompile(key, compile) {
      const id = `${key.tenant_id}|${key.model_version_id}|${key.members_hash}`;
      let model = models.get(id);
      if (!model) models.set(id, (model = compile()));
      return model;
    },
  };
}

export interface GenerateApplyOptions {
  readonly tenantId: string;
  /** The custodian: changeset author, the presets' creator. */
  readonly actor: string;
  readonly bundle: ModelBundle;
  readonly generated: GeneratedTenant;
  readonly newId: () => string;
  readonly now: () => Date;
}

export interface GenerateApplyResult {
  /** In apply order: the AI's tenant defaults (origin ai_reconfig), the copied presets (seed), one per preset (seed). */
  readonly changesets: { readonly scope: string | null; readonly origin: string; readonly changesetId: string; readonly editsCount: number }[];
  /** Preset key → scenario id. */
  readonly presets: Readonly<Record<string, string>>;
}

/**
 * The changesets of a generated seed, in apply order. The first is the AI's draft, ONE changeset with origin
 * `ai_reconfig` on the tenant defaults: every tenant member (drafted lines, domains, VPs, vendors, labor groups and the
 * lever members), the drafted contracts and every value the AI drafted or tuned. Then, as the seed loader writes them
 * for every tenant, origin `seed`: the values copied unchanged from the global presets (lever library defaults, some
 * past a registry bound) with the generic sourcing members, and one changeset per preset scenario.
 */
export function generatedChangesets(generated: GeneratedTenant, bundle: Pick<ModelBundle, 'dimensions'>, draftedSourcing: readonly string[]): ChangesetPart[] {
  const [drafted, copied, ...scenarios] = seedChangeset(generated.seed, bundle).parts;
  if (drafted?.origin !== 'ai_reconfig' || drafted.scope !== null) throw new Error('tenant.generate: the seed has no drafted tenant defaults');
  const copiedDefaults = copied !== undefined && copied.scope === null && copied.origin === 'seed' ? copied : null;
  const rest = copiedDefaults === null ? [copied, ...scenarios].filter((p): p is ChangesetPart => p !== undefined) : scenarios;

  const sourcing = (fromDrafted: boolean): DraftStructuralChange[] =>
    Object.entries(generated.sourcing)
      .filter(([dim]) => draftedSourcing.includes(dim) === fromDrafted)
      .flatMap(([dim, members]) =>
        members.map((m, i) => ({ target: 'structural' as const, key: dim, member_key: m.id, op: 'insert' as const, new_value: dimensionMemberRow(m, i + 1) })),
      );
  const copiedStructural = (copiedDefaults?.changes ?? []).filter((c) => c.target === 'structural');
  const copiedValues = (copiedDefaults?.changes ?? []).filter((c) => c.target !== 'structural');
  const first: ChangesetPart = {
    scope: null,
    origin: 'ai_reconfig',
    // Members first (lever members included: a tuned per-lever value needs them), then the values.
    changes: [
      ...drafted.changes.filter((c) => c.target === 'structural'),
      ...copiedStructural,
      ...sourcing(true),
      ...drafted.changes.filter((c) => c.target !== 'structural'),
    ],
  };
  const second: ChangesetPart = { scope: null, origin: 'seed', changes: [...copiedValues, ...sourcing(false)] };
  return [first, ...(second.changes.length > 0 ? [second] : []), ...rest];
}

/**
 * Writes a generated tenant into the tenant of `tx` (the job's `withTenant` transaction; a throw rolls everything
 * back): the tenant record's currency, years, fiscal calendar and ticker; the preset scenarios (unlocked, in file
 * order, the default marked); every changeset of `generatedChangesets` through `applyChangeset` (each preset's with a
 * recompute, so it has its calc_run); the line-lever links; then the presets are locked. The tenant must be brewing
 * and empty: a tenant that already has scenarios is refused.
 */
export async function applyGenerated(tx: TenantTx, o: GenerateApplyOptions): Promise<GenerateApplyResult> {
  const now = (): string => o.now().toISOString();
  const [row] = await tx
    .select({ id: schema.tenant.id, lifecycle: schema.tenant.lifecycle, model_version_id: schema.tenant.model_version_id })
    .from(schema.tenant)
    .where(sql`${schema.tenant.id} = ${o.tenantId}`)
    .for('update');
  if (!row) throw new GenerateJobError('not_found', 'apply', 'The tenant does not exist or is not visible to the job.');
  if (row.lifecycle === 'ready') throw new GenerateJobError('bad_state', 'apply', 'The tenant is already ready.');

  const store = createChangesetStore(tx);
  const existing = await store.transaction((t) => t.loadScenarios());
  if (existing.length > 0) throw new GenerateJobError('bad_state', 'apply', 'The tenant already has scenarios: generation fills an empty tenant.');

  // ---- tenant record (slug and name stay as created)
  const record = o.generated.seed.tenant;
  const ticker = typeof record.ticker === 'string' ? record.ticker : null;
  await tx
    .update(schema.tenant)
    .set({
      currency: record.currency,
      base_year: Number(record.base_year),
      target_year: Number(record.target_year),
      fiscal_calendar: String(record.fiscal_calendar),
      ticker,
    })
    .where(sql`${schema.tenant.id} = ${o.tenantId}`);

  // ---- presets, unlocked until the seed's changesets are in
  const plan = tenantPlan(o.generated.seed);
  const rows: ScenarioRow[] = plan.presets.map((p) => ({
    id: o.newId(),
    key: p.key,
    label: p.label,
    kind: PRESET_KIND,
    parent_id: null,
    model_version_id: row.model_version_id,
    version: 0,
    locked: false,
    created_by: o.actor,
    created_at: now(),
  }));
  await store.transaction(async (t) => {
    for (const r of rows) await t.createScenario(r);
  });
  const presets: Record<string, string> = Object.fromEntries(rows.map((r) => [r.key, r.id]));
  for (const [pos, p] of plan.presets.entries()) {
    await tx
      .update(schema.scenario)
      .set({ sort_order: pos, is_default: p.key === plan.defaultScenario })
      .where(sql`${schema.scenario.id} = ${presets[p.key]!}`);
  }

  // ---- changesets
  const recompute = recomputeHook({ tenantId: o.tenantId, modelVersionId: row.model_version_id, bundle: o.bundle, cache: applyModelCache(), now, newId: o.newId });
  const changesets: GenerateApplyResult['changesets'] = [];
  for (const part of generatedChangesets(o.generated, o.bundle, GENERATE_CONFIG.sourcing.drafted)) {
    const scenarioId = part.scope === null ? null : presets[part.scope];
    if (scenarioId === undefined) throw new GenerateJobError('apply_failed', 'apply', `The tenant has no preset ${part.scope}.`);
    const base = await store.transaction(async (t) =>
      scenarioId === null ? (await t.changesSince(null, 0)).length : ((await t.loadScenarioForUpdate(scenarioId))?.version ?? 0),
    );
    const draft: ChangesetDraft = {
      origin: part.origin,
      scenario_id: scenarioId,
      base_scenario_version: base,
      changes: part.changes.map((c) => (c.target === 'structural' ? { ...c, new_value: c.new_value as JsonObject | null } : c)),
    };
    const result = await applyChangeset(store, draft, {
      actor: o.actor,
      bundle: o.bundle,
      newId: o.newId,
      now,
      ...(scenarioId === null ? {} : { recompute }),
    });
    changesets.push({ scope: part.scope, origin: part.origin, changesetId: result.changesetId, editsCount: result.editsCount });
  }

  // ---- line-lever links (the changeset store has no write for them), then lock the presets
  for (let i = 0; i < plan.leverMappings.length; i += CHUNK) {
    await tx
      .insert(schema.line_item_lever)
      .values(plan.leverMappings.slice(i, i + CHUNK).map((r) => ({ tenant_id: o.tenantId, line_key: r.line_key, lever_code: r.lever_code, mapping_source: 'rule' as const })))
      .onConflictDoNothing();
  }
  for (const id of Object.values(presets)) await patchScenario(store, id, { locked: true }, { actor: o.actor, role: 'owner', now });
  return { changesets, presets };
}
