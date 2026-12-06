import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * UAT-03, manual migration 0014_tenant_model_version.sql: create_tenant pins the latest published model version, and
 * the owner-only upgrade_tenants_model_version re-pins every tenant and its scenarios. The database is fully migrated;
 * calls are made as glidepath_app or the owner (SET LOCAL ROLE on a superuser connection) with the app's settings.
 */

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const MV1 = id('a001');
const MV2 = id('a002');
const MV3 = id('a003');
const T_A = id('1');
const T_B = id('2');
const S_A = id('51');
const S_B = id('52');
const ANA = id('e1');
const BOB = id('e2');

let db: TestDatabase;
let admin: pg.Client;
let owner: string;

type Settings = { tenant?: string; user?: string; definer?: string };
type Q = <R extends pg.QueryResultRow = Record<string, unknown>>(text: string, values?: unknown[]) => Promise<pg.QueryResult<R>>;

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

async function pgError(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    const x = e as { code?: string; message?: string };
    return { code: x.code ?? '', message: x.message ?? String(e) };
  }
  throw new Error('expected a Postgres error');
}

const pins = async (): Promise<Record<string, { tenant: string; scenarios: string[] }>> => {
  const t = await admin.query<{ slug: string; semver: string; id: string }>(
    `select t.slug, mv.semver, t.id from tenant t join model_version mv on mv.id = t.model_version_id order by t.slug`,
  );
  const out: Record<string, { tenant: string; scenarios: string[] }> = {};
  for (const r of t.rows) {
    const s = await admin.query<{ semver: string }>(
      `select mv.semver from scenario s join model_version mv on mv.id = s.model_version_id where s.tenant_id = $1 order by s.key`,
      [r.id],
    );
    out[r.slug] = { tenant: r.semver, scenarios: s.rows.map((x) => x.semver) };
  }
  return out;
};

beforeAll(async () => {
  db = await withTestDatabase();
  if (!db.role) throw new Error('the test server must allow a separate owner role');
  owner = db.role;
  const u = new URL(db.adminUrl);
  u.pathname = `/${db.database}`;
  admin = new pg.Client({ connectionString: u.toString() });
  await admin.connect();

  await db.withClient(async (c) => {
    await c.query(
      `insert into model_version (id, semver, status, notes, created_at) values
         ($1, '1.0.0', 'published', 'test', '2026-09-01'), ($2, '1.1.0', 'published', 'test', '2026-10-01'),
         ($3, '1.2.0', 'draft', 'test', '2026-11-01')`,
      [MV1, MV2, MV3],
    );
    await c.query(`insert into app_user (id, email, name) values ($1, 'ana@example.test', 'Ana'), ($2, 'bob@example.test', 'Bob')`, [ANA, BOB]);
    for (const [tid, sid, slug, at, user] of [
      [T_A, S_A, 'ta', '2026-09-10', ANA],
      [T_B, S_B, 'tb', '2026-09-11', BOB],
    ] as const) {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tid]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at)
         values ($1, $2, $3, 'USD', 2026, 2027, 'calendar', null, $4, 'active', $5)`,
        [tid, slug, `Tenant ${slug}`, MV1, at],
      );
      await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'owner')`, [tid, user]);
      await c.query(
        `insert into scenario (tenant_id, id, key, label, kind, parent_id, model_version_id, version, locked, created_by, created_at)
         values ($1, $2, 'C', 'Preset C', 'preset', null, $3, 1, true, $4, $5)`,
        [tid, sid, MV1, user, at],
      );
      await c.query('commit');
    }
  });
}, 180_000);

afterAll(async () => {
  await admin?.end();
  await db?.close();
});

describe('0014 tenant model version', () => {
  it('create_tenant pins the latest published model version (never a draft), still copying the settings of the earliest ready tenant', async () => {
    // rolled back at the end: the new tenant is read inside the same transaction
    const row = await asApp({ user: ANA }, async (q) => {
      const r = await q<{ id: string }>(`select create_tenant('new-co', 'New Co', 'bank', 'Retail banking', $1) as id`, [ANA]);
      const t = await q<{ model_version_id: string; currency: string; base_year: number }>(
        `select model_version_id, currency, base_year from tenant where id = $1`,
        [r.rows[0]!.id],
      );
      return t.rows[0];
    });
    expect(row).toEqual({ model_version_id: MV2, currency: 'USD', base_year: 2026 });
  });

  it('upgrade_tenants_model_version: owner only, no EXECUTE for glidepath_app or PUBLIC', async () => {
    const e = await pgError(asApp({ tenant: T_A, user: ANA }, (q) => q(`select * from upgrade_tenants_model_version('1.1.0')`)));
    expect(e.code).toBe('42501');
    const g = await admin.query<{ app: boolean }>(
      `select has_function_privilege('glidepath_app', 'upgrade_tenants_model_version(text)', 'EXECUTE') as app`,
    );
    expect(g.rows[0]?.app).toBe(false);
  });

  it('refuses no semver (22023), an unknown version (P0002) and a draft (55000)', async () => {
    expect((await pgError(asOwner({}, (q) => q(`select * from upgrade_tenants_model_version(' ')`)))).code).toBe('22023');
    expect((await pgError(asOwner({}, (q) => q(`select * from upgrade_tenants_model_version('9.9.9')`)))).code).toBe('P0002');
    expect((await pgError(asOwner({}, (q) => q(`select * from upgrade_tenants_model_version('1.2.0')`)))).code).toBe('55000');
    expect(await pins()).toEqual({ ta: { tenant: '1.0.0', scenarios: ['1.0.0'] }, tb: { tenant: '1.0.0', scenarios: ['1.0.0'] } });
  });

  it('re-pins every tenant and its scenarios, reports what moved, restores the caller settings, and is idempotent', async () => {
    const first = await asOwner({ tenant: T_B, definer: 'caller' }, async (q) => {
      const r = await q<{ slug: string; from_semver: string; scenarios: number }>(
        `select slug, from_semver, scenarios from upgrade_tenants_model_version('1.1.0') order by slug`,
      );
      const g = await q<{ t: string; d: string }>(`select current_setting('app.tenant_id', true) as t, current_setting('glidepath.definer', true) as d`);
      return { rows: r.rows, settings: g.rows[0] };
    }, true);
    expect(first.rows).toEqual([
      { slug: 'ta', from_semver: '1.0.0', scenarios: 1 },
      { slug: 'tb', from_semver: '1.0.0', scenarios: 1 },
    ]);
    expect(first.settings).toEqual({ t: T_B, d: 'caller' });
    expect(await pins()).toEqual({ ta: { tenant: '1.1.0', scenarios: ['1.1.0'] }, tb: { tenant: '1.1.0', scenarios: ['1.1.0'] } });
    const again = await asOwner({}, (q) => q(`select * from upgrade_tenants_model_version('1.1.0')`), true);
    expect(again.rowCount).toBe(0);
  });

  it('the upgrade read policy shows the app nothing, even with the definer flag set', async () => {
    const rows = await asApp({ definer: 'upgrade_tenants_model_version' }, (q) => q(`select id from tenant`));
    expect(rows.rowCount).toBe(0);
  });
});
