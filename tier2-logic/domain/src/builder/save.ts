/**
 * Saving a recipe (SCN-01): in one transaction, the new `user` scenario (a child of the base, named by
 * the recipe), its `scenario.create` audit entry, then the recipe's one changeset through the write path
 * (`applyInTx`, origin `ui`), which runs the input rules again and the Recompute hook (VR05, VR08, the
 * calc_run). Nothing is written when the recipe has an error.
 */
import type { TenantMembers } from '@glidepath/spec';
import {
  applyInTx,
  replayResult,
  summaryOf,
  type ApplyBundle,
  type ApplyOptions,
  type ApplyResult,
  type BoundsPolicy,
} from '../apply';
import { ScenarioNotFoundError, ScenarioOperationError } from '../apply-errors';
import { ChangesetDraftError, type JsonObject, type ScenarioId } from '../changeset';
import type { ChangesetStore, ChangesetTx, ScenarioRow } from '../ports';
import { scenarioName } from '../scenario';
import { isDataDimension } from '../validation';
import {
  BUILDER_KIND,
  BUILDER_ORIGIN,
  RECIPE_PATHS,
  buildScenarioChangeset,
  type RecipeContext,
  type RecipeIssue,
  type ScenarioRecipe,
  type ScenarioRecipeChangeset,
} from './recipe';

/**
 * Step 3 of the write path for a saved recipe: its values were checked against the registry bounds by
 * the builder (an error, with the recipe path), so they are written exactly as previewed. The `ui`
 * origin's clamp would otherwise change a value the preview showed.
 */
export const BUILDER_BOUNDS_POLICY: BoundsPolicy = 'warn';

/** A recipe with errors: nothing was written. `issues` are its errors, each with its recipe path. */
export class RecipeRejectedError extends Error {
  readonly issues: readonly RecipeIssue[];

  constructor(issues: readonly RecipeIssue[]) {
    const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
    super(`${issues[0]?.message ?? 'The recipe is not valid.'}${more}`);
    this.name = 'RecipeRejectedError';
    this.issues = issues;
  }
}

/** The members the rules and the engine see: without the sourcing dimensions (as the write path). */
function modelMembers(members: TenantMembers): TenantMembers {
  const dims = Object.keys(members);
  if (!dims.some(isDataDimension)) return members;
  return Object.fromEntries(dims.filter((d) => !isDataDimension(d)).map((d) => [d, members[d]!]));
}

/**
 * What a recipe on `baseScenarioId` is built against, read through the write path's port (also for a
 * preview, which writes nothing). Throws `ScenarioNotFoundError` for a scenario the tenant does not have.
 */
export async function loadRecipeContext(
  tx: ChangesetTx,
  baseScenarioId: ScenarioId,
  bundle: ApplyBundle,
): Promise<RecipeContext & { readonly scenarios: readonly ScenarioRow[] }> {
  const scenarios = await tx.loadScenarios();
  const base = scenarios.find((s) => s.id === baseScenarioId);
  if (base === undefined) throw new ScenarioNotFoundError(baseScenarioId);
  const inputs = await tx.loadInputs(base.id);
  const members = modelMembers(await tx.loadMembers());
  return { bundle, members, base, inputs, scenarios };
}

export type SaveRecipeOptions<R = undefined> = ApplyOptions<R>;

export interface SaveRecipeResult<R = undefined> {
  /** The new scenario, at the version its changeset left it. */
  readonly scenario: ScenarioRow;
  /** The recipe's changeset (or, on a replay, the one already applied under the clientRequestId). */
  readonly applied: ApplyResult<R>;
  /** The recipe as built (null on a replay); its `issues` are warnings only. */
  readonly built: ScenarioRecipeChangeset | null;
}

/** The recipe as the audit entry records it. */
function recipeJson(recipe: ScenarioRecipe, label: string): JsonObject {
  return {
    baseScenarioId: recipe.baseScenarioId,
    name: label,
    leverIntensities: { ...recipe.leverIntensities },
    inputOverrides: recipe.inputOverrides.map((o) => ({
      var: o.var,
      ...(o.member === undefined ? {} : { member: o.member }),
      value: o.value,
    })),
    phasingShiftMonths: recipe.phasingShiftMonths,
  };
}

/**
 * Save `recipe` as a new `user` scenario: one transaction holding the scenario row (child of the base,
 * label = the trimmed name, key `custom-<base>` as a fork's, the first free one), a `scenario.create`
 * audit entry (mode `builder`, with the recipe), then one changeset of origin `ui` with
 * `buildScenarioChangeset(...).changes`. That changeset is the scenario's creation, not an edit: the
 * edits counter stays 0 (as `createScenario`'s), and its values are written as previewed
 * (`BUILDER_BOUNDS_POLICY`).
 *
 * `options.clientRequestId` makes a retry idempotent: when the actor already saved under it, nothing is
 * written and that save's scenario and changeset return (`applied.replayed`); a key used for another
 * request is a `ChangesetDraftError`.
 *
 * Throws, writing nothing: `RecipeRejectedError` (a blank name, or any error issue of the recipe),
 * `ScenarioNotFoundError` (the base), `ScenarioOperationError` (the recipe changes nothing: there is no
 * changeset to write; copy the base instead), and whatever the write path throws (e.g.
 * `ChangesetRejectedError` for VR05 or VR08 on the new scenario's evaluation).
 */
export async function saveScenarioRecipe<R = undefined>(
  store: ChangesetStore,
  recipe: ScenarioRecipe,
  options: SaveRecipeOptions<R>,
): Promise<SaveRecipeResult<R>> {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => new Date().toISOString());

  return store.transaction(async (tx) => {
    if (options.clientRequestId !== undefined) {
      const prior = await tx.findChangesetByClientRequest(options.actor, options.clientRequestId);
      if (prior !== null) {
        // A saved recipe's changeset is its scenario's first, and no edit (a child of the recipe's base).
        const row = (await tx.loadScenarios()).find((s) => s.id === prior.scenario_id);
        const first = prior.base_scenario_version === 0 && summaryOf(prior).edits === 0;
        if (row === undefined || !first || row.parent_id !== recipe.baseScenarioId) {
          throw new ChangesetDraftError([
            {
              index: null,
              message: `clientRequestId ${options.clientRequestId} was used for another request`,
            },
          ]);
        }
        return { scenario: row, applied: replayResult<R>(prior, row.id), built: null };
      }
    }
    const label = recipe.name?.trim() ?? '';
    if (label === '') {
      throw new RecipeRejectedError([
        {
          path: RECIPE_PATHS.name,
          rule: null,
          severity: 'error',
          cells: [],
          message: 'Name the scenario before saving it.',
        },
      ]);
    }

    const ctx = await loadRecipeContext(tx, recipe.baseScenarioId, options.bundle);
    const built = buildScenarioChangeset(recipe, ctx);
    const errors = built.issues.filter((i) => i.severity === 'error');
    if (errors.length > 0) throw new RecipeRejectedError(errors);
    const { base } = ctx;
    if (built.changes.length === 0) {
      throw new ScenarioOperationError(
        `The recipe gives every input ${base.label}'s own value; change a lever, an input or the phasing, or copy ${base.label} instead.`,
      );
    }

    const taken = new Set(ctx.scenarios.map((s) => s.key));
    let n = 1;
    while (taken.has(scenarioName('child', [base], n).key)) n += 1;
    const row: ScenarioRow = {
      id: newId(),
      key: scenarioName('child', [base], n).key,
      label,
      kind: BUILDER_KIND,
      parent_id: base.id,
      model_version_id: base.model_version_id,
      version: 0,
      locked: false,
      created_by: options.actor,
      created_at: now(),
      // MUS-02: a saved recipe is the builder's own draft; its first values must not fork it.
      owner_id: options.actor,
      visibility: 'draft',
    };
    await tx.createScenario(row);
    await tx.appendAudit({
      actor: options.actor,
      action: 'scenario.create',
      entity: 'scenario',
      entity_key: row.id,
      before: null,
      after: { ...row, mode: 'builder', from: [base.id], recipe: recipeJson(recipe, label) },
      at: row.created_at,
    });
    const applied = await applyInTx(
      tx,
      {
        origin: BUILDER_ORIGIN,
        scenario_id: row.id,
        base_scenario_version: 0,
        changes: built.changes,
      },
      {
        actor: options.actor,
        bundle: options.bundle,
        ...(options.recompute === undefined ? {} : { recompute: options.recompute }),
        ...(options.clientRequestId === undefined
          ? {}
          : { clientRequestId: options.clientRequestId }),
        newId,
        now,
      },
      { bounds: BUILDER_BOUNDS_POLICY, uncounted: true },
    );
    return { scenario: { ...row, version: applied.version }, applied, built };
  });
}
