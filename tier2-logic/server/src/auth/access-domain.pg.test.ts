import { DomainAccessResponse, MeResponse } from '@glidepath/api-contract';
import type { TestDatabase } from '@glidepath/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_JWT_HEADER, DOMAIN_SYNC_INTERVAL_MS } from './access';
import { CSRF_COOKIE, CSRF_HEADER, sessionCookieName } from './cookies';
import { startFakeAccess } from './testing/fake-access';
import type { FakeAccess } from './testing/fake-access';
import { DEMO, EDITOR, MODEL_VERSION, cookiesOf, startAuthHarness } from './testing/harness';
import type { AuthHarness } from './testing/harness';
import { tenantIdForSlug } from './tenant-ids';

/**
 * E-mail domain -> tenant access (manual migration 0010) at the server: the platform administrators'
 * `/api/admin/domain-access` routes (PLATFORM_ADMIN_EMAILS only, CSRF like every mutation), `admin` on `/api/me`, and
 * what the Cloudflare Access sign-in does with the rules (auth/access.ts): a new user joins the ready tenants their
 * domain's rules grant (`*`: all of them, user-created ones included), ACCESS_AUTO_TENANTS only when that left them
 * with none, a domain with a rule passes ACCESS_ALLOWED_DOMAINS, and a signed-in session picks up a tenant that
 * became ready later at its next sync (at most once per DOMAIN_SYNC_INTERVAL_MS).
 */

/** Besides the fixture's `ta` and `tb` (ready, seeded): `aa` seeded, `bp` and `united-airlines` made by a user, `brew` brewing. */
const TENANTS = [
  { slug: 'aa', lifecycle: 'ready', createdBy: null },
  { slug: 'bp', lifecycle: 'ready', createdBy: DEMO.id },
  { slug: 'united-airlines', lifecycle: 'ready', createdBy: DEMO.id },
  { slug: 'brew', lifecycle: 'brewing', createdBy: DEMO.id },
] as const;

async function seedTenants(db: TestDatabase): Promise<void> {
  await db.withClient(async (c) => {
    for (const t of TENANTS) {
      const id = tenantIdForSlug(t.slug);
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at, lifecycle, created_by)
         values ($1, $2, $3, 'USD', 2026, 2027, 'calendar', null, $4, 'active', now(), $5, $6)`,
        [id, t.slug, `Tenant ${t.slug}`, MODEL_VERSION, t.lifecycle, t.createdBy],
      );
      await c.query('commit');
    }
  });
}

let fake: FakeAccess;
let h: AuthHarness;

beforeAll(async () => {
  fake = await startFakeAccess();
  h = await startAuthHarness({
    env: fake.env({
      ACCESS_AUTO_TENANTS: 'aa',
      ACCESS_ALLOWED_DOMAINS: 'gmail.com,infosys.com,example.test',
      PLATFORM_ADMIN_EMAILS: ` ${DEMO.email.toUpperCase()} `,
    }),
    accessCertsUrl: fake.certsUrl,
    seed: seedTenants,
  });
}, 120_000);

afterEach(() => h.clock.set(null));

afterAll(async () => {
  await h?.close();
  await fake?.close();
});

interface Signed {
  status: number;
  body: unknown;
  /** Cookie header of the session the answer opened (or of `cookie` when it kept it). */
  cookie: string | null;
  csrf: string | null;
}

/** GET /api/me through Access as `email`, optionally with an existing session cookie. */
async function viaAccess(email: string, cookie?: string): Promise<Signed> {
  const res = await h.app.request('/api/me', {
    headers: { [ACCESS_JWT_HEADER]: await fake.sign(email), ...(cookie ? { cookie } : {}) },
  });
  const jar = cookiesOf(res);
  const name = sessionCookieName(h.auth.settings);
  const session = jar.get(name)?.value;
  const csrf = jar.get(CSRF_COOKIE)?.value ?? null;
  return {
    status: res.status,
    body: res.status === 200 ? await res.json() : null,
    cookie: session && csrf ? `${name}=${encodeURIComponent(session)}; ${CSRF_COOKIE}=${csrf}` : (cookie ?? null),
    csrf,
  };
}

const memberships = (body: unknown): string[] =>
  MeResponse.parse(body).memberships.map((m) => `${m.tenantSlug}:${m.role}`).sort();

/** A signed-in admin (DEMO, through Access): cookie and CSRF token. */
async function signedIn(email: string): Promise<{ cookie: string; csrf: string }> {
  const s = await viaAccess(email);
  if (!s.cookie || !s.csrf) throw new Error(`no session for ${email}: ${s.status}`);
  return { cookie: s.cookie, csrf: s.csrf };
}

function call(method: 'GET' | 'PUT' | 'DELETE', path: string, who?: { cookie: string; csrf: string }, body?: unknown, csrf = true) {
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

const PATH = '/api/admin/domain-access';

describe('/api/admin/domain-access: platform administrators only', () => {
  it('/api/me says admin: true for an address of PLATFORM_ADMIN_EMAILS (any case), and nothing for anyone else', async () => {
    const admin = await viaAccess(DEMO.email);
    expect(admin.status).toBe(200);
    expect(MeResponse.parse(admin.body).admin).toBe(true);
    const other = await viaAccess(EDITOR.email);
    expect(other.body).not.toHaveProperty('admin');
  });

  it('401 signed out, 403 for a user who is not an administrator, 403 without the CSRF token', async () => {
    expect((await call('GET', PATH)).status).toBe(401);
    const editor = await signedIn(EDITOR.email);
    expect((await call('GET', PATH, editor)).status).toBe(403);
    expect((await call('PUT', PATH, editor, { domain: 'evil.test', tenant: '*', role: 'editor' })).status).toBe(403);
    expect((await call('DELETE', `${PATH}?domain=gmail.com&tenant=*`, editor)).status).toBe(403);
    const admin = await signedIn(DEMO.email);
    expect((await call('PUT', PATH, admin, { domain: 'evil.test', tenant: '*', role: 'editor' }, false)).status).toBe(403);
    expect(DomainAccessResponse.parse(await (await call('GET', PATH, admin)).json()).rules).toEqual([]);
  });

  it('PUT adds a rule or changes its role, DELETE removes it; each answers the whole list; bad input is 422', async () => {
    const admin = await signedIn(DEMO.email);
    const put = async (rule: unknown) => call('PUT', PATH, admin, rule);
    expect((await put({ domain: 'Example.COM', tenant: 'bp', role: 'viewer' })).status).toBe(200);
    const changed = await put({ domain: 'example.com', tenant: 'bp', role: 'advisor' });
    expect(DomainAccessResponse.parse(await changed.json()).rules).toEqual([{ domain: 'example.com', tenant: 'bp', role: 'advisor' }]);
    for (const bad of [
      { domain: 'example.com', tenant: 'bp', role: 'owner' },
      { domain: 'not a domain', tenant: '*', role: 'editor' },
      { domain: 'example.com', tenant: 'Bad_Slug', role: 'editor' },
    ]) {
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(422);
    }
    const del = await call('DELETE', `${PATH}?domain=example.com&tenant=bp`, admin);
    expect(del.status).toBe(200);
    expect(DomainAccessResponse.parse(await del.json()).rules).toEqual([]);
    // removing what is not there is not an error
    expect((await call('DELETE', `${PATH}?domain=example.com&tenant=bp`, admin)).status).toBe(200);
    expect(h.lines.some((l) => l.includes('admin: domain access rule set'))).toBe(true);
  });
});

describe('Access sign-in applies the rules', () => {
  beforeAll(async () => {
    const admin = await signedIn(DEMO.email);
    for (const rule of [
      { domain: 'gmail.com', tenant: '*', role: 'editor' },
      { domain: 'bp.com', tenant: 'bp', role: 'editor' },
      { domain: 'united.com', tenant: 'united-airlines', role: 'viewer' },
      // a rule for a tenant that is not there yet (imported later)
      { domain: 'later.example', tenant: 'not-yet', role: 'editor' },
    ]) {
      const res = await call('PUT', PATH, admin, rule);
      if (res.status !== 200) throw new Error(`PUT ${JSON.stringify(rule)}: ${res.status}`);
    }
  });

  it('gmail.com (*): every ready tenant, user-created ones included, never the brewing one; no ACCESS_AUTO_TENANTS on top', async () => {
    const s = await viaAccess('someone.new@gmail.com');
    expect(s.status).toBe(200);
    expect(memberships(s.body)).toEqual(['aa:editor', 'bp:editor', 'ta:editor', 'tb:editor', 'united-airlines:editor']);
  });

  it('bp.com and united.com pass ACCESS_ALLOWED_DOMAINS because a rule names them, and see only their tenant', async () => {
    const bp = await viaAccess('pat@bp.com');
    expect(bp.status).toBe(200);
    expect(memberships(bp.body)).toEqual(['bp:editor']);
    const ua = await viaAccess('lee@united.com');
    expect(memberships(ua.body)).toEqual(['united-airlines:viewer']);
  });

  it('a domain whose rules grant nothing yet gets nothing: no ACCESS_AUTO_TENANTS fallback for a domain the administrators named', async () => {
    const s = await viaAccess('first@later.example');
    expect(s.status).toBe(200);
    expect(memberships(s.body)).toEqual([]);
  });

  it('a domain with no rule: ACCESS_AUTO_TENANTS when it is allowed, refused when it is not', async () => {
    expect(memberships((await viaAccess('dev@infosys.com')).body)).toEqual(['aa:editor']);
    expect((await viaAccess('someone@example.org')).status).toBe(401);
  });

  it('a signed-in session picks up a tenant that became ready, at its next sync (at most once a minute)', async () => {
    const t0 = new Date();
    h.clock.set(t0);
    const first = await viaAccess('later@gmail.com');
    expect(memberships(first.body)).not.toContain('brew:editor');
    // the same session: synced now, then not again within the interval
    await viaAccess('later@gmail.com', first.cookie!);
    await h.test.withClient(async (c) => {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantIdForSlug('brew')]);
      await c.query(`update tenant set lifecycle = 'ready'`);
      await c.query('commit');
    });
    const soon = await viaAccess('later@gmail.com', first.cookie!);
    expect(memberships(soon.body)).not.toContain('brew:editor');
    h.clock.set(new Date(t0.getTime() + DOMAIN_SYNC_INTERVAL_MS + 1_000));
    const later = await viaAccess('later@gmail.com', first.cookie!);
    expect(later.status).toBe(200);
    expect(memberships(later.body)).toContain('brew:editor');
  });

  it('removing a rule keeps the memberships it granted', async () => {
    const bp = await signedIn('pat@bp.com');
    const admin = await signedIn(DEMO.email);
    expect((await call('DELETE', `${PATH}?domain=bp.com&tenant=bp`, admin)).status).toBe(200);
    const me = await h.app.request('/api/me', { headers: { cookie: bp.cookie } });
    expect(memberships(await me.json())).toEqual(['bp:editor']);
  });
});
