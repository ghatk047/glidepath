import {
  BenchmarkGap,
  ConsolidationRequest,
  ConsolidationResult,
  RenewalCalendar,
  RenewalPlan,
  RenewalPlanRequest,
  SourcingMembers,
  SourcingMembersQuery,
  SourcingParams,
  SourcingParamsQuery,
  SourcingQuery,
  StrategyCatalog,
  StrategyCatalogQuery,
  StrategyCompareRequest,
  StrategyComparison,
  StrategyRecipeRequest,
  StrategyRecipeResult,
  TenantParams,
  VendorSpend,
  sourcingRoutes,
} from '@glidepath/api-contract';
import {
  changesetTx,
  getScenario,
  getTenant,
  loadMembers,
  loadModelDefs,
  loadResolvedInputs,
  loadSourcingMembers,
} from '@glidepath/data-access';
import type { DimensionMembersRead, MembersSnapshot, TenantTx } from '@glidepath/data-access';
import {
  STRATEGY_DEFAULTS,
  SourcingDataError,
  benchmarkGap,
  poolLeverSavings,
  readSourcingParams,
  renewalCalendar,
  renewalPlanInputs,
  sourcingLines,
  sourcingYears,
  strategyRecipe,
  vendorSpend,
} from '@glidepath/domain';
import type { LineItemColumns, SourcingLine, ViewEvaluation } from '@glidepath/domain';
import { ConsolidationParamError, RenewalPlanError, StrategyError, compareStrategies, consolidate, renewalPlan, resolveConsolidationParams } from '@glidepath/solvers';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import { consolidationScope, consolidationVendors } from './consolidation';
import { CATALOG_LIMITS, recipeRegistry, strategyBlockKinds, strategyTowers } from './strategy';
import type { AppEnv } from '../../app/tenant';
import { engineInputs } from '../explain/explain';
import { ModelCache } from '../explain/model-cache';
import { BundleError } from '../read/bundle';
import type { SpecBundleSource } from '../read/spec-source';

/**
 * What the routes get from `createApp` (the same as the explain and market routes). The tenant transaction comes
 * from `c.get('tenant').tx`.
 */
export interface SourcingRoutesDeps {
  /** The spec bundle of the pinned model version (registry, formulas) for evaluating a scenario. */
  specBundle: SpecBundleSource;
}

const NO_SCENARIO = 'No such scenario in this tenant. Check the scenario id.';

function json(c: Context<AppEnv>, body: unknown): Response {
  return c.json(body as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
}

/** Sourcing data the tenant holds is incomplete (a parameter or attribute missing): a problem, not a 500. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SourcingDataError) {
      throw new ApiError({ status: 422, title: 'Sourcing data incomplete', detail: `${err.message}.` });
    }
    if (err instanceof RenewalPlanError) {
      throw new ApiError({ status: 422, title: 'Contract terms not usable', detail: `${err.message}.` });
    }
    if (err instanceof ConsolidationParamError) {
      throw new ApiError({ status: 422, title: 'Sourcing parameters not usable', detail: `${err.message}.` });
    }
    if (err instanceof StrategyError) {
      throw new ApiError({ status: 422, title: 'Strategy not usable', detail: `${err.message}.` });
    }
    throw err;
  }
}

/** Everything a sourcing view of one scenario reads. */
interface ScenarioSourcing {
  members: MembersSnapshot;
  sourcing: DimensionMembersRead;
  ev: ViewEvaluation;
  lines: SourcingLine[];
}

/**
 * The scenario's evaluation (its resolved inputs on the tenant's members, compiled once per members set), the
 * sourcing members, and the lines with their line_item columns. A scenario of another tenant, or none, is the
 * same 404 as on the read and explain routes, checked before anything else is read.
 */
async function loadScenario(tx: TenantTx, scenarioId: string, deps: SourcingRoutesDeps, models: ModelCache): Promise<ScenarioSourcing> {
  const resolved = await loadResolvedInputs(tx, scenarioId);
  if (!resolved) throw ApiError.notFound(NO_SCENARIO);
  const defs = await loadModelDefs(tx);
  if (!defs) throw new Error('the tenant pins no readable model version');
  const spec = await deps.specBundle(defs.modelVersion.semver);
  if (!spec) throw new BundleError(`no spec bundle for model version ${defs.modelVersion.semver}`);
  const members = await loadMembers(tx);
  const model = models.get(defs.modelVersion.id, members.membersHash, spec, members.members);
  const { values, overrides } = engineInputs(resolved);
  const ev = model.evaluate(values, overrides);
  const sourcing = await loadSourcingMembers(tx);
  // vendor_text, vendor_key, qty and unit are line_item columns the members view does not expose.
  const lineKeys = (members.members['line'] ?? []).map((l) => l.id);
  const rows = (await changesetTx(tx).loadMemberRows('line', lineKeys)) as ReadonlyMap<string, LineItemColumns>;
  return { members, sourcing, ev, lines: sourcingLines(members.members, rows, ev) };
}

/**
 * `/api/t/:tenant/sourcing/*` (SRC-07, contract `sourcingRoutes`): the vendor spend cube, the renewal calendar,
 * the should-cost benchmarks and the sourcing parameters of a scenario, computed by @glidepath/domain over the
 * scenario's evaluation and the tenant's `contract`, `benchmark` and `sourcing_param` members, and the vendor
 * consolidation optimizer (SRC-10, @glidepath/solvers) over the scenario's spend cube. Behind the auth and tenant
 * middleware; bodies are validated against their contract schemas before they are sent.
 */
export function registerSourcingRoutes(app: Hono<AppEnv>, deps: SourcingRoutesDeps): void {
  const r = sourcingRoutes;
  const models = new ModelCache();

  app.get(r.sourcingVendors.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenario } = SourcingQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, scenario, deps, models);
    const view = await guarded(async () =>
      vendorSpend({
        scenarioId: scenario,
        lines: s.lines,
        members: s.members.members,
        contracts: s.sourcing.members['contract'] ?? [],
        buckets: s.sourcing.members['vendor_bucket'] ?? [],
      }),
    );
    return json(c, VendorSpend.parse(view));
  });

  app.get(r.sourcingRenewals.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenario } = SourcingQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, scenario, deps, models);
    const tenant = await getTenant(tx);
    if (!tenant) throw new Error('the tenant row is not readable');
    const view = await guarded(async () =>
      renewalCalendar({
        scenarioId: scenario,
        contracts: s.sourcing.members['contract'] ?? [],
        lines: s.lines,
        vendors: s.members.members['vendor'] ?? [],
        params: readSourcingParams(s.sourcing.members['sourcing_param'] ?? []),
        planYear: { key: sourcingYears(s.members.members).planYear, calendarYear: tenant.target_year },
      }),
    );
    return json(c, RenewalCalendar.parse(view));
  });

  app.get(r.sourcingBenchmarks.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenario } = SourcingQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, scenario, deps, models);
    const view = await guarded(async () =>
      benchmarkGap({
        scenarioId: scenario,
        benchmarks: s.sourcing.members['benchmark'] ?? [],
        lines: s.lines,
        params: readSourcingParams(s.sourcing.members['sourcing_param'] ?? []),
        leverSavingsByPool: poolLeverSavings(s.ev, s.members.members),
      }),
    );
    return json(c, BenchmarkGap.parse(view));
  });

  app.get(r.sourcingParams.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenario } = SourcingParamsQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    // Parameters are tenant members, the same for every scenario; a named scenario must still be the tenant's.
    if (scenario !== undefined && !(await getScenario(tx, scenario))) throw ApiError.notFound(NO_SCENARIO);
    const sourcing = await loadSourcingMembers(tx);
    const { params } = await guarded(async () => readSourcingParams(sourcing.members['sourcing_param'] ?? []));
    // The member's sort comes with it, so a structural change can write the whole row back.
    const sorts = new Map(sourcing.rows.filter((m) => m.dim_key === 'sourcing_param').map((m) => [m.member_key, m.sort]));
    return json(c, SourcingParams.parse({ params: params.map((p) => ({ ...p, sort: sorts.get(p.key) })) }));
  });

  /**
   * The tenant's stored `contract` or `benchmark` rows (SRC-11 edits), active or not, in member order: each is the
   * `{ label, attrs, sort, active }` a structural change on it writes back whole. Tenant members, so no scenario.
   */
  app.get(r.sourcingMembers.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { dim } = SourcingMembersQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const sourcing = await loadSourcingMembers(tx);
    const members = sourcing.rows
      .filter((m) => m.dim_key === dim)
      .map((m) => ({ key: m.member_key, label: m.label, attrs: m.attrs, sort: m.sort, active: m.active }));
    return json(c, SourcingMembers.parse({ dim, members }));
  });

  /**
   * Runs the optimizer on the scenario's spend cube, in the pools of the tenant's `consolidation_scope` members,
   * with the tenant's parameters merged with the request's overrides (this run only, nothing is written). Checks in this order: the body (contract, 422), the scenario
   * (another tenant's or none: 404, whatever the overrides), then the overrides and parameters (422 naming each).
   */
  app.post(r.sourcingConsolidation.path, async (c) => {
    TenantParams.parse(c.req.param());
    const req = ConsolidationRequest.parse(await c.req.json());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, req.scenarioId, deps, models);
    const result = await guarded(async () => {
      const members = readSourcingParams(s.sourcing.members['sourcing_param'] ?? []).params;
      const params = resolveConsolidationParams(members, req.params ?? {});
      const cube = vendorSpend({
        scenarioId: req.scenarioId,
        lines: s.lines,
        members: s.members.members,
        contracts: s.sourcing.members['contract'] ?? [],
        buckets: s.sourcing.members['vendor_bucket'] ?? [],
      });
      return consolidate({
        vendors: consolidationVendors(cube, s.lines, s.members.members),
        eligiblePools: consolidationScope(s.sourcing.members['consolidation_scope'] ?? []),
        params,
      });
    });
    return json(c, ConsolidationResult.parse({ scenarioId: req.scenarioId, ...result }));
  });

  /**
   * CRT-01: sequences the scenario's contract renewals (domain `renewalPlanInputs` over the evaluation and the tenant's
   * `contract` members, solver `renewalPlan`): notice-by and effective dates, the action per contract, the in-year saving
   * captured, the spend locked for the plan year and the month the plan reaches the bar. Computes in well under a second
   * (no progress or trace needed); writes nothing. The body is checked first (422), then the scenario (another tenant's or
   * none: 404), then the contract terms (422 naming the contract).
   */
  app.post(r.sourcingRenewalPlan.path, async (c) => {
    TenantParams.parse(c.req.param());
    const req = RenewalPlanRequest.parse(await c.req.json());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, req.scenarioId, deps, models);
    const tenant = await getTenant(tx);
    if (!tenant) throw new Error('the tenant row is not readable');
    const plan = await guarded(async () =>
      renewalPlan(
        renewalPlanInputs({
          ev: s.ev,
          members: s.members.members,
          contracts: s.sourcing.members['contract'] ?? [],
          lines: s.lines,
          params: readSourcingParams(s.sourcing.members['sourcing_param'] ?? []),
          year: tenant.target_year,
          ...(req.today === undefined ? {} : { today: req.today }),
        }),
      ),
    );
    return json(c, RenewalPlan.parse({ scenarioId: req.scenarioId, ...plan }));
  });

  /** The spend cube of a loaded scenario as the simulator reads it, with the tenant's parameters. */
  const strategyBase = (s: ScenarioSourcing, scenarioId: string) => {
    const cube = vendorSpend({
      scenarioId,
      lines: s.lines,
      members: s.members.members,
      contracts: s.sourcing.members['contract'] ?? [],
      buckets: s.sourcing.members['vendor_bucket'] ?? [],
    });
    return {
      vendors: consolidationVendors(cube, s.lines, s.members.members),
      params: readSourcingParams(s.sourcing.members['sourcing_param'] ?? []).params,
    };
  };

  /** SSS-01: the towers (third-party pools with their preferred vendors), the block kinds with the tenant's scaled bounds, and the limits. */
  app.get(r.sourcingStrategyCatalog.path, async (c) => {
    TenantParams.parse(c.req.param());
    const { scenarioId } = StrategyCatalogQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, scenarioId, deps, models);
    const body = await guarded(async () => {
      const base = strategyBase(s, scenarioId);
      return { scenarioId, towers: strategyTowers(base.vendors, s.members.members), blocks: strategyBlockKinds(base.params), limits: CATALOG_LIMITS };
    });
    return json(c, StrategyCatalog.parse(body));
  });

  /**
   * SSS-01: compares 2-4 strategies (blocks over the spend cube, 36-month timeline, seeded Monte Carlo; solver
   * `compareStrategies`). Computes; writes nothing. Checks in this order: the body (contract, 422), the scenario (another
   * tenant's or none: 404), then the strategies (an unknown pool, a `keep` vendor that is not a preferred vendor of this tenant's cube,
   * a parameter out of range: 422 naming each).
   */
  app.post(r.sourcingStrategyCompare.path, async (c) => {
    TenantParams.parse(c.req.param());
    const req = StrategyCompareRequest.parse(await c.req.json());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, req.scenarioId, deps, models);
    const result = await guarded(async () =>
      compareStrategies({ ...strategyBase(s, req.scenarioId), defaults: STRATEGY_DEFAULTS, strategies: req.strategies, ...(req.draws === undefined ? {} : { draws: req.draws }) }),
    );
    return json(c, StrategyComparison.parse({ scenarioId: req.scenarioId, ...result }));
  });

  /**
   * SSS-01: the builder recipe of one strategy: the lever inputs its blocks set through the lever map, clamped to the pinned
   * registry (each clamp a warning), and the blocks that set nothing. Writes nothing; the UI then calls builder/preview and
   * builder/save with the recipe.
   */
  app.post(r.sourcingStrategyRecipe.path, async (c) => {
    TenantParams.parse(c.req.param());
    const req = StrategyRecipeRequest.parse(await c.req.json());
    const { tx } = c.get('tenant');
    const s = await loadScenario(tx, req.scenarioId, deps, models);
    const defs = await loadModelDefs(tx);
    if (!defs) throw new Error('the tenant pins no readable model version');
    const out = await guarded(async () => {
      const run = compareStrategies({ ...strategyBase(s, req.scenarioId), defaults: STRATEGY_DEFAULTS, strategies: [req.strategy], draws: 1 }).strategies[0]!;
      return strategyRecipe({
        baseScenarioId: req.scenarioId,
        name: req.name,
        blocks: run.blocks.map((b) => ({ type: b.type, pool: b.pool, start: b.start, metrics: b.metrics })),
        registry: recipeRegistry(defs),
      });
    });
    return json(c, StrategyRecipeResult.parse(out));
  });
}
