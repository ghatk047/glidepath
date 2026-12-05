import { createHash } from 'node:crypto';
import { getTestDatabaseUrl } from '@glidepath/pg-local';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from './db';
import type { DbHandle } from './db';
import { migrate } from './migrate';
import { listMyMemberships, listTenantMembers } from './repos/memberships';
import { tenant_invite } from './schema';
import { TenantScopeError } from './scope';
import {
  TenancyError, acceptInvite, createInvite, createTenant, generateRunActuals, getTenantLifecycle, listInvites, setTenantLifecycle,
} from './tenancy';
import { withTenant, withUser } from './tenant';
import type { TenantTx, UserTx } from './tenant';
import { createAppRoleDb } from './testing/app-db';
import { ANA, BOB, CAROL, MV1, SLUG_A, SLUG_B, TENANT_A, TENANT_B, seedMinimal } from './testing/minimal-seed';
import { createOwnedDatabase, withClient } from './testing/owner-db';
import type { OwnedDatabase } from './testing/owner-db';

/**
 * TEN-02 on pg-local: migrated as a non-superuser owner, the DATA-05 two-tenant seed (A: Ana owner; B: Bob
 * editor, Ana viewer; Carol in nothing), every call as glidepath_app inside withUser / withTenant (RLS).
 */

let owned: OwnedDatabase;
let owner: DbHandle;
let app: DbHandle;
let adminUrl: string;

beforeAll(async () => {
  adminUrl = await getTestDatabaseUrl();
  owned = await createOwnedDatabase(adminUrl);
  await migrate(owned.url);
  owner = createDb(owned.url);
  await seedMinimal(owner.db);
  app = createAppRoleDb(adminUrl, owned.database);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await owned?.drop();
});

const asA = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, ANA, fn);
const asB = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_B, BOB, fn);
const asUser = <T>(user: string, fn: (tx: UserTx) => Promise<T>): Promise<T> => withUser(app.db, user, fn);
const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const inADay = (): Date => new Date(Date.now() + 86_400_000);

/** What really is stored (superuser on the test database: no RLS). */
async function admin<R extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<R[]> {
  const u = new URL(adminUrl);
  u.pathname = `/${owned.database}`;
  return withClient(u.toString(), async (c) => (await c.query<R>(text, values)).rows);
}

async function refused(p: Promise<unknown>): Promise<TenancyError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(TenancyError);
    return e as TenancyError;
  }
  throw new Error('expected a TenancyError');
}

const settings = (tx: UserTx | TenantTx) =>
  tx.execute<{ t: string | null; u: string | null; d: string | null }>(
    sql`select current_setting('app.tenant_id', true) as t, current_setting('app.user_id', true) as u, current_setting('glidepath.definer', true) as d`,
  );

describe('createTenant (create_tenant, SECURITY DEFINER)', () => {
  it('creates a brewing tenant owned by the user of withUser, settings copied from the earliest ready tenant, as glidepath_app', async () => {
    const out = await asUser(CAROL, async (tx) => {
      const who = (await tx.execute<{ u: string }>(sql`select current_user as u`)).rows[0]?.u;
      const created = await createTenant(tx, { slug: 'carol-co', name: '  Carol Co  ', clientType: 'bank', industry: 'Retail banking' });
      // the definer function put the caller's tenant context back: still none, user unchanged, definer flag off
      const after = (await settings(tx)).rows[0];
      const mine = await listMyMemberships(tx);
      return { who, created, after, mine };
    });
    expect(out.who).toBe('glidepath_app');
    expect(out.created).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), slug: 'carol-co', name: 'Carol Co', currency: 'USD', baseYear: 2026,
      targetYear: 2027, fiscalCalendar: 'calendar', ticker: null, status: 'setup', modelVersionId: MV1, role: 'owner',
      lifecycle: 'brewing', clientType: 'bank', industry: 'Retail banking',
    });
    expect(out.after).toEqual({ t: '', u: CAROL, d: '' });
    expect(out.mine.map((m) => [m.tenant.slug, m.role])).toEqual([['carol-co', 'owner']]);
    // the new tenant holds its owner only and no row of any other tenant; created_by is the custodian
    const id = out.created.id;
    expect(await withTenant(app.db, id, CAROL, listTenantMembers)).toEqual([
      { user_id: CAROL, email: 'carol@example.test', name: 'Carol', role: 'owner' },
    ]);
    expect(await admin(`select created_by::text as c, lifecycle_detail::text as d from tenant where id = $1`, [id])).toEqual([{ c: CAROL, d: '{}' }]);
    // the seeded tenants are untouched and read ready (existing rows took the column default)
    expect(await admin(`select slug, lifecycle, status::text as status from tenant where id in ($1, $2) order by slug`, [TENANT_A, TENANT_B])).toEqual([
      { slug: SLUG_A, lifecycle: 'ready', status: 'active' },
      { slug: SLUG_B, lifecycle: 'ready', status: 'setup' },
    ]);
  });

  it('a taken slug is TenancyError slug_taken (pg 23505), a bad slug or name is invalid; nothing is written', async () => {
    const before = await admin<{ n: number }>(`select count(*)::int as n from tenant`);
    const taken = await refused(asUser(CAROL, (tx) => createTenant(tx, { slug: SLUG_B, name: 'Hijack' })));
    expect(taken.reason).toBe('slug_taken');
    expect((taken.cause as { code?: string }).code).toBe('23505');
    // the slug of a tenant the caller cannot see is still refused (uniqueness holds across tenants, under RLS)
    expect((await refused(asUser(CAROL, (tx) => createTenant(tx, { slug: 'carol-co', name: 'Again' })))).reason).toBe('slug_taken');
    for (const slug of ['A', 'a', 'ab_c', '-ab', 'ab-', 'x'.repeat(33), 'tb; drop table tenant']) {
      expect((await refused(asUser(CAROL, (tx) => createTenant(tx, { slug, name: 'X' })))).reason, slug).toBe('invalid');
    }
    for (const name of ['', '   ', 'two\nlines']) {
      expect((await refused(asUser(CAROL, (tx) => createTenant(tx, { slug: 'ok-name', name })))).reason).toBe('invalid');
    }
    expect((await refused(asUser(CAROL, (tx) => createTenant(tx, { slug: 'ok-type', name: 'X', clientType: 'Not A Type' })))).reason).toBe('invalid');
    expect(await admin<{ n: number }>(`select count(*)::int as n from tenant`)).toEqual(before);
  });

  it('needs withUser and a user that exists', async () => {
    await expect(asA((tx) => createTenant(tx as never, { slug: 'in-a', name: 'X' }))).rejects.toThrow(TenantScopeError);
    await expect(createTenant(app.db as never, { slug: 'no-tx', name: 'X' })).rejects.toThrow(TenantScopeError);
    const ghost = '00000000-0000-4000-8000-0000000000ff';
    expect((await refused(asUser(ghost, (tx) => createTenant(tx, { slug: 'ghost-co', name: 'X' })))).reason).toBe('unknown_user');
    expect((await refused(asUser('not-a-uuid', (tx) => createTenant(tx, { slug: 'ghost-co', name: 'X' })))).reason).toBe('unknown_user');
  });
});

describe('getTenantLifecycle / setTenantLifecycle', () => {
  it('a tenant that predates onboarding reads ready, no steps, updatedAt = created_at', async () => {
    expect(await asA(getTenantLifecycle)).toEqual({
      tenant: SLUG_A, status: 'ready', steps: [], error: null, jobId: null, startedAt: null, updatedAt: '2026-09-10T00:00:00.000Z',
    });
  });

  it('records a brew step by step: plan, running, done, failed with a reason, retry, ready (spec status setup -> active)', async () => {
    const id = await asUser(BOB, async (tx) => (await createTenant(tx, { slug: 'bob-brew', name: 'Bob Brew' })).id);
    const asNew = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, id, BOB, fn);
    const t = (m: number): Date => new Date(Date.UTC(2026, 11, 4, 9, m));
    const T = (m: number): string => t(m).toISOString();

    const planned = await asNew((tx) => setTenantLifecycle(tx, {
      status: 'brewing', jobId: 'job-1', at: t(0),
      steps: [{ key: 'profile', label: 'Profile' }, { key: 'baseline', label: 'Baseline lines' }],
    }));
    expect(planned).toEqual({
      tenant: 'bob-brew', status: 'brewing', jobId: 'job-1', startedAt: T(0), updatedAt: T(0), error: null,
      steps: [
        { key: 'profile', label: 'Profile', state: 'pending', startedAt: null, finishedAt: null },
        { key: 'baseline', label: 'Baseline lines', state: 'pending', startedAt: null, finishedAt: null },
      ],
    });
    await asNew((tx) => setTenantLifecycle(tx, { step: { key: 'profile', state: 'running' }, at: t(1) }));
    await asNew((tx) => setTenantLifecycle(tx, { step: { key: 'profile', state: 'done' }, at: t(2) }));
    await asNew((tx) => setTenantLifecycle(tx, { step: { key: 'baseline', state: 'running' }, at: t(3) }));
    const failed = await asNew((tx) => setTenantLifecycle(tx, {
      status: 'failed', step: { key: 'baseline', state: 'failed' }, error: { step: 'baseline', message: 'model returned no lines' }, at: t(4),
    }));
    expect(failed?.status).toBe('failed');
    expect(failed?.startedAt).toBe(T(0)); // the first brew's clock, started at its first write
    expect(failed?.error).toEqual({ step: 'baseline', message: 'model returned no lines' });
    expect(failed?.steps).toEqual([
      { key: 'profile', label: 'Profile', state: 'done', startedAt: T(1), finishedAt: T(2) },
      { key: 'baseline', label: 'Baseline lines', state: 'failed', startedAt: T(3), finishedAt: T(4) },
    ]);
    // the stored detail is what getTenantLifecycle shows
    expect(await asNew(getTenantLifecycle)).toEqual(failed);

    // retry: a new brew starts, the error goes, every step is pending again
    const retry = await asNew((tx) => setTenantLifecycle(tx, { status: 'brewing', jobId: 'job-2', at: t(10) }));
    expect(retry).toMatchObject({ status: 'brewing', error: null, jobId: 'job-2', startedAt: T(10), updatedAt: T(10) });
    expect(retry?.steps.map((s) => [s.key, s.state, s.startedAt, s.finishedAt])).toEqual([
      ['profile', 'pending', null, null], ['baseline', 'pending', null, null],
    ]);
    // a step not in the plan is appended
    const extra = await asNew((tx) => setTenantLifecycle(tx, { step: { key: 'apply', label: 'Apply', state: 'running' }, at: t(11) }));
    expect(extra?.steps.at(-1)).toEqual({ key: 'apply', label: 'Apply', state: 'running', startedAt: T(11), finishedAt: null });

    expect(await admin(`select status::text as s from tenant where id = $1`, [id])).toEqual([{ s: 'setup' }]);
    const ready = await asNew((tx) => setTenantLifecycle(tx, { status: 'ready', step: { key: 'apply', state: 'done' }, at: t(12) }));
    expect(ready).toMatchObject({ status: 'ready', error: null, startedAt: T(10), updatedAt: T(12) });
    expect(await admin(`select status::text as s, lifecycle from tenant where id = $1`, [id])).toEqual([{ s: 'active', lifecycle: 'ready' }]);
  });

  it('NXT-06: a finished brew keeps its run (not in the status answer); generate_run_actuals gives percentiles of real runs only, per provider, across tenants', async () => {
    const t = (m: number): Date => new Date(Date.UTC(2026, 11, 5, 9, m));
    // a user of its own, so the other tests' membership lists stay as they are
    const DAN = '00000000-0000-4000-8000-0000000000d1';
    await admin(`insert into app_user (id, email, name) values ($1, 'dan@example.test', 'Dan') on conflict do nothing`, [DAN]);
    const brew = async (slug: string, run: Parameters<typeof setTenantLifecycle>[1]['run']) => {
      const id = await asUser(DAN, async (tx) => (await createTenant(tx, { slug, name: slug })).id);
      const as = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, id, DAN, fn);
      await as((tx) => setTenantLifecycle(tx, { status: 'brewing', steps: [{ key: 'apply', label: 'Apply' }], at: t(0) }));
      const ready = await as((tx) => setTenantLifecycle(tx, { status: 'ready', step: { key: 'apply', state: 'done' }, run, at: t(20) }));
      return { id, as, ready };
    };
    const run = (tokens: number, usd: number, minutes: number, extra: object = {}) => ({
      provider: 'claude-cli', source: 'provider' as const, model: 'claude-opus-5-5', calls: 6, tokens, usd, durationMs: minutes * 60_000,
      finishedAt: t(minutes).toISOString(), ...extra,
    });
    expect(await generateRunActuals(app.db, 'claude-cli', 10)).toMatchObject({ runs: 0 });

    const first = await brew('run-one', run(300_000, 2, 10));
    expect(first.ready).not.toHaveProperty('run');
    expect(Object.keys(first.ready ?? {})).not.toContain('run');
    expect((await admin<{ r: unknown }>(`select lifecycle_detail->'run' as r from tenant where id = $1`, [first.id]))[0]?.r).toMatchObject({ tokens: 300_000, source: 'provider' });
    // a later write without `run` keeps it
    await first.as((tx) => setTenantLifecycle(tx, { jobId: 'x', at: t(21) }));
    expect((await admin<{ r: unknown }>(`select lifecycle_detail->'run' as r from tenant where id = $1`, [first.id]))[0]?.r).toMatchObject({ tokens: 300_000 });
    await brew('run-two', run(500_000, 4, 20));
    await brew('run-three', run(400_000, 3, 15));
    await brew('run-fixture', run(1, 0, 0, { source: 'fixture' }));
    await brew('run-openrouter', run(9_000_000, 90, 90, { provider: 'openrouter' }));

    const a = await asUser(BOB, (tx) => generateRunActuals(tx as never, 'claude-cli', 10));
    expect(a).toEqual({
      runs: 3,
      tokens: { p25: 350_000, p50: 400_000, p75: 450_000 },
      usd: { p25: 2.5, p50: 3, p75: 3.5 },
      durationMs: { p25: 12.5 * 60_000, p50: 15 * 60_000, p75: 17.5 * 60_000 },
    });
    expect((await generateRunActuals(app.db, 'openrouter', 10)).runs).toBe(1);
    expect((await generateRunActuals(app.db, 'claude-cli', 1)).runs).toBe(1);

    // a new brew clears the run
    await first.as((tx) => setTenantLifecycle(tx, { status: 'brewing', at: t(30) }));
    expect((await admin<{ r: unknown }>(`select lifecycle_detail->'run' as r from tenant where id = $1`, [first.id]))[0]?.r).toBeNull();
    // a bad run record is refused before any SQL
    expect((await refused(first.as((tx) => setTenantLifecycle(tx, { run: { ...run(1, 1, 1), tokens: -1 } })))).reason).toBe('invalid');
    expect((await refused(first.as((tx) => setTenantLifecycle(tx, { run: { ...run(1, 1, 1), provider: 'Bad Provider' } })))).reason).toBe('invalid');
  });

  it('refuses a bad update before any SQL, and needs withTenant', async () => {
    for (const u of [
      { status: 'done' }, { step: { key: '', state: 'running' } }, { step: { key: 'x', state: 'started' } },
      { steps: [{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }] }, { error: { step: null, message: '' } },
    ]) {
      expect((await refused(asA((tx) => setTenantLifecycle(tx, u as never)))).reason, JSON.stringify(u)).toBe('invalid');
    }
    await expect(asUser(ANA, (tx) => getTenantLifecycle(tx as never))).rejects.toThrow(TenantScopeError);
    await expect(asUser(ANA, (tx) => setTenantLifecycle(tx as never, { status: 'ready' }))).rejects.toThrow(TenantScopeError);
  });

  it('two tenants: as tenant A only A is read and written; B is never returned and never changes', async () => {
    const beforeB = await admin(`select to_jsonb(t)::text as j from tenant t where id = $1`, [TENANT_B]);
    const a = await asA((tx) => setTenantLifecycle(tx, { step: { key: 'audit', state: 'done' }, at: new Date('2026-12-04T10:00:00Z') }));
    expect(a?.tenant).toBe(SLUG_A);
    expect(JSON.stringify(a)).not.toContain(SLUG_B);
    expect(await admin(`select to_jsonb(t)::text as j from tenant t where id = $1`, [TENANT_B])).toEqual(beforeB);
    expect((await asB(getTenantLifecycle))?.tenant).toBe(SLUG_B);
    expect((await asB(getTenantLifecycle))?.steps).toEqual([]);
  });
});

describe('invites (createInvite, listInvites, acceptInvite through accept_invite)', () => {
  it('createInvite stores only the sha256 of a random token and hands the token out once', async () => {
    const { invite, token } = await asA((tx) => createInvite(tx, { email: ' Carol@Example.test ', role: 'viewer', expiresAt: inADay() }));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(invite).toMatchObject({ email: 'Carol@Example.test', role: 'viewer', state: 'pending', invitedBy: ANA, acceptedAt: null });
    expect(JSON.stringify(invite)).not.toContain(token);
    const rows = await admin<{ h: string; j: string }>(`select token_hash as h, to_jsonb(i)::text as j from tenant_invite i where id = $1`, [invite.id]);
    expect(rows[0]?.h).toBe(sha256(token));
    expect(rows[0]?.j).not.toContain(token);
    // the column takes a hash only: a raw token is refused by the database
    await expect(asA((tx) => tx.insert(tenant_invite).values({ tenant_id: TENANT_A, email: 'x@example.test', role: 'viewer', token_hash: token, expires_at: inADay() })))
      .rejects.toThrow();
  });

  it('createInvite refuses a bad address, role or expiry, and needs withTenant', async () => {
    for (const input of [
      { email: 'not-an-address', role: 'viewer', expiresAt: inADay() },
      { email: 'x@example.test', role: 'admin', expiresAt: inADay() },
      { email: 'x@example.test', role: 'viewer', expiresAt: new Date(Date.now() - 1000) },
    ]) {
      expect((await refused(asA((tx) => createInvite(tx, input as never)))).reason).toBe('invalid');
    }
    await expect(asUser(ANA, (tx) => createInvite(tx as never, { email: 'x@example.test', role: 'viewer', expiresAt: inADay() }))).rejects.toThrow(TenantScopeError);
    await expect(asUser(ANA, (tx) => listInvites(tx as never))).rejects.toThrow(TenantScopeError);
    await expect(asA((tx) => acceptInvite(tx as never, 'x'.repeat(43)))).rejects.toThrow(TenantScopeError);
  });

  it('acceptInvite: joins with the invite role, once; used, expired, wrong address and unknown tokens are refused', async () => {
    const { token, invite } = await asA((tx) => createInvite(tx, { email: 'carol@example.test', role: 'viewer', expiresAt: inADay() }));
    // someone else signed in with the token: refused, and the invite is still pending
    expect((await refused(asUser(BOB, (tx) => acceptInvite(tx, token)))).reason).toBe('invite_wrong_user');
    expect((await refused(asUser(CAROL, (tx) => acceptInvite(tx, `${token}x`)))).reason).toBe('invite_not_found');

    const out = await asUser(CAROL, async (tx) => ({ r: await acceptInvite(tx, token), after: (await settings(tx)).rows[0] }));
    expect(out.r).toEqual({ membership: { tenantId: TENANT_A, tenantSlug: SLUG_A, tenantName: 'Tenant A', role: 'viewer' }, alreadyMember: false });
    expect(out.after).toEqual({ t: '', u: CAROL, d: '' });
    expect((await refused(asUser(CAROL, (tx) => acceptInvite(tx, token)))).reason).toBe('invite_used');
    const listed = await asA(listInvites);
    expect(listed.find((i) => i.id === invite.id)).toMatchObject({ state: 'accepted', acceptedAt: expect.any(String) });
    expect((await asUser(CAROL, listMyMemberships)).map((m) => [m.tenant.slug, m.role])).toEqual([['carol-co', 'owner'], [SLUG_A, 'viewer']]);

    // expired: accepted_at stays null, the state reads expired, the database refuses
    const late = await asA((tx) => createInvite(tx, { email: 'bob@example.test', role: 'editor', expiresAt: inADay() }));
    await asA((tx) => tx.update(tenant_invite).set({ expires_at: new Date('2026-01-01T00:00:00Z') }).where(eq(tenant_invite.id, late.invite.id)));
    expect((await refused(asUser(BOB, (tx) => acceptInvite(tx, late.token)))).reason).toBe('invite_expired');
    expect((await asA(listInvites)).find((i) => i.id === late.invite.id)?.state).toBe('expired');
    expect((await asUser(BOB, listMyMemberships)).map((m) => m.tenant.slug)).not.toContain(SLUG_A);
  });

  it('a member who accepts keeps the role held (alreadyMember); the invite is consumed', async () => {
    const { token } = await asA((tx) => createInvite(tx, { email: 'ANA@example.test', role: 'viewer', expiresAt: inADay() }));
    expect(await asUser(ANA, (tx) => acceptInvite(tx, token))).toEqual({
      membership: { tenantId: TENANT_A, tenantSlug: SLUG_A, tenantName: 'Tenant A', role: 'owner' }, alreadyMember: true,
    });
    expect((await refused(asUser(ANA, (tx) => acceptInvite(tx, token)))).reason).toBe('invite_used');
  });

  it('single use under concurrency: two accepts of one token, one wins', async () => {
    const { token } = await asB((tx) => createInvite(tx, { email: 'carol@example.test', role: 'viewer', expiresAt: inADay() }));
    const results = await Promise.allSettled([0, 1].map(() => asUser(CAROL, (tx) => acceptInvite(tx, token))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as TenancyError).reason).toBe('invite_used');
    expect(await admin<{ n: number }>(`select count(*)::int as n from tenant_membership where tenant_id = $1 and user_id = $2`, [TENANT_B, CAROL])).toEqual([{ n: 1 }]);
  });

  it('two tenants: each lists only its own invites; no call as A reads, accepts into or changes B', async () => {
    const b = await asB((tx) => createInvite(tx, { email: 'tenant-b-only@example.test', role: 'editor', expiresAt: inADay() }));
    const a = await asA(listInvites);
    expect(a.length).toBeGreaterThan(0);
    expect(a.map((i) => i.id)).not.toContain(b.invite.id);
    expect(JSON.stringify(a)).not.toContain('tenant-b-only');
    const bList = await asB(listInvites);
    expect(bList.map((i) => i.id)).toContain(b.invite.id);
    expect(bList.map((i) => i.email)).not.toContain('ANA@example.test');
    // with tenant B's id in data-access's scope over tenant A's connection, RLS still hides and refuses B
    const crossed = await app.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${TENANT_A}, true), set_config('app.user_id', ${ANA}, true)`);
      const { runScoped } = await import('./scope');
      return runScoped(tx, { kind: 'tenant', tenantId: TENANT_B, userId: ANA }, async () => ({
        list: await listInvites(tx),
        lifecycle: await getTenantLifecycle(tx),
        set: await setTenantLifecycle(tx, { status: 'failed' }),
        insert: await tx.transaction((sp) => createInvite(sp, { email: 'x@example.test', role: 'owner', expiresAt: inADay() })).catch((e: unknown) => e),
      }));
    });
    expect(crossed.list).toEqual([]);
    expect(crossed.lifecycle).toBeNull();
    expect(crossed.set).toBeNull();
    expect(String((crossed.insert as { cause?: { message?: string } }).cause?.message ?? crossed.insert)).toMatch(/row-level security/);
    expect(await admin(`select lifecycle from tenant where id = $1`, [TENANT_B])).toEqual([{ lifecycle: 'ready' }]);
  });
});
