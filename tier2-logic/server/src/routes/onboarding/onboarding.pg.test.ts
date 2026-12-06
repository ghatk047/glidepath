import {
  GenerateEstimate,
  IndustryDetectResponse,
  InviteAcceptResult,
  InvitesResponse,
  OnboardingResult,
  Problem,
  TenantStatusResponse,
  TenantsResponse,
  problemTypes,
} from '@glidepath/api-contract';
import { PostgresObjectStore, createInvite, setTenantLifecycle, withTenant } from '@glidepath/data-access';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import { captureLogger } from '../../app/testing/fixtures';
import { memoryMailer } from '../../auth/mailer';
import { EDITOR, NOBODY, OWNER, PUBLIC_BASE_URL, TENANT_A, VIEWER, startAuthHarness } from '../../auth/testing/harness';
import type { AuthHarness, Browser } from '../../auth/testing/harness';
import type { TenantJobs } from '../../compose/tenant-jobs';
import { createBrewEstimator, createIndustryDetector, loadKeywordTable } from './index';
import type { OnboardingDeps } from './index';

/** A fake of the worker's queue: records every `tenant.generate` start, and can refuse it. */
interface Started {
  who: { tenantId: string; userId: string };
  input: Parameters<TenantJobs['startGenerate']>[1];
}
const jobs = {
  started: [] as Started[],
  mode: 'ok' as 'ok' | 'null' | 'throw',
  startGenerate(who: Started['who'], input?: Started['input']): Promise<string | null> {
    jobs.started.push({ who, input });
    if (jobs.mode === 'throw') return Promise.reject(new Error('the queue is down'));
    return Promise.resolve(jobs.mode === 'null' ? null : `boss-${jobs.started.length}`);
  },
};

const mailer = memoryMailer();
const detector = createIndustryDetector({ keywords: () => loadKeywordTable(), model: null });
// NXT-06: no GENERATE_ETA_MIN, so the brewing ETA is the estimate's midpoint (claude-cli defaults, no actuals yet)
const estimator = createBrewEstimator({ env: {}, actuals: () => Promise.resolve(null) });
const deps: OnboardingDeps = { jobs, mailer, detector, publicOrigin: PUBLIC_BASE_URL, inviteTtlDays: 7, generateStaleMin: 45, estimator };

let h: AuthHarness;
let app: AuthHarness['app'];
const who = new Map<string, Browser>();
const ANN = { email: 'ann@example.test' };
const BEN = { email: 'ben@example.test' };

beforeAll(async () => {
  h = await startAuthHarness({ app: { onboarding: deps } });
  app = h.app;
  for (const u of [OWNER, EDITOR, VIEWER, NOBODY]) who.set(u.email, await h.login(u.email));
}, 120_000);

afterAll(async () => {
  await h?.close();
});

beforeEach(() => {
  jobs.started.length = 0;
  jobs.mode = 'ok';
  mailer.outbox.length = 0;
});

const browser = (email: string): Browser => {
  const b = who.get(email);
  if (!b) throw new Error(`${email} is not signed in`);
  return b;
};
const get = (path: string, email: string) => app.request(path, { headers: { cookie: browser(email).cookie } });
const post = (path: string, email: string, body: unknown, a: { request(p: string, i: RequestInit): Response | Promise<Response> } = app) =>
  a.request(path, { method: 'POST', headers: h.headers(browser(email), { 'content-type': 'application/json' }), body: JSON.stringify(body) });

const wizard = (over: Record<string, unknown> = {}) => ({
  clientType: 'airline',
  companyName: 'Acme Air Lines',
  industry: 'Passenger airline',
  answers: { employees: 12_000, cloudShare: 0.4, regions: ['EMEA'], sourcingModel: 'hybrid' },
  invites: [] as string[],
  ...over,
});

const create = async (email: string, body: unknown, a?: { request(p: string, i: RequestInit): Response | Promise<Response> }) => {
  const res = await post('/api/onboarding', email, body, a);
  return { res, json: (await res.json()) as unknown };
};
const created = async (email: string, over: Record<string, unknown> = {}) => {
  const { res, json } = await create(email, wizard(over));
  expect(res.status, JSON.stringify(json)).toBe(201);
  return OnboardingResult.parse(json);
};
const problem = async (res: Response) => Problem.parse(await res.json());
const tokenIn = (text: string): string => {
  const m = /\/invite\?token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error(`no invite link in:\n${text}`);
  return m[1] as string;
};

describe('POST /api/onboarding: a signed-in user creates a tenant that starts brewing and enqueues tenant.generate', () => {
  it('creates the tenant brewing with the user as owner, invites by mail, and starts the job', async () => {
    const r = await created(NOBODY.email, { invites: [ANN.email, 'Ann@Example.test', BEN.email, NOBODY.email] });
    expect(r.tenant).toMatchObject({ slug: 'acme-air-lines', name: 'Acme Air Lines', role: 'owner', lifecycle: 'brewing', clientType: 'airline', industry: 'Passenger airline', status: 'setup' });
    expect(r.status).toMatchObject({ tenant: 'acme-air-lines', status: 'brewing', error: null });
    expect(r.status.steps.length).toBeGreaterThan(3);
    expect(r.status.steps.every((s) => s.state === 'pending')).toBe(true);
    expect(r.status.jobId).not.toBeNull();
    // one invite per distinct address; the creator's own address and the repeated one are not invited
    expect(r.invites.map((i) => i.email).sort()).toEqual([ANN.email, BEN.email]);
    expect(r.invites.every((i) => i.state === 'pending' && i.role === 'editor' && i.invitedBy === NOBODY.id)).toBe(true);
    const ttl = new Date(r.invites[0]!.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(6.9 * 86_400_000);
    expect(ttl).toBeLessThanOrEqual(7 * 86_400_000);

    // mails through the Mailer, one each, with the link on PUBLIC_BASE_URL
    expect(mailer.outbox.map((m) => [m.template, m.to]).sort()).toEqual([['invite', ANN.email], ['invite', BEN.email]]);
    for (const m of mailer.outbox) expect(m.text).toContain(`${PUBLIC_BASE_URL}/invite?token=`);

    // the job: tenant.generate for this tenant as its custodian, with the request and the job id the status shows
    expect(jobs.started).toHaveLength(1);
    expect(jobs.started[0]).toMatchObject({
      who: { tenantId: r.tenant.id, userId: NOBODY.id },
      input: { jobId: r.status.jobId, request: { companyName: 'Acme Air Lines', clientType: 'airline', industry: 'Passenger airline', answers: { employees: 12_000, cloudShare: 0.4 } } },
    });
    // the request is also kept where the worker re-reads it, so a retry drafts for the same answers
    const kept = await new PostgresObjectStore(h.db.db, r.tenant.id, NOBODY.id).get('ai', 'tenant-generate/request.json');
    expect(JSON.parse(new TextDecoder().decode(kept!.bytes))).toMatchObject({ companyName: 'Acme Air Lines', answers: { employees: 12_000 } });

    // the creator is the owner: the tenant list shows it with its lifecycle, and the status route answers
    const list = TenantsResponse.parse(await (await get('/api/tenants', NOBODY.email)).json());
    expect(list.tenants.find((t) => t.slug === 'acme-air-lines')).toMatchObject({ role: 'owner', lifecycle: 'brewing', clientType: 'airline', industry: 'Passenger airline' });
    const status = await get('/api/t/acme-air-lines/status', NOBODY.email);
    expect(status.status).toBe(200);
    expect(TenantStatusResponse.parse(await status.json()).status).toBe('brewing');

    // the invited addresses are users now, so they can sign in to accept
    const rows = await h.test.withClient((c) => c.query(`select email::text from app_user where email in ($1, $2)`, [ANN.email, BEN.email]));
    expect(rows.rows).toHaveLength(2);
  });

  it('makes a derived slug unique and refuses a wanted slug that is taken', async () => {
    const second = await created(NOBODY.email);
    expect(second.tenant.slug).toBe('acme-air-lines-2');
    const third = await created(NOBODY.email, { companyName: 'Acme  Air Lines!!' });
    expect(third.tenant.slug).toBe('acme-air-lines-3');
    const wanted = await created(NOBODY.email, { slug: 'acme-ops', companyName: 'Anything' });
    expect(wanted.tenant.slug).toBe('acme-ops');
    for (const slug of ['acme-ops', TENANT_A.slug]) {
      const { res } = await create(NOBODY.email, wizard({ slug }));
      expect(res.status).toBe(409);
    }
    expect((await create(NOBODY.email, wizard({ slug: 'No Good!' }))).res.status).toBe(400);
  });

  it('answers 401 without a session, 403 without the CSRF token, 422 for a bad body', async () => {
    const anon = await app.request('/api/onboarding', { method: 'POST', headers: { origin: h.origin, 'content-type': 'application/json' }, body: JSON.stringify(wizard()) });
    expect(anon.status).toBe(401);
    const noCsrf = await app.request('/api/onboarding', {
      method: 'POST',
      headers: { origin: h.origin, cookie: browser(NOBODY.email).cookie, 'content-type': 'application/json' },
      body: JSON.stringify(wizard()),
    });
    expect(noCsrf.status).toBe(403);
    const bad = await create(NOBODY.email, wizard({ clientType: 'spaceship', invites: ['not an address'] }));
    expect(bad.res.status).toBe(422);
    expect(jobs.started).toHaveLength(0);
  });

  it('is a failed tenant, retryable at once, when the queue does not take the job', async () => {
    for (const mode of ['throw', 'null'] as const) {
      jobs.mode = mode;
      const r = await created(NOBODY.email, { companyName: `Queue ${mode}` });
      expect(r.tenant.lifecycle).toBe('failed');
      expect(r.status).toMatchObject({ status: 'failed', error: { step: null } });
    }
  });

  it('refuses invites without a mailer (503) and creates nothing', async () => {
    const before = TenantsResponse.parse(await (await get('/api/tenants', NOBODY.email)).json()).tenants.length;
    const noMail = createApp({ logger: captureLogger().logger, db: h.db, auth: h.auth, onboarding: { ...deps, mailer: null } });
    const { res } = await create(NOBODY.email, wizard({ companyName: 'No Mail Co', invites: [ANN.email] }), noMail);
    expect(res.status).toBe(503);
    expect(TenantsResponse.parse(await (await get('/api/tenants', NOBODY.email)).json()).tenants).toHaveLength(before);
    // without invites the mailer is not needed
    const { res: ok } = await create(NOBODY.email, wizard({ companyName: 'No Mail Co' }), noMail);
    expect(ok.status).toBe(201);
  });
});

describe('UAT-03 POST /api/onboarding: deeper answers and spreadsheet uploads reach the brew', () => {
  const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
  const csv = 'Application,Owner,Annual cost\nPayroll,HR,120\nCRM,Sales,340\n';

  it('keeps each file in the tenant imports bucket and names it, with the deeper answers, in the request', async () => {
    const answers = {
      employees: 40_000,
      revenueBand: '$10B–$50B',
      hqCountry: 'United Kingdom',
      countries: 60,
      sites: 120,
      businessUnits: ['Upstream', 'Downstream', 'Trading'],
      platforms: ['SAP S/4HANA'],
      cloudProviders: ['Azure', 'AWS'],
      outsourcingPartners: ['Partner A'],
      itEmployees: 2500,
      itContractors: 1800,
      initiatives: 'Cloud migration under way; cost pressure from low oil prices.',
      savingsAmbition: 0.15,
      horizonYears: 3,
    };
    const r = await created(NOBODY.email, {
      companyName: 'Upload Energy',
      clientType: 'oil_gas',
      industry: 'Integrated energy',
      answers,
      uploads: [{ name: 'apps.csv', kind: 'application_inventory', contentBase64: b64(csv) }],
    });
    const request = jobs.started[0]!.input!.request!;
    expect(request.answers).toEqual(answers);
    // the request names the stored file; the brew reads and summarises it (no workbook is parsed on the request path)
    expect(request.uploads).toEqual([{ name: 'apps.csv', kind: 'application_inventory', format: 'csv', bytes: csv.length, key: 'onboarding/1-apps.csv' }]);
    const store = new PostgresObjectStore(h.db.db, r.tenant.id, NOBODY.id);
    const file = await store.get('imports', 'onboarding/1-apps.csv');
    expect(new TextDecoder().decode(file!.bytes)).toBe(csv);
    expect(file!.meta.contentType).toBe('text/csv');
    // the kept request names the files too, so a retry drafts with them
    const kept = JSON.parse(new TextDecoder().decode((await store.get('ai', 'tenant-generate/request.json'))!.bytes)) as { uploads: unknown[] };
    expect(kept.uploads).toEqual(request.uploads);
    // another tenant never sees the file
    expect(await new PostgresObjectStore(h.db.db, TENANT_A.id, OWNER.id).list('imports', 'onboarding/')).toEqual([]);
  });

  it('refuses a wrong type (415), a file over IMPORT_MAX_BYTES (413), an unreadable workbook (422) and too many files (422), creating nothing', async () => {
    const small = createApp({ logger: captureLogger().logger, db: h.db, auth: h.auth, onboarding: { ...deps, uploads: { maxBytes: 16 } } });
    const before = TenantsResponse.parse(await (await get('/api/tenants', NOBODY.email)).json()).tenants.length;
    const cases: [unknown, number, RegExp, typeof app?][] = [
      [[{ name: 'notes.pdf', kind: 'other', contentBase64: b64('%PDF-1.7') }], 415, /only .xlsx and .csv/],
      [[{ name: 'apps.csv', kind: 'application_inventory', contentBase64: b64(csv) }], 413, /larger than the 16 byte limit/, small],
      [[{ name: 'hw.xlsx', kind: 'hardware', contentBase64: b64('not a workbook') }], 422, /hw.xlsx: The file is not a valid .xlsx/],
      [Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.csv`, kind: 'other', contentBase64: b64(csv) })), 422, /./],
    ];
    for (const [uploads, status, detail, a] of cases) {
      const { res, json } = await create(NOBODY.email, wizard({ companyName: 'Refused Uploads', uploads }), a);
      expect(res.status, JSON.stringify(json)).toBe(status);
      expect(JSON.stringify(json)).toMatch(detail);
    }
    // a body declared larger than five files at the cap is refused before it is read
    const huge = await small.request('/api/onboarding', {
      method: 'POST',
      headers: h.headers(browser(NOBODY.email), { 'content-type': 'application/json', 'content-length': String(10 * 1024 * 1024) }),
      body: JSON.stringify(wizard({ companyName: 'Huge Body' })),
    });
    expect(huge.status).toBe(413);
    expect(TenantsResponse.parse(await (await get('/api/tenants', NOBODY.email)).json()).tenants).toHaveLength(before);
    expect(jobs.started).toHaveLength(0);
  });
});

describe('POST /api/onboarding/detect: industry and confidence from the company name', () => {
  const detect = (email: string, body: unknown) => post('/api/onboarding/detect', email, body);

  it('answers from the seed keyword table without an LLM, and `none` when nothing matches', async () => {
    const hit = await detect(OWNER.email, { companyName: 'Delta Air Lines' });
    expect(hit.status).toBe(200);
    expect(IndustryDetectResponse.parse(await hit.json())).toMatchObject({ companyName: 'Delta Air Lines', clientType: 'airline', industry: 'Passenger airline', source: 'keywords', suggested: {} });
    const bank = IndustryDetectResponse.parse(await (await detect(OWNER.email, { companyName: 'First National Bank' })).json());
    expect(bank).toMatchObject({ clientType: 'bank', source: 'keywords' });
    expect(bank.confidence).toBeGreaterThan(0);
    const none = IndustryDetectResponse.parse(await (await detect(OWNER.email, { companyName: 'Zzyzx Holdings' })).json());
    expect(none).toMatchObject({ clientType: 'other', source: 'none', confidence: 0 });
    // the client type the user chose stays
    const typed = IndustryDetectResponse.parse(await (await detect(OWNER.email, { companyName: 'Zzyzx Holdings', clientType: 'insurer' })).json());
    expect(typed).toMatchObject({ clientType: 'insurer', industry: 'Insurance', source: 'none', confidence: 0 });
  });

  it('needs a session', async () => {
    const res = await app.request('/api/onboarding/detect', { method: 'POST', headers: { origin: h.origin, 'content-type': 'application/json' }, body: JSON.stringify({ companyName: 'X' }) });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/onboarding/estimate (NXT-06): the brew estimate before Create', () => {
  it('answers the contract shape from tier 2 (claude-cli defaults: covered by the plan); the new brew ETA is its midpoint', async () => {
    const res = await get('/api/onboarding/estimate', OWNER.email);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const e = GenerateEstimate.parse(await res.json());
    expect(e).toMatchObject({ provider: 'claude-cli', coveredByPlan: true, basis: 'defaults' });
    expect(e.minutes.low).toBeLessThan(e.minutes.high);
    expect(e.tokens.high).toBeGreaterThan(0);

    const made = await created(NOBODY.email, { companyName: 'Estimate Air' });
    const start = Date.parse(made.status.startedAt!);
    expect(Date.parse(made.status.estimatedReadyAt!) - start).toBe(((e.minutes.low + e.minutes.high) / 2) * 60_000);
  });

  it('needs a session (open sign-up is off here)', async () => {
    const res = await app.request('/api/onboarding/estimate', { headers: { origin: h.origin } });
    expect(res.status).toBe(401);
  });
});

describe('brewing guard: every tenant route but status, retry and invites answers 409 while the tenant brews or failed', () => {
  let slug: string;
  let tenantId: string;

  beforeAll(async () => {
    const r = await created(NOBODY.email, { companyName: 'Guarded Co' });
    slug = r.tenant.slug;
    tenantId = r.tenant.id;
  });

  const setLifecycle = (update: Parameters<typeof setTenantLifecycle>[1]) =>
    withTenant(h.db.db, tenantId as never, NOBODY.id as never, (tx) => setTenantLifecycle(tx, update));

  it('409 tenantBrewing on reads and writes; status and invites stay open', async () => {
    for (const path of ['/members', '/bundle', '/scenarios']) {
      const res = await get(`/api/t/${slug}${path}`, NOBODY.email);
      expect(res.status, path).toBe(409);
      expect((await problem(res)).type).toBe(problemTypes.tenantBrewing);
    }
    const write = await post(`/api/t/${slug}/changesets`, NOBODY.email, { scenarioId: 'x', baseVersion: 1, changes: [] });
    expect(write.status).toBe(409);
    expect((await problem(write)).type).toBe(problemTypes.tenantBrewing);
    expect((await get(`/api/t/${slug}/status`, NOBODY.email)).status).toBe(200);
    expect((await get(`/api/t/${slug}/invites`, NOBODY.email)).status).toBe(200);
  });

  it('is the same for a failed tenant, and lifts when it is ready', async () => {
    await setLifecycle({ status: 'failed', error: { step: 'baseline', message: 'The model refused.' } });
    expect((await get(`/api/t/${slug}/members`, NOBODY.email)).status).toBe(409);
    const s = TenantStatusResponse.parse(await (await get(`/api/t/${slug}/status`, NOBODY.email)).json());
    expect(s).toMatchObject({ status: 'failed', error: { step: 'baseline', message: 'The model refused.' } });
    await setLifecycle({ status: 'ready' });
    expect((await get(`/api/t/${slug}/members`, NOBODY.email)).status).toBe(200);
    const list = TenantsResponse.parse(await (await get('/api/tenants', NOBODY.email)).json());
    expect(list.tenants.find((t) => t.slug === slug)).not.toHaveProperty('lifecycle');
  });

  it('leaves a ready tenant alone', async () => {
    expect((await get('/api/t/ta/members', OWNER.email)).status).toBe(200);
  });
});

describe('POST /api/t/:tenant/status/retry: owners, when it failed or stalled', () => {
  let slug: string;
  let tenantId: string;
  const setLifecycle = (update: Parameters<typeof setTenantLifecycle>[1]) =>
    withTenant(h.db.db, tenantId as never, NOBODY.id as never, (tx) => setTenantLifecycle(tx, update));
  const retry = (email: string) => post(`/api/t/${slug}/status/retry`, email, {});

  beforeAll(async () => {
    const r = await created(NOBODY.email, { companyName: 'Retry Co', invites: [VIEWER.email] });
    slug = r.tenant.slug;
    tenantId = r.tenant.id;
    // the viewer joins as a viewer through the invite
    const token = tokenIn(mailer.outbox.at(-1)!.text);
    expect((await post('/api/invites/accept', VIEWER.email, { token })).status).toBe(200);
  });

  it('is refused while the brew is fresh, and when the tenant is ready', async () => {
    const fresh = await retry(NOBODY.email);
    expect(fresh.status).toBe(409);
    expect((await problem(fresh)).detail).toMatch(/45 minutes/);
    await setLifecycle({ status: 'ready' });
    expect((await retry(NOBODY.email)).status).toBe(409);
    expect(jobs.started).toHaveLength(0);
  });

  it('restarts a failed brew: brewing again, steps pending, a new job, the error cleared', async () => {
    await setLifecycle({ status: 'failed', error: { step: 'vendors', message: 'Timed out.' } });
    jobs.started.length = 0;
    const res = await retry(NOBODY.email);
    expect(res.status).toBe(200);
    const s = TenantStatusResponse.parse(await res.json());
    expect(s).toMatchObject({ status: 'brewing', error: null });
    expect(s.steps.every((x) => x.state === 'pending')).toBe(true);
    expect(jobs.started).toHaveLength(1);
    expect(jobs.started[0]).toMatchObject({ who: { tenantId, userId: NOBODY.id }, input: { jobId: s.jobId } });
  });

  it('restarts a brewing tenant that made no progress for longer than GENERATE_STALE_MIN', async () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
    await setLifecycle({ status: 'brewing', at: minutesAgo(44) });
    expect((await retry(NOBODY.email)).status).toBe(409);
    await setLifecycle({ at: minutesAgo(46) });
    jobs.started.length = 0;
    const res = await retry(NOBODY.email);
    expect(res.status).toBe(200);
    expect(TenantStatusResponse.parse(await res.json()).status).toBe('brewing');
    expect(jobs.started).toHaveLength(1);
  });

  it('keeps the tenant as it was when the queue refuses the retry', async () => {
    await setLifecycle({ status: 'failed', error: { step: null, message: 'First try failed.' } });
    jobs.mode = 'throw';
    expect((await retry(NOBODY.email)).status).toBeGreaterThanOrEqual(500);
    jobs.mode = 'null';
    expect((await retry(NOBODY.email)).status).toBe(503);
    const s = TenantStatusResponse.parse(await (await get(`/api/t/${slug}/status`, NOBODY.email)).json());
    expect(s).toMatchObject({ status: 'failed', error: { message: 'First try failed.' } });
  });

  it('is for owners: a viewer member gets 403, a stranger 404', async () => {
    expect((await retry(VIEWER.email)).status).toBe(403);
    expect((await retry(EDITOR.email)).status).toBe(404);
    expect((await retry(OWNER.email)).status).toBe(404);
  });
});

describe('invites: owners invite, members list, the invited user accepts once with the invited address', () => {
  let slug: string;
  let tenantId: string;

  beforeAll(async () => {
    const r = await created(NOBODY.email, { companyName: 'Invite Co' });
    slug = r.tenant.slug;
    tenantId = r.tenant.id;
  });

  it('POST /invites sends one mail per address and lists them; GET lists for any member', async () => {
    mailer.outbox.length = 0;
    const res = await post(`/api/t/${slug}/invites`, NOBODY.email, { emails: [ANN.email, BEN.email, 'ANN@example.test'], role: 'viewer' });
    expect(res.status).toBe(201);
    const list = InvitesResponse.parse(await res.json());
    expect(list.invites.map((i) => i.email).sort()).toEqual([ANN.email, BEN.email]);
    expect(list.invites.every((i) => i.role === 'viewer' && i.state === 'pending')).toBe(true);
    expect(mailer.outbox.map((m) => [m.template, m.to]).sort()).toEqual([['invite', ANN.email], ['invite', BEN.email]]);

    const again = await get(`/api/t/${slug}/invites`, NOBODY.email);
    expect(InvitesResponse.parse(await again.json()).invites).toHaveLength(2);
  });

  it('only owners invite: an editor or viewer member gets 403, a non-member 404', async () => {
    // make the editor and viewer members through the owner's own invites
    mailer.outbox.length = 0;
    await post(`/api/t/${slug}/invites`, NOBODY.email, { emails: [EDITOR.email], role: 'editor' });
    expect((await post('/api/invites/accept', EDITOR.email, { token: tokenIn(mailer.outbox[0]!.text) })).status).toBe(200);
    mailer.outbox.length = 0;
    await post(`/api/t/${slug}/invites`, NOBODY.email, { emails: [VIEWER.email], role: 'viewer' });
    expect((await post('/api/invites/accept', VIEWER.email, { token: tokenIn(mailer.outbox[0]!.text) })).status).toBe(200);

    for (const email of [EDITOR.email, VIEWER.email]) {
      expect((await post(`/api/t/${slug}/invites`, email, { emails: ['x@example.test'] })).status).toBe(403);
      expect((await get(`/api/t/${slug}/invites`, email)).status).toBe(200);
    }
    expect((await post(`/api/t/${slug}/invites`, OWNER.email, { emails: ['x@example.test'] })).status).toBe(404);
    expect((await get(`/api/t/${slug}/invites`, OWNER.email)).status).toBe(404);
  });

  it('accept joins the tenant once with the invite role; a second use is refused', async () => {
    mailer.outbox.length = 0;
    await post(`/api/t/${slug}/invites`, NOBODY.email, { emails: [ANN.email] });
    const token = tokenIn(mailer.outbox[0]!.text);
    const ann = await h.login(ANN.email);
    who.set(ANN.email, ann);

    const res = await post('/api/invites/accept', ANN.email, { token });
    expect(res.status).toBe(200);
    const accepted = InviteAcceptResult.parse(await res.json());
    expect(accepted).toMatchObject({ alreadyMember: false, membership: { tenantId, tenantSlug: slug, tenantName: 'Invite Co', role: 'editor' } });
    // she is a member now (the tenant is still brewing: status answers, the rest is 409)
    expect((await get(`/api/t/${slug}/status`, ANN.email)).status).toBe(200);
    expect((await get(`/api/t/${slug}/members`, ANN.email)).status).toBe(409);
    const used = await post('/api/invites/accept', ANN.email, { token });
    expect(used.status).toBe(409);
    const inv = InvitesResponse.parse(await (await get(`/api/t/${slug}/invites`, NOBODY.email)).json());
    expect(inv.invites.filter((i) => i.email === ANN.email && i.state === 'accepted')).toHaveLength(1);
  });

  it('refuses another address (403), an unknown token (404), a short token (422), an expired invite (410) and no session (401)', async () => {
    mailer.outbox.length = 0;
    await post(`/api/t/${slug}/invites`, NOBODY.email, { emails: [BEN.email] });
    const token = tokenIn(mailer.outbox[0]!.text);
    const wrong = await post('/api/invites/accept', OWNER.email, { token });
    expect(wrong.status).toBe(403);
    expect((await problem(wrong)).type).toBe(problemTypes.forbidden);
    // the invite was not used up by the wrong user: ben can still accept it
    const ben = await h.login(BEN.email);
    who.set(BEN.email, ben);
    expect((await post('/api/invites/accept', BEN.email, { token })).status).toBe(200);

    expect((await post('/api/invites/accept', OWNER.email, { token: 'x'.repeat(43) })).status).toBe(404);
    expect((await post('/api/invites/accept', OWNER.email, { token: 'short' })).status).toBe(422);
    const anon = await app.request('/api/invites/accept', { method: 'POST', headers: { origin: h.origin, 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
    expect(anon.status).toBe(401);

    const short = await withTenant(h.db.db, tenantId as never, NOBODY.id as never, (tx) =>
      createInvite(tx, { email: OWNER.email, role: 'viewer', expiresAt: new Date(Date.now() + 700) }),
    );
    await new Promise((r) => setTimeout(r, 900));
    expect((await post('/api/invites/accept', OWNER.email, { token: short.token })).status).toBe(410);
  });
});

describe('two tenants never see each other: status, retry and invites are per tenant', () => {
  it("a member of tenant A cannot read or write tenant B's status or invites, nor B's of A's", async () => {
    const mine = await created(NOBODY.email, { companyName: 'Leak Mine' });
    for (const [method, path] of [
      ['GET', `/api/t/${mine.tenant.slug}/status`],
      ['GET', `/api/t/${mine.tenant.slug}/invites`],
      ['POST', `/api/t/${mine.tenant.slug}/invites`],
      ['POST', `/api/t/${mine.tenant.slug}/status/retry`],
    ] as const) {
      const res = method === 'GET' ? await get(path, OWNER.email) : await post(path, OWNER.email, { emails: ['leak@example.test'] });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(JSON.stringify(await res.json())).not.toContain('Leak Mine');
    }
    // and the other way: the new tenant's owner is no member of tenant A
    for (const path of ['/api/t/ta/status', '/api/t/ta/invites']) expect((await get(path, NOBODY.email)).status).toBe(404);
    expect((await post('/api/t/ta/invites', NOBODY.email, { emails: ['leak@example.test'] })).status).toBe(404);
    // the invites listed for A never hold B's rows
    const a = InvitesResponse.parse(await (await get('/api/t/ta/invites', OWNER.email)).json());
    expect(a.invites).toEqual([]);
    const tenants = TenantsResponse.parse(await (await get('/api/tenants', OWNER.email)).json());
    expect(tenants.tenants.map((t) => t.slug)).toEqual(['ta']);
  });
});
