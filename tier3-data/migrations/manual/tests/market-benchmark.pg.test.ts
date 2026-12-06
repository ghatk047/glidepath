import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * BMK-02, manual migration 0009_market_benchmark.sql: the global market benchmark snapshot. Global (no tenant_id, no
 * row-level security), SELECT-only for glidepath_app, written by the owner role only. Queries run as the owner
 * (`db.query`); the app role's rights are read from the catalog and tried with SET LOCAL ROLE on a superuser connection.
 */

let db: TestDatabase;

beforeAll(async () => {
  db = await withTestDatabase();
}, 180_000);

afterAll(async () => {
  await db?.close();
});

const ROW = {
  id: 'aws-ec2-m7i-xlarge-ondemand-linux', category: 'compute_cloud', name: 'AWS EC2 m7i.xlarge on-demand (Linux)', value: '0.2016',
  unit: 'USD/hour', region: 'us-east-1', source_title: 'AWS Price List API', source_url: 'https://pricing.us-east-1.amazonaws.com/offers',
  as_of: '2026-12-03', confidence: 'H', note: null as string | null,
};
type Row = typeof ROW;
const COLS = Object.keys(ROW) as (keyof Row)[];

/** Inserts `row` as the owner in a transaction that is rolled back; the Postgres error code, or null when accepted. */
async function insertCode(row: Row): Promise<string | null> {
  return db.withClient(async (c) => {
    await c.query('begin');
    try {
      await c.query(`insert into market_benchmark (${COLS.join(', ')}) values (${COLS.map((_, i) => `$${i + 1}`).join(', ')})`, COLS.map((k) => row[k]));
      return null;
    } catch (e) {
      return (e as { code?: string }).code ?? 'error';
    } finally {
      await c.query('rollback');
    }
  });
}

/** The error code of `sql` run as glidepath_app (rolled back), or null when it succeeds. */
async function asAppCode(c: pg.Client, sql: string): Promise<string | null> {
  await c.query('savepoint s');
  try {
    await c.query(sql);
    await c.query('release savepoint s');
    return null;
  } catch (e) {
    await c.query('rollback to savepoint s');
    return (e as { code?: string }).code ?? 'error';
  }
}

describe('0009_market_benchmark (BMK-02)', () => {
  it('catalog: the contracted columns, types and nullability; primary key on id', async () => {
    const r = await db.query<{ column_name: string; data_type: string; is_nullable: string }>(
      `select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'market_benchmark' order by ordinal_position`,
    );
    expect(r.rows.map((c) => [c.column_name, c.data_type, c.is_nullable])).toEqual([
      ['id', 'text', 'NO'],
      ['category', 'text', 'NO'],
      ['name', 'text', 'NO'],
      ['value', 'numeric', 'NO'],
      ['unit', 'text', 'NO'],
      ['region', 'text', 'NO'],
      ['source_title', 'text', 'NO'],
      ['source_url', 'text', 'NO'],
      ['as_of', 'date', 'NO'],
      ['confidence', 'text', 'NO'],
      ['note', 'text', 'YES'],
      ['updated_at', 'timestamp with time zone', 'NO'],
      // manual 0013_market_benchmark_taxonomy.sql
      ['facets', 'jsonb', 'NO'],
      ['method', 'text', 'NO'],
      ['derivation', 'text', 'YES'],
    ]);
    const pk = await db.query(`select 1 from pg_constraint where conname = 'market_benchmark_pkey' and contype = 'p'`);
    expect(pk.rowCount).toBe(1);
  });

  it('is global: no tenant_id, no row-level security, no policy', async () => {
    const cls = await db.query<{ rls: boolean; force: boolean }>(
      `select relrowsecurity as rls, relforcerowsecurity as force from pg_class where oid = 'market_benchmark'::regclass`,
    );
    expect(cls.rows[0]).toEqual({ rls: false, force: false });
    const pol = await db.query(`select 1 from pg_policy where polrelid = 'market_benchmark'::regclass`);
    expect(pol.rowCount).toBe(0);
  });

  it('grants: SELECT only for glidepath_app (no INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER)', async () => {
    const has = async (priv: string): Promise<boolean> =>
      (await db.query<{ ok: boolean }>(`select has_table_privilege('glidepath_app', 'market_benchmark', $1) as ok`, [priv])).rows[0]!.ok;
    expect(await has('SELECT')).toBe(true);
    for (const priv of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) expect(await has(priv), priv).toBe(false);
  });

  it('the owner writes it; glidepath_app reads it and every write is refused (42501)', async () => {
    expect(await insertCode(ROW)).toBeNull();
    const u = new URL(db.adminUrl);
    u.pathname = `/${db.database}`;
    const c = new pg.Client({ connectionString: u.toString() });
    await c.connect();
    try {
      await c.query('begin');
      try {
        await c.query(`insert into market_benchmark (${COLS.join(', ')}) values (${COLS.map((_, i) => `$${i + 1}`).join(', ')})`, COLS.map((k) => ROW[k]));
        await c.query('set local role glidepath_app');
        const read = await c.query<{ value: string }>(`select value::text from market_benchmark where id = $1`, [ROW.id]);
        expect(read.rows).toEqual([{ value: '0.2016' }]);
        expect(await asAppCode(c, `update market_benchmark set value = 1`)).toBe('42501');
        expect(await asAppCode(c, `delete from market_benchmark`)).toBe('42501');
        expect(await asAppCode(c, `truncate market_benchmark`)).toBe('42501');
        expect(await asAppCode(c, `insert into market_benchmark (id, category, name, value, unit, region, source_title, source_url, as_of, confidence) values ('x', 'other', 'x', 1, 'u', 'r', 't', 'https://example.test', '2026-01-01', 'L')`)).toBe('42501');
      } finally {
        await c.query('rollback');
      }
    } finally {
      await c.end();
    }
  });

  it('checks: category and confidence of the contract, one-line name, http(s) source URL, id shape, no NaN', async () => {
    expect(await insertCode({ ...ROW, note: 'documentation of the row' })).toBeNull();
    for (const bad of [
      { category: 'fuel' },
      { confidence: 'X' },
      { name: 'two\nlines' },
      { name: ' padded' },
      { source_url: 'ftp://example.test/x' },
      { id: 'Has Spaces' },
      { value: 'NaN' },
      { unit: ' ' },
    ] as Partial<Row>[]) {
      expect(await insertCode({ ...ROW, ...bad }), JSON.stringify(bad)).toBe('23514');
    }
  });
});
