import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChangesetRejectedError } from '@glidepath/domain';
import type { ApplyOptions, UserId } from '@glidepath/domain';
import { getTestDatabaseUrl } from '@glidepath/pg-local';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BenchmarkNotFoundError, getBenchmark, listBenchmarks, loadMarketBenchmarks, setBenchmarkOverride,
} from './benchmarks';
import type { MarketBenchmarkSeedRow } from './benchmarks';
import { createDb } from './db';
import type { DbHandle } from './db';
import { migrate } from './migrate';
import { withTenant } from './tenant';
import type { TenantTx } from './tenant';
import { tenant, tenant_membership } from './schema';
import { createAppRoleDb } from './testing/app-db';
import { ANA, BOB, MV1, seedMinimal } from './testing/minimal-seed';
import { createOwnedDatabase, withClient } from './testing/owner-db';
import type { OwnedDatabase } from './testing/owner-db';

/**
 * BMK-02 on pg-local: market_benchmark (manual migration 0009) loaded from tier3-data/seed/benchmarks/market.json
 * by the owner, read and overridden as glidepath_app inside withTenant (RLS). The DATA-05 seed provides the model
 * version and the users; the overrides are set in two tenants of its own with no lines or members (C: Ana owner, D: Bob
 * owner), so the input rules applyChangeset runs over the whole tenant state have nothing to say.
 */

const marketJson = join(dirname(fileURLToPath(import.meta.url)), '../../../tier3-data/seed/benchmarks/market.json');
const SNAPSHOT = (JSON.parse(readFileSync(marketJson, 'utf8')) as { benchmarks: MarketBenchmarkSeedRow[] }).benchmarks;
const ID = SNAPSHOT[0]!.id;
const OTHER = SNAPSHOT[1]!.id;
/** applyChangeset's bundle: no variable is touched and no model dimension, so an empty model suffices. */
const BUNDLE = { variables: [], nodes: [], dimensions: [] } as unknown as ApplyOptions['bundle'];
const AT = '2026-12-04T12:00:00.000Z';
const TENANT_A = '00000000-0000-4000-8000-0000000000c0';
const TENANT_B = '00000000-0000-4000-8000-0000000000d0';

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
  for (const [id, slug, user] of [[TENANT_A, 'tc', ANA], [TENANT_B, 'td', BOB]] as const) {
    await withTenant(owner.db, id, user, async (tx) => {
      await tx.insert(tenant).values({
        id, slug, name: `Tenant ${slug}`, currency: 'USD', base_year: 2026, target_year: 2027, fiscal_calendar: 'calendar',
        ticker: null, model_version_id: MV1, status: 'active', created_at: new Date('2026-09-12T00:00:00Z'),
      });
      await tx.insert(tenant_membership).values({ tenant_id: id, user_id: user, role: 'owner' });
    });
  }
  app = createAppRoleDb(adminUrl, owned.database);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await owned?.drop();
});

const asA = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, ANA, fn);
const asB = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_B, BOB, fn);
const set = (tx: TenantTx, actor: string, id: string, value: number | null, extra: { clientRequestId?: string } = {}) =>
  setBenchmarkOverride(tx, { id, value, actor: actor as UserId, bundle: BUNDLE, now: () => AT, ...extra });

/** What really is stored (superuser on the test database: no RLS). */
async function admin<R extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<R[]> {
  const u = new URL(adminUrl);
  u.pathname = `/${owned.database}`;
  return withClient(u.toString(), async (c) => (await c.query<R>(text, values)).rows);
}

describe('loadMarketBenchmarks (owner)', () => {
  it('upserts market.json idempotently: every row once, a rerun writes nothing, a changed row is updated, a dropped row kept', async () => {
    const first = await loadMarketBenchmarks(owner.db, SNAPSHOT);
    expect(first).toEqual({ total: SNAPSHOT.length, inserted: SNAPSHOT.length, updated: 0 });
    const stamp = await admin<{ id: string; xmin: string }>(`select id, xmin::text from market_benchmark order by id`);
    expect(stamp).toHaveLength(SNAPSHOT.length);

    expect(await loadMarketBenchmarks(owner.db, SNAPSHOT)).toEqual({ total: SNAPSHOT.length, inserted: 0, updated: 0 });
    expect(await admin(`select id, xmin::text from market_benchmark order by id`)).toEqual(stamp);

    // values round-trip exactly; the note is kept as documentation
    const [row] = await admin<{ value: string; as_of: string; note: string | null }>(
      `select value::text, to_char(as_of, 'YYYY-MM-DD') as as_of, note from market_benchmark where id = $1`, [ID],
    );
    expect(Number(row!.value)).toBe(SNAPSHOT[0]!.value);
    expect(row!.as_of).toBe(SNAPSHOT[0]!.asOf);
    expect(row!.note).toBe(SNAPSHOT[0]!.note ?? null);

    const changed = SNAPSHOT.map((r, i) => (i === 1 ? { ...r, value: r.value + 1 } : r)).slice(0, -1);
    expect(await loadMarketBenchmarks(owner.db, changed)).toEqual({ total: SNAPSHOT.length - 1, inserted: 0, updated: 1 });
    expect((await admin<{ n: number }>(`select count(*)::int as n from market_benchmark`))[0]!.n).toBe(SNAPSHOT.length);
    // and back to the snapshot
    expect(await loadMarketBenchmarks(owner.db, SNAPSHOT)).toEqual({ total: SNAPSHOT.length, inserted: 0, updated: 1 });
  });

  it('refuses a duplicate id or a non-finite value before writing', async () => {
    await expect(loadMarketBenchmarks(owner.db, [SNAPSHOT[0]!, SNAPSHOT[0]!])).rejects.toThrow(/appears twice/);
    await expect(loadMarketBenchmarks(owner.db, [{ ...SNAPSHOT[0]!, value: Number.NaN }])).rejects.toThrow(/finite/);
  });

  it('the app role may read the table but never write it', async () => {
    await asA(async (tx) => {
      const n = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from market_benchmark`)).rows[0]!.n;
      expect(n).toBe(SNAPSHOT.length);
    });
    for (const stmt of [
      sql`update market_benchmark set value = 1`,
      sql`delete from market_benchmark`,
      sql`insert into market_benchmark (id, category, name, value, unit, region, source_title, source_url, as_of, confidence) values ('x', 'other', 'x', 1, 'u', 'r', 't', 'https://example.test', '2026-01-01', 'L')`,
    ]) {
      await expect(asA((tx) => tx.execute(stmt))).rejects.toMatchObject({ cause: expect.objectContaining({ code: '42501' }) });
    }
  });
});

describe('listBenchmarks / setBenchmarkOverride (tenant, through applyChangeset)', () => {
  it('lists every global row, no override, effective = value', async () => {
    const rows = await asA(listBenchmarks);
    expect(rows).toHaveLength(SNAPSHOT.length);
    const r = rows.find((x) => x.id === ID)!;
    expect(r).toMatchObject({
      name: SNAPSHOT[0]!.name, value: SNAPSHOT[0]!.value, source: SNAPSHOT[0]!.source, asOf: SNAPSHOT[0]!.asOf,
      override: null, effective: SNAPSHOT[0]!.value,
    });
    expect(await asA((tx) => getBenchmark(tx, 'no-such-benchmark'))).toBeNull();
    // facets, method and derivation round-trip (a derived rate-card row)
    const derived = SNAPSHOT.find((b) => b.method === 'derived' && b.facets?.role !== undefined)!;
    expect(rows.find((x) => x.id === derived.id)).toMatchObject({
      facets: derived.facets, method: 'derived', derivation: derived.derivation,
    });
  });

  it("sets A's override as a bmk_override member, audited, origin ui; tenant B never sees it and keeps its own", async () => {
    const out = await asA((tx) => set(tx, ANA, ID, 0.1234));
    expect(out.changesetId).not.toBeNull();
    expect(out.benchmark).toMatchObject({ id: ID, override: { value: 0.1234, by: 'Ana', at: AT }, effective: 0.1234 });

    const stored = await admin<{ tenant_id: string; label: string; attrs: Record<string, unknown> }>(
      `select tenant_id::text, label, attrs from dimension_member where dim_key = 'bmk_override'`,
    );
    expect(stored).toEqual([{ tenant_id: TENANT_A, label: SNAPSHOT[0]!.name, attrs: { value: 0.1234, by: ANA, at: AT } }]);
    const cs = await admin<{ origin: string; scenario_id: string | null; created_by: string }>(
      `select origin::text, scenario_id::text, created_by::text from changeset where id = $1`, [out.changesetId],
    );
    expect(cs).toEqual([{ origin: 'ui', scenario_id: null, created_by: ANA }]);
    const audit = await admin(`select 1 from audit_log where tenant_id = $1 and entity_key = $2`, [TENANT_A, out.changesetId]);
    expect(audit).toHaveLength(1);

    // tenant B: the published value, and its own override does not touch A's
    expect((await asB((tx) => getBenchmark(tx, ID)))!).toMatchObject({ override: null, effective: SNAPSHOT[0]!.value });
    expect((await asB(listBenchmarks)).every((r) => r.override === null)).toBe(true);
    const b = await asB((tx) => set(tx, BOB, ID, 9.8765));
    expect(b.benchmark).toMatchObject({ override: { value: 9.8765, by: 'Bob' }, effective: 9.8765 });
    expect((await asA((tx) => getBenchmark(tx, ID)))!.override).toMatchObject({ value: 0.1234, by: 'Ana' });
    expect((await asA(listBenchmarks)).filter((r) => r.override !== null).map((r) => r.id)).toEqual([ID]);
  });

  it('the same value again writes nothing; another value updates; reset deletes the member; a second reset writes nothing', async () => {
    expect((await asA((tx) => set(tx, ANA, ID, 0.1234))).changesetId).toBeNull();
    const changed = await asA((tx) => set(tx, ANA, ID, 0.2));
    expect(changed.changesetId).not.toBeNull();
    expect(changed.benchmark.effective).toBe(0.2);
    const reset = await asA((tx) => set(tx, ANA, ID, null));
    expect(reset.changesetId).not.toBeNull();
    expect(reset.benchmark).toMatchObject({ override: null, effective: SNAPSHOT[0]!.value });
    expect(await admin(`select 1 from dimension_member where tenant_id = $1 and dim_key = 'bmk_override'`, [TENANT_A])).toEqual([]);
    expect((await asA((tx) => set(tx, ANA, ID, null))).changesetId).toBeNull();
    // B's override is still there
    expect(await admin(`select 1 from dimension_member where tenant_id = $1 and dim_key = 'bmk_override'`, [TENANT_B])).toHaveLength(1);
  });

  it('a replayed clientRequestId writes nothing more', async () => {
    const first = await asA((tx) => set(tx, ANA, OTHER, 3.5, { clientRequestId: 'bmk-rq-1' }));
    expect(first.changesetId).not.toBeNull();
    const again = await asA((tx) => set(tx, ANA, OTHER, 3.5, { clientRequestId: 'bmk-rq-1' }));
    expect(again).toMatchObject({ changesetId: null, benchmark: { override: { value: 3.5 } } });
  });

  it('an unknown id is BenchmarkNotFoundError; a non-finite value is rejected and writes nothing', async () => {
    await expect(asA((tx) => set(tx, ANA, 'no-such-benchmark', 1))).rejects.toBeInstanceOf(BenchmarkNotFoundError);
    const before = await admin(`select count(*)::int as n from changeset`);
    await expect(asA((tx) => set(tx, ANA, ID, Number.POSITIVE_INFINITY))).rejects.toBeInstanceOf(ChangesetRejectedError);
    expect(await admin(`select count(*)::int as n from changeset`)).toEqual(before);
  });
});
