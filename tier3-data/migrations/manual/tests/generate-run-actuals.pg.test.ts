import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Manual migration 0012_generate_run_actuals.sql: generate_run_actuals(provider, limit) reads the run record the
 * tenant.generate job keeps in tenant.lifecycle_detail across every tenant, through an owner-only policy that is on
 * only while the function runs, and returns percentiles only. Every call is made as glidepath_app (SET LOCAL ROLE on
 * a superuser connection) with the settings the app would have.
 */

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const MV = id('b001');
const T = [id('41'), id('42'), id('43'), id('44'), id('45')];

let db: TestDatabase;
let admin: pg.Client;

type Q = <R extends pg.QueryResultRow = Record<string, unknown>>(text: string, values?: unknown[]) => Promise<pg.QueryResult<R>>;

async function asApp<T>(s: { tenant?: string; definer?: string }, fn: (q: Q) => Promise<T>): Promise<T> {
  const q: Q = (text, values) => admin.query(text, values as unknown[]);
  await q('begin');
  try {
    await q('set local role glidepath_app');
    await q(`select set_config('app.tenant_id', $1, true), set_config('glidepath.definer', $2, true)`, [s.tenant ?? '', s.definer ?? '']);
    return await fn(q);
  } finally {
    await q('rollback');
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

const run = (provider: string, source: string, tokens: number, usd: number, minutes: number, finished: string) => ({
  provider, source, model: 'claude-opus-5-5', calls: 6, tokens, usd, durationMs: minutes * 60_000, finishedAt: finished,
});

beforeAll(async () => {
  db = await withTestDatabase();
  const u = new URL(db.adminUrl);
  u.pathname = `/${db.database}`;
  admin = new pg.Client({ connectionString: u.toString() });
  await admin.connect();
  const runs = [
    { lifecycle: 'ready', run: run('claude-cli', 'provider', 300_000, 2, 10, '2026-12-01T00:00:00Z') },
    { lifecycle: 'ready', run: run('claude-cli', 'provider', 500_000, 4, 20, '2026-12-03T00:00:00Z') },
    { lifecycle: 'ready', run: run('claude-cli', 'fixture', 1, 0, 0, '2026-12-04T00:00:00Z') },
    { lifecycle: 'brewing', run: run('claude-cli', 'provider', 9_999_999, 99, 99, '2026-12-05T00:00:00Z') },
    { lifecycle: 'ready', run: run('openrouter', 'provider', 700_000, 7, 30, '2026-12-02T00:00:00Z') },
  ];
  await db.withClient(async (c) => {
    await c.query(`insert into model_version (id, semver, status, notes, created_at) values ($1, '1.0.0', 'published', 'test', '2026-09-01')`, [MV]);
    for (const [i, r] of runs.entries()) {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [T[i]]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at, lifecycle, lifecycle_detail)
         values ($1, $2, $3, 'USD', 2026, 2027, 'calendar', null, $4, 'active', now(), $5, $6)`,
        [T[i], `run-${i}`, `Run ${i}`, MV, r.lifecycle, JSON.stringify({ steps: [], run: r.run })],
      );
      await c.query('commit');
    }
  });
}, 180_000);

afterAll(async () => {
  await admin?.end();
  await db?.close();
});

describe('0012_generate_run_actuals', () => {
  it('catalog: SECURITY DEFINER, fixed search_path, no PUBLIC execute, EXECUTE for glidepath_app; the owner-only policy', async () => {
    const fns = await db.query<{ config: string[]; public_exec: boolean; app_exec: boolean; definer: boolean }>(
      `select p.proconfig as config, p.prosecdef as definer, has_function_privilege('public', p.oid, 'EXECUTE') as public_exec,
              has_function_privilege('glidepath_app', p.oid, 'EXECUTE') as app_exec
         from pg_proc p where p.proname = 'generate_run_actuals'`,
    );
    expect(fns.rows).toEqual([{ config: ['search_path=pg_catalog, public, pg_temp'], definer: true, public_exec: false, app_exec: true }]);
    const pol = await db.query(`select roles::text as roles, cmd, qual from pg_policies where tablename = 'tenant' and policyname = 'tenant_generate_actuals_read'`);
    expect(pol.rows).toEqual([
      { roles: `{${db.role}}`, cmd: 'SELECT', qual: `(current_setting('glidepath.definer'::text, true) = 'generate_run_actuals'::text)` },
    ]);
  });

  it('percentiles over ready, real runs of the provider only (no fixture, no brewing tenant, no other provider), newest first up to the limit', async () => {
    await asApp({}, async (q) => {
      const r = (await q(`select * from generate_run_actuals('claude-cli', 10)`)).rows;
      expect(r).toEqual([
        {
          runs: 2,
          tokens_p25: 350_000, tokens_p50: 400_000, tokens_p75: 450_000,
          usd_p25: 2.5, usd_p50: 3, usd_p75: 3.5,
          duration_ms_p25: 12.5 * 60_000, duration_ms_p50: 15 * 60_000, duration_ms_p75: 17.5 * 60_000,
        },
      ]);
      // the newest one only
      expect((await q(`select runs, tokens_p50 from generate_run_actuals('claude-cli', 1)`)).rows).toEqual([{ runs: 1, tokens_p50: 500_000 }]);
      expect((await q(`select runs, usd_p50 from generate_run_actuals('openrouter', 10)`)).rows).toEqual([{ runs: 1, usd_p50: 7 }]);
      expect((await q(`select runs, tokens_p50 from generate_run_actuals('anthropic', 10)`)).rows).toEqual([{ runs: 0, tokens_p50: null }]);
    });
  });

  it("puts the caller's definer flag back; the app sees no other tenant even with the flag set; bad arguments are 22023", async () => {
    await asApp({ tenant: T[0], definer: 'something' }, async (q) => {
      await q(`select * from generate_run_actuals('claude-cli', 5)`);
      expect((await q(`select current_setting('glidepath.definer', true) as d`)).rows).toEqual([{ d: 'something' }]);
    });
    await asApp({ tenant: T[0], definer: 'generate_run_actuals' }, async (q) => {
      expect((await q(`select count(*)::int as n from tenant where id <> $1`, [T[0]])).rows).toEqual([{ n: 0 }]);
    });
    await asApp({}, async (q) => {
      for (const sql of [`select * from generate_run_actuals('Bad', 5)`, `select * from generate_run_actuals('claude-cli', 0)`, `select * from generate_run_actuals('claude-cli', 101)`, `select * from generate_run_actuals(null, 5)`]) {
        await q('savepoint s');
        expect(await pgCode(q(sql)), sql).toBe('22023');
        await q('rollback to savepoint s');
      }
    });
  });
});
