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
 * DEV-17 on the AA test database (app role, RLS applies): the device lifecycle study runs on the labelled sample scaled to the
 * tenant's end-user spend, on an uploaded asset register, and not at all without either; "Add to plan" writes the matched lever
 * inputs into the caller's draft and the Studies home then counts the saving as study-backed.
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

const run = async (params: object, scenario: string = C) => post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'device_lifecycle', params } });

const asset = (cls: string, year: number, count: number, unit_cost: number, ownership: 'own' | 'lease' | 'daas' = 'own'): InvMember => ({
  key: `${cls}|${year}|${ownership}`,
  label: `${cls} ${year}`,
  attrs: { class: cls, year, count, unit_cost, ownership },
});

describe('device_lifecycle on the seed tenant', () => {
  it('has no register: a tenant run is a 422 that says so, a sample run answers', async () => {
    const none = await run({ data: { source: 'tenant' } });
    expect(none.status).toBe(422);
    expect(await none.json()).toMatchObject({ detail: expect.stringMatching(/no asset register/i) });
    const res = await run({ data: { source: 'sample' } });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    expect(r.status).toBe('done');
    expect(r.spec).toMatchObject({ problem: 'device_lifecycle', params: { data: { source: 'sample' }, basis: { node: 'lv.euc' } } });
    const d = r.result!.detail as unknown as { sample: boolean; headline: { value: number }; basis: { covered: number }; classes: unknown[] };
    expect(d.sample).toBe(true);
    expect(d.headline.value).toBeGreaterThan(0);
    expect(d.basis.covered).toBeCloseTo(1, 6);
    expect(r.result!.changes.some((c) => c.key === 'lev.L14.pct')).toBe(true);
  });

  it('Add to plan writes the lever inputs into the caller\'s draft, as study:dev, and the Studies home counts the saving', async () => {
    const r = SolverRun.parse(await (await run({ data: { source: 'sample' } })).json());
    const res = await post(`/api/t/aa/solver-runs/${r.id}/apply`, { clientRequestId: 'dev-apply-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = SolverApplyResponse.parse(await res.json());
    expect(out.scenarioId).not.toBe(C);
    expect(out.forkedFrom).toBe(C);
    console.info('DEV-17 seed apply', JSON.stringify({ net: out.net, headline: (r.result!.detail as unknown as { headline: { value: number } }).headline.value }));
    const note = (await inAa((tx) => tx.execute<{ note: string | null }>(sql`select (select ch.messages->>'note' from change ch where ch.changeset_id = ${out.changesetId}::uuid and ch.seq = 0) as note`))).rows[0]!.note;
    expect(note).toBe(`study:dev:${r.id}`);
    // the lever's run-rate now equals the study's end-user saving (the hand-off matched it on the engine)
    const view = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${out.scenarioId}`)).json());
    const dev = view.tiles.find((t) => t.study === 'dev')!;
    expect(dev).toMatchObject({ available: true, inPlan: true });
    // the run belongs to the preset it started on; the draft is "In plan" through the study's changeset
    expect(dev.run).toBeNull();
    expect(view.backed.levers.map((l) => l.lever)).toContain('L14');
    expect(view.backed.amount).toBeGreaterThan(0);
  });

  it('runs on an uploaded register, pins its hash, and a changed register makes the run stale', async () => {
    const pin = await inAa((tx) => pinnedModel(tx, AA_ID));
    const bundle = (await specBundleFromDir()(pin.semver))!;
    const save = (members: InvMember[]) =>
      inAa((tx) => replaceInventory(tx, { kind: 'asset', members, fileName: 'assets.csv', actor: ANA as string as DomainUserId, bundle }));
    await save([asset('laptop', 2022, 4000, 1400), asset('laptop', 2024, 3000, 1500), asset('server_x86', 2021, 200, 12000)]);
    const res = await run({ data: { source: 'tenant' }, options: ['buy'], cycles: { laptop: 6 } });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    const spec = r.spec as unknown as { params: { data: { source: string; hashes: { inv_asset: string } } } };
    expect(spec.params.data.hashes.inv_asset).toMatch(/^sha256:/);
    const d = r.result!.detail as unknown as { sample: boolean; classes: { class: string; count: number; best: { option: string } }[] };
    expect(d.sample).toBe(false);
    expect(d.classes.map((c) => c.class).sort()).toEqual(['laptop', 'server_x86']);
    expect(d.classes.find((c) => c.class === 'laptop')!.count).toBe(7000);
    expect(d.classes.every((c) => c.best.option === 'buy')).toBe(true);
    const before = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'dev')!;
    expect(before).toMatchObject({ ready: true, run: { sample: false, stale: false } });
    await save([asset('laptop', 2022, 4100, 1400)]);
    const after = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'dev')!;
    expect(after.run?.stale).toBe(true);
  });

  it('another tenant\'s user cannot run it on this tenant', async () => {
    expect((await post('/api/t/aa/solver-runs/quick', { scenarioId: C, spec: { problem: 'device_lifecycle', params: { data: { source: 'sample' } } } }, asUser(BOB))).status).toBe(404);
  });
});
