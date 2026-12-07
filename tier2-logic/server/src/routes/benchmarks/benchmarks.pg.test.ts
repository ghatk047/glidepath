import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BenchmarksResponse, MarketBenchmark, MarketBenchmarkCategory, Problem, UserId, benchmarkRoutes } from '@glidepath/api-contract';
import { createDb, loadMarketBenchmarks } from '@glidepath/data-access';
import type { MarketBenchmarkSeedRow } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, MINE, ZZ_ID, asUser, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/**
 * BMK-03 on the seeded tenants (pg-local, app role, RLS on): aa (ANA owner, VIC viewer) and zz (BOB editor). The
 * global snapshot is loaded from tier3-data/seed/benchmarks/market.json by the owner, as the migrate step does.
 */

const marketJson = join(dirname(fileURLToPath(import.meta.url)), '../../../../../tier3-data/seed/benchmarks/market.json');
const SNAPSHOT = (JSON.parse(readFileSync(marketJson, 'utf8')) as { benchmarks: MarketBenchmarkSeedRow[] }).benchmarks;
const FIRST = SNAPSHOT[0]!;
const SECOND = SNAPSHOT.find((r) => r.category !== FIRST.category)!;
/** A viewer of aa, added for the role guard. */
const VIC = '00000000-0000-4000-8000-0000000000e4';

let env: AaDatabase;
let app: Hono<AppEnv>;

const json = (headers: Record<string, string>) => ({ ...headers, 'content-type': 'application/json' });
const at = (path: string, tenant: string, id = '') => path.replace(':tenant', tenant).replace(':id', encodeURIComponent(id));
const list = (who: string, tenant = 'aa', query = '') => app.request(`${at(benchmarkRoutes.benchmarksList.path, tenant)}${query}`, { headers: asUser(who).headers });
const override = (who: string, id: string, body: unknown, tenant = 'aa') =>
  app.request(at(benchmarkRoutes.benchmarkOverride.path, tenant, id), { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });

async function listed(who: string, tenant = 'aa', query = ''): Promise<BenchmarksResponse> {
  const res = await list(who, tenant, query);
  expect(res.status).toBe(200);
  return BenchmarksResponse.parse(await res.json());
}
const find = (r: BenchmarksResponse, id: string) => r.benchmarks.find((b) => b.id === id)!;

/** Rows a superuser sees with `tenant`'s RLS context (dimension_member and changeset are FORCE RLS). */
async function asTenant<R extends object>(tenant: string, sql: string, args: unknown[] = []): Promise<R[]> {
  return env.database.withClient(async (c) => {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
      return (await c.query<R>(sql, args)).rows;
    } finally {
      await c.query('rollback');
    }
  });
}

beforeAll(async () => {
  env = await startAaDatabase();
  const owner = createDb(env.database.url, { poolMax: 1 });
  try {
    await loadMarketBenchmarks(owner.db, SNAPSHOT);
  } finally {
    await owner.close();
  }
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'vic@example.test', 'Vic')`, [VIC]);
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'viewer')`, [AA_ID, VIC]);
    await c.query('commit');
  });
  const { logger } = captureLogger();
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: env.membership,
    specBundle: specBundleFromDir(),
  });
}, 180_000);

afterAll(() => env?.close());

describe('GET /api/t/:tenant/benchmarks', () => {
  it('every global row, no override, effective = value; asOf the newest row; categories in display order', async () => {
    const r = await listed(ANA);
    expect(r.benchmarks).toHaveLength(SNAPSHOT.length);
    expect(r.asOf).toBe(SNAPSHOT.map((b) => b.asOf).sort().at(-1));
    expect(r.categories).toEqual(MarketBenchmarkCategory.options.filter((c) => SNAPSHOT.some((b) => b.category === c)));
    expect(find(r, FIRST.id)).toEqual({
      id: FIRST.id, category: FIRST.category, name: FIRST.name, value: FIRST.value, unit: FIRST.unit, region: FIRST.region,
      source: FIRST.source, asOf: FIRST.asOf, confidence: FIRST.confidence, facets: FIRST.facets ?? {},
      method: FIRST.method ?? 'published', derivation: FIRST.derivation ?? null, override: null, effective: FIRST.value,
    });
    // grouped by category in chip order
    const ranks = r.benchmarks.map((b) => r.categories.indexOf(b.category));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('filters by category, region and text; asOf and categories still describe the whole snapshot', async () => {
    const all = await listed(ANA);
    const byCat = await listed(ANA, 'aa', `?category=${SECOND.category}`);
    expect(byCat.benchmarks.length).toBe(SNAPSHOT.filter((b) => b.category === SECOND.category).length);
    expect(byCat.categories).toEqual(all.categories);
    expect(byCat.asOf).toBe(all.asOf);
    const byRegion = await listed(ANA, 'aa', `?region=${encodeURIComponent(FIRST.region)}`);
    expect(byRegion.benchmarks.every((b) => b.region.toLowerCase() === FIRST.region.toLowerCase())).toBe(true);
    const byText = await listed(ANA, 'aa', `?q=${encodeURIComponent(FIRST.name.toUpperCase())}`);
    expect(byText.benchmarks.map((b) => b.id)).toContain(FIRST.id);
    expect((await list(ANA, 'aa', '?category=fuel')).status).toBe(422);
  });

  it('filters the rate card and FTE rows by country, role and level (facets)', async () => {
    const card = await listed(ANA, 'aa', '?category=labor_contingent&country=mx&role=data_engineer');
    const want = SNAPSHOT.filter((b) => b.category === 'labor_contingent' && b.facets?.country === 'MX' && b.facets?.role === 'data_engineer');
    expect(want).toHaveLength(4);
    expect(card.benchmarks.map((b) => b.id).sort()).toEqual(want.map((b) => b.id).sort());
    const lead = await listed(ANA, 'aa', '?country=US&level=lead');
    expect(lead.benchmarks.length).toBeGreaterThan(0);
    expect(lead.benchmarks.every((b) => b.facets.country === 'US' && b.facets.level === 'lead')).toBe(true);
    expect((await list(ANA, 'aa', '?level=principal')).status).toBe(422);
  });

  it('a stranger to the tenant gets the 404 of an unknown tenant', async () => {
    expect((await list(CAROL)).status).toBe(404);
    expect((await list(BOB)).status).toBe(404);
  });
});

describe('POST /api/t/:tenant/benchmarks/:id/override', () => {
  it("sets aa's value through applyChangeset (origin ui, audited); zz never sees it; reset goes back to the published value", async () => {
    const res = await override(ANA, FIRST.id, { value: 0.4242 });
    expect(res.status).toBe(200);
    const b = MarketBenchmark.parse(await res.json());
    expect(b).toMatchObject({ id: FIRST.id, value: FIRST.value, override: { value: 0.4242, by: 'Ana' }, effective: 0.4242 });
    expect(Date.parse(b.override!.at)).not.toBeNaN();
    expect(find(await listed(ANA), FIRST.id)).toMatchObject({ override: { value: 0.4242 }, effective: 0.4242 });

    const cs = await asTenant<{ origin: string; scenario_id: string | null }>(AA_ID, `select c.origin::text, c.scenario_id::text from changeset c join change ch on ch.changeset_id = c.id where ch.key = 'bmk_override'`);
    expect(cs).toEqual([{ origin: 'ui', scenario_id: null }]);
    const audit = await asTenant(AA_ID, `select 1 from audit_log a join change ch on ch.changeset_id::text = a.entity_key where ch.key = 'bmk_override'`);
    expect(audit).toHaveLength(1);

    // zz: the published value, and nothing of aa's in its rows
    const zz = await listed(BOB, 'zz');
    expect(find(zz, FIRST.id)).toMatchObject({ override: null, effective: FIRST.value });
    expect(zz.benchmarks.every((x) => x.override === null)).toBe(true);
    expect(await asTenant(ZZ_ID, `select 1 from dimension_member where dim_key = 'bmk_override'`)).toEqual([]);

    // zz's own override of the same benchmark (a committed bmk_override row: this harness's zz holds too few inputs
    // for applyChangeset's whole-tenant input rules); each tenant sees only its own
    await env.database.withClient(async (c) => {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [ZZ_ID]);
      await c.query(
        `insert into dimension_member (tenant_id, dim_key, member_key, label, attrs, sort, active) values ($1, 'bmk_override', $2, $3, $4, 0, true)`,
        [ZZ_ID, FIRST.id, FIRST.name, JSON.stringify({ value: 77.7, by: BOB, at: '2026-12-04T09:00:00.000Z' })],
      );
      await c.query('commit');
    });
    expect(find(await listed(BOB, 'zz'), FIRST.id)).toMatchObject({ override: { value: 77.7, by: 'Bob' }, effective: 77.7 });
    expect(find(await listed(ANA), FIRST.id)).toMatchObject({ override: { value: 0.4242, by: 'Ana' }, effective: 0.4242 });
    expect((await listed(ANA)).benchmarks.filter((x) => x.override !== null).map((x) => x.id)).toEqual([FIRST.id]);

    // the same value again writes nothing; reset deletes aa's member; a second reset writes nothing
    const before = await asTenant<{ n: number }>(AA_ID, `select count(*)::int as n from changeset`);
    expect((await override(ANA, FIRST.id, { value: 0.4242 })).status).toBe(200);
    expect(await asTenant(AA_ID, `select count(*)::int as n from changeset`)).toEqual(before);
    const reset = MarketBenchmark.parse(await (await override(ANA, FIRST.id, { value: null })).json());
    expect(reset).toMatchObject({ override: null, effective: FIRST.value });
    expect(await asTenant(AA_ID, `select 1 from dimension_member where dim_key = 'bmk_override'`)).toEqual([]);
    const afterReset = await asTenant(AA_ID, `select count(*)::int as n from changeset`);
    expect((await override(ANA, FIRST.id, { value: null })).status).toBe(200);
    expect(await asTenant(AA_ID, `select count(*)::int as n from changeset`)).toEqual(afterReset);
    // zz's override is still there
    expect(find(await listed(BOB, 'zz'), FIRST.id).override).toMatchObject({ value: 77.7 });
  });

  it('a retry with the same clientRequestId answers without a second changeset', async () => {
    const body = { value: 5.5, clientRequestId: 'bmk-retry-1' };
    expect((await override(ANA, SECOND.id, body)).status).toBe(200);
    const n = await asTenant(AA_ID, `select count(*)::int as n from changeset`);
    const again = await override(ANA, SECOND.id, body);
    expect(again.status).toBe(200);
    expect(MarketBenchmark.parse(await again.json()).override).toMatchObject({ value: 5.5 });
    expect(await asTenant(AA_ID, `select count(*)::int as n from changeset`)).toEqual(n);
  });

  it('a malformed bmk_override row through the generic changeset route is a 422 and the list stays whole', async () => {
    const { scenarios } = (await (await app.request('/api/t/aa/scenarios', { headers: asUser(ANA).headers })).json()) as { scenarios: { id: string; version: number }[] };
    const mine = scenarios.find((x) => x.id === MINE)!;
    const res = await app.request('/api/t/aa/changesets', {
      method: 'POST',
      headers: json(asUser(ANA).headers),
      body: JSON.stringify({
        scenarioId: MINE, baseVersion: mine.version,
        changes: [{ target: 'structural', key: 'bmk_override', member: SECOND.id, value: { label: SECOND.name, attrs: { value: 1 }, sort: 0, active: true } }],
      }),
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(await res.json())).toMatch(/at must be an ISO 8601 timestamp/);
    expect((await list(ANA)).status).toBe(200);
  });

  it('a viewer is refused (403), a stranger gets 404, an unknown id is 404, a bad body is 422; none writes', async () => {
    const n = await asTenant(AA_ID, `select count(*)::int as n from changeset`);
    const viewer = await override(VIC, FIRST.id, { value: 1 });
    expect(viewer.status).toBe(403);
    expect(Problem.safeParse(await viewer.json()).success).toBe(true);
    expect((await override(BOB, FIRST.id, { value: 1 })).status).toBe(404);
    expect((await override(CAROL, FIRST.id, { value: 1 })).status).toBe(404);
    const unknown = await override(ANA, 'no-such-benchmark', { value: 1 });
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { detail: string }).detail).toMatch(/No such market benchmark/);
    expect((await override(ANA, FIRST.id, { value: 'high' })).status).toBe(422);
    expect((await override(ANA, FIRST.id, {})).status).toBe(422);
    expect(await asTenant(AA_ID, `select count(*)::int as n from changeset`)).toEqual(n);
  });
});
