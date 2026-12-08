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
  qualityRoutes,
  QualityRouteId,
  telemetryRoutes,
  TelemetryRouteId,
  interactionRoutes,
  InteractionRouteId,
  capacityRoutes,
  CapacityRouteId,
  tenancyRoutes,
  TenancyRouteId,
} from '../routes';
import type { z } from 'zod';
import type { TenantStatusResponse } from '../onboarding';
import type { CapacityView } from '../capacity';
import type { LeverInteractions } from '../interactions';
import type { SavingsQuality } from '../quality';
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
export type TelemetryRouteFixtures = {
  [Id in TelemetryRouteId]: RouteFixture<(typeof telemetryRoutes)[Id]>;
};
export type BuilderRouteFixtures = {
  [Id in BuilderRouteId]: RouteFixture<(typeof builderRoutes)[Id]>;
};
export type BenchmarkRouteFixtures = {
  [Id in BenchmarkRouteId]: RouteFixture<(typeof benchmarkRoutes)[Id]>;
};
export type InteractionRouteFixtures = {
  [Id in InteractionRouteId]: RouteFixture<(typeof interactionRoutes)[Id]>;
};
export type CapacityRouteFixtures = {
  [Id in CapacityRouteId]: RouteFixture<(typeof capacityRoutes)[Id]>;
};
export type QualityRouteFixtures = {
  [Id in QualityRouteId]: RouteFixture<(typeof qualityRoutes)[Id]>;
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
  tenantDeletionInfo: { params: { tenant: 'nb' }, response: { name: 'NB', createdByEmail: 'owner@example.com', deletable: true } },
  tenantDelete: { params: { tenant: 'nb' }, body: { confirm: 'nb' }, response: { deleted: true } },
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

/** UAT usage telemetry: one view report, and the administrators' report. Fictional people only. */
export const telemetryRouteFixtures = {
  telemetryView: {
    body: {
      viewId: '6f1c2a4e-3b5d-4c7e-8f90-a1b2c3d4e5f6',
      sessionId: 'tab-4f9a1c2e7b',
      route: 'levers',
      tenant,
      startedAt: at,
      seconds: 42,
    },
    response: { recorded: true },
  },
  adminTelemetry: {
    query: { days: 14 },
    response: {
      days: 14,
      generatedAt: later,
      nowWindowSeconds: 120,
      users: [{ email: 'owner@example.com', name: 'Pat Owner', lastSeenAt: later, sessions: 1, views: 2, totalSeconds: 162 }],
      pages: [
        { route: 'cockpit', views: 1, users: 1, totalSeconds: 120, avgSeconds: 120 },
        { route: 'levers', views: 1, users: 1, totalSeconds: 42, avgSeconds: 42 },
      ],
      paths: [
        {
          email: 'owner@example.com',
          name: 'Pat Owner',
          sessionId: 'tab-4f9a1c2e7b',
          startedAt: at,
          steps: [
            { route: 'cockpit', tenant, at, seconds: 120 },
            { route: 'levers', tenant, at: later, seconds: 42 },
          ],
        },
      ],
      now: [{ email: 'owner@example.com', name: 'Pat Owner', route: 'levers', tenant, since: later, seconds: 42 }],
    },
  },
} satisfies TelemetryRouteFixtures;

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
  category: 'compute',
  name: 'General-purpose vCPU-hour, on demand',
  value: 0.048,
  unit: 'USD/vCPU-hour',
  region: 'US East',
  source: { title: 'Example public price list', url: 'https://example.org/pricing/compute' },
  asOf: '2026-11-30',
  confidence: 'M',
  override: null,
  effective: 0.048,
} as const;

export const benchmarkRouteFixtures = {
  benchmarksList: {
    params: { tenant },
    query: { category: 'compute' },
    response: {
      asOf: '2026-11-30',
      categories: ['compute', 'labor'],
      benchmarks: [
        benchmark,
        {
          ...benchmark,
          id: 'labor.sw_dev.median.us',
          category: 'labor',
          name: 'Software developer, median annual wage',
          value: 132000,
          unit: 'USD/year',
          region: 'US',
          source: { title: 'Example wage statistics', url: 'https://example.org/wages/sw-dev' },
          confidence: 'H',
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

const shares = { hard: 1, recurring: 1, capex: 0.2, avoid: 0 } as const;
const marks = { hard: false, recurring: false, capex: false, avoid: false } as const;

/**
 * SQW-01 fixtures. Two fictional levers; the numbers reconcile: gross 30 = soft 6 + avoidance 4 + one-time 2.4 +
 * hard recurring 17.6 (lever A: gross 20, hard 0.7, recurring 0.8286; lever B: gross 10, avoid 0.4).
 */
const qualityView: z.input<typeof SavingsQuality> = {
  scenarioId: 'sc-preset-c',
  steps: [
    { key: 'gross', cell: 'res.tot_iy[]', value: 30, from: 0, to: 30 },
    { key: 'soft', cell: null, value: -6, from: 30, to: 24 },
    { key: 'avoidance', cell: null, value: -4, from: 24, to: 20 },
    { key: 'oneTime', cell: null, value: -2.4, from: 20, to: 17.6 },
    { key: 'hardRecurring', cell: null, value: 17.6, from: 0, to: 17.6 },
  ],
  split: { opex: 14.08, capex: 3.52 },
  headline: { identified: 30, hardRecurring: 17.6, share: 17.6 / 30 },
  target: { target: 10, bar: 14, costToAchieve: 2, reported: 28, countable: 18, gap: 4, reportedGap: 14 },
  levers: [
    {
      lever: 'lv_a',
      label: 'Renegotiate vendor rates',
      gross: 20,
      soft: 6,
      avoidance: 0,
      oneTime: 2.4,
      hardRecurring: 11.6,
      hardRecurringCapex: 2.32,
      defaults: { ...shares, hard: 0.7, recurring: 0.8286 },
      effective: { ...shares, hard: 0.7, recurring: 0.8286 },
      overridden: marks,
    },
    {
      lever: 'lv_b',
      label: 'Contain cost growth',
      gross: 10,
      soft: 0,
      avoidance: 4,
      oneTime: 0,
      hardRecurring: 6,
      hardRecurringCapex: 1.2,
      defaults: { ...shares, avoid: 0.4 },
      effective: { ...shares, avoid: 0.4 },
      overridden: marks,
    },
  ],
};

export const qualityRouteFixtures = {
  qualityRead: {
    params: { tenant },
    query: { scenario: 'sc-preset-c' },
    response: qualityView,
  },
  qualityOverride: {
    params: { tenant, lever: 'lv_b' },
    body: { scenarioId: 'sc-preset-c', avoid: 0.4, hard: null },
    response: {
      ...qualityView,
      levers: [
        qualityView.levers[0]!,
        { ...qualityView.levers[1]!, defaults: { ...shares, avoid: 0 }, overridden: { ...marks, avoid: true } },
      ],
    },
  },
} satisfies QualityRouteFixtures;

/**
 * LIX-01 fixtures. Three fictional levers; lv_a and lv_b both save on pool pl_x (a 20 / b 10, min 10, default 0.1,
 * the engine already removes 1.5 for the pair), lv_c saves on another pool. net 28, adjustment 1 → adjusted 27.
 */
const interactionsView: z.input<typeof LeverInteractions> = {
  scenarioId: 'sc-preset-c',
  net: 28,
  adjustment: 1,
  adjustedNet: 27,
  levers: [
    { lever: 'lv_a', label: 'Renegotiate vendor rates' },
    { lever: 'lv_b', label: 'Contain cost growth' },
    { lever: 'lv_c', label: 'Retire legacy hosting' },
  ],
  pairs: [{ a: 'lv_a', b: 'lv_b', pools: ['pl_x'], base: 10, engine: 1.5, defaultFactor: 0.1, factor: 0.1, overridden: false, adjustment: 1 }],
  top: [{ a: 'lv_a', b: 'lv_b', adjustment: 1 }],
};

export const interactionRouteFixtures = {
  interactionsRead: {
    params: { tenant },
    query: { scenario: 'sc-preset-c' },
    response: interactionsView,
  },
  interactionsOverride: {
    params: { tenant, a: 'lv_a', b: 'lv_b' },
    body: { scenarioId: 'sc-preset-c', factor: 0.5 },
    response: {
      ...interactionsView,
      adjustment: 5,
      adjustedNet: 23,
      pairs: [{ ...interactionsView.pairs[0]!, factor: 0.5, overridden: true, adjustment: 5 }],
      top: [{ a: 'lv_a', b: 'lv_b', adjustment: 5 }],
    },
  },
} satisfies InteractionRouteFixtures;

/**
 * CAP-01 fixtures. Two fictional levers and one role with 4 FTE a month; lv_a needs 6 FTE-months over 3 months from its
 * start (month 1) = 2 a month, lv_b the same from month 4 (its start), so the load is 2 in months 1-6 and nothing is over.
 */
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const flat = (x: number) => new Array<number>(12).fill(x);
const capacityView: z.input<typeof CapacityView> = {
  scenarioId: 'sc-preset-c',
  months,
  roles: [{ id: 'architects', label: 'Enterprise architects', available: flat(4), source: 'default' }],
  levers: [
    { lever: 'lv_a', label: 'Renegotiate vendor rates', family: 'Labour (SI)', start: 1, on: true, profile: [{ role: 'architects', total: 6, months: 3, lag: 0, source: 'default' }] },
    { lever: 'lv_b', label: 'Retire legacy hosting', family: 'Technology', start: 4, on: true, profile: [{ role: 'architects', total: 6, months: 3, lag: 0, source: 'default' }] },
  ],
  load: [
    {
      role: 'architects',
      load: [2, 2, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0],
      scale: 4,
      byLever: [
        { lever: 'lv_a', load: [2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        { lever: 'lv_b', load: [0, 0, 0, 2, 2, 2, 0, 0, 0, 0, 0, 0] },
      ],
      other: flat(0),
    },
  ],
  over: [],
  spill: [],
};

export const capacityRouteFixtures = {
  capacityRead: {
    params: { tenant },
    query: { scenarioId: 'sc-preset-c' },
    response: capacityView,
  },
  capacityRoleSet: {
    params: { tenant, role: 'architects' },
    query: { scenarioId: 'sc-preset-c' },
    body: { fte: flat(1) },
    response: {
      ...capacityView,
      roles: [{ id: 'architects', label: 'Enterprise architects', available: flat(1), source: 'tenant' }],
      over: [1, 2, 3, 4, 5, 6].map((month) => ({ role: 'architects', month, load: 2, available: 1 })),
    },
  },
  capacityRoleDelete: {
    params: { tenant, role: 'architects' },
    query: { scenarioId: 'sc-preset-c' },
    response: { ...capacityView, roles: [], load: [], over: [] },
  },
  capacityDemandSet: {
    params: { tenant, lever: 'lv_a' },
    query: { scenarioId: 'sc-preset-c' },
    body: { role: 'architects', total: 12 },
    response: {
      ...capacityView,
      levers: [
        { ...capacityView.levers[0]!, profile: [{ role: 'architects', total: 12, months: 3, lag: 0, source: 'tenant' }] },
        capacityView.levers[1]!,
      ],
    },
  },
} satisfies CapacityRouteFixtures;
