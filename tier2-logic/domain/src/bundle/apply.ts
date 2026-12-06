/**
 * Writes a bundle import plan (TEN-03) through the single write path. Every value and member goes through
 * `applyInTx` with origin `api`; the values came from a tenant that held them, so they are written as they are
 * (registry bounds a warning, as for a new scenario's values) and count as no edits.
 *
 * 1. members, lines and tenant defaults: one changeset on the tenant defaults;
 * 2. `afterMembers` (data-access writes the line-lever links the port has no write for), so the scenario
 *    recomputes see the lines as the bundle has them;
 * 3. each scenario, parents first: a new one is created unlocked (as the onboarding generate apply creates the
 *    presets) and gets its values and pins as one changeset with a recompute; a locked existing one is unlocked
 *    for its changeset, so `api` writes it in place instead of forking it; then its lock, archive flag and label
 *    are set as the bundle says.
 */
import { applyInTx, type ApplyBundle, type Recompute, type WriteMode } from '../apply';
import type { JsonObject, StructuralChange, Timestamp, UserId } from '../changeset';
import type { ScenarioPatch, ScenarioRow, ScenarioStore, ScenarioTx } from '../ports';
import { BUNDLE_LINE_DIM } from './build';
import type { BundleImportPlan } from './plan';
import { BUNDLE_IMPORT_ORIGIN } from './types';

/** Step 3 and the edits counter for an import: values as they were stored, no edits. */
/** A tenant import writes its scenarios where they are (shared ones too): it is not a person tuning levers (MUS-02). */
const IMPORT_MODE: WriteMode = { bounds: 'warn', uncounted: true, inPlace: true };

export interface ApplyBundleOptions<R = undefined> {
  readonly actor: UserId;
  readonly bundle: ApplyBundle;
  /** The target tenant's pinned model version (a new scenario's model_version_id). */
  readonly modelVersionId: string;
  /** Source code → the target's source id, for the lines' `source_id`. */
  readonly sourceIds: ReadonlyMap<string, string>;
  /** Runs after the members changeset, before any scenario (the line-lever links). */
  readonly afterMembers?: () => Promise<void>;
  readonly recompute?: Recompute<R>;
  readonly newId?: () => string;
  readonly now?: () => Timestamp;
}

export interface ApplyBundleResult {
  /** The members-and-defaults changeset, else the first scenario changeset; null when none was written. */
  readonly changesetId: string | null;
  /** Every changeset written, in order. */
  readonly changesetIds: readonly string[];
  /** Bundle scenario key → the target's scenario id (new and existing). */
  readonly scenarioIds: Readonly<Record<string, string>>;
  /** Keys of the scenarios the import created. */
  readonly created: readonly string[];
}

async function setScenario(tx: ScenarioTx, row: ScenarioRow, patch: ScenarioPatch, actor: UserId, at: Timestamp): Promise<void> {
  const changed: Record<string, string | boolean> = {};
  const before: Record<string, string | boolean> = {};
  for (const f of ['label', 'locked', 'archived'] as const) {
    const want = patch[f];
    const was = f === 'archived' ? (row.archived ?? false) : row[f];
    if (want === undefined || want === was) continue;
    changed[f] = want;
    before[f] = was;
  }
  if (Object.keys(changed).length === 0) return;
  await tx.updateScenario(row.id, changed as ScenarioPatch);
  await tx.appendAudit({ actor, action: 'scenario.update', entity: 'scenario', entity_key: row.id, before, after: changed, at });
}

export async function applyBundleImport<R = undefined>(
  store: ScenarioStore,
  plan: BundleImportPlan,
  options: ApplyBundleOptions<R>,
): Promise<ApplyBundleResult> {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => new Date().toISOString());
  const applyOptions = { actor: options.actor, bundle: options.bundle, newId, now };
  const changesetIds: string[] = [];

  // 1. members, lines and tenant defaults
  const lineChanges: StructuralChange[] = plan.lines.map((l) => ({
    target: 'structural',
    key: BUNDLE_LINE_DIM,
    member_key: l.key,
    op: l.op,
    new_value: { ...l.row, source_id: l.sourceCode === null ? null : (options.sourceIds.get(l.sourceCode) ?? null) } as JsonObject,
  }));
  const tenantChanges = [...plan.members, ...lineChanges, ...plan.defaults];
  if (tenantChanges.length > 0) {
    const applied = await store.transaction(async (tx) => {
      const base = (await tx.changesSince(null, 0)).length;
      return applyInTx(tx, { origin: BUNDLE_IMPORT_ORIGIN, scenario_id: null, base_scenario_version: base, changes: tenantChanges }, applyOptions, IMPORT_MODE);
    });
    changesetIds.push(applied.changesetId);
  }

  // 2. what the port has no write for
  await options.afterMembers?.();

  // 3. scenarios, parents first
  const ids: Record<string, string> = {};
  const created: string[] = [];
  for (const s of plan.scenarios) {
    const id = await store.transaction(async (tx) => {
      const at = now();
      let row: ScenarioRow | null;
      if (s.existingId === null) {
        const parentKey = s.create?.parentKey ?? null;
        const parent = parentKey === null ? null : ids[parentKey];
        if (parent === undefined) throw new Error(`bundle: scenario ${s.key} comes before its parent ${String(parentKey)}`);
        row = {
          id: newId(),
          key: s.key,
          label: s.label,
          kind: s.create?.kind ?? 'user',
          parent_id: parent,
          model_version_id: options.modelVersionId,
          version: 0,
          locked: false,
          created_by: options.actor,
          created_at: at,
          owner_id: options.actor,
          visibility: 'shared',
        };
        await tx.createScenario(row);
        await tx.appendAudit({
          actor: options.actor, action: 'scenario.create', entity: 'scenario', entity_key: row.id, before: null,
          after: { key: row.key, label: row.label, kind: row.kind, parent_id: row.parent_id, mode: 'bundle_import', digest: plan.digest },
          at,
        });
        created.push(s.key);
      } else {
        row = await tx.loadScenarioForUpdate(s.existingId);
        if (row === null) throw new Error(`bundle: scenario ${s.key} is gone`);
      }
      if (s.changes.length > 0) {
        if (row.locked) {
          await setScenario(tx, row, { locked: false }, options.actor, at);
          row = { ...row, locked: false };
        }
        const applied = await applyInTx(
          tx,
          { origin: BUNDLE_IMPORT_ORIGIN, scenario_id: row.id, base_scenario_version: row.version, changes: s.changes },
          { ...applyOptions, ...(options.recompute === undefined ? {} : { recompute: options.recompute }) },
          IMPORT_MODE,
        );
        changesetIds.push(applied.changesetId);
        row = { ...row, version: applied.version };
      }
      await setScenario(tx, row, { label: s.label, locked: s.locked, archived: s.archived }, options.actor, at);
      return row.id;
    });
    ids[s.key] = id;
  }
  return { changesetId: changesetIds[0] ?? null, changesetIds, scenarioIds: ids, created };
}
