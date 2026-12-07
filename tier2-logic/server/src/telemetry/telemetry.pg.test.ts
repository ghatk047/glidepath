import { AdminTelemetry, TelemetryAccepted } from '@glidepath/api-contract';
import { sql } from '@glidepath/data-access';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_JWT_HEADER } from '../auth/access';
import { CSRF_COOKIE, CSRF_HEADER, sessionCookieName } from '../auth/cookies';
import { startFakeAccess } from '../auth/testing/fake-access';
import type { FakeAccess } from '../auth/testing/fake-access';
import { DEMO, EDITOR, cookiesOf, startAuthHarness } from '../auth/testing/harness';
import type { AuthHarness } from '../auth/testing/harness';
import { TELEMETRY_MAX_REPORTS_PER_MINUTE, TELEMETRY_NOW_WINDOW_SECONDS } from './config';

/**
 * UAT usage telemetry at the server (manual migration 0021): `POST /api/telemetry/view` writes the signed-in user's
 * page view through record_page_view (an upsert that only raises the seconds), with a per-minute cap in tier 2 and
 * per-hour / retention caps in the function; `GET /api/admin/telemetry` is for PLATFORM_ADMIN_EMAILS only.
 */

let fake: FakeAccess;
let h: AuthHarness;

beforeAll(async () => {
  fake = await startFakeAccess();
  h = await startAuthHarness({
    env: fake.env({ ACCESS_AUTO_TENANTS: 'none', PLATFORM_ADMIN_EMAILS: DEMO.email }),
    accessCertsUrl: fake.certsUrl,
  });
}, 120_000);

afterAll(async () => {
  await h?.close();
  await fake?.close();
});

interface Who {
  cookie: string;
  csrf: string;
  id: string;
}

async function viaAccess(email: string): Promise<Who> {
  const res = await h.app.request('/api/me', { headers: { [ACCESS_JWT_HEADER]: await fake.sign(email) } });
  const jar = cookiesOf(res);
  const name = sessionCookieName(h.auth.settings);
  const session = jar.get(name)?.value;
  const csrf = jar.get(CSRF_COOKIE)?.value;
  if (!session || !csrf) throw new Error(`no session for ${email}: ${res.status}`);
  const id = (await h.test.query<{ id: string }>(`select id from app_user where email = $1`, [email])).rows[0]!.id;
  return { cookie: `${name}=${encodeURIComponent(session)}; ${CSRF_COOKIE}=${csrf}`, csrf, id };
}

function call(method: 'GET' | 'POST', path: string, who?: Who, body?: unknown, csrf = true) {
  return h.app.request(path, {
    method,
    headers: {
      origin: h.origin,
      ...(who ? { cookie: who.cookie, ...(csrf ? { [CSRF_HEADER]: who.csrf } : {}) } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

let n = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const report = (over: Record<string, unknown> = {}) => ({
  viewId: uuid(),
  sessionId: 'tab-session-1',
  route: 'cockpit',
  tenant: 'ta',
  startedAt: new Date().toISOString(),
  seconds: 0,
  ...over,
});
const rowOf = async (id: string) =>
  (await h.test.query<{ user_id: string; route: string; tenant_slug: string | null; seconds: number; session_id: string; updated_at: Date }>(`select * from page_view where id = $1`, [id])).rows[0];
const rowCount = async (userId: string) => Number((await h.test.query<{ n: string }>(`select count(*) as n from page_view where user_id = $1`, [userId])).rows[0]!.n);

describe('POST /api/telemetry/view', () => {
  it('writes the signed-in user’s view; later reports raise the seconds and never lower them; 202 with recorded true', async () => {
    const who = await viaAccess(EDITOR.email);
    const v = report({ route: 'levers' });
    const first = await call('POST', '/api/telemetry/view', who, v);
    expect(first.status).toBe(202);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(TelemetryAccepted.parse(await first.json())).toEqual({ recorded: true });
    expect(await rowOf(v.viewId)).toMatchObject({ user_id: who.id, route: 'levers', tenant_slug: 'ta', seconds: 0, session_id: 'tab-session-1' });

    expect((await call('POST', '/api/telemetry/view', who, { ...v, seconds: 30 })).status).toBe(202);
    expect((await rowOf(v.viewId))!.seconds).toBe(30);
    expect(await (await call('POST', '/api/telemetry/view', who, { ...v, seconds: 12 })).json()).toEqual({ recorded: true });
    expect((await rowOf(v.viewId))!.seconds).toBe(30);
    expect(await rowCount(who.id)).toBeGreaterThanOrEqual(1);
  });

  it('a view with no company stores a null slug', async () => {
    const who = await viaAccess(EDITOR.email);
    const v = report({ route: 'landing', tenant: null });
    expect((await call('POST', '/api/telemetry/view', who, v)).status).toBe(202);
    expect((await rowOf(v.viewId))!.tenant_slug).toBeNull();
  });

  it('401 signed out, 403 without the CSRF token, 422 for a bad or extra field; nothing is written', async () => {
    const who = await viaAccess('bad.reports@example.test');
    const before = await rowCount(who.id);
    expect((await call('POST', '/api/telemetry/view', undefined, report())).status).toBe(401);
    expect((await call('POST', '/api/telemetry/view', who, report(), false)).status).toBe(403);
    for (const bad of [
      { seconds: 86_401 },
      { seconds: -1 },
      { route: '/levers?lever=x' },
      { route: 'x'.repeat(41) },
      { sessionId: 'x' },
      { viewId: 'nope' },
      { tenant: 'has space' },
      { email: 'a@b.test' },
    ]) {
      const res = await call('POST', '/api/telemetry/view', who, report(bad));
      expect(res.status, JSON.stringify(bad)).toBe(422);
    }
    expect(await rowCount(who.id)).toBe(before);
  });

  it('a start in the future or older than two days is clamped into range, so a skewed clock or a long-open view still reports', async () => {
    const who = await viaAccess('skewed@example.test');
    const future = report({ startedAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await (await call('POST', '/api/telemetry/view', who, future)).json()).toEqual({ recorded: true });
    expect(Date.now() - (await h.test.query<{ s: Date }>(`select started_at as s from page_view where id = $1`, [future.viewId])).rows[0]!.s.getTime()).toBeLessThan(5_000);
    const ancient = report({ startedAt: new Date(Date.now() - 10 * 86_400_000).toISOString() });
    expect(await (await call('POST', '/api/telemetry/view', who, ancient)).json()).toEqual({ recorded: true });
    // an old view that is already stored keeps reporting even when its start has aged past what a new row may have
    await h.test.query(`update page_view set started_at = now() - interval '3 days' where id = $1`, [ancient.viewId]);
    expect(await (await call('POST', '/api/telemetry/view', who, { ...ancient, seconds: 50 })).json()).toEqual({ recorded: true });
    expect((await rowOf(ancient.viewId))!.seconds).toBe(50);
  });

  it('413 for a body over the cap and 400 for one that is not JSON; nothing is written', async () => {
    const who = await viaAccess('oversize@example.test');
    const before = await rowCount(who.id);
    const post = (body: string) =>
      h.app.request('/api/telemetry/view', { method: 'POST', headers: { origin: h.origin, cookie: who.cookie, [CSRF_HEADER]: who.csrf, 'content-type': 'application/json' }, body });
    expect((await post(JSON.stringify({ ...report(), pad: 'x'.repeat(2_000) }))).status).toBe(413);
    expect((await post('{not json')).status).toBe(400);
    expect(await rowCount(who.id)).toBe(before);
  });

  it('a view id that belongs to someone else changes nothing and answers recorded false', async () => {
    const a = await viaAccess('owner.of.view@example.test');
    const b = await viaAccess('id.thief@example.test');
    const v = report({ seconds: 5 });
    await call('POST', '/api/telemetry/view', a, v);
    const res = await call('POST', '/api/telemetry/view', b, { ...v, seconds: 999, route: 'plan' });
    expect(await res.json()).toEqual({ recorded: false });
    expect(await rowOf(v.viewId)).toMatchObject({ user_id: a.id, seconds: 5, route: 'cockpit' });
  });

  it('a user over the per-minute cap is answered recorded false and writes nothing (never an error)', async () => {
    const who = await viaAccess('chatty@example.test');
    let last: Response | undefined;
    for (let i = 0; i < TELEMETRY_MAX_REPORTS_PER_MINUTE + 1; i++) last = await call('POST', '/api/telemetry/view', who, report());
    expect(last!.status).toBe(202);
    expect(await last!.json()).toEqual({ recorded: false });
    expect(await rowCount(who.id)).toBe(TELEMETRY_MAX_REPORTS_PER_MINUTE);
  });

  it('the app role cannot write page_view itself: only record_page_view can', async () => {
    const who = await viaAccess(EDITOR.email);
    await expect(
      h.db.db.execute(sql`insert into page_view (id, user_id, session_id, route, started_at) values (${uuid()}::uuid, ${who.id}::uuid, 'tab-session-9', 'cockpit', now())`),
    ).rejects.toThrow();
    await expect(h.db.db.execute(sql`delete from page_view`)).rejects.toThrow();
  });
});

describe('record_page_view caps (the SQL function)', () => {
  const fn = async (user: string, over: Partial<Record<string, unknown>> = {}) => {
    const a = { id: uuid(), session: 'tab-session-c', tenant: null, route: 'cockpit', started: new Date().toISOString(), seconds: 1, max: 600, keep: '120 days', ...over };
    return (
      await h.test.query<{ ok: boolean }>(
        `select record_page_view($1, $2, $3, $4, $5, $6, $7, $8, $9::interval) as ok`,
        [user, a.id, a.session, a.tenant, a.route, a.started, a.seconds, a.max, a.keep],
      )
    ).rows[0]!.ok;
  };

  it('the per-hour cap stops new views (false), not reports of a view already stored', async () => {
    const who = await viaAccess('hourly@example.test');
    const id = uuid();
    expect(await fn(who.id, { id, max: 2 })).toBe(true);
    expect(await fn(who.id, { max: 2 })).toBe(true);
    expect(await fn(who.id, { max: 2 })).toBe(false);
    expect(await fn(who.id, { id, seconds: 9, max: 2 })).toBe(true);
    expect((await rowOf(id))!.seconds).toBe(9);
    expect(await rowCount(who.id)).toBe(2);
  });

  it('rejects an invalid view with 22023 and an unknown user with 23503', async () => {
    const who = await viaAccess('invalid@example.test');
    const code = async (p: Promise<unknown>) => ((await p.then(() => ({}), (e: unknown) => e)) as { code?: string }).code;
    expect(await code(fn(who.id, { route: 'Bad Route' }))).toBe('22023');
    expect(await code(fn(who.id, { seconds: 86_401 }))).toBe('22023');
    expect(await code(fn(who.id, { session: 'x' }))).toBe('22023');
    expect(await code(fn(who.id, { tenant: 'no good' }))).toBe('22023');
    expect(await code(fn(who.id, { started: new Date(Date.now() + 3_600_000).toISOString() }))).toBe('22023');
    expect(await code(fn(who.id, { started: new Date(Date.now() - 3 * 86_400_000).toISOString() }))).toBe('22023');
    expect(await code(fn(uuid()))).toBe('23503');
  });

  it('a new view deletes that user’s rows older than the retention, and only theirs', async () => {
    const who = await viaAccess('retention@example.test');
    const other = await viaAccess('retention.other@example.test');
    const old = uuid();
    const theirs = uuid();
    for (const [id, u] of [[old, who.id], [theirs, other.id]] as const) {
      await h.test.query(`insert into page_view (id, user_id, session_id, route, started_at) values ($1, $2, 'tab-session-r', 'cockpit', now() - interval '200 days')`, [id, u]);
    }
    expect(await fn(who.id)).toBe(true);
    expect(await rowOf(old)).toBeUndefined();
    expect(await rowOf(theirs)).toBeDefined();
  });
});

describe('GET /api/admin/telemetry: platform administrators only', () => {
  it('401 signed out, 403 for anyone else, 422 for a bad ?days', async () => {
    expect((await call('GET', '/api/admin/telemetry')).status).toBe(401);
    expect((await call('GET', '/api/admin/telemetry', await viaAccess(EDITOR.email))).status).toBe(403);
    const admin = await viaAccess(DEMO.email);
    for (const days of ['0', '91', 'x', '1.5']) expect((await call('GET', `/api/admin/telemetry?days=${days}`, admin)).status, days).toBe(422);
  });

  it('per user, per page, click paths (newest session first, oldest step first) and who is on which page now; the window follows ?days', async () => {
    // a clean slate: the other tests wrote rows
    await h.test.query(`delete from page_view`);
    const ann = await viaAccess('ann.usage@example.test');
    const bo = await viaAccess('bo.usage@example.test');
    const admin = await viaAccess(DEMO.email);
    const at = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
    const send = async (who: Who, over: Record<string, unknown>) => expect((await call('POST', '/api/telemetry/view', who, report(over))).status).toBe(202);
    await send(ann, { sessionId: 'ann-session-1', route: 'cockpit', startedAt: at(30), seconds: 60 });
    await send(ann, { sessionId: 'ann-session-1', route: 'levers', startedAt: at(29), seconds: 120 });
    await send(ann, { sessionId: 'ann-session-2', route: 'cockpit', startedAt: at(10), seconds: 30 });
    await send(bo, { sessionId: 'bo-session-01', route: 'landing', tenant: null, startedAt: at(5), seconds: 10 });
    // an old view: 36 hours back (the function refuses a start older than 2 days), so outside ?days=1
    const oldId = uuid();
    await send(bo, { viewId: oldId, sessionId: 'bo-session-00', route: 'plan', startedAt: at(36 * 60), seconds: 300 });
    await h.test.query(`update page_view set updated_at = now() - interval '3 days' where id = $1`, [oldId]);
    // ann's two first views stopped reporting a while ago
    await h.test.query(`update page_view set updated_at = now() - interval '10 minutes' where user_id = $1 and session_id = 'ann-session-1'`, [ann.id]);

    const res = await call('GET', '/api/admin/telemetry', admin);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const t = AdminTelemetry.parse(await res.json());
    expect(t.days).toBe(14);
    expect(t.nowWindowSeconds).toBe(TELEMETRY_NOW_WINDOW_SECONDS);

    expect(t.users.map((u) => [u.email, u.sessions, u.views, u.totalSeconds])).toEqual([
      ['bo.usage@example.test', 2, 2, 310],
      ['ann.usage@example.test', 2, 3, 210],
    ]);
    // sorted by last seen: bo's ping is newer than ann's reports moved back 10 minutes, ann-session-2 was just sent
    expect(t.users[0]!.lastSeenAt >= t.users[1]!.lastSeenAt).toBe(true);
    expect(t.pages.map((p) => [p.route, p.views, p.users, p.totalSeconds, p.avgSeconds])).toEqual([
      ['cockpit', 2, 1, 90, 45],
      ['landing', 1, 1, 10, 10],
      ['levers', 1, 1, 120, 120],
      ['plan', 1, 1, 300, 300],
    ]);
    expect(t.paths.map((p) => [p.email, p.sessionId, p.steps.map((s) => s.route)])).toEqual([
      ['bo.usage@example.test', 'bo-session-01', ['landing']],
      ['ann.usage@example.test', 'ann-session-2', ['cockpit']],
      ['ann.usage@example.test', 'ann-session-1', ['cockpit', 'levers']],
      ['bo.usage@example.test', 'bo-session-00', ['plan']],
    ]);
    const first = t.paths.find((p) => p.sessionId === 'ann-session-1')!;
    expect(first.steps.map((s) => [s.tenant, s.seconds])).toEqual([['ta', 60], ['ta', 120]]);
    expect(first.startedAt).toBe(first.steps[0]!.at);
    // now: each person's latest view reported inside the window (ann-session-2 and bo-session-01; the old ones are not)
    expect(t.now.map((x) => [x.email, x.route, x.tenant, x.seconds]).sort()).toEqual([
      ['ann.usage@example.test', 'cockpit', 'ta', 30],
      ['bo.usage@example.test', 'landing', null, 10],
    ]);

    const one = AdminTelemetry.parse(await (await call('GET', '/api/admin/telemetry?days=1', admin)).json());
    expect(one.days).toBe(1);
    expect(one.pages.map((p) => p.route).sort()).toEqual(['cockpit', 'landing', 'levers']);
    expect(one.paths.some((p) => p.sessionId === 'bo-session-00')).toBe(false);
  });

  it('an empty report is empty arrays, not an error', async () => {
    await h.test.query(`delete from page_view`);
    const t = AdminTelemetry.parse(await (await call('GET', '/api/admin/telemetry', await viaAccess(DEMO.email))).json());
    expect([t.users, t.pages, t.paths, t.now]).toEqual([[], [], [], []]);
  });
});
