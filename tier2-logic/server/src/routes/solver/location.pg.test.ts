import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FootprintToday, SolverApplyResponse, SolverRun, StudiesView, UserId } from '@glidepath/api-contract';
import { createDb, loadMarketBenchmarks, sql, withTenant } from '@glidepath/data-access';
import type { MarketBenchmarkSeedRow } from '@glidepath/data-access';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { bindWithTenant } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { createSolverSubmitter } from '../../jobs';
import { dbScenarioLoader } from '../../session';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, ZZ_ID, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import { footprintCatalog } from './wave-plan';

/**
 * LOC-24 on the AA test database (app role, RLS applies): the footprint study reads today's heads from the scenario's own
 * cells, takes its rates from the caller's effective benchmarks (a tenant override moves its own rates and no one else's),
 * lands year 1 on the three location levers through "Add to plan", and the Today step reads the same figures through a
 * read route that only the tenant's members can call.
 */

const marketJson = join(dirname(fileURLToPath(import.meta.url)), '../../../../../tier3-data/seed/benchmarks/market.json');
const SNAPSHOT = (JSON.parse(readFileSync(marketJson, 'utf8')) as { benchmarks: MarketBenchmarkSeedRow[] }).benchmarks;
const INDIA_SALARY = 'offshore-india-software-developer-i-median-salary';

let env: AaDatabase;
let app: Hono<AppEnv>;
const ana = asUser(ANA);
const C = presetId('C');
const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const post = (path: string, body: unknown, who = ana) => app.request(path, { method: 'POST', headers: json(who.headers), body: JSON.stringify(body) });
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });

beforeAll(async () => {
  env = await startAaDatabase();
  const owner = createDb(env.database.url, { poolMax: 1 });
  try {
    await loadMarketBenchmarks(owner.db, SNAPSHOT);
  } finally {
    await owner.close();
  }
  const { logger } = captureLogger();
  const withT = bindWithTenant(env.app.db);
  const specBundle = specBundleFromDir();
  const loader = dbScenarioLoader({ withTenant: withT, specBundle });
  const submit = createSolverSubmitter({ withTenant: withT, enqueue: async () => 'job-1', inputHashOf: async () => 'h1' });
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c: { req: { header(n: string): string | undefined } }) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: env.membership,
    specBundle,
    solver: { loader, submit, specBundle, inputHashOf: async () => 'h1' },
  });
}, 180_000);

afterAll(() => env?.close());

const run = async (params: object = {}, scenario: string = C) => post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'location_plan', params } });

type Detail = {
  sample: boolean;
  horizon: number;
  headline: { value: number; label: string };
  today: Record<string, number>;
  years: { year: number; cost: number; statusQuo: number; saving: number; heads: Record<string, number> }[];
  locations: { id: string; rate: Record<string, number>; linked: { rate: Record<string, string> } }[];
  gccPath: number[];
  npv: number;
  cumulative: number;
  binding: { label: string }[];
  handoff: { rows: { lever: string; kept: boolean }[]; unmapped: string[] };
};

describe('location_plan on the seed tenant', () => {
  it('runs without an upload on the scenario\'s own cells, for 5 years by default, and its stored spec pins the catalog with numbers', async () => {
    const t0 = performance.now();
    const res = await run();
    const ms = performance.now() - t0;
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    expect(r.status).toBe('done');
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(false);
    expect(d.horizon).toBe(5);
    expect(d.years).toHaveLength(5);
    expect(d.today['us']).toBeCloseTo(3000, 6);
    expect(d.today['in_gcc']).toBeCloseTo(900, 6);
    expect(d.headline).toMatchObject({ label: 'Run-rate', unit: '$M/yr' });
    expect(d.cumulative).toBeGreaterThan(0);
    expect(d.handoff.rows.length).toBeGreaterThan(0);
    const spec = r.spec as unknown as { params: { catalog: { locations: { id: string; rate: Record<string, unknown> }[] } } };
    expect(spec.params.catalog.locations.find((l) => l.id === 'us')!.rate['dev']).toBeCloseTo(135980 * 1.3, 6);
    expect(typeof spec.params.catalog.locations.find((l) => l.id === 'in_gcc')!.rate['dev']).toBe('number');
    console.info('LOC-24 seed run', JSON.stringify({ ms: Math.round(ms), cum: d.cumulative, npv: d.npv, gcc: d.gccPath, binding: d.binding.map((b) => b.label), handoff: d.handoff }));
  });

  it('a benchmark override of the caller moves the caller\'s rates only: another tenant resolves the published value', async () => {
    const before = SolverRun.parse(await (await run({ horizon: 3 })).json());
    const rateBefore = (before.result!.detail as unknown as Detail).locations.find((l) => l.id === 'in_gcc')!.rate['dev']!;
    const published = SNAPSHOT.find((b) => b.id === INDIA_SALARY)!.value;
    expect(rateBefore).toBeCloseTo(published * 3.2, 6);
    const res = await post(`/api/t/aa/benchmarks/${INDIA_SALARY}/override`, { value: published * 2 });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = SolverRun.parse(await (await run({ horizon: 3 })).json());
    const d = after.result!.detail as unknown as Detail;
    expect(d.locations.find((l) => l.id === 'in_gcc')!.rate['dev']).toBeCloseTo(published * 2 * 3.2, 6);
    expect(d.locations.find((l) => l.id === 'in_gcc')!.linked.rate['dev']).toBe(INDIA_SALARY);
    expect(after.id).not.toBe(before.id);
    const other = await withTenant(env.app.db, ZZ_ID, BOB, (tx) => footprintCatalog(tx));
    expect(other.locations.find((l) => l.id === 'in_gcc')!.rate['dev']).toBeCloseTo(published * 3.2, 6);
    const mine = await withTenant(env.app.db, AA_ID, ANA, (tx) => footprintCatalog(tx));
    expect(mine.locations.find((l) => l.id === 'in_gcc')!.rate['dev']).toBeCloseTo(published * 2 * 3.2, 6);
    // put it back for the other cases
    expect((await post(`/api/t/aa/benchmarks/${INDIA_SALARY}/override`, { value: null })).status).toBe(200);
  });

  it('Add to plan writes year 1 into the location levers of the caller\'s draft, as study:loc, and the Studies home counts those levers as backed', async () => {
    const r = SolverRun.parse(await (await run({ horizon: 3 })).json());
    // a kept row (a route the study did not pick) is shown, not written: it is not backed
    const levers = (r.result!.detail as unknown as Detail).handoff.rows.filter((x) => !x.kept).map((x) => x.lever);
    const res = await post(`/api/t/aa/solver-runs/${r.id}/apply`, { clientRequestId: 'loc-apply-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = SolverApplyResponse.parse(await res.json());
    expect(out.forkedFrom).toBe(C);
    const note = (await withTenant(env.app.db, AA_ID, ANA, (tx) => tx.execute<{ note: string | null }>(sql`select (select ch.messages->>'note' from change ch where ch.changeset_id = ${out.changesetId}::uuid and ch.seq = 0) as note`)))
      .rows[0]!.note;
    expect(note).toBe(`study:loc:${r.id}`);
    const view = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${out.scenarioId}`)).json());
    const tile = view.tiles.find((t) => t.study === 'loc')!;
    expect(tile).toMatchObject({ available: true, ready: true, inPlan: true });
    const ran = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'loc')!;
    expect(ran.run).toMatchObject({ status: 'done', sample: false, headline: { unit: '$M/yr', label: 'Run-rate' } });
    for (const l of new Set(levers)) expect(view.backed.levers.map((b) => b.lever)).toContain(l);
    console.info('LOC-24 seed apply', JSON.stringify({ levers: [...new Set(levers)], net: out.net, backed: view.backed.amount }));
  });
});

describe('POST studies/footprint (Today)', () => {
  const today = (body: object, who = ana) => post('/api/t/aa/studies/footprint', body, who);
  it('reads today\'s heads from the scenario\'s cells by family and location, with the tenant\'s benchmark links', async () => {
    const res = await today({ scenarioId: C });
    expect(res.status, await res.clone().text()).toBe(200);
    const t = FootprintToday.parse(await res.json());
    expect(t.total).toBeGreaterThan(4000);
    expect(t.warnings).toEqual([]);
    const sum = (loc: string) => t.families.reduce((a, f) => a + (f.today[loc] ?? 0), 0);
    expect(sum('us')).toBeCloseTo(3000, 6);
    expect(sum('in_gcc')).toBeCloseTo(900, 6);
    expect(t.locations.find((l) => l.id === 'us')!.home).toBe(true);
    expect(t.locations.find((l) => l.id === 'in_gcc')!.linked.wageInflation).toBe('offshore-india-gcc-projected-salary-hike-2025');
  });
  it('a split edit is normalised per channel and moves heads between families', async () => {
    const res = await today({ scenarioId: C, split: { dev: { employee_onshore: 0.6 }, run: { employee_onshore: 0.4 }, service_desk: { employee_onshore: 0 }, data: { employee_onshore: 0 }, security: { employee_onshore: 0 }, pm_arch: { employee_onshore: 0 } } });
    const t = FootprintToday.parse(await res.json());
    expect(t.families.find((f) => f.family === 'dev')!.today['us']).toBeCloseTo(1800, 6);
    expect(t.families.find((f) => f.family === 'run')!.today['us']).toBeCloseTo(1200, 6);
    expect(t.families.find((f) => f.family === 'security')!.today['us']).toBe(0);
  });
  it('is a 404 for a scenario that is not the tenant\'s and for a user who is not a member', async () => {
    expect((await today({ scenarioId: '00000000-0000-4000-8000-0000000000ff' })).status).toBe(404);
    expect((await today({ scenarioId: C }, asUser(BOB))).status).toBe(404);
  });
});
