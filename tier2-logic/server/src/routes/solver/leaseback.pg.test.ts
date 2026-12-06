import { SolverApplyResponse, SolverRun, StudiesView, UserId } from '@glidepath/api-contract';
import { replaceInventory, sql, withTenant } from '@glidepath/data-access';
import type { InvMember, UserId as DomainUserId } from '@glidepath/domain';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { bindWithTenant } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { createSolverSubmitter } from '../../jobs';
import { dbScenarioLoader } from '../../session';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import { pinnedModel } from '../write/support';

/**
 * SLB-15 on the AA test database (app role, RLS applies): the leaseback study runs on the labelled sample scaled to the
 * tenant's own end-user spend and DC capex, on an uploaded asset register, and not at all without either; "Add to plan"
 * adds the proceeds to `corp.slb` in the caller's draft and the Studies home never counts that as study-backed savings.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;
const ana = asUser(ANA);
const C = presetId('C');
const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const post = (path: string, body: unknown, who = ana) => app.request(path, { method: 'POST', headers: json(who.headers), body: JSON.stringify(body) });
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });
const inAa = <T>(fn: Parameters<typeof withTenant<T>>[3]) => withTenant(env.app.db, AA_ID, ANA, fn);

beforeAll(async () => {
  env = await startAaDatabase();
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

const run = async (params: object, scenario: string = C) => post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'leaseback', params } });

const asset = (cls: string, year: number, count: number, unit_cost: number, extra: Record<string, unknown> = {}): InvMember => ({
  key: `${cls}|${year}|own`,
  label: `${cls} ${year}`,
  attrs: { class: cls, year, count, unit_cost, ownership: 'own', ...extra },
});

type Detail = {
  sample: boolean;
  headline: { value: number };
  plans: { hold: { cashNow: number }; leaseback: { cashNow: number; npv: number; pnlY1: number; leverage: number | null }; carveOut?: { cashNow: number } };
  leverage: { before: number; after: number; cap: number | null } | null;
  cohorts: { class: string; choice: { option: string } }[];
  finance: { ebitdar: { source: string }; netDebt: { source: string } };
};

describe('leaseback on the seed tenant', () => {
  it('has no register: a tenant run is a 422 that says so, a sample run answers with the model\'s EBITDA and net debt', async () => {
    const none = await run({ data: { source: 'tenant' } });
    expect(none.status).toBe(422);
    expect(await none.json()).toMatchObject({ detail: expect.stringMatching(/no asset register/i) });
    const res = await run({ data: { source: 'sample' }, carveOut: { enabled: true } });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    expect(r.status).toBe('done');
    expect(r.spec).toMatchObject({ problem: 'leaseback', params: { data: { source: 'sample' } } });
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(true);
    expect(d.headline.value).toBeGreaterThan(0);
    expect(d.finance.ebitdar.source).toBe('model');
    expect(d.finance.netDebt.source).toBe('model');
    expect(d.leverage).not.toBeNull();
    expect(d.leverage!.cap).toBeNull();
    expect(d.plans.carveOut).toBeDefined();
    expect(r.result!.changes.map((c) => c.key)).toEqual(['corp.slb']);
    console.info('SLB-15 seed sample', JSON.stringify({ cash: d.plans.leaseback.cashNow, npv: d.plans.leaseback.npv, pnl: d.plans.leaseback.pnlY1, leverage: d.leverage, carve: d.plans.carveOut?.cashNow }));
  });

  it('Add to plan adds the proceeds to corp.slb in the caller\'s draft, as study:slb, and the Studies home never counts it as savings', async () => {
    const r = SolverRun.parse(await (await run({ data: { source: 'sample' } })).json());
    const cash = (r.result!.detail as unknown as Detail).headline.value;
    const res = await post(`/api/t/aa/solver-runs/${r.id}/apply`, { clientRequestId: 'slb-apply-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = SolverApplyResponse.parse(await res.json());
    expect(out.forkedFrom).toBe(C);
    const note = (await inAa((tx) => tx.execute<{ note: string | null }>(sql`select (select ch.messages->>'note' from change ch where ch.changeset_id = ${out.changesetId}::uuid and ch.seq = 0) as note`))).rows[0]!.note;
    expect(note).toBe(`study:slb:${r.id}`);
    const view = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${out.scenarioId}`)).json());
    const slb = view.tiles.find((t) => t.study === 'slb')!;
    expect(slb).toMatchObject({ available: true, inPlan: true });
    expect(view.backed.levers.map((l) => l.study)).not.toContain('slb');
    expect(view.backed.amount).toBe(0);
    console.info('SLB-15 seed apply', JSON.stringify({ cash, net: out.net }));
  });

  it('runs on an uploaded register with its own book and tax values, pins its hash, and a changed register makes the run stale', async () => {
    const pin = await inAa((tx) => pinnedModel(tx, AA_ID));
    const bundle = (await specBundleFromDir()(pin.semver))!;
    const save = (members: InvMember[]) =>
      inAa((tx) => replaceInventory(tx, { kind: 'asset', members, fileName: 'assets.csv', actor: ANA as string as DomainUserId, bundle }));
    await save([asset('server_x86', 2023, 200, 12000, { nbv: 1_200_000, tax_wdv: 900_000 }), asset('storage_array', 2022, 20, 90000), asset('laptop', 2024, 3000, 1500)]);
    const res = await run({ data: { source: 'tenant' }, terms: [36], ends: ['buyback'], covenant: { ebitdar: 4000, netDebt: 10000 }, families: ['dc', 'network', 'facility', 'end_user'] });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    const spec = r.spec as unknown as { params: { data: { source: string; hashes: { inv_asset: string } } } };
    expect(spec.params.data.hashes.inv_asset).toMatch(/^sha256:/);
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(false);
    expect(d.finance.ebitdar.source).toBe('set');
    expect(d.leverage!.before).toBeCloseTo(2.5, 9);
    expect(new Set(d.cohorts.map((c) => c.class))).toEqual(new Set(['server_x86', 'storage_array', 'laptop']));
    const before = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'slb')!;
    expect(before).toMatchObject({ ready: true, run: { sample: false, stale: false } });
    await save([asset('server_x86', 2023, 210, 12000)]);
    const after = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'slb')!;
    expect(after.run?.stale).toBe(true);
  });

  it('a cash target the register cannot meet is a finished run, not an error, and Add to plan then has nothing to add', async () => {
    const res = await run({ data: { source: 'sample' }, cashTarget: 100000 });
    expect(res.status).toBe(200);
    const r = SolverRun.parse(await res.json());
    expect((r.result as unknown as { status: string }).status).toBe('infeasible');
    expect((await post(`/api/t/aa/solver-runs/${r.id}/apply`, { clientRequestId: 'slb-apply-2' })).status).toBe(422);
  });

  it('another tenant\'s user cannot run it on this tenant', async () => {
    expect((await post('/api/t/aa/solver-runs/quick', { scenarioId: C, spec: { problem: 'leaseback', params: { data: { source: 'sample' } } } }, asUser(BOB))).status).toBe(404);
  });
});
