import {
  BuilderCompare,
  BuilderCompareQuery,
  BuilderPreview,
  BuilderPreviewRequest,
  BuilderSaveRequest,
  BuilderSaveResult,
  TenantParams,
  builderRoutes,
  problemTypes,
} from '@glidepath/api-contract';
import type { ScenarioRecipe as ContractRecipe, Violation } from '@glidepath/api-contract';
import { getScenario, loadMembers, loadResolvedInputs } from '@glidepath/data-access';
import type { ScenarioRecord } from '@glidepath/data-access';
import {
  BUILDER_COMPARE_NODES,
  RecipeRejectedError,
  buildScenarioChangeset,
  compareScenarios,
  loadRecipeContext,
  modelCacheKey,
  previewScenarioRecipe,
  recipeCellKey,
  saveScenarioRecipe,
} from '@glidepath/domain';
import type { RecipeIssue, ScenarioRecipe } from '@glidepath/domain';
import { compile } from '@glidepath/engine';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { engineInputs } from '../explain/explain';
import { BundleError } from '../read/bundle';
import { checked, toScenario } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { guarded } from '../write/errors';
import { afterCommit, noSessionHub } from '../write/hub';
import type { SessionHub } from '../write/hub';
import { LruModelCache } from '../write/model-cache';
import { loadScenario, pinnedModel, writeContext } from '../write/support';

export interface BuilderRoutesDeps {
  /** The spec bundle of the pinned model version: registry bounds, rules and the engine's formulas. */
  specBundle: SpecBundleSource;
  /** Told after a save commits (the WS session hub, API-07); `noSessionHub` by default. */
  hub?: SessionHub;
}

const NO_SCENARIO = 'No such scenario in this tenant. Check the scenario id.';

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The contract recipe as the domain's (member keys and ids are plain strings there). */
const toRecipe = (r: Omit<ContractRecipe, 'name'> & { name?: string | undefined }): ScenarioRecipe => ({
  baseScenarioId: r.baseScenarioId,
  ...(r.name === undefined ? {} : { name: r.name }),
  leverIntensities: r.leverIntensities,
  inputOverrides: r.inputOverrides.map((o) => ({ var: o.var, ...(o.member === undefined ? {} : { member: o.member }), value: o.value })),
  phasingShiftMonths: r.phasingShiftMonths,
});

/**
 * A recipe issue as a contract violation. The recipe path goes first in `cells` as a pseudo cell
 * (`recipe.leverIntensities[L01]`, `recipe.inputOverrides[2]`, `recipe.phasingShiftMonths[]`), so tier 1
 * can point at the control; the input cells follow. Only issues with a rule are violations.
 */
const toViolation = (i: RecipeIssue & { rule: NonNullable<RecipeIssue['rule']> }): Violation => ({
  rule: i.rule,
  cells: [...(i.path === null ? [] : [recipeCellKey(i.path)]), ...i.cells] as Violation['cells'],
  severity: i.severity,
  message: oneLine(i.message) as Violation['message'],
});

const withRule = (i: RecipeIssue): i is RecipeIssue & { rule: NonNullable<RecipeIssue['rule']> } => i.rule !== null;

/** The 422 of a recipe that cannot be saved (or, for names the tenant does not have, previewed). */
function recipeProblem(issues: readonly RecipeIssue[]): ApiError {
  const first = issues[0];
  const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
  const violations = issues.filter(withRule).map(toViolation);
  return new ApiError({
    status: 422,
    title: 'Validation failed',
    detail: oneLine(`${first?.message ?? 'The recipe is not valid.'}${more}`),
    type: problemTypes.validation,
    ...(violations.length === 0 ? {} : { violations }),
  });
}

/** `guarded` (409, domain errors as problems) plus the recipe's own 422. */
const run = (c: Context<AppEnv>, fn: () => Promise<Response>): Promise<Response> =>
  guarded(c, async () => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof RecipeRejectedError) throw recipeProblem(err.issues);
      throw err;
    }
  });

/**
 * `/api/t/:tenant/builder/*` (SCN-02, contract `builderRoutes`), behind the auth, tenant, role and brewing
 * middleware like every tenant route (so a viewer's POST is a 403: preview is a POST too):
 *
 * - `POST preview`: the recipe built against its base (`buildScenarioChangeset`) and evaluated with the base
 *   on the pinned model (`previewScenarioRecipe`); nothing is written. Its issues are `violations` (errors
 *   included: an error means save would refuse it); a recipe naming a lever, input or member the tenant does
 *   not have is a 422.
 * - `POST save`: `saveScenarioRecipe`, one transaction through the write path (origin `ui`, Recompute hook);
 *   201 with the new `user` scenario (listed by `GET scenarios`) and its changeset. A recipe error is a 422
 *   with violations; a retry with the same `clientRequestId` answers the first save.
 * - `GET compare?ids=`: 2–4 scenarios evaluated on the pinned model, the headline and per-VP results side by
 *   side with deltas against the first (`compareScenarios`). Every id is checked before anything is
 *   evaluated.
 *
 * A base or compared scenario the tenant does not have (another tenant's included) is the same 404 as an
 * unknown id. One model cache serves the three routes, so a save recomputes on the model its preview used.
 */
export function registerBuilderRoutes(app: Hono<AppEnv>, deps: BuilderRoutesDeps): void {
  const hub = deps.hub ?? noSessionHub;
  const cache = new LruModelCache();
  const ctxOf = (c: Context<AppEnv>) => writeContext(c, { specBundle: deps.specBundle, cache });

  app.post(builderRoutes.builderPreview.path, (c) =>
    run(c, async () => {
      TenantParams.parse(c.req.param());
      const { recipe } = BuilderPreviewRequest.parse(await c.req.json());
      const started = performance.now();
      const t = c.get('tenant');
      const ctx = await ctxOf(c);
      const rctx = await ctx.store.transaction((tx) => loadRecipeContext(tx, recipe.baseScenarioId, ctx.bundle));
      const built = buildScenarioChangeset(toRecipe(recipe), rctx);
      const unknown = built.issues.filter((i) => i.rule === null);
      if (unknown.length > 0) throw recipeProblem(unknown);
      const model = cache.getOrCompile(modelCacheKey(t.tenantId, ctx.modelVersionId, rctx.members), () => compile(ctx.bundle, rctx.members));
      const p = previewScenarioRecipe(built, model, ctx.bundle, rctx.members);
      const body = checked('builder preview', BuilderPreview, {
        baseScenarioId: rctx.base.id,
        results: p.results,
        base: p.base,
        delta: p.delta,
        perVp: p.perVp.map((v) => ({ vp: v.vp, label: v.label, values: v.values, delta: v.delta })),
        violations: p.issues.filter(withRule).map(toViolation),
        ms: Math.max(0, Math.round(performance.now() - started)),
      });
      return c.json(body, 200, { 'cache-control': 'no-store' });
    }),
  );

  app.post(builderRoutes.builderSave.path, (c) =>
    run(c, async () => {
      TenantParams.parse(c.req.param());
      const req = BuilderSaveRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const ctx = await ctxOf(c);
      const saved = await saveScenarioRecipe(ctx.store, toRecipe(req.recipe), {
        actor: t.userId,
        bundle: ctx.bundle,
        recompute: ctx.recompute,
        ...(req.clientRequestId === undefined ? {} : { clientRequestId: req.clientRequestId }),
      });
      const scenario = await loadScenario(t.tx, saved.scenario.id);
      if (!saved.applied.replayed) {
        afterCommit(c, () => hub.scenarioChanged({ tenantId: t.tenantId, change: 'created', scenario }));
      }
      const body = checked('builder save', BuilderSaveResult, { scenario, changesetId: saved.applied.changesetId });
      return c.json(body, 201);
    }),
  );

  app.get(builderRoutes.builderCompare.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { ids } = BuilderCompareQuery.parse(c.req.query());
    const { tx, tenantId } = c.get('tenant');
    // Every id first: one the tenant does not have stops the compare before anything is evaluated.
    const records: ScenarioRecord[] = [];
    for (const id of ids.split(',').map((s) => s.trim())) {
      const record = await getScenario(tx, id);
      if (!record) throw ApiError.notFound(NO_SCENARIO);
      records.push(record);
    }
    const pin = await pinnedModel(tx, tenantId);
    const bundle = await deps.specBundle(pin.semver);
    if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
    const { members } = await loadMembers(tx);
    const model = cache.getOrCompile(modelCacheKey(tenantId, pin.id, members), () => compile(bundle, members));
    const columns = [];
    for (const record of records) {
      const resolved = await loadResolvedInputs(tx, record.id);
      if (!resolved) throw ApiError.notFound(NO_SCENARIO);
      const { values, overrides } = engineInputs(resolved);
      columns.push({ scenarioId: record.id, values: model.evaluate(values, overrides) });
    }
    const rows = compareScenarios(columns, BUILDER_COMPARE_NODES, { bundle, members });
    const scenarios = records.map((r) => {
      const s = toScenario(r, 0) as { id: string; label: string; shortLabel: string };
      return { id: s.id, label: s.label, shortLabel: s.shortLabel };
    });
    const body = checked('builder compare', BuilderCompare, { scenarios, rows });
    return c.json(body, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });
}
