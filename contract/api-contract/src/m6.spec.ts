import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AppModule,
  BuilderCompareQuery,
  BuilderPreviewRequest,
  ClientType,
  Job,
  MarketBenchmark,
  OnboardingRequest,
  HORIZON_YEARS_MAX,
  ONBOARDING_UPLOAD_KIND_LABEL,
  ONBOARDING_UPLOAD_MAX_FILES,
  OnboardingUploadKind,
  ProblemId,
  SolverResult,
  SolverSpec,
  SolverTrace,
  Tenant,
  TenantBundle,
  TenantLifecycle,
  TenantStatus,
  TenantsResponse,
  apiRoutes,
  benchmarkRoutes,
  builderRoutes,
  onboardingRoutes,
  problemTypes,
  quickProblems,
  tenancyRoutes,
  type RouteDef,
} from './index';
import { coreRouteFixtures } from './fixtures/core';
import { solverProblemFixtures } from './fixtures/jobs';
import {
  benchmarkRouteFixtures,
  builderRouteFixtures,
  onboardingRouteFixtures,
  tenancyRouteFixtures,
} from './fixtures/m6';
import { serverMessageFixtures } from './fixtures/ws';

const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const ok = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;
const expectParses = (schema: z.ZodType, value: unknown, label: string): void => {
  const r = schema.safeParse(value);
  expect(r.success, `${label}: ${JSON.stringify(r.error?.issues.slice(0, 3))}`).toBe(true);
  expect(roundTrip(r.data), label).toEqual(roundTrip(value));
};

const groups = {
  onboarding: [onboardingRoutes, onboardingRouteFixtures],
  tenancy: [tenancyRoutes, tenancyRouteFixtures],
  builder: [builderRoutes, builderRouteFixtures],
  benchmarks: [benchmarkRoutes, benchmarkRouteFixtures],
} as const;

describe('m6.spec: NXT-02 routes (ONB, TEN, SCN, BMK)', () => {
  it('covers exactly the routes the M6 items list, all in apiRoutes', () => {
    const all = { ...onboardingRoutes, ...tenancyRoutes, ...builderRoutes, ...benchmarkRoutes };
    const table = (Object.values(all) as RouteDef[]).map((r) => `${r.method} ${r.path}`).sort();
    expect(table).toEqual(
      [
        'POST /api/onboarding',
        'POST /api/onboarding/detect',
        'GET /api/onboarding/estimate',
        'GET /api/t/:tenant/status',
        'POST /api/t/:tenant/status/retry',
        'GET /api/t/:tenant/invites',
        'POST /api/t/:tenant/invites',
        'POST /api/invites/accept',
        'GET /api/t/:tenant/data/bundle',
        'POST /api/t/:tenant/data/bundle',
        'GET /api/t/:tenant/deletion',
        'POST /api/t/:tenant/deletion',
        'POST /api/t/:tenant/builder/preview',
        'POST /api/t/:tenant/builder/save',
        'GET /api/t/:tenant/builder/compare',
        'GET /api/t/:tenant/benchmarks',
        'POST /api/t/:tenant/benchmarks/:id/override',
      ].sort(),
    );
    for (const id of Object.keys(all)) expect(apiRoutes).toHaveProperty(id);
    // No path collides with an existing route (the model bundle keeps `/bundle`).
    const keys = (Object.values(apiRoutes) as RouteDef[]).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  for (const [name, [routes, fixtures]] of Object.entries(groups)) {
    it(`${name}: one fixture per route and no stray fixtures`, () => {
      expect(Object.keys(fixtures).sort()).toEqual(Object.keys(routes).sort());
    });

    it(`${name}: declares path params for every :param in the path`, () => {
      for (const route of Object.values(routes) as RouteDef[]) {
        const names = [...route.path.matchAll(/:(\w+)/g)].map((m) => m[1]).sort();
        const declared = route.params ? Object.keys(route.params.shape).sort() : [];
        expect(declared, route.path).toEqual(names);
      }
    });

    const parts = ['params', 'query', 'body', 'response'] as const;
    for (const [id, route] of Object.entries(routes) as [string, RouteDef][]) {
      it(`${name}: round-trips the ${id} fixture`, () => {
        const fixture = (fixtures as Record<string, Partial<Record<string, unknown>>>)[id]!;
        for (const part of parts) {
          const schema = route[part] as z.ZodType | undefined;
          if (!schema) {
            expect(fixture[part], `${id}.${part} has a fixture but no schema`).toBeUndefined();
            continue;
          }
          expect(fixture[part], `${id}.${part} has a schema but no fixture`).toBeDefined();
          expectParses(schema, fixture[part], `${id}.${part}`);
        }
      });
    }
  }
});

describe('m6.spec: tenant summary and onboarding', () => {
  it('TenantLifecycle is brewing | ready | failed; the spec TenantStatus is unchanged', () => {
    expect([...TenantLifecycle.options]).toEqual(['brewing', 'ready', 'failed']);
    expect([...TenantStatus.options]).toEqual(['setup', 'active', 'archived']);
  });

  it('the tenant summary carries lifecycle, client type and industry, and older summaries still parse', () => {
    const t = onboardingRouteFixtures.onboardingCreate.response.tenant;
    expectParses(Tenant, t, 'tenant with lifecycle');
    expect(Tenant.parse(t).lifecycle).toBe('brewing');
    expectParses(TenantsResponse, coreRouteFixtures.tenants.response, 'pre-NXT tenants');
    expect(Tenant.parse(coreRouteFixtures.tenants.response.tenants[0]).lifecycle).toBeUndefined();
    expect(ok(Tenant, { ...t, lifecycle: 'active' })).toBe(false);
    expect(ok(Tenant, { ...t, clientType: null, industry: null })).toBe(true);
  });

  it('client types and onboarding answers: everything optional but the identity; any number of invites', () => {
    expect(ClientType.options).toContain('airline');
    expect(ClientType.options).toContain('other');
    const body = onboardingRouteFixtures.onboardingCreate.body;
    expect(ok(OnboardingRequest, { ...body, answers: {}, invites: [] })).toBe(true);
    const many = Array.from({ length: 40 }, (_, i) => `user${i}@example.com`);
    expect(ok(OnboardingRequest, { ...body, invites: many })).toBe(true);
    expect(ok(OnboardingRequest, { ...body, invites: ['not-an-email'] })).toBe(false);
    expect(ok(OnboardingRequest, { ...body, clientType: 'airline_group' })).toBe(false);
    expect(ok(OnboardingRequest, { ...body, answers: { cloudShare: 1.4 } })).toBe(false);
  });

  it('UAT-03: the deeper answers are optional and bounded; up to ONBOARDING_UPLOAD_MAX_FILES base64 spreadsheets of a known kind', () => {
    const body = onboardingRouteFixtures.onboardingCreate.body;
    const deep = {
      revenueBand: '$1B–$10B',
      hqCountry: 'Norway',
      countries: 12,
      sites: 40,
      businessUnits: ['Upstream', 'Downstream'],
      platforms: ['SAP S/4HANA'],
      cloudProviders: ['Azure'],
      outsourcingPartners: ['Partner A'],
      itEmployees: 800,
      itContractors: 300,
      initiatives: 'ERP upgrade.\nData centre exit.',
      savingsAmbition: 0.1,
      horizonYears: 3,
    };
    expect(ok(OnboardingRequest, { ...body, answers: deep })).toBe(true);
    for (const bad of [{ countries: 0 }, { savingsAmbition: 1.5 }, { horizonYears: HORIZON_YEARS_MAX + 1 }, { itEmployees: -1 }, { businessUnits: ['two\nlines'] }])
      expect(ok(OnboardingRequest, { ...body, answers: bad }), JSON.stringify(bad)).toBe(false);
    const file = { name: 'apps.xlsx', kind: 'application_inventory', contentBase64: 'UEsDBA==' };
    expect(ok(OnboardingRequest, { ...body, uploads: [file] })).toBe(true);
    expect(ok(OnboardingRequest, { ...body, uploads: Array.from({ length: ONBOARDING_UPLOAD_MAX_FILES }, () => file) })).toBe(true);
    expect(ok(OnboardingRequest, { ...body, uploads: Array.from({ length: ONBOARDING_UPLOAD_MAX_FILES + 1 }, () => file) })).toBe(false);
    expect(ok(OnboardingRequest, { ...body, uploads: [{ ...file, kind: 'laptops' }] })).toBe(false);
    expect(ok(OnboardingRequest, { ...body, uploads: [{ ...file, contentBase64: 'not base64!' }] })).toBe(false);
    expect(Object.keys(ONBOARDING_UPLOAD_KIND_LABEL).sort()).toEqual([...OnboardingUploadKind.options].sort());
  });

  it('a brewing tenant answers 409 with its own problem type', () => {
    expect(problemTypes.tenantBrewing).toBe('/problems/tenant-brewing');
  });
});

describe('m6.spec: tenant bundle', () => {
  const bundle = tenancyRouteFixtures.tenantBundleExport.response;
  it('is versioned and digested', () => {
    expect([bundle.format, bundle.version]).toEqual(['glidepath.tenant-bundle', 1]);
    expect(ok(TenantBundle, { ...bundle, version: 2 })).toBe(false);
    expect(ok(TenantBundle, { ...bundle, digest: 'sha256:abc' })).toBe(false);
    expect(ok(TenantBundle, { ...bundle, digest: undefined })).toBe(false);
  });
});

describe('m6.spec: scenario builder', () => {
  it('preview takes an unnamed recipe; save needs the name', () => {
    expect(ok(BuilderPreviewRequest, builderRouteFixtures.builderPreview.body)).toBe(true);
    expect(ok(builderRoutes.builderSave.body, builderRouteFixtures.builderPreview.body)).toBe(false);
  });

  it('compare takes 2–4 distinct ids', () => {
    expect(ok(BuilderCompareQuery, { ids: 'a,b' })).toBe(true);
    expect(ok(BuilderCompareQuery, { ids: 'a,b,c,d' })).toBe(true);
    expect(ok(BuilderCompareQuery, { ids: 'a' })).toBe(false);
    expect(ok(BuilderCompareQuery, { ids: 'a,b,c,d,e' })).toBe(false);
    expect(ok(BuilderCompareQuery, { ids: 'a,a' })).toBe(false);
    expect(ok(BuilderCompareQuery, { ids: 'a,,b' })).toBe(false);
  });
});

describe('m6.spec: quant solvers and trace', () => {
  it('cvar_frontier and sobol are worker problems with spec, result and detail', () => {
    for (const id of ['cvar_frontier', 'sobol'] as const) {
      expect(ProblemId.options).toContain(id);
      expect((quickProblems as readonly string[]).includes(id)).toBe(false);
      const fx = solverProblemFixtures[id];
      expectParses(SolverSpec, fx.spec, `${id}.spec`);
      expectParses(SolverResult, fx.result, `${id}.result`);
    }
    const frontier = solverProblemFixtures.cvar_frontier.result.detail;
    const point = frontier.points[0]!;
    expect(Object.keys(point).sort()).toEqual(
      ['budget', 'cvar95', 'efficient', 'expectedNet', 'mix', 'scenarioId', 'var95'].sort(),
    );
    const sobolRow = solverProblemFixtures.sobol.result.detail.rows[0]!;
    expect(Object.keys(sobolRow).sort()).toEqual(
      ['first', 'firstCi', 'input', 'label', 'total', 'totalCi'].sort(),
    );
  });

  it('robust_plan and confidence (CNF-01) are worker problems with spec, result and detail', () => {
    for (const id of ['robust_plan', 'confidence'] as const) {
      expect(ProblemId.options).toContain(id);
      expect((quickProblems as readonly string[]).includes(id)).toBe(false);
      const fx = solverProblemFixtures[id];
      expectParses(SolverSpec, fx.spec, `${id}.spec`);
      expectParses(SolverResult, fx.result, `${id}.result`);
    }
    const plan = solverProblemFixtures.robust_plan.result.detail;
    expect(Object.keys(plan.plan).sort()).toEqual(['expectedNet', 'pClear', 'worstAvg']);
    expect(ok(SolverSpec, { problem: 'confidence', params: { priors: { slippage: { max: 4 } } } })).toBe(true);
    expect(solverProblemFixtures.confidence.result.detail.drivers.length).toBeLessThanOrEqual(3);
  });

  it('robust_plan mode worst_case (RMO-11) takes a set and answers with a worstCase detail; the default mode is unchanged', () => {
    const spec = { problem: 'robust_plan', params: { mode: 'worst_case', set: { atOnce: 2, families: { rates: { hi: 1.1 } } } } };
    expect(ok(SolverSpec, spec)).toBe(true);
    expect(ok(SolverSpec, { problem: 'robust_plan', params: { mode: 'nope' } })).toBe(false);
    expect(ok(SolverSpec, { problem: 'robust_plan', params: { set: { atOnce: 4 } } })).toBe(false);
    const base = solverProblemFixtures.robust_plan.result;
    const figures = { worst: 74, average: 132, nominal: 142 };
    const worst = {
      ...base,
      detail: {
        ...base.detail,
        mode: 'worst_case',
        worstCase: {
          families: [{ id: 'rates', label: 'Rates', unit: '%', lo: 0.85, hi: 1.15, symmetric: true, bounds: { lo: 0, hi: 0.5, step: 0.05 }, reach: 0.15, text: '±15%' }],
          atOnce: 2,
          points: 34,
          checked: 18,
          plan: figures,
          current: { worst: 59, average: 110, nominal: 119 },
          badYear: null,
          worstPoint: [{ id: 'rates', label: 'Rates', at: 1.15, text: 'Rates +15%' }],
          worstGain: 15,
          priceOfSafety: -23,
        },
      },
    };
    expectParses(SolverResult, worst, 'robust_plan.worst_case');
    expect(Object.keys(base.detail)).not.toContain('worstCase');
  });

  it('why_not (WHY-01) is a worker problem over the four plan problems, with spec, result and detail', () => {
    expect((quickProblems as readonly string[]).includes('why_not')).toBe(false);
    const fx = solverProblemFixtures.why_not;
    expectParses(SolverSpec, fx.spec, 'why_not.spec');
    expectParses(SolverResult, fx.result, 'why_not.result');
    expect(ok(SolverSpec, { problem: 'why_not', params: { base: { problem: 'goal_seek', params: {} }, forced: [{ kind: 'lever', lever: 'L1', level: 0 }] } })).toBe(false);
    expect(ok(SolverSpec, { problem: 'why_not', params: { base: { problem: 'wave_plan', params: {} }, forced: [] } })).toBe(false);
    expect(ok(SolverSpec, { problem: 'why_not', params: { base: { problem: 'wave_plan', params: {} }, forced: [{ kind: 'cell', cell: 'lev.start[L03]', value: 1 }] } })).toBe(true);
    expect(fx.result.detail.sentence).toMatch(/^Keeping Cloud off/);
  });

  it('SolverTrace rides on the WS job message, optional', () => {
    const trace = {
      iter: 12,
      objective: 121.4,
      bestSoFar: 122,
      constraints: [{ name: 'cvar95', value: 17.9, limit: 18 }],
      samples: 6000,
      note: 'step size halved',
    };
    expectParses(SolverTrace, trace, 'trace');
    expect(ok(SolverTrace, { ...trace, samples: undefined, note: undefined })).toBe(true);
    expect(ok(SolverTrace, { ...trace, iter: -1 })).toBe(false);
    expect(ok(Job, serverMessageFixtures.job)).toBe(true);
    expectParses(Job, { ...serverMessageFixtures.job, trace: [trace, { ...trace, iter: 13 }] }, 'job+trace');
  });
});

describe('m6.spec: benchmarks and modules', () => {
  it('a benchmark resets with value null and carries its source', () => {
    expect(ok(benchmarkRoutes.benchmarkOverride.body, { value: null })).toBe(true);
    const b = benchmarkRouteFixtures.benchmarksList.response.benchmarks[0];
    expect(ok(MarketBenchmark, { ...b, source: { title: 'x', url: 'not a url' } })).toBe(false);
    expect(ok(MarketBenchmark, { ...b, confidence: 'X' })).toBe(false);
  });

  it("AppModule gains 'builder', 'quant', 'benchmarks', 'data', 'journal' after every old module, then 'studies' (STU-01)", () => {
    const old = ['cockpit', 'baseline', 'wizard', 'levers', 'vps', 'path', 'sourcing', 'plan', 'market', 'excel'];
    for (const m of old) expect(ok(AppModule, m)).toBe(true);
    expect([...AppModule.options]).toEqual([...old, 'builder', 'quant', 'benchmarks', 'data', 'journal', 'studies']);
    // UAT-02: the in-tenant Airlines module is gone
    expect(ok(AppModule, 'airlines')).toBe(false);
  });
});
