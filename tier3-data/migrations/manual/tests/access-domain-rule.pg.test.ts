import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Manual migration 0010_access_domain_rule.sql: e-mail domain -> tenant access rules (global, SELECT-only for
 * glidepath_app) and the three SECURITY DEFINER functions the app role writes them and applies them with. Every call
 * is made as glidepath_app (SET LOCAL ROLE on a superuser connection) with the settings the app would have.
 */

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const MV = id('a001');
const ADMIN = id('e1');
const GMAIL = id('e2');
const BP = id('e3');
const OTHER = id('e4');
const MEMBER = id('e5');
const TENANTS = [
  { id: id('1'), slug: 'aa', lifecycle: 'ready', createdBy: null },
  { id: id('2'), slug: 'bp', lifecycle: 'ready', createdBy: ADMIN },
  { id: id('3'), slug: 'united-airlines', lifecycle: 'ready', createdBy: ADMIN },
  { id: id('4'), slug: 'brew', lifecycle: 'brewing', createdBy: ADMIN },
  { id: id('5'), slug: 'fail', lifecycle: 'failed', createdBy: null },
] as const;
const T = Object.fromEntries(TENANTS.map((t) => [t.slug, t.id])) as Record<(typeof TENANTS)[number]['slug'], string>;

let db: TestDatabase;
let admin: pg.Client;

type Q = <R extends pg.QueryResultRow = Record<string, unknown>>(text: string, values?: unknown[]) => Promise<pg.QueryResult<R>>;
type Settings = { tenant?: string; user?: string; definer?: string };

/** One transaction as glidepath_app with the app's settings; rolled back unless `commit`. */
async function asApp<T>(s: Settings, fn: (q: Q) => Promise<T>, commit = false): Promise<T> {
  const q: Q = (text, values) => admin.query(text, values as unknown[]);
  await q('begin');
  try {
    await q('set local role glidepath_app');
    await q(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('glidepath.definer', $3, true)`, [
      s.tenant ?? '', s.user ?? '', s.definer ?? '',
    ]);
    const out = await fn(q);
    await q(commit ? 'commit' : 'rollback');
    return out;
  } catch (e) {
    await q('rollback');
    throw e;
  }
}

async function pgCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? 'error';
  }
  throw new Error('expected a Postgres error');
}

const settings = async (q: Q) =>
  (await q<{ t: string; d: string }>(`select current_setting('app.tenant_id', true) as t, current_setting('glidepath.definer', true) as d`)).rows[0];

/** The memberships of `user` (superuser read, no RLS), as `slug:role`. */
async function membershipsOf(user: string): Promise<string[]> {
  const r = await admin.query<{ m: string }>(
    `select t.slug || ':' || m.role as m from tenant_membership m join tenant t on t.id = m.tenant_id where m.user_id = $1 order by 1`,
    [user],
  );
  return r.rows.map((x) => x.m);
}

const put = (q: Q, domain: string, slug: string, role: string, actor = ADMIN) =>
  q(`select access_domain_rule_put($1, $2, $3::tenant_membership_role, $4)`, [domain, slug, role, actor]);
const sync = async (q: Q, user: string): Promise<number> =>
  (await q<{ n: number }>(`select access_domain_sync($1) as n`, [user])).rows[0]!.n;

beforeAll(async () => {
  db = await withTestDatabase();
  const u = new URL(db.adminUrl);
  u.pathname = `/${db.database}`;
  admin = new pg.Client({ connectionString: u.toString() });
  await admin.connect();
  await db.withClient(async (c) => {
    await c.query(`insert into model_version (id, semver, status, notes, created_at) values ($1, '1.0.0', 'published', 'test', '2026-09-01')`, [MV]);
    await c.query(
      `insert into app_user (id, email, name) values ($1, 'admin@example.test', 'Admin'), ($2, 'Someone@Gmail.com', 'G'),
         ($3, 'pat@bp.com', 'Pat'), ($4, 'x@other.test', 'X'), ($5, 'member@gmail.com', 'M')`,
      [ADMIN, GMAIL, BP, OTHER, MEMBER],
    );
    for (const t of TENANTS) {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [t.id]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at, lifecycle, created_by)
         values ($1, $2, $3, 'USD', 2026, 2027, 'calendar', null, $4, 'active', now(), $5, $6)`,
        [t.id, t.slug, `Tenant ${t.slug}`, MV, t.lifecycle, t.createdBy],
      );
      await c.query('commit');
    }
    // MEMBER is a viewer of aa already: a rule never changes that role
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [T.aa]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'viewer')`, [T.aa, MEMBER]);
    await c.query('commit');
  });
}, 180_000);

afterAll(async () => {
  await admin?.end();
  await db?.close();
});

describe('0010_access_domain_rule', () => {
  it('catalog: global table (no RLS, no tenant_id), SELECT only for glidepath_app; the definer functions have a fixed search_path and no PUBLIC execute', async () => {
    const cols = await db.query<{ column_name: string; udt_name: string; is_nullable: string; column_default: string | null }>(
      `select column_name, udt_name, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'access_domain_rule' order by ordinal_position`,
    );
    expect(cols.rows).toEqual([
      { column_name: 'domain', udt_name: 'citext', is_nullable: 'NO', column_default: null },
      { column_name: 'tenant_slug', udt_name: 'text', is_nullable: 'NO', column_default: null },
      { column_name: 'role', udt_name: 'tenant_membership_role', is_nullable: 'NO', column_default: `'editor'::tenant_membership_role` },
      { column_name: 'created_at', udt_name: 'timestamptz', is_nullable: 'NO', column_default: 'now()' },
      { column_name: 'created_by', udt_name: 'uuid', is_nullable: 'YES', column_default: null },
    ]);
    expect((await db.query(`select relrowsecurity as rls from pg_class where oid = 'access_domain_rule'::regclass`)).rows).toEqual([{ rls: false }]);
    const has = async (priv: string): Promise<boolean> =>
      (await db.query<{ ok: boolean }>(`select has_table_privilege('glidepath_app', 'access_domain_rule', $1) as ok`, [priv])).rows[0]!.ok;
    expect(await has('SELECT')).toBe(true);
    for (const priv of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) expect(await has(priv), priv).toBe(false);

    const fns = await db.query<{ name: string; config: string[]; public_exec: boolean; app_exec: boolean; definer: boolean }>(
      `select p.proname as name, p.proconfig as config, p.prosecdef as definer,
              has_function_privilege('public', p.oid, 'EXECUTE') as public_exec, has_function_privilege('glidepath_app', p.oid, 'EXECUTE') as app_exec
         from pg_proc p where p.proname like 'access\\_domain\\_%' order by 1`,
    );
    expect(fns.rows.map((f) => f.name)).toEqual(['access_domain_rule_delete', 'access_domain_rule_put', 'access_domain_sync']);
    for (const f of fns.rows) {
      expect(f, f.name).toMatchObject({ definer: true, config: ['search_path=pg_catalog, public, pg_temp'], public_exec: false, app_exec: true });
    }
    // the owner-only read policy on tenant, keyed on the function's flag
    const pol = await db.query(
      `select roles::text as roles, cmd, qual from pg_policies where tablename = 'tenant' and policyname = 'tenant_access_sync_read'`,
    );
    expect(pol.rows).toEqual([
      { roles: `{${db.role}}`, cmd: 'SELECT', qual: `(current_setting('glidepath.definer'::text, true) = 'access_domain_sync'::text)` },
    ]);
  });

  it('glidepath_app cannot write the table directly (42501), and its flag shows it no tenant it is not in', async () => {
    await asApp({ tenant: T.aa }, async (q) => {
      for (const sql of [
        `insert into access_domain_rule (domain, tenant_slug) values ('evil.test', '*')`,
        `update access_domain_rule set role = 'viewer'`,
        `delete from access_domain_rule`,
        `truncate access_domain_rule`,
      ]) {
        await q('savepoint s');
        expect(await pgCode(q(sql)), sql).toBe('42501');
        await q('rollback to savepoint s');
      }
    });
    await asApp({ tenant: T.aa, definer: 'access_domain_sync' }, async (q) => {
      expect((await q(`select slug from tenant`)).rows).toEqual([{ slug: 'aa' }]);
    });
  });

  it('put: validates domain, slug, role and actor; lower-cases the domain; an upsert changes only the role', async () => {
    await asApp({}, async (q) => {
      for (const [domain, slug, role, actor, code] of [
        ['not a domain', '*', 'editor', ADMIN, '22023'],
        ['localhost', '*', 'editor', ADMIN, '22023'],
        ['-bad.com', '*', 'editor', ADMIN, '22023'],
        ['bp.com', 'Bad_Slug', 'editor', ADMIN, '22023'],
        ['bp.com', '**', 'editor', ADMIN, '22023'],
        ['bp.com', 'bp', 'owner', ADMIN, '22023'],
        ['bp.com', 'bp', 'editor', id('ff'), '23503'],
      ] as const) {
        await q('savepoint s');
        expect(await pgCode(put(q, domain, slug, role, actor)), `${domain} ${slug} ${role}`).toBe(code);
        await q('rollback to savepoint s');
      }
      await put(q, '  BP.com ', 'bp', 'editor');
      await put(q, 'bp.com', 'bp', 'viewer', OTHER);
      expect((await q(`select domain::text, tenant_slug, role::text, created_by from access_domain_rule`)).rows).toEqual([
        { domain: 'bp.com', tenant_slug: 'bp', role: 'viewer', created_by: ADMIN },
      ]);
    });
    // the table's own CHECKs, as the owner
    for (const [domain, slug, role] of [
      ['UPPER.com', '*', 'editor'],
      ['bp.com', 'Bad', 'editor'],
      ['bp.com', 'bp', 'owner'],
    ] as const) {
      const code = await db.withClient(async (c) => {
        await c.query('begin');
        try {
          await c.query(`insert into access_domain_rule (domain, tenant_slug, role) values ($1, $2, $3)`, [domain, slug, role]);
          return null;
        } catch (e) {
          return (e as { code?: string }).code ?? 'error';
        } finally {
          await c.query('rollback');
        }
      });
      expect(code, `${domain} ${slug} ${role}`).toBe('23514');
    }
  });

  it('delete: true when a rule was removed, false when there was none', async () => {
    await asApp({}, async (q) => {
      await put(q, 'bp.com', 'bp', 'editor');
      expect((await q(`select access_domain_rule_delete('BP.com', 'bp') as ok`)).rows).toEqual([{ ok: true }]);
      expect((await q(`select access_domain_rule_delete('bp.com', 'bp') as ok`)).rows).toEqual([{ ok: false }]);
      expect((await q(`select count(*)::int as n from access_domain_rule`)).rows).toEqual([{ n: 0 }]);
    });
  });

  it('sync: * joins every ready tenant (not brewing or failed), a slug rule joins its one tenant, other domains get nothing; idempotent; the caller keeps its settings', async () => {
    await asApp({}, async (q) => {
      await put(q, 'gmail.com', '*', 'editor');
      await put(q, 'gmail.com', 'bp', 'viewer'); // a slug rule wins over * for its tenant
      await put(q, 'bp.com', 'bp', 'editor');
      await put(q, 'bp.com', 'brew', 'editor'); // brewing: not joined
    }, true);
    try {
      await asApp({ tenant: T.aa, user: GMAIL, definer: 'caller' }, async (q) => {
        expect(await sync(q, GMAIL)).toBe(3);
        expect(await settings(q)).toEqual({ t: T.aa, d: 'caller' });
        expect(await sync(q, GMAIL)).toBe(0);
        expect(await sync(q, BP)).toBe(1);
        expect(await sync(q, OTHER)).toBe(0);
        // an existing membership keeps its role; the others are added
        expect(await sync(q, MEMBER)).toBe(2);
        await q('savepoint s');
        expect(await pgCode(q(`select access_domain_sync($1)`, [id('ff')]))).toBe('23503');
        await q('rollback to savepoint s');
        expect(await settings(q)).toEqual({ t: T.aa, d: 'caller' });
      }, true);
      expect(await membershipsOf(GMAIL)).toEqual(['aa:editor', 'bp:viewer', 'united-airlines:editor']);
      expect(await membershipsOf(BP)).toEqual(['bp:editor']);
      expect(await membershipsOf(OTHER)).toEqual([]);
      expect(await membershipsOf(MEMBER)).toEqual(['aa:viewer', 'bp:viewer', 'united-airlines:editor']);

      // a tenant that becomes ready later is joined by the next sync
      await db.withClient(async (c) => {
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [T.brew]);
        await c.query(`update tenant set lifecycle = 'ready'`);
        await c.query('commit');
      });
      await asApp({}, async (q) => {
        expect(await sync(q, GMAIL)).toBe(1);
        expect(await sync(q, BP)).toBe(1);
      }, true);
      expect(await membershipsOf(BP)).toEqual(['bp:editor', 'brew:editor']);

      // removing a rule keeps the memberships it granted
      await asApp({}, async (q) => {
        await q(`select access_domain_rule_delete('gmail.com', '*')`);
        expect(await sync(q, GMAIL)).toBe(0);
      }, true);
      expect(await membershipsOf(GMAIL)).toEqual(['aa:editor', 'bp:viewer', 'brew:editor', 'united-airlines:editor']);
    } finally {
      await admin.query(`delete from access_domain_rule`);
    }
  });
});
