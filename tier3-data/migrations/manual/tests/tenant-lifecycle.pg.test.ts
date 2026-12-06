import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * TEN-01, manual migration 0008_tenant_lifecycle.sql. The database is migrated up to 0007, given two tenants (so
 * 0008 meets populated rows, as in production), then 0008 runs as the owner. Every call of the definer functions
 * is made as glidepath_app (SET LOCAL ROLE on a superuser connection), with the tenant context the app would set.
 */

const manualDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(manualDir, '..');
const M8 = '0008_tenant_lifecycle.sql';
const M14 = '0014_tenant_model_version.sql';

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const MV = id('a001');
const T_A = id('1');
const T_B = id('2');
const ANA = id('e1');
const BOB = id('e2');
const CAROL = id('e3');
const DAN = id('e4');
const hash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

let db: TestDatabase;
let admin: pg.Client;
let tmp: string;
let owner: string;

type Settings = { tenant?: string; user?: string; definer?: string };
type Q = <R extends pg.QueryResultRow = Record<string, unknown>>(text: string, values?: unknown[]) => Promise<pg.QueryResult<R>>;

/** One transaction on the test database as `role` with the app's settings; rolled back unless `commit`. */
async function as<T>(role: string, s: Settings, fn: (q: Q) => Promise<T>, commit = false): Promise<T> {
  const q: Q = (text, values) => admin.query(text, values as unknown[]);
  await q('begin');
  try {
    await q(`set local role ${role}`);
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
const asApp = <T>(s: Settings, fn: (q: Q) => Promise<T>, commit = false): Promise<T> => as('glidepath_app', s, fn, commit);
const asOwner = <T>(s: Settings, fn: (q: Q) => Promise<T>, commit = false): Promise<T> => as(owner, s, fn, commit);

/** The Postgres error `p` fails with. */
async function pgError(p: Promise<unknown>): Promise<{ code: string; message: string; detail?: string }> {
  try {
    await p;
  } catch (e) {
    const x = e as { code?: string; message?: string; detail?: string };
    return { code: x.code ?? '', message: x.message ?? String(e), detail: x.detail };
  }
  throw new Error('expected a Postgres error');
}

const guc = async (q: Q) =>
  (await q<{ t: string | null; u: string | null; d: string | null }>(
    `select current_setting('app.tenant_id', true) as t, current_setting('app.user_id', true) as u, current_setting('glidepath.definer', true) as d`,
  )).rows[0];

beforeAll(async () => {
  // tier3-data/migrations without 0008, so the tenants below exist before it runs
  tmp = mkdtempSync(join(tmpdir(), 'gp-m8-'));
  cpSync(migrationsDir, join(tmp, 'migrations'), {
    recursive: true,
    // 0014 replaces create_tenant (UAT-03), so it cannot run before 0008 does
    filter: (src) => !src.includes('node_modules') && !src.includes(`${join('manual', 'tests')}`) && !src.endsWith(M8) && !src.endsWith(M14),
  });
  db = await withTestDatabase({ migrationsDir: join(tmp, 'migrations') });
  if (!db.role) throw new Error('the test server must allow a separate owner role');
  owner = db.role;
  const u = new URL(db.adminUrl);
  u.pathname = `/${db.database}`;
  admin = new pg.Client({ connectionString: u.toString() });
  await admin.connect();

  await db.withClient(async (c) => {
    await c.query(`insert into model_version (id, semver, status, notes, created_at) values ($1, '1.0.0', 'published', 'test', '2026-09-01')`, [MV]);
    await c.query(`insert into app_user (id, email, name) values ($1, 'ana@example.test', 'Ana'), ($2, 'bob@example.test', 'Bob'),
                     ($3, 'carol@example.test', 'Carol'), ($4, 'dan@example.test', 'Dan')`, [ANA, BOB, CAROL, DAN]);
    for (const [tid, slug, cur, by, ty, cal, tick, at, user] of [
      [T_A, 'ta', 'USD', 2026, 2027, 'calendar', 'TA', '2026-09-10', ANA],
      [T_B, 'tb', 'EUR', 2025, 2026, 'fiscal', 'TB', '2026-09-11', BOB],
    ] as const) {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tid]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10)`,
        [tid, slug, `Tenant ${slug}`, cur, by, ty, cal, tick, MV, at],
      );
      await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'owner')`, [tid, user]);
      await c.query('commit');
    }
    // 0008 itself, as the owner, on populated tables
    await c.query(readFileSync(join(manualDir, M8), 'utf8'));
  });

  // invites of both tenants (the owner writes them as the app would, inside each tenant)
  for (const [tid, rows] of [
    [T_A, [['carol@example.test', 'viewer', 'a-carol', '2099-01-01'], ['bob@example.test', 'editor', 'a-bob-expired', '2026-01-02']]],
    [T_B, [['carol@example.test', 'editor', 'b-carol', '2099-01-01'], ['ana@example.test', 'viewer', 'b-ana', '2099-01-01']]],
  ] as const) {
    await asOwner({ tenant: tid }, async (q) => {
      for (const [email, role, token, expires] of rows) {
        await q(`insert into tenant_invite (tenant_id, email, role, token_hash, invited_by, created_at, expires_at)
                 values ($1, $2, $3, $4, null, '2026-01-01', $5)`, [tid, email, role, hash(token), expires]);
      }
    }, true);
  }
}, 180_000);

afterAll(async () => {
  await admin?.end();
  await db?.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('0008 catalog', () => {
  it('tenant gains lifecycle (text, default ready, checked), lifecycle_detail (jsonb, default {}), client_type, industry, created_by (FK app_user); existing rows read ready', async () => {
    const cols = await admin.query<{ name: string; type: string; not_null: boolean; def: string | null }>(
      `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as not_null, pg_get_expr(d.adbin, d.adrelid) as def
         from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'tenant'::regclass and a.attnum > 0 and not a.attisdropped
          and a.attname in ('lifecycle', 'lifecycle_detail', 'client_type', 'industry', 'created_by') order by a.attnum`,
    );
    expect(cols.rows).toEqual([
      { name: 'lifecycle', type: 'text', not_null: true, def: "'ready'::text" },
      { name: 'lifecycle_detail', type: 'jsonb', not_null: true, def: "'{}'::jsonb" },
      { name: 'client_type', type: 'text', not_null: false, def: null },
      { name: 'industry', type: 'text', not_null: false, def: null },
      { name: 'created_by', type: 'uuid', not_null: false, def: null },
    ]);
    const existing = await admin.query(`select slug, lifecycle, lifecycle_detail, client_type, industry, created_by from tenant order by slug`);
    expect(existing.rows).toEqual([
      { slug: 'ta', lifecycle: 'ready', lifecycle_detail: {}, client_type: null, industry: null, created_by: null },
      { slug: 'tb', lifecycle: 'ready', lifecycle_detail: {}, client_type: null, industry: null, created_by: null },
    ]);
    const cons = await admin.query<{ conname: string }>(
      `select conname from pg_constraint where conrelid = 'tenant'::regclass and conname like any (array['tenant_lifecycle%', 'tenant_client_type%', 'tenant_industry%', 'tenant_created_by%']) order by 1`,
    );
    expect(cons.rows.map((r) => r.conname)).toEqual([
      'tenant_client_type_check', 'tenant_created_by_fkey', 'tenant_industry_check', 'tenant_lifecycle_check', 'tenant_lifecycle_detail_check',
    ]);
    for (const [col, value] of [['lifecycle', "'done'"], ['lifecycle_detail', "'[]'::jsonb"], ['client_type', "'Bank'"], ['industry', "' padded '"]]) {
      const e = await pgError(asOwner({ tenant: T_A }, (q) => q(`update tenant set ${col} = ${value} where id = $1`, [T_A])));
      expect(e.code, col).toBe('23514');
    }
  });

  it('tenant_invite: ENABLE + FORCE RLS, the tenant_isolation policy of 0002 and an owner-only definer read; CRUD grants to glidepath_app only', async () => {
    const rls = await admin.query(`select relrowsecurity as e, relforcerowsecurity as f from pg_class where oid = 'tenant_invite'::regclass`);
    expect(rls.rows).toEqual([{ e: true, f: true }]);
    const pol = await admin.query<{ name: string; permissive: string; roles: string; cmd: string; qual: string; check: string | null }>(
      `select policyname as name, permissive, roles::text, cmd, qual, with_check as check from pg_policies
        where tablename in ('tenant_invite', 'tenant') and policyname in ('tenant_isolation', 'tenant_invite_definer_read', 'tenant_definer_read')
          and (tablename = 'tenant_invite' or policyname = 'tenant_definer_read') order by tablename, policyname`,
    );
    const iso = `(tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)`;
    expect(pol.rows).toEqual([
      { name: 'tenant_definer_read', permissive: 'PERMISSIVE', roles: `{${owner}}`, cmd: 'SELECT', qual: `(current_setting('glidepath.definer'::text, true) = 'create_tenant'::text)`, check: null },
      { name: 'tenant_invite_definer_read', permissive: 'PERMISSIVE', roles: `{${owner}}`, cmd: 'SELECT', qual: `(current_setting('glidepath.definer'::text, true) = 'accept_invite'::text)`, check: null },
      { name: 'tenant_isolation', permissive: 'PERMISSIVE', roles: '{public}', cmd: 'ALL', qual: iso, check: iso },
    ]);
    const memberOfOwner = await admin.query(`select pg_has_role('glidepath_app', $1, 'MEMBER') as m`, [owner]);
    expect(memberOfOwner.rows).toEqual([{ m: false }]);
    for (const [priv, want] of [['SELECT', true], ['INSERT', true], ['UPDATE', true], ['DELETE', true], ['TRUNCATE', false], ['REFERENCES', false], ['TRIGGER', false]] as const) {
      const r = await admin.query(`select has_table_privilege('glidepath_app', 'tenant_invite', $1) as ok`, [priv]);
      expect(r.rows[0]?.ok, priv).toBe(want);
    }
    const keys = await admin.query<{ conname: string }>(`select conname from pg_constraint where conrelid = 'tenant_invite'::regclass order by 1`);
    expect(keys.rows.map((r) => r.conname)).toEqual([
      'tenant_invite_accepted_by_fkey', 'tenant_invite_accepted_check', 'tenant_invite_email_check', 'tenant_invite_invited_by_fkey',
      'tenant_invite_pkey', 'tenant_invite_tenant_id_fkey', 'tenant_invite_token_hash_check', 'tenant_invite_token_hash_key',
    ]);
    const role = await admin.query(`select format_type(atttypid, atttypmod) as t from pg_attribute where attrelid = 'tenant_invite'::regclass and attname = 'role'`);
    expect(role.rows).toEqual([{ t: 'tenant_membership_role' }]);
  });

  it('create_tenant and accept_invite: SECURITY DEFINER, owned by the owner, fixed search_path, no PUBLIC execute, EXECUTE for glidepath_app', async () => {
    const fns = await admin.query<{ name: string; secdef: boolean; config: string[]; acl: string; owner: string; public_exec: boolean; app_exec: boolean }>(
      `select p.proname as name, p.prosecdef as secdef, p.proconfig as config, p.proacl::text as acl, pg_get_userbyid(p.proowner) as owner,
              has_function_privilege('public', p.oid, 'EXECUTE') as public_exec, has_function_privilege('glidepath_app', p.oid, 'EXECUTE') as app_exec
         from pg_proc p where p.proname in ('create_tenant', 'accept_invite') order by 1`,
    );
    expect(fns.rows).toHaveLength(2);
    for (const f of fns.rows) {
      expect(f, f.name).toMatchObject({ secdef: true, config: ['search_path=pg_catalog, public, pg_temp'], owner, public_exec: false, app_exec: true });
      expect(f.acl, f.name).not.toMatch(/(^|[{,])=X/);
    }
  });
});

describe('RLS on tenant_invite as glidepath_app', () => {
  it('a tenant sees and changes only its own invites; B ids are refused; no tenant sees none; the definer flag shows the app nothing', async () => {
    await asApp({ tenant: T_A, user: ANA }, async (q) => {
      expect((await q<{ n: number }>(`select count(*)::int as n from tenant_invite`)).rows[0]?.n).toBe(2);
      expect((await q<{ n: number }>(`select count(*)::int as n from tenant_invite where tenant_id <> $1`, [T_A])).rows[0]?.n).toBe(0);
      expect((await q(`update tenant_invite set role = 'owner' where tenant_id = $1`, [T_B])).rowCount).toBe(0);
      expect((await q(`delete from tenant_invite where tenant_id = $1`, [T_B])).rowCount).toBe(0);
      // the owner-only policy: the app setting the flag reads nothing more
      await q(`select set_config('glidepath.definer', 'accept_invite', true)`);
      expect((await q<{ n: number }>(`select count(*)::int as n from tenant_invite where token_hash = $1`, [hash('b-carol')])).rows[0]?.n).toBe(0);
      await q(`select set_config('glidepath.definer', 'create_tenant', true)`);
      expect((await q<{ n: number }>(`select count(*)::int as n from tenant`)).rows[0]?.n).toBe(1);
    });
    const insertB = await pgError(asApp({ tenant: T_A, user: ANA }, (q) =>
      q(`insert into tenant_invite (tenant_id, email, role, token_hash, expires_at) values ($1, 'x@example.test', 'owner', $2, '2099-01-01')`, [T_B, hash('x')])));
    expect(insertB.message).toMatch(/row-level security/);
    const moveToB = await pgError(asApp({ tenant: T_A, user: ANA }, (q) => q(`update tenant_invite set tenant_id = $1`, [T_B])));
    expect(moveToB.message).toMatch(/row-level security/);
    await asApp({ user: CAROL }, async (q) => {
      expect((await q<{ n: number }>(`select count(*)::int as n from tenant_invite`)).rows[0]?.n).toBe(0);
    });
    // the raw token can never be stored: the column takes a sha256 hex digest only
    const raw = await pgError(asApp({ tenant: T_A, user: ANA }, (q) =>
      q(`insert into tenant_invite (tenant_id, email, role, token_hash, expires_at) values ($1, 'x@example.test', 'viewer', 'a-raw-token-of-43-characters-base64url-xxxx', '2099-01-01')`, [T_A])));
    expect(raw.code).toBe('23514');
  });
});

describe('create_tenant', () => {
  it('as glidepath_app: tenant (brewing, setup, settings of the earliest ready tenant, no ticker) + owner membership, atomically; the caller\'s settings come back', async () => {
    const out = await asApp({ tenant: T_A, user: CAROL, definer: 'caller-value' }, async (q) => {
      const r = await q<{ id: string }>(`select create_tenant('new-co', ' New Co ', 'bank', ' Retail banking ', $1) as id`, [CAROL]);
      return { id: r.rows[0]!.id, after: await guc(q), seen: (await q(`select id from tenant`)).rows };
    }, true);
    // the caller was in tenant A and stays there: the function stepped into the new tenant for its writes only
    expect(out.after).toEqual({ t: T_A, u: CAROL, d: 'caller-value' });
    expect(out.seen).toEqual([{ id: T_A }]);
    const row = await admin.query(
      `select slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status::text as status, lifecycle,
              lifecycle_detail, client_type, industry, created_by from tenant where id = $1`, [out.id]);
    expect(row.rows).toEqual([{
      slug: 'new-co', name: 'New Co', currency: 'USD', base_year: 2026, target_year: 2027, fiscal_calendar: 'calendar', ticker: null,
      model_version_id: MV, status: 'setup', lifecycle: 'brewing', lifecycle_detail: {}, client_type: 'bank', industry: 'Retail banking', created_by: CAROL,
    }]);
    expect((await admin.query(`select user_id, role::text as role from tenant_membership where tenant_id = $1`, [out.id])).rows).toEqual([{ user_id: CAROL, role: 'owner' }]);
    // before a tenant is chosen, the custodian sees the new tenant through own_tenants
    await asApp({ user: CAROL }, async (q) => {
      expect((await q(`select slug from tenant`)).rows).toEqual([{ slug: 'new-co' }]);
    });
  });

  it('a brewing tenant is never the template; refuses a taken slug (23505), a bad argument (22023), an unknown custodian (23503), and no ready tenant (55000)', async () => {
    const second = await asApp({ user: DAN }, async (q) => (await q<{ id: string }>(`select create_tenant('second-co', 'Second', null, null, $1) as id`, [DAN])).rows[0]!.id);
    expect(second).toMatch(/^[0-9a-f-]{36}$/); // rolled back

    const taken = await pgError(asApp({ user: DAN }, (q) => q(`select create_tenant('tb', 'Hijack', null, null, $1)`, [DAN])));
    expect(taken).toMatchObject({ code: '23505', message: 'create_tenant: the slug "tb" is taken' });
    for (const [args, code] of [
      [['Bad', 'X', null, null, DAN], '22023'],
      [['x', 'X', null, null, DAN], '22023'],
      [['ok-co', '', null, null, DAN], '22023'],
      [['ok-co', 'a\nb', null, null, DAN], '22023'],
      [['ok-co', 'X', 'Bank!', null, DAN], '22023'],
      [['ok-co', 'X', null, 'x'.repeat(201), DAN], '22023'],
      [['ok-co', 'X', null, null, id('ff')], '23503'],
      [['ok-co', 'X', null, null, null], '23503'],
    ] as const) {
      expect((await pgError(asApp({ user: DAN }, (q) => q(`select create_tenant($1, $2, $3, $4, $5)`, [...args])))).code, JSON.stringify(args)).toBe(code);
    }
    // no ready tenant: every tenant brewing or failed (owner marks them in this rolled-back transaction)
    const none = await pgError((async () => {
      const q: Q = (text, values) => admin.query(text, values as unknown[]);
      await q('begin');
      try {
        await q(`set local role ${owner}`);
        for (const t of [T_A, T_B]) {
          await q(`select set_config('app.tenant_id', $1, true)`, [t]);
          await q(`update tenant set lifecycle = 'failed' where id = $1`, [t]);
        }
        await q(`select set_config('app.tenant_id', '', true)`);
        await q(`set local role glidepath_app`);
        await q(`select create_tenant('lonely-co', 'Lonely', null, null, $1)`, [DAN]);
      } finally {
        await q('rollback');
      }
    })());
    expect(none.code).toBe('55000');
    expect((await admin.query(`select count(*)::int as n from tenant where slug in ('second-co', 'ok-co', 'lonely-co')`)).rows).toEqual([{ n: 0 }]);
  });
});

describe('accept_invite', () => {
  it('joins with the invite role for the invited address only, once; returns (tenant_id, already_member); the caller\'s settings come back', async () => {
    const wrong = await pgError(asApp({ user: BOB }, (q) => q(`select * from accept_invite($1, $2)`, [hash('a-carol'), BOB])));
    expect(wrong).toMatchObject({ code: '42501', message: 'accept_invite: the invite is for another address' });

    const out = await asApp({ user: CAROL, definer: 'x' }, async (q) => ({
      r: (await q(`select * from accept_invite($1, $2)`, [hash('a-carol'), CAROL])).rows,
      after: await guc(q),
      tenants: (await q(`select slug from tenant order by slug`)).rows,
    }), true);
    expect(out.r).toEqual([{ tenant_id: T_A, already_member: false }]);
    expect(out.after).toEqual({ t: '', u: CAROL, d: 'x' });
    expect(out.tenants).toEqual([{ slug: 'new-co' }, { slug: 'ta' }]);
    expect((await admin.query(`select role::text as role from tenant_membership where tenant_id = $1 and user_id = $2`, [T_A, CAROL])).rows).toEqual([{ role: 'viewer' }]);
    const stored = await admin.query(`select accepted_by, accepted_at is not null as accepted from tenant_invite where token_hash = $1`, [hash('a-carol')]);
    expect(stored.rows).toEqual([{ accepted_by: CAROL, accepted: true }]);

    const again = await pgError(asApp({ user: CAROL }, (q) => q(`select * from accept_invite($1, $2)`, [hash('a-carol'), CAROL])));
    expect(again).toMatchObject({ code: '55000', detail: 'used' });
  });

  it('a member keeps their role (already_member); expired, unknown and malformed tokens are refused and name nothing of the invite', async () => {
    await asApp({ user: ANA }, async (q) => {
      expect((await q(`select * from accept_invite($1, $2)`, [hash('b-ana'), ANA])).rows).toEqual([{ tenant_id: T_B, already_member: false }]);
    }, true);
    // Ana is now a viewer of B; a second invite to B as owner leaves her a viewer
    await asOwner({ tenant: T_B }, (q) => q(`insert into tenant_invite (tenant_id, email, role, token_hash, expires_at) values ($1, 'ANA@example.test', 'owner', $2, '2099-01-01')`, [T_B, hash('b-ana-2')]), true);
    await asApp({ user: ANA }, async (q) => {
      expect((await q(`select * from accept_invite($1, $2)`, [hash('b-ana-2'), ANA])).rows).toEqual([{ tenant_id: T_B, already_member: true }]);
    }, true);
    expect((await admin.query(`select role::text as role from tenant_membership where tenant_id = $1 and user_id = $2`, [T_B, ANA])).rows).toEqual([{ role: 'viewer' }]);

    const expired = await pgError(asApp({ user: BOB }, (q) => q(`select * from accept_invite($1, $2)`, [hash('a-bob-expired'), BOB])));
    expect(expired).toMatchObject({ code: '55000', detail: 'expired' });
    const unknown = await pgError(asApp({ user: BOB }, (q) => q(`select * from accept_invite($1, $2)`, [hash('nobody'), BOB])));
    expect(unknown).toMatchObject({ code: 'P0002', message: 'accept_invite: no such invite' });
    expect((await pgError(asApp({ user: BOB }, (q) => q(`select * from accept_invite('a-carol', $1)`, [BOB])))).code).toBe('22023');
    expect((await pgError(asApp({ user: BOB }, (q) => q(`select * from accept_invite($1, $2)`, [hash('b-carol'), id('ff')])))).code).toBe('23503');
    for (const e of [expired, unknown]) {
      for (const secret of [T_A, T_B, 'tb', 'ta', 'carol@example.test', 'bob@example.test']) expect(`${e.message} ${e.detail ?? ''}`).not.toContain(secret);
    }
    expect((await admin.query(`select count(*)::int as n from tenant_membership where tenant_id = $1 and user_id = $2`, [T_A, BOB])).rows).toEqual([{ n: 0 }]);
  });
});
