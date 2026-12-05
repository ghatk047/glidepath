import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Manual migration 0011_user_registration.sql: app_user gains registered_at, last_seen_at and created_at; the app role
 * still only reads app_user and writes it through register_user and touch_user; list_users_for_admin counts every
 * user's memberships across tenants through an owner-only policy. Every call is made as glidepath_app (SET LOCAL
 * ROLE on a superuser connection) with the settings the app would have.
 */

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const MV = id('b001');
const ANA = id('f1');
const BEN = id('f2');
const NEW = id('f3');
const T1 = id('31');
const T2 = id('32');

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

const user = async (uid: string) =>
  (
    await admin.query<{ name: string; registered_at: Date | null; last_seen_at: Date | null; created_at: Date | null }>(
      `select name, registered_at, last_seen_at, created_at from app_user where id = $1`,
      [uid],
    )
  ).rows[0]!;

beforeAll(async () => {
  db = await withTestDatabase();
  const u = new URL(db.adminUrl);
  u.pathname = `/${db.database}`;
  admin = new pg.Client({ connectionString: u.toString() });
  await admin.connect();
  await db.withClient(async (c) => {
    await c.query(`insert into model_version (id, semver, status, notes, created_at) values ($1, '1.0.0', 'published', 'test', '2026-09-01')`, [MV]);
    await c.query(
      `insert into app_user (id, email, name) values ($1, 'ana@example.test', 'Ana'), ($2, 'ben@example.test', 'Ben'),
         ($3, 'new@example.test', 'new@example.test')`,
      [ANA, BEN, NEW],
    );
    for (const [t, slug] of [[T1, 'one'], [T2, 'two']] as const) {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [t]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at)
         values ($1, $2, $3, 'USD', 2026, 2027, 'calendar', null, $4, 'active', now())`,
        [t, slug, `Tenant ${slug}`, MV],
      );
      await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'owner')`, [t, ANA]);
      if (t === T1) await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'viewer')`, [t, BEN]);
      await c.query('commit');
    }
  });
}, 180_000);

afterAll(async () => {
  await admin?.end();
  await db?.close();
});

describe('0011_user_registration', () => {
  it('catalog: three nullable timestamptz columns (created_at defaults to now()), app_user still SELECT only for glidepath_app, the definer functions have a fixed search_path and no PUBLIC execute', async () => {
    const cols = await db.query<{ column_name: string; udt_name: string; is_nullable: string; column_default: string | null }>(
      `select column_name, udt_name, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'app_user' order by ordinal_position`,
    );
    expect(cols.rows).toEqual([
      { column_name: 'id', udt_name: 'uuid', is_nullable: 'NO', column_default: null },
      { column_name: 'email', udt_name: 'citext', is_nullable: 'NO', column_default: null },
      { column_name: 'name', udt_name: 'text', is_nullable: 'NO', column_default: null },
      { column_name: 'registered_at', udt_name: 'timestamptz', is_nullable: 'YES', column_default: null },
      { column_name: 'last_seen_at', udt_name: 'timestamptz', is_nullable: 'YES', column_default: null },
      { column_name: 'created_at', udt_name: 'timestamptz', is_nullable: 'YES', column_default: 'now()' },
    ]);
    const has = async (priv: string): Promise<boolean> =>
      (await db.query<{ ok: boolean }>(`select has_table_privilege('glidepath_app', 'app_user', $1) as ok`, [priv])).rows[0]!.ok;
    expect(await has('SELECT')).toBe(true);
    for (const priv of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) expect(await has(priv), priv).toBe(false);

    const fns = await db.query<{ name: string; config: string[]; public_exec: boolean; app_exec: boolean; definer: boolean }>(
      `select p.proname as name, p.proconfig as config, p.prosecdef as definer,
              has_function_privilege('public', p.oid, 'EXECUTE') as public_exec, has_function_privilege('glidepath_app', p.oid, 'EXECUTE') as app_exec
         from pg_proc p where p.proname in ('register_user', 'touch_user', 'list_users_for_admin') order by 1`,
    );
    expect(fns.rows.map((f) => f.name)).toEqual(['list_users_for_admin', 'register_user', 'touch_user']);
    for (const f of fns.rows) {
      expect(f, f.name).toMatchObject({ definer: true, config: ['search_path=pg_catalog, public, pg_temp'], public_exec: false, app_exec: true });
    }
    const pol = await db.query(
      `select roles::text as roles, cmd, qual from pg_policies where tablename = 'tenant_membership' and policyname = 'tenant_membership_admin_list_read'`,
    );
    expect(pol.rows).toEqual([
      { roles: `{${db.role}}`, cmd: 'SELECT', qual: `(current_setting('glidepath.definer'::text, true) = 'list_users_for_admin'::text)` },
    ]);
  });

  it('a new row gets created_at; glidepath_app cannot write app_user directly (42501), and the flag shows it no other tenant’s memberships', async () => {
    expect((await user(NEW)).created_at).toBeInstanceOf(Date);
    await asApp({ user: ANA }, async (q) => {
      for (const sql of [
        `update app_user set registered_at = now()`,
        `update app_user set name = 'x' where id = '${ANA}'`,
        `insert into app_user (id, email, name) values (gen_random_uuid(), 'evil@example.test', 'Evil')`,
        `delete from app_user`,
      ]) {
        await q('savepoint s');
        expect(await pgCode(q(sql)), sql).toBe('42501');
        await q('rollback to savepoint s');
      }
    });
    await asApp({ tenant: T1, user: BEN, definer: 'list_users_for_admin' }, async (q) => {
      expect((await q(`select count(*)::int as n from tenant_membership where tenant_id <> $1`, [T1])).rows).toEqual([{ n: 0 }]);
    });
  });

  it('register_user: trims, 1-120 characters on one line; the first call sets registered_at (true), later calls only rename (false)', async () => {
    await asApp({ user: NEW }, async (q) => {
      for (const [name, code] of [
        ['', '22023'],
        ['   ', '22023'],
        ['x'.repeat(121), '22023'],
        ['two\nlines', '22023'],
        ['cr\rhere', '22023'],
        [null, '22023'],
      ] as const) {
        await q('savepoint s');
        expect(await pgCode(q(`select register_user($1, $2)`, [NEW, name])), String(name)).toBe(code);
        await q('rollback to savepoint s');
      }
      await q('savepoint s');
      expect(await pgCode(q(`select register_user($1, 'Ghost')`, [id('ff')]))).toBe('23503');
      await q('rollback to savepoint s');
      expect((await q(`select register_user($1, $2) as first`, [NEW, '  Nia New  '])).rows).toEqual([{ first: true }]);
    }, true);
    const first = await user(NEW);
    expect(first.name).toBe('Nia New');
    expect(first.registered_at).toBeInstanceOf(Date);
    await asApp({ user: NEW }, async (q) => {
      expect((await q(`select register_user($1, $2) as first`, [NEW, 'x'.repeat(120)])).rows).toEqual([{ first: false }]);
    }, true);
    expect(await user(NEW)).toMatchObject({ name: 'x'.repeat(120), registered_at: first.registered_at });
  });

  it('touch_user: writes when never seen or older than the interval, else nothing; an unknown user is a no-op; a negative interval is 22023', async () => {
    const touch = (q: Q, uid: string, every: string) =>
      q<{ t: boolean }>(`select touch_user($1, $2::interval) as t`, [uid, every]).then((r) => r.rows[0]!.t);
    await asApp({}, async (q) => {
      expect(await touch(q, BEN, '15 minutes')).toBe(true);
    }, true);
    const seen = (await user(BEN)).last_seen_at!;
    expect(seen).toBeInstanceOf(Date);
    await asApp({}, async (q) => {
      expect(await touch(q, BEN, '15 minutes')).toBe(false);
      expect(await touch(q, id('ff'), '15 minutes')).toBe(false);
      await q('savepoint s');
      expect(await pgCode(touch(q, BEN, '-1 minute'))).toBe('22023');
      await q('rollback to savepoint s');
    }, true);
    expect((await user(BEN)).last_seen_at).toEqual(seen);
    await admin.query(`update app_user set last_seen_at = now() - interval '1 hour' where id = $1`, [BEN]);
    await asApp({}, async (q) => {
      expect(await touch(q, BEN, '15 minutes')).toBe(true);
    }, true);
    expect((await user(BEN)).last_seen_at!.getTime()).toBeGreaterThan(seen.getTime() - 1);
  });

  it('list_users_for_admin: every user with their membership count across tenants, most recently seen first; the caller keeps its settings', async () => {
    await admin.query(`update app_user set last_seen_at = now() - interval '2 hours' where id = $1`, [ANA]);
    await admin.query(`update app_user set last_seen_at = now() - interval '1 minute' where id = $1`, [BEN]);
    await admin.query(`update app_user set last_seen_at = null where id = $1`, [NEW]);
    await asApp({ tenant: T2, user: ANA, definer: 'caller' }, async (q) => {
      const rows = (await q<{ email: string; name: string; memberships: number; registered_at: Date | null }>(
        `select email, name, memberships, registered_at from list_users_for_admin()`,
      )).rows;
      expect(rows.map((r) => [r.email, r.memberships])).toEqual([
        ['ben@example.test', 1],
        ['ana@example.test', 2],
        ['new@example.test', 0],
      ]);
      expect(rows[2]!.registered_at).toBeInstanceOf(Date);
      expect(
        (await q(`select current_setting('app.tenant_id', true) as t, current_setting('glidepath.definer', true) as d`)).rows,
      ).toEqual([{ t: T2, d: 'caller' }]);
      // without the function, the app still sees only the tenant of app.tenant_id
      expect((await q(`select count(*)::int as n from tenant_membership`)).rows).toEqual([{ n: 1 }]);
    });
  });
});
