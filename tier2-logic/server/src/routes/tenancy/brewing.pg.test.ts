import { Problem, TenantBundle, TenantBundleImportResult, UserId, problemTypes, tenancyRoutes } from '@glidepath/api-contract';
import { PostgresObjectStore, createAiReconfigJob, createTenant, getTenantLifecycle, schema, setTenantLifecycle, sql, withTenant, withUser } from '@glidepath/data-access';
import type { TenantLifecycleRecord } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { dbMemberships } from '../../auth/memberships';
import type { AiJobs, AiWho } from '../ai/jobs';
import { ANA, BOB, CAROL, asUser, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import { specBundleFromDir } from '../read/spec-source';

/**
 * TEN-04 on the seeded test database (app role, RLS on), with the real membership lookup (`dbMemberships`, which
 * carries each tenant's lifecycle) and tenants made by `createTenant` (brewing, as onboarding makes them):
 *
 * - the tenant bundle (`GET/POST /api/t/:tenant/data/bundle`) answers an owner while the tenant brews or failed;
 *   every other tenant route, and the bundle for any other role, stays 409 `tenantBrewing`;
 * - a real import that gives the tenant scenarios makes it ready (no job, no steps, spec status active); a dry run, or
 *   a bundle with no scenario, leaves the lifecycle as it was;
 * - the AI routes (tenant named in the body, or found through a job id) refuse a brewing tenant the same way, and
 *   never pick one as the host of a new-tenant job.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;

/** The AI jobs port: records who each job would run for; nothing runs. */
const started: { kind: 'start' | 'estimate' | 'apply'; who: AiWho }[] = [];
const jobs: AiJobs = {
  startReconfig: async (who) => void started.push({ kind: 'start', who }),
  estimateReconfig: async (who) => void started.push({ kind: 'estimate', who }),
  applyReconfig: async (who, job) => {
    started.push({ kind: 'apply', who });
    return { jobId: job.jobId, tenantId: who.tenantId, tenant: 'x', applied: [] };
  },
};

const path = (tenant: string, p = tenancyRoutes.tenantBundleExport.path.replace('/api/t/:tenant', '')) => `/api/t/${tenant}${p}`;
const get = (who: string, p: string) => app.request(p, { headers: asUser(who).headers });
const post = (who: string, p: string, body: unknown) =>
  app.request(p, { method: 'POST', headers: { ...asUser(who).headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** A tenant made by `createTenant` for ANA (brewing, created_by set), optionally then marked failed. */
async function brewingTenant(slug: string, failed = false): Promise<string> {
  const t = await withUser(env.app.db, ANA, (tx) => createTenant(tx, { slug, name: `Tenant ${slug}`, clientType: 'other', industry: null }));
  if (failed) await withTenant(env.app.db, t.id, ANA, (tx) => setTenantLifecycle(tx, { status: 'failed', error: { step: 'profile', message: 'model down' } }));
  return t.id;
}
const lifecycleOf = (tenantId: string): Promise<TenantLifecycleRecord> =>
  withTenant(env.app.db, tenantId, ANA, async (tx) => (await getTenantLifecycle(tx))!);
const specStatusOf = (tenantId: string): Promise<string> =>
  withTenant(env.app.db, tenantId, ANA, async (tx) => (await tx.execute<{ s: string }>(sql`select status::text as s from tenant`)).rows[0]!.s);

const readied: { tenantId: string; userId: string; seen: string }[] = [];

async function problemOf(res: Response): Promise<Problem> {
  return Problem.parse(await res.json());
}

beforeAll(async () => {
  env = await startAaDatabase();
  const { logger } = captureLogger();
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: dbMemberships(env.app.db),
    specBundle: specBundleFromDir(),
    ai: { jobs, objects: (who) => new PostgresObjectStore(env.app.db, who.tenantId, who.userId), estimateWaitMs: 0 },
    tenancy: {
      // The warm the server enqueues once an import made a tenant ready: recorded with the lifecycle another
      // transaction sees at that moment (after the commit).
      onReady: async (who) => {
        readied.push({ ...who, seen: (await lifecycleOf(who.tenantId)).status });
      },
    },
  });
}, 180_000);

afterAll(() => env?.close());

describe('the tenant bundle while a tenant brews (TEN-04)', () => {
  let brew: string;
  let failedId = '';
  let aaBundle: TenantBundle;

  beforeAll(async () => {
    brew = await brewingTenant('nb-brew');
    // BOB: an editor of the brewing tenant (an invitee who accepted), as the owner role writes it.
    await env.database.withClient(async (c) => {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [brew]);
      await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'editor')`, [brew, BOB]);
      await c.query('commit');
    });
    const res = await get(ANA, path('aa'));
    expect(res.status).toBe(200);
    aaBundle = TenantBundle.parse(await res.json());
  }, 60_000);

  it('its owner may export the bundle; every other route, and the bundle for an editor, answers 409; a stranger gets 404', async () => {
    const own = await get(ANA, path('nb-brew'));
    expect(own.status).toBe(200);
    expect(TenantBundle.parse(await own.json())).toMatchObject({ tenant: { slug: 'nb-brew' }, scenarios: [] });
    for (const p of ['/scenarios', '/members', '/bundle', '/benchmarks']) {
      const res = await get(ANA, `/api/t/nb-brew${p}`);
      expect(res.status, p).toBe(409);
      expect((await problemOf(res)).type, p).toBe(problemTypes.tenantBrewing);
    }
    for (const res of [await get(BOB, path('nb-brew')), await post(BOB, path('nb-brew'), { bundle: aaBundle, dryRun: true })]) {
      expect(res.status).toBe(409);
      expect((await problemOf(res)).type).toBe(problemTypes.tenantBrewing);
    }
    expect((await get(CAROL, path('nb-brew'))).status).toBe(404);
    expect((await lifecycleOf(brew)).status).toBe('brewing');
  });

  it('a dry run counts and leaves the tenant brewing', async () => {
    const res = await post(ANA, path('nb-brew'), { bundle: aaBundle, dryRun: true });
    expect(res.status).toBe(200);
    expect(TenantBundleImportResult.parse(await res.json())).toMatchObject({ dryRun: true, changesetId: null });
    expect((await lifecycleOf(brew)).status).toBe('brewing');
  });

  it('a bundle that gives the tenant no scenario keeps it brewing, with a warning', async () => {
    const empty = TenantBundle.parse(await (await get(ANA, path('nb-brew'))).json());
    const res = await post(ANA, path('nb-brew'), { bundle: empty });
    expect(res.status).toBe(200);
    const r = TenantBundleImportResult.parse(await res.json());
    expect(r.warnings).toContain('The tenant stays brewing: the bundle gave it no scenario.');
    expect((await lifecycleOf(brew)).status).toBe('brewing');
  });

  it('a real import of a full bundle fills it: ready with no job and no steps, spec status active, and its routes answer', async () => {
    const before = await lifecycleOf(brew);
    expect(before.status).toBe('brewing');
    const res = await post(ANA, path('nb-brew'), { bundle: aaBundle });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const r = TenantBundleImportResult.parse(JSON.parse(text));
    expect(r.added.scenarios).toBe(aaBundle.scenarios.length);
    expect(r.warnings).not.toContain('The tenant stays brewing: the bundle gave it no scenario.');
    expect(await lifecycleOf(brew)).toMatchObject({ status: 'ready', steps: [], jobId: null, error: null });
    expect(await specStatusOf(brew)).toBe('active');
    expect((await get(ANA, '/api/t/nb-brew/scenarios')).status).toBe(200);
    expect((await get(BOB, '/api/t/nb-brew/scenarios')).status).toBe(200);
    // an editor still may not use the bundle (owners only, as on any ready tenant)
    expect((await get(BOB, path('nb-brew'))).status).toBe(403);
  }, 180_000);

  it('a failed tenant is filled the same way; its failure is cleared', async () => {
    const failed = await brewingTenant('nb-fail', true);
    failedId = failed;
    expect((await lifecycleOf(failed)).status).toBe('failed');
    expect((await get(ANA, '/api/t/nb-fail/scenarios')).status).toBe(409);
    const res = await post(ANA, path('nb-fail'), { bundle: aaBundle });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await lifecycleOf(failed)).toMatchObject({ status: 'ready', error: null, jobId: null });
    expect((await get(ANA, '/api/t/nb-fail/scenarios')).status).toBe(200);
  }, 180_000);

  it('each import that made a tenant ready asks for the warm once, after its commit, as the importing owner; dry runs and empty bundles do not', async () => {
    expect(readied).toEqual([
      { tenantId: brew, userId: ANA, seen: 'ready' },
      { tenantId: failedId, userId: ANA, seen: 'ready' },
    ]);
  });
});

describe('the AI routes and a brewing tenant (TEN-04)', () => {
  let first: string;

  beforeAll(async () => {
    // Sorts before every other tenant ANA owns ('-' < '0' < 'a'): the host a new-tenant job would pick without the check.
    first = await brewingTenant('a-brew');
  });

  it('naming a brewing tenant is a 409; with no tenant, the first ready tenant the caller owns hosts the job, never the brewing one', async () => {
    started.length = 0;
    const named = await post(ANA, '/api/ai/reconfig', { prompt: 'tune the levers of the new tenant', tenant: 'a-brew', dryRun: true });
    expect(named.status).toBe(409);
    expect((await problemOf(named)).type).toBe(problemTypes.tenantBrewing);
    expect(started).toEqual([]);

    const fresh = await post(ANA, '/api/ai/reconfig', { prompt: 'set up a new airline from its filings', tenant: null, dryRun: true });
    expect(fresh.status, await fresh.clone().text()).toBe(201);
    expect(started.map((s) => s.kind)).toEqual(['estimate']);
    expect(started[0]!.who.tenantId).not.toBe(first);
    expect((await lifecycleOf(started[0]!.who.tenantId)).status).toBe('ready');
    const rows = await withTenant(env.app.db, first, ANA, (tx) => tx.select({ id: schema.ai_reconfig_job.id }).from(schema.ai_reconfig_job));
    expect(rows).toEqual([]);
  });

  it('a job found in a brewing tenant is a 409 to read or apply; the list skips the tenant', async () => {
    const job = await withTenant(env.app.db, first, ANA, (tx) => createAiReconfigJob(tx, { prompt: 'a job in a brewing tenant', plan: { note: 'x' }, status: 'review' }));
    started.length = 0;
    for (const res of [await get(ANA, `/api/ai/reconfig/${job.id}`), await post(ANA, `/api/ai/reconfig/${job.id}/apply`, { drafts: ['seed'] })]) {
      expect(res.status).toBe(409);
      expect((await problemOf(res)).type).toBe(problemTypes.tenantBrewing);
    }
    expect(started).toEqual([]);
    const list = await get(ANA, '/api/ai/reconfig');
    expect(list.status).toBe(200);
    const body = (await list.json()) as { jobs: { id: string }[] };
    expect(body.jobs.map((j) => j.id)).not.toContain(job.id);
    // a stranger still gets the 404 of an unknown job
    expect((await get(CAROL, `/api/ai/reconfig/${job.id}`)).status).toBe(404);
  });
});
