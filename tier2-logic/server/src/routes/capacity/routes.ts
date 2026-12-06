import { CapacityDemandRequest, CapacityLeverParams, CapacityQuery, CapacityRoleParams, CapacityRoleRequest, CapacityView, TenantParams, capacityRoutes } from '@glidepath/api-contract';
import { loadCapacityRoles, loadLeverDemand, loadMembers, loadModelDefs, loadResolvedInputs, setCapacityRole, setLeverDemand } from '@glidepath/data-access';
import { LEVER_FAMILY_ATTRIBUTE, MONTH_NAMES, loadView, resolveCapacity, topLevers } from '@glidepath/domain';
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

export interface CapacityRoutesDeps {
  /** The spec bundle of the pinned model version: evaluates a scenario and checks a write's changeset. */
  specBundle: SpecBundleSource;
}

const NO_SCENARIO = 'No such scenario in this tenant. Check the scenario id.';
const NO_LEVER = 'No such lever in this tenant. Check the lever ids.';
const NO_ROLE = 'No such role in this tenant. Check the role ids.';

/** `lev.on` above this is on (it is 0 or 1). */
const ON_THRESHOLD = 0.5;

/**
 * `/api/t/:tenant/capacity` (CAP-01, contract `capacityRoutes`): the change-capacity calendar, each lever's demand and the
 * load of a scenario's start months (domain `resolveCapacity`, `loadView`) over the scenario's evaluation (compiled once per
 * members set) and the tenant's `capacity_role` and `lever_demand` members. Behind the auth, tenant, role and brewing
 * middleware like every tenant route.
 *
 * - `GET capacity?scenarioId=`: an unknown scenario, or another tenant's, is a 404 checked before anything else is read.
 * - `PUT capacity/roles/:role`, `DELETE capacity/roles/:role`, `PUT capacity/levers/:lever`: one write each through
 *   applyChangeset (origin `ui`, audited, versioned; a concurrent edit of a row is a 409), on the request's transaction.
 *   A write that changes nothing writes nothing. Each answers the view of the query's scenario.
 */
export function registerCapacityRoutes(app: Hono<AppEnv>, deps: CapacityRoutesDeps): void {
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
    const levers = members.members['lever'] ?? [];
    const capacity = resolveCapacity(levers, await loadCapacityRoles(tx), await loadLeverDemand(tx));
    const starts: Record<string, number> = {};
    const on: Record<string, boolean> = {};
    for (const l of levers) {
      starts[l.id] = ev.has(`lev.start[${l.id}]`) ? Math.min(MONTH_NAMES.length, Math.max(1, Math.round(ev.get(`lev.start[${l.id}]`)))) : 1;
      on[l.id] = ev.has(`lev.on[${l.id}]`) ? ev.get(`lev.on[${l.id}]`) > ON_THRESHOLD : true;
    }
    const load = loadView(capacity, starts, on);
    return checked('capacity', CapacityView, {
      scenarioId: scenario,
      months: [...MONTH_NAMES],
      roles: capacity.roles,
      levers: levers.map((l) => ({
        lever: l.id,
        label: l.label,
        family: typeof l[LEVER_FAMILY_ATTRIBUTE] === 'string' && l[LEVER_FAMILY_ATTRIBUTE] !== '' ? l[LEVER_FAMILY_ATTRIBUTE] : l.id,
        start: starts[l.id]!,
        on: on[l.id]!,
        profile: capacity.demand.filter((d) => d.lever === l.id).map(({ role, total, months, lag, source }) => ({ role, total, months, lag, source })),
      })),
      load: load.load.map((r) => ({ role: r.role, load: r.load, scale: r.scale, ...topLevers(r) })),
      over: load.over,
      spill: load.spill,
    });
  }

  const answer = async (c: Context<AppEnv>, scenario: string) =>
    c.json((await view(c, scenario)) as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });

  /** The scenario exists in this tenant: a 404 before anything is written. */
  async function scenarioOf(c: Context<AppEnv>): Promise<string> {
    const { scenarioId } = CapacityQuery.parse(c.req.query());
    if (!(await loadResolvedInputs(c.get('tenant').tx, scenarioId))) throw ApiError.notFound(NO_SCENARIO);
    return scenarioId;
  }

  async function bundleOf(c: Context<AppEnv>) {
    const t = c.get('tenant');
    const pin = await pinnedModel(t.tx, t.tenantId);
    const bundle = await deps.specBundle(pin.semver);
    if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
    return bundle;
  }

  app.get(capacityRoutes.capacityRead.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenarioId } = CapacityQuery.parse(c.req.query());
    return answer(c, scenarioId);
  });

  app.put(capacityRoutes.capacityRoleSet.path, (c) =>
    guarded(c, async () => {
      const { role } = CapacityRoleParams.parse(c.req.param());
      const req = CapacityRoleRequest.parse(await c.req.json());
      const scenario = await scenarioOf(c);
      const t = c.get('tenant');
      await setCapacityRole(t.tx, {
        role,
        ...(req.label === undefined ? {} : { label: req.label }),
        ...(req.fte === undefined ? {} : { fte: req.fte }),
        actor: t.userId as string as UserId,
        bundle: await bundleOf(c),
        ...(req.clientRequestId === undefined ? {} : { clientRequestId: req.clientRequestId }),
      });
      return answer(c, scenario);
    }),
  );

  app.delete(capacityRoutes.capacityRoleDelete.path, (c) =>
    guarded(c, async () => {
      const { role } = CapacityRoleParams.parse(c.req.param());
      const scenario = await scenarioOf(c);
      const t = c.get('tenant');
      const roles = await loadCapacityRoles(t.tx);
      // On the defaults a role is "deleted" by copying the calendar without it; a role the tenant does not have is a 404.
      const known = roles.length === 0 ? resolveCapacity([], [], []).roles.map((r) => r.id) : roles.map((r) => r.id);
      if (!known.includes(role)) throw ApiError.notFound(NO_ROLE);
      await setCapacityRole(t.tx, {
        role,
        remove: true,
        actor: t.userId as string as UserId,
        bundle: await bundleOf(c),
      });
      return answer(c, scenario);
    }),
  );

  app.put(capacityRoutes.capacityDemandSet.path, (c) =>
    guarded(c, async () => {
      const { lever } = CapacityLeverParams.parse(c.req.param());
      const req = CapacityDemandRequest.parse(await c.req.json());
      const scenario = await scenarioOf(c);
      const t = c.get('tenant');
      const levers = (await loadMembers(t.tx)).members['lever'] ?? [];
      const member = levers.find((m) => m.id === lever);
      if (!member) throw ApiError.notFound(NO_LEVER);
      const resolved = resolveCapacity(levers, await loadCapacityRoles(t.tx), await loadLeverDemand(t.tx));
      if (!resolved.roles.some((r) => r.id === req.role)) throw ApiError.notFound(NO_ROLE);
      const row = resolved.demand.find((d) => d.lever === lever && d.role === req.role);
      const patch = 'reset' in req ? ('reset' as const) : { ...(req.total === undefined ? {} : { total: req.total }), ...(req.months === undefined ? {} : { months: req.months }), ...(req.lag === undefined ? {} : { lag: req.lag }) };
      await setLeverDemand(t.tx, {
        lever,
        label: member.label as string,
        role: req.role,
        effective: row === undefined ? null : { total: row.total, months: row.months, lag: row.lag },
        patch,
        actor: t.userId as string as UserId,
        bundle: await bundleOf(c),
        ...(req.clientRequestId === undefined ? {} : { clientRequestId: req.clientRequestId }),
      });
      return answer(c, scenario);
    }),
  );
}
