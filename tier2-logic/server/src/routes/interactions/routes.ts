import { InteractionOverrideRequest, InteractionParams, InteractionsQuery, LeverInteractions, TenantParams, interactionRoutes } from '@glidepath/api-contract';
import { loadLeverOverlap, loadMembers, loadModelDefs, loadResolvedInputs, setLeverOverlap } from '@glidepath/data-access';
import { engineNets, leverInteractions } from '@glidepath/domain';
import type { UserId } from '@glidepath/domain';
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

export interface InteractionRoutesDeps {
  /** The spec bundle of the pinned model version: evaluates a scenario and checks a dial's changeset. */
  specBundle: SpecBundleSource;
}

const NO_SCENARIO = 'No such scenario in this tenant. Check the scenario id.';
const NO_LEVER = 'No such lever in this tenant. Check the lever ids.';

/**
 * `/api/t/:tenant/interactions` (LIX-01, contract `interactionRoutes`): the overlap between levers on the same cost pool
 * of a scenario (domain `leverInteractions`) over its evaluation (compiled once per members set, like the plan and
 * quality routes), the engine's own interaction per pair (one batch of switched-off levers) and the tenant's
 * `lever_overlap` dials. Behind the auth, tenant, role and brewing middleware like every tenant route.
 *
 * - `GET interactions?scenario=`: an unknown scenario, or another tenant's, is a 404 checked before anything else is read.
 * - `POST interactions/:a/:b`: sets the dial of a pair (0..1) or resets it (null): one structural change through
 *   applyChangeset (origin `ui`, audited, versioned; a concurrent edit of the row is a 409), on the request's
 *   transaction. Setting what it already holds writes nothing. Answers the view of the body's scenario.
 */
export function registerInteractionRoutes(app: Hono<AppEnv>, deps: InteractionRoutesDeps): void {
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
    const dials = await loadLeverOverlap(tx);
    const levers = (members.members['lever'] ?? []).map((l) => l.id);
    return checked(
      'interactions',
      LeverInteractions,
      leverInteractions({ scenarioId: scenario, ev, members: members.members, overrides: dials, nets: engineNets(model, ev, levers) }),
    );
  }

  app.get(interactionRoutes.interactionsRead.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenario } = InteractionsQuery.parse(c.req.query());
    return c.json((await view(c, scenario)) as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });

  app.post(interactionRoutes.interactionsOverride.path, (c) =>
    guarded(c, async () => {
      const { a, b } = InteractionParams.parse(c.req.param());
      const req = InteractionOverrideRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const members = await loadMembers(t.tx);
      const ids = new Set((members.members['lever'] ?? []).map((m) => m.id));
      if (a === b || !ids.has(a) || !ids.has(b)) throw ApiError.notFound(NO_LEVER);
      const pin = await pinnedModel(t.tx, t.tenantId);
      const bundle = await deps.specBundle(pin.semver);
      if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
      await setLeverOverlap(t.tx, {
        a,
        b,
        factor: req.factor,
        actor: t.userId as string as UserId,
        bundle,
        ...(req.clientRequestId === undefined ? {} : { clientRequestId: req.clientRequestId }),
      });
      return c.json((await view(c, req.scenarioId)) as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
    }),
  );
}
