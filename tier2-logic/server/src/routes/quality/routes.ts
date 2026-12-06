import { QualityOverrideRequest, QualityParams, QualityQuery, SavingsQuality, TenantParams, qualityRoutes } from '@glidepath/api-contract';
import { loadLeverQuality, loadMembers, loadModelDefs, loadResolvedInputs, setLeverQuality } from '@glidepath/data-access';
import { QUALITY_AXES, savingsQuality } from '@glidepath/domain';
import type { QualityAxis, UserId } from '@glidepath/domain';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { engineInputs } from '../explain/explain';
import { ModelCache } from '../explain/model-cache';
import { BundleError } from '../read/bundle';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { guarded } from '../write/errors';
import { pinnedModel } from '../write/support';

export interface QualityRoutesDeps {
  /** The spec bundle of the pinned model version: evaluates a scenario and checks an override's changeset. */
  specBundle: SpecBundleSource;
}

const NO_SCENARIO = 'No such scenario in this tenant. Check the scenario id.';
const NO_LEVER = 'No such lever in this tenant. Check the lever id.';

/**
 * `/api/t/:tenant/quality` (SQW-01, contract `qualityRoutes`): the savings quality waterfall of a scenario (domain
 * `savingsQuality`) over its evaluation (compiled once per members set, like the plan and explain routes) and the
 * tenant's `lever_quality` members. Behind the auth, tenant, role and brewing middleware like every tenant route.
 *
 * - `GET quality?scenario=`: an unknown scenario, or another tenant's, is a 404 checked before anything else is read.
 * - `POST quality/levers/:lever`: sets axes (a share 0..1) or resets them (null) for a lever: one structural change
 *   through applyChangeset (origin `ui`, audited, versioned; a concurrent edit of the row is a 409), on the request's
 *   transaction. Setting what it already holds writes nothing. Answers the waterfall of the body's scenario.
 */
export function registerQualityRoutes(app: Hono<AppEnv>, deps: QualityRoutesDeps): void {
  const models = new ModelCache();

  async function view(c: Context<AppEnv>, scenario: string): Promise<unknown> {
    const { tx } = c.get('tenant');
    const resolved = await loadResolvedInputs(tx, scenario);
    if (!resolved) throw ApiError.notFound(NO_SCENARIO);
    const defs = await loadModelDefs(tx);
    if (!defs) throw new Error('the tenant pins no readable model version');
    const spec = await deps.specBundle(defs.modelVersion.semver);
    if (!spec) throw new BundleError(`no spec bundle for model version ${defs.modelVersion.semver}`);
    const members = await loadMembers(tx);
    const model = models.get(defs.modelVersion.id, members.membersHash, spec, members.members);
    const { values, overrides } = engineInputs(resolved);
    const ev = model.evaluate(values, overrides);
    const quality = await loadLeverQuality(tx);
    return checked('quality', SavingsQuality, savingsQuality({ scenarioId: scenario, ev, members: members.members, overrides: quality }));
  }

  app.get(qualityRoutes.qualityRead.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenario } = QualityQuery.parse(c.req.query());
    return c.json((await view(c, scenario)) as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });

  app.post(qualityRoutes.qualityOverride.path, (c) =>
    guarded(c, async () => {
      const { lever } = QualityParams.parse(c.req.param());
      const req = QualityOverrideRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const members = await loadMembers(t.tx);
      const row = members.members['lever']?.find((m) => m.id === lever);
      if (!row) throw ApiError.notFound(NO_LEVER);
      const pin = await pinnedModel(t.tx, t.tenantId);
      const bundle = await deps.specBundle(pin.semver);
      if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
      const patch: Partial<Record<QualityAxis, number | null>> = {};
      for (const axis of QUALITY_AXES) if (req[axis] !== undefined) patch[axis] = req[axis];
      const label = typeof row['label'] === 'string' && row['label'] !== '' ? row['label'] : lever;
      await setLeverQuality(t.tx, {
        lever,
        label,
        patch,
        actor: t.userId as string as UserId,
        bundle,
        ...(req.clientRequestId === undefined ? {} : { clientRequestId: req.clientRequestId }),
      });
      return c.json((await view(c, req.scenarioId)) as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
    }),
  );
}
