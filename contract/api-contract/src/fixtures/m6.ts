import type {
  adminRoutes,
  AdminRouteId,
  authRoutes,
  AuthRouteId,
  benchmarkRoutes,
  BenchmarkRouteId,
  builderRoutes,
  BuilderRouteId,
  onboardingRoutes,
  OnboardingRouteId,
  peopleRoutes,
  PeopleRouteId,
  tenancyRoutes,
  TenancyRouteId,
} from '../routes';
import type { z } from 'zod';
import type { TenantStatusResponse } from '../onboarding';
import type { TenantBundle } from '../tenancy';
import type { RouteFixture } from './core';

/**
 * NXT-02 wire fixtures: one per onboarding, tenancy, builder and benchmark route. Tenant `zz` ("Fixture Air")
 * and the new tenant `nb` ("Northbank") are fictional; numbers are test data only. Benchmark source URLs point
 * at example.org, never at a real publisher.
 */
export type OnboardingRouteFixtures = {
  [Id in OnboardingRouteId]: RouteFixture<(typeof onboardingRoutes)[Id]>;
};
export type TenancyRouteFixtures = {
  [Id in TenancyRouteId]: RouteFixture<(typeof tenancyRoutes)[Id]>;
};
export type AuthRouteFixtures = {
  [Id in AuthRouteId]: RouteFixture<(typeof authRoutes)[Id]>;
};
export type AdminRouteFixtures = {
  [Id in AdminRouteId]: RouteFixture<(typeof adminRoutes)[Id]>;
};
export type PeopleRouteFixtures = {
  [Id in PeopleRouteId]: RouteFixture<(typeof peopleRoutes)[Id]>;
};
export type BuilderRouteFixtures = {
  [Id in BuilderRouteId]: RouteFixture<(typeof builderRoutes)[Id]>;
};
export type BenchmarkRouteFixtures = {
  [Id in BenchmarkRouteId]: RouteFixture<(typeof benchmarkRoutes)[Id]>;
};

const tenant = 'zz';
const at = '2026-12-04T10:00:00.000Z';
const later = '2026-12-04T10:04:00.000Z';
const expires = '2026-12-11T10:00:00.000Z';

const answers = {
  sizeBand: 'large',
  employees: 12000,
  annualItSpend: 450,
  regions: ['North America', 'EMEA'],
  cloudShare: 0.35,
  sourcingModel: 'hybrid',
};

const brewingSteps: z.input<typeof TenantStatusResponse>['steps'] = [
  { key: 'profile', label: 'Company profile', state: 'done', startedAt: at, finishedAt: later },
  { key: 'baseline', label: 'Baseline lines', state: 'running', startedAt: later, finishedAt: null },
  { key: 'org', label: 'Org & workforce', state: 'pending', startedAt: null, finishedAt: null },
];

const brewingStatus: z.input<typeof TenantStatusResponse> = {
  tenant: 'nb',
  status: 'brewing',
  steps: brewingSteps,
  error: null,
  jobId: 'job-gen-1',
  startedAt: at,
  updatedAt: later,
  // one of three steps done four minutes in: about twelve minutes in all
  estimatedReadyAt: '2026-12-04T10:12:00.000Z',
};

const invite = {
  id: 'inv-1',
  email: 'analyst@example.com',
  role: 'editor',
  state: 'pending',
  invitedBy: 'u-1',
  createdAt: at,
  expiresAt: expires,
  acceptedAt: null,
} as const;

export const onboardingRouteFixtures = {
  onboardingCreate: {
    body: {
      clientType: 'bank',
      companyName: 'Northbank',
      industry: 'Retail banking',
      answers,
      invites: ['analyst@example.com'],
      slug: 'nb',
    },
    response: {
      tenant: {
        id: 't-nb',
        slug: 'nb',
        name: 'Northbank',
        currency: 'USD',
        baseYear: 2026,
        targetYear: 2027,
        fiscalCalendar: 'calendar',
        ticker: null,
        status: 'setup',
        modelVersionId: 'mv-1',
        role: 'owner',
        lifecycle: 'brewing',
        clientType: 'bank',
        industry: 'Retail banking',
      },
      status: brewingStatus,
      invites: [invite],
    },
  },
  onboardingDetect: {
    body: { companyName: 'Northbank' },
    response: {
      companyName: 'Northbank',
      clientType: 'bank',
      industry: 'Retail banking',
      confidence: 0.8,
      source: 'keywords',
      suggested: { sizeBand: 'large', regions: ['North America'] },
    },
  },
  onboardingEstimate: {
    response: {
      minutes: { low: 10, high: 24 },
      tokens: { low: 255_000, high: 530_000 },
      usd: { low: 1.55, high: 3.24 },
      provider: 'claude-cli',
      coveredByPlan: true,
      basis: 'defaults',
      runs: 0,
      model: 'claude-opus-5-5',
      prices: { source: 'https://platform.claude.com/docs/en/about-claude/pricing', asOf: '2026-12-05' },
    },
  },
  tenantStatus: {
    params: { tenant: 'nb' },
    response: brewingStatus,
  },
  tenantStatusRetry: {
    params: { tenant: 'nb' },
    response: {
      ...brewingStatus,
      steps: [
        { key: 'profile', label: 'Company profile', state: 'running', startedAt: later, finishedAt: null },
      ],
      jobId: 'job-gen-2',
      startedAt: later,
    },
  },
  invitesList: {
    params: { tenant },
    response: {
      invites: [
        invite,
        {
          ...invite,
          id: 'inv-2',
          email: 'cfo@example.com',
          role: 'viewer',
          state: 'accepted',
          acceptedAt: later,
        },
      ],
    },
  },
  invitesCreate: {
    params: { tenant },
    body: { emails: ['analyst@example.com'], role: 'editor' },
    response: { invites: [invite] },
  },
  inviteAccept: {
    body: { token: 'tok_0123456789abcdef0123' },
    response: {
      membership: { tenantId: 't-zz', tenantSlug: tenant, tenantName: 'Fixture Air', role: 'editor' },
      alreadyMember: false,
    },
  },
} satisfies OnboardingRouteFixtures;

const digest = `sha256:${'0123456789abcdef'.repeat(4)}`;

const bundle: z.input<typeof TenantBundle> = {
  format: 'glidepath.tenant-bundle',
  version: 1,
  exportedAt: at,
  exportedBy: 'owner@example.com',
  modelVersion: { id: 'mv-1', semver: '1.0.0' },
  tenant: {
    slug: tenant,
    name: 'Fixture Air',
    currency: 'USD',
    baseYear: 2026,
    targetYear: 2027,
    fiscalCalendar: 'calendar',
    ticker: null,
    clientType: 'airline',
    industry: 'Passenger airline',
  },
  members: [{ email: 'owner@example.com', name: 'Pat Owner', role: 'owner' }],
  scenarios: [
    {
      key: 'C',
      label: 'Plan C',
      shortLabel: 'Plan C',
      kind: 'preset',
      parentKey: null,
      locked: true,
      archived: false,
    },
    {
      key: 'user-1',
      label: 'Custom (from Plan C)',
      shortLabel: 'Custom',
      kind: 'user',
      parentKey: 'C',
      locked: false,
      archived: false,
    },
  ],
  values: [
    {
      scenarioKey: null,
      var: 'g.target_net',
      member: '',
      value: 143,
      confidence: 'H',
      note: null,
    },
    {
      scenarioKey: 'user-1',
      var: 'lev.intensity',
      member: 'L01',
      value: 0.8,
      confidence: null,
      note: 'stretch',
    },
  ],
  overrides: [
    { scenarioKey: 'user-1', node: 'res.risk', member: '', value: 12, reason: 'board view' },
  ],
  dimensionMembers: [
    {
      dim: 'vendor',
      key: 'northwind',
      label: 'Northwind Services',
      attrs: { preferred: true },
      sort: 1,
      active: true,
    },
  ],
  changesets: [
    {
      id: 'cs-9',
      scenarioKey: 'user-1',
      origin: 'ui',
      status: 'applied',
      summary: 'Lever L01 to 80%',
      authorEmail: 'owner@example.com',
      createdAt: at,
    },
  ],
  digest,
};

const zeroCounts = {
  scenarios: 0,
  values: 0,
  overrides: 0,
  dimensionMembers: 0,
  members: 0,
  changesets: 0,
};

export const tenancyRouteFixtures = {
  tenantBundleExport: {
    params: { tenant },
    response: bundle,
  },
  tenantBundleImport: {
    params: { tenant: 'nb' },
    body: { bundle, dryRun: true },
    response: {
      dryRun: true,
      digest,
      added: { ...zeroCounts, scenarios: 2, values: 2, overrides: 1, dimensionMembers: 1 },
      updated: zeroCounts,
      unchanged: zeroCounts,
      changesetId: null,
      warnings: ['owner@example.com is not a member of nb yet: invite them to give access.'],
    },
  },
} satisfies TenancyRouteFixtures;

const unnamedRecipe = {
  baseScenarioId: 'sc-preset-c',
  leverIntensities: { L01: 0.8, L09: 1 },
  inputOverrides: [
    { var: 'g.target_net', value: 150 },
    { var: 'lev.start', member: 'L09', value: 3 },
  ],
  phasingShiftMonths: -1,
};
const recipe = { ...unnamedRecipe, name: 'Cloud first' };

/** The magic-link request (TEN-03 open sign-up puts it in the contract): the same 202 for every address. */
export const authRouteFixtures = {
  authMagicLink: {
    body: { email: 'new.visitor@example.test' },
    response: { status: 'accepted' },
  },
} satisfies AuthRouteFixtures;

const domainRules = [
  { domain: 'example.com', tenant: '*', role: 'editor' },
  { domain: 'northbank.example', tenant: 'nb', role: 'viewer' },
] as const;

export const adminRouteFixtures = {
  adminDomainAccessList: { response: { rules: [...domainRules] } },
  adminDomainAccessPut: {
    body: domainRules[1],
    response: { rules: [...domainRules] },
  },
  adminDomainAccessDelete: {
    query: { domain: 'example.com', tenant: '*' },
    response: { rules: [domainRules[1]] },
  },
} satisfies AdminRouteFixtures;

/** NXT-05: a user gives their name (registration); the administrators' people list. Fictional people only. */
export const peopleRouteFixtures = {
  meProfile: {
    body: { name: 'Pat Owner' },
    response: {
      user: { id: 'u-1', email: 'owner@example.com', name: 'Pat Owner' },
      memberships: [{ tenantId: 't-zz', tenantSlug: tenant, tenantName: 'Fixture Air', role: 'owner' }],
      feedbackUrl: 'https://forms.example.org/r/feedback',
      feedbackTenantLabels: { zz: 'Fixture Air', '*': 'Another company', '-': 'Landing page' },
    },
  },
  adminUsersList: {
    response: {
      users: [
        {
          email: 'owner@example.com',
          name: 'Pat Owner',
          registered: true,
          registeredAt: at,
          lastSeenAt: later,
          createdAt: at,
          companies: 1,
        },
        {
          email: 'new.visitor@example.test',
          name: 'new.visitor@example.test',
          registered: false,
          registeredAt: null,
          lastSeenAt: null,
          createdAt: null,
          companies: 0,
        },
      ],
    },
  },
} satisfies PeopleRouteFixtures;

export const builderRouteFixtures = {
  builderPreview: {
    params: { tenant },
    body: { recipe: unnamedRecipe },
    response: {
      baseScenarioId: 'sc-preset-c',
      results: { 'res.net': 126.5, 'res.one_time': 31, 'res.risk': 14.2 },
      base: { 'res.net': 119.3, 'res.one_time': 28, 'res.risk': 12.9 },
      delta: { 'res.net': 7.2, 'res.one_time': 3, 'res.risk': 1.3 },
      perVp: [
        {
          vp: 'vp_x',
          label: 'VP Infrastructure',
          values: { 'vp.net': 40.1 },
          delta: { 'vp.net': 2.6 },
        },
      ],
      violations: [],
      ms: 38,
    },
  },
  builderSave: {
    params: { tenant },
    body: { recipe, clientRequestId: 'req-1' },
    response: {
      scenario: {
        id: 'sc-user-7',
        key: 'user-7',
        label: 'Cloud first',
        shortLabel: 'Cloud first',
        kind: 'user',
        parentId: 'sc-preset-c',
        modelVersionId: 'mv-1',
        version: 1,
        editsCount: 4,
        locked: false,
        archived: false,
        createdBy: 'u-1',
        createdAt: at,
        ownerId: 'u-1',
        ownerName: 'Pat Owner',
        visibility: 'shared',
      },
      changesetId: 'cs-21',
    },
  },
  builderCompare: {
    params: { tenant },
    query: { ids: 'sc-preset-c,sc-user-7' },
    response: {
      scenarios: [
        { id: 'sc-preset-c', label: 'Plan C', shortLabel: 'Plan C' },
        { id: 'sc-user-7', label: 'Cloud first', shortLabel: 'Cloud first' },
      ],
      rows: [
        {
          node: 'res.net',
          member: '',
          label: 'Net savings',
          unit: '$M',
          group: 'headline',
          values: [119.3, 126.5],
          deltas: [0, 7.2],
        },
        {
          node: 'vp.net',
          member: 'vp_x',
          label: 'VP Infrastructure net',
          unit: '$M',
          group: 'vp',
          values: [37.5, null],
          deltas: [0, null],
        },
      ],
    },
  },
} satisfies BuilderRouteFixtures;

const benchmark = {
  id: 'cloud.vcpu_hour.general.us',
  category: 'compute_cloud',
  name: 'General-purpose vCPU-hour, on demand',
  value: 0.048,
  unit: 'USD/vCPU-hour',
  region: 'US East',
  source: { title: 'Example public price list', url: 'https://example.org/pricing/compute' },
  asOf: '2026-11-30',
  confidence: 'M',
  facets: {},
  method: 'published',
  derivation: null,
  override: null,
  effective: 0.048,
} as const;

export const benchmarkRouteFixtures = {
  benchmarksList: {
    params: { tenant },
    query: { category: 'compute_cloud' },
    response: {
      asOf: '2026-11-30',
      categories: ['compute_cloud', 'labor_fte'],
      benchmarks: [
        benchmark,
        {
          ...benchmark,
          id: 'labor.sw_dev.median.us',
          category: 'labor_fte',
          name: 'Software developer, median annual wage',
          value: 132000,
          unit: 'USD/year',
          region: 'US',
          source: { title: 'Example wage statistics', url: 'https://example.org/wages/sw-dev' },
          confidence: 'H',
          facets: { country: 'US', role: 'app_dev', level: 'mid', component: 'base' },
          override: { value: 125000, by: 'Pat Owner', at },
          effective: 125000,
        },
      ],
    },
  },
  benchmarkOverride: {
    params: { tenant, id: 'cloud.vcpu_hour.general.us' },
    body: { value: 0.041 },
    response: {
      ...benchmark,
      override: { value: 0.041, by: 'Pat Owner', at: later },
      effective: 0.041,
    },
  },
} satisfies BenchmarkRouteFixtures;
