import { AdminUsersResponse, MeResponse } from '@glidepath/api-contract';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_JWT_HEADER } from './access';
import { CSRF_COOKIE, CSRF_HEADER, sessionCookieName } from './cookies';
import { TOUCH_INTERVAL_MS, isRegistered, labelsFor } from './people';
import { startFakeAccess } from './testing/fake-access';
import type { FakeAccess } from './testing/fake-access';
import { DEMO, EDITOR, cookiesOf, startAuthHarness } from './testing/harness';
import type { AuthHarness } from './testing/harness';

/**
 * NXT-05 at the server: passwordless self-registration (`registered: false` on `/api/me` until `PUT /api/me/profile`
 * gives a name; manual migration 0011 register_user), the last-seen time (touch_user on an Access sign-in and on
 * `/api/me`, at most once per TOUCH_INTERVAL_MS per session), the people list of the platform administrators
 * (`GET /api/admin/users`, list_users_for_admin) and the feedback form fields of `/api/me`.
 */

const FORM = 'https://forms.example.org/r/abc123';

let fake: FakeAccess;
let h: AuthHarness;

beforeAll(async () => {
  fake = await startFakeAccess();
  h = await startAuthHarness({
    env: fake.env({
      ACCESS_AUTO_TENANTS: 'none',
      PLATFORM_ADMIN_EMAILS: DEMO.email,
      FEEDBACK_FORM_URL: FORM,
      FEEDBACK_TENANT_LABELS: 'ta=Tenant A label, *=Another company, -=Landing page',
    }),
    accessCertsUrl: fake.certsUrl,
  });
}, 120_000);

afterEach(() => h.clock.set(null));

afterAll(async () => {
  await h?.close();
  await fake?.close();
});

interface Who {
  cookie: string;
  csrf: string;
}

/** GET /api/me through Access as `email`: the answer and the session it opened. */
async function viaAccess(email: string): Promise<{ status: number; body: unknown; who: Who }> {
  const res = await h.app.request('/api/me', { headers: { [ACCESS_JWT_HEADER]: await fake.sign(email) } });
  const jar = cookiesOf(res);
  const name = sessionCookieName(h.auth.settings);
  const session = jar.get(name)?.value;
  const csrf = jar.get(CSRF_COOKIE)?.value;
  if (!session || !csrf) throw new Error(`no session for ${email}: ${res.status}`);
  return {
    status: res.status,
    body: res.status === 200 ? await res.json() : null,
    who: { cookie: `${name}=${encodeURIComponent(session)}; ${CSRF_COOKIE}=${csrf}`, csrf },
  };
}

function call(method: 'GET' | 'PUT', path: string, who?: Who, body?: unknown, csrf = true) {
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

const row = async (email: string) =>
  (
    await h.test.query<{ name: string; registered_at: Date | null; last_seen_at: Date | null; created_at: Date | null }>(
      `select name, registered_at, last_seen_at, created_at from app_user where email = $1`,
      [email],
    )
  ).rows[0];

describe('registration (PUT /api/me/profile)', () => {
  it('a new Access user is not registered: registered false until they give a name, then absent; a rename keeps registered_at', async () => {
    const email = 'new.person@example.test';
    const first = await viaAccess(email);
    expect(first.status).toBe(200);
    const me = MeResponse.parse(first.body);
    expect(me.registered).toBe(false);
    expect(me.user.name).toBe(email);
    expect(await row(email)).toMatchObject({ name: email, registered_at: null });
    expect((await row(email))!.created_at).toBeInstanceOf(Date);

    const put = await call('PUT', '/api/me/profile', first.who, { name: '  Ada Lovelace ' });
    expect(put.status).toBe(200);
    expect(put.headers.get('cache-control')).toBe('private, no-store');
    const after = MeResponse.parse(await put.json());
    expect(after.user.name).toBe('Ada Lovelace');
    expect(after).not.toHaveProperty('registered');
    const registeredAt = (await row(email))!.registered_at;
    expect(registeredAt).toBeInstanceOf(Date);

    const again = await (await call('GET', '/api/me', first.who)).json();
    expect(again).not.toHaveProperty('registered');

    expect((await call('PUT', '/api/me/profile', first.who, { name: 'Ada King' })).status).toBe(200);
    expect(await row(email)).toMatchObject({ name: 'Ada King', registered_at: registeredAt });
  });

  it('a user created with a real name (seed, owner) counts as registered: no registered field', async () => {
    const { body } = await viaAccess(EDITOR.email);
    expect(body).not.toHaveProperty('registered');
    expect(isRegistered({ email: 'a@b.test', name: ' A@B.test ', registeredAt: null })).toBe(false);
    expect(isRegistered({ email: 'a@b.test', name: 'Ann', registeredAt: null })).toBe(true);
    expect(isRegistered({ email: 'a@b.test', name: 'a@b.test', registeredAt: new Date() })).toBe(true);
  });

  it('422 for a bad name, 401 signed out, 403 without the CSRF token; nothing is written', async () => {
    const email = 'bad.names@example.test';
    const { who } = await viaAccess(email);
    for (const name of ['', '   ', 'x'.repeat(121), 'two\nlines']) {
      const res = await call('PUT', '/api/me/profile', who, { name });
      expect(res.status, JSON.stringify(name)).toBe(422);
    }
    expect((await call('PUT', '/api/me/profile', who, {})).status).toBe(422);
    expect((await call('PUT', '/api/me/profile', undefined, { name: 'Eve' })).status).toBe(401);
    expect((await call('PUT', '/api/me/profile', who, { name: 'Eve' }, false)).status).toBe(403);
    expect(await row(email)).toMatchObject({ name: email, registered_at: null });
  });
});

describe('last seen (touch_user)', () => {
  it('an Access sign-in sets last_seen_at; /api/me touches it at most once per interval per session', async () => {
    const email = 'seen@example.test';
    const { who } = await viaAccess(email);
    const signedIn = (await row(email))!.last_seen_at;
    expect(signedIn).toBeInstanceOf(Date);

    // the sign-in's own /api/me counted for this session: inside the interval the session writes nothing, even when the
    // stored time is old
    await h.test.query(`update app_user set last_seen_at = now() - interval '1 day' where email = $1`, [email]);
    const old = (await row(email))!.last_seen_at!;
    h.clock.set(new Date(Date.now() + TOUCH_INTERVAL_MS - 60_000));
    expect((await call('GET', '/api/me', who)).status).toBe(200);
    expect((await row(email))!.last_seen_at).toEqual(old);

    // past the interval the session touches again
    h.clock.set(new Date(Date.now() + TOUCH_INTERVAL_MS + 60_000));
    expect((await call('GET', '/api/me', who)).status).toBe(200);
    const touched = (await row(email))!.last_seen_at!;
    expect(touched.getTime()).toBeGreaterThan(old.getTime());

    // and the SQL itself skips a write inside the interval, whatever the session memo says
    h.clock.set(new Date(Date.now() + 3 * TOUCH_INTERVAL_MS));
    expect((await call('GET', '/api/me', who)).status).toBe(200);
    expect((await row(email))!.last_seen_at).toEqual(touched);
  });
});

describe('GET /api/admin/users: platform administrators only', () => {
  it('401 signed out, 403 for anyone else; the administrator sees everyone with registration, last seen and companies', async () => {
    expect((await call('GET', '/api/admin/users')).status).toBe(401);
    const editor = await viaAccess(EDITOR.email);
    expect((await call('GET', '/api/admin/users', editor.who)).status).toBe(403);

    const admin = await viaAccess(DEMO.email);
    const res = await call('GET', '/api/admin/users', admin.who);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { users } = AdminUsersResponse.parse(await res.json());
    const by = new Map(users.map((u) => [u.email, u]));
    expect(by.get(DEMO.email)).toMatchObject({ name: DEMO.name, registered: true, companies: expect.any(Number) });
    expect(by.get(DEMO.email)!.lastSeenAt).not.toBeNull();
    expect(by.get(DEMO.email)!.companies).toBeGreaterThan(0);
    expect(by.get('new.person@example.test')).toMatchObject({ name: 'Ada King', registered: true, companies: 0 });
    expect(by.get('new.person@example.test')!.registeredAt).not.toBeNull();
    expect(by.get('bad.names@example.test')).toMatchObject({ registered: false, registeredAt: null });
    // most recently seen first, never seen last
    const seen = users.map((u) => u.lastSeenAt);
    const firstNull = seen.indexOf(null);
    if (firstNull >= 0) expect(seen.slice(firstNull).every((s) => s === null)).toBe(true);
    const dated = seen.filter((s): s is string => s !== null);
    expect([...dated].sort().reverse()).toEqual(dated);
  });
});

describe('feedback form on /api/me', () => {
  it('sends feedbackUrl and the labels of the viewer’s own tenants (plus * and -) when FEEDBACK_FORM_URL is set', async () => {
    const me = MeResponse.parse((await viaAccess(EDITOR.email)).body);
    expect(me.feedbackUrl).toBe(FORM);
    expect(me.memberships.map((m) => m.tenantSlug)).toContain('ta');
    expect(me.feedbackTenantLabels).toEqual({ ta: 'Tenant A label', '*': 'Another company', '-': 'Landing page' });
    // a user with no membership never sees another tenant's slug
    const outsider = MeResponse.parse((await viaAccess('outsider@example.test')).body);
    expect(outsider.memberships).toEqual([]);
    expect(outsider.feedbackTenantLabels).toEqual({ '*': 'Another company', '-': 'Landing page' });
    expect(labelsFor({ a: 'A', b: 'B', '*': 'X' }, ['b', 'zz'])).toEqual({ b: 'B', '*': 'X' });
  });
});
