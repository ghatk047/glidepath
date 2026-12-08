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
 * LIC-20 on the AA test database (app role, RLS applies): the licence study runs on the labelled sample scaled to the tenant's
 * software spend, on uploaded licences and usage, and not at all without either; "Add to plan" writes the matched lever input
 * into the caller's draft and the Studies home then counts the saving as study-backed.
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

const run = async (params: object, scenario: string = C) => post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'licence_mix', params } });

const licence = (publisher: string, product: string, edition: string, metric: string, owned: number, unit_price: number, renewal?: string): InvMember => ({
  key: `${publisher}|${product}|${edition}|${metric}`,
  label: `${product} ${edition}`,
  attrs: { publisher, product, edition, metric, owned, unit_price, ...(renewal === undefined ? {} : { renewal }) },
});
const segment = (publisher: string, needs: { product: string; edition: string }[], active: number, inactive: number): InvMember => ({
  key: `${publisher}|${needs.map((n) => `${n.product}:${n.edition}`).join('+')}`,
  label: needs.map((n) => `${n.product}:${n.edition}`).join('+'),
  attrs: { publisher, needs, active, inactive },
});
const need = (product: string, edition: string) => ({ product, edition });

type Detail = { sample: boolean; headline: { value: number }; basis: { covered: number }; inYear: number; complianceGap: { seats: number }; steps: { move: string; saving: number }[] };

describe('licence_mix on the seed tenant', () => {
  it('has no licences: a tenant run is a 422 that says so, a sample run answers', async () => {
    const none = await run({ data: { source: 'tenant' } });
    expect(none.status).toBe(422);
    expect(await none.json()).toMatchObject({ detail: expect.stringMatching(/no licences/i) });
    const res = await run({ data: { source: 'sample' } });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    expect(r.status).toBe('done');
    expect(r.spec).toMatchObject({ problem: 'licence_mix', params: { data: { source: 'sample' }, basis: { node: 'lev.L09.sw9' } } });
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(true);
    expect(d.headline.value).toBeGreaterThan(0);
    expect(d.basis.covered).toBeCloseTo(1, 4);
    expect(r.result!.changes.some((c) => c.key === 'lev.L10.shelf')).toBe(true);
  });

  it('Add to plan writes the lever input into the caller\'s draft, as study:lic, and the Studies home counts the saving', async () => {
    const r = SolverRun.parse(await (await run({ data: { source: 'sample' } })).json());
    const res = await post(`/api/t/aa/solver-runs/${r.id}/apply`, { clientRequestId: 'lic-apply-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = SolverApplyResponse.parse(await res.json());
    expect(out.forkedFrom).toBe(C);
    console.info('LIC-20 seed apply', JSON.stringify({ net: out.net, headline: (r.result!.detail as unknown as Detail).headline.value }));
    const note = (await inAa((tx) => tx.execute<{ note: string | null }>(sql`select (select ch.messages->>'note' from change ch where ch.changeset_id = ${out.changesetId}::uuid and ch.seq = 0) as note`))).rows[0]!.note;
    expect(note).toBe(`study:lic:${r.id}`);
    const view = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${out.scenarioId}`)).json());
    expect(view.tiles.find((t) => t.study === 'lic')).toMatchObject({ available: true, inPlan: true });
    expect(view.backed.levers.map((l) => l.lever)).toContain('L10');
  });

  it('runs on uploaded licences and usage, pins both hashes, and a changed upload makes the run stale', async () => {
    const pin = await inAa((tx) => pinnedModel(tx, AA_ID));
    const bundle = (await specBundleFromDir()(pin.semver))!;
    const save = (kind: 'licence' | 'usage', members: InvMember[]) => inAa((tx) => replaceInventory(tx, { kind, members, fileName: `${kind}.csv`, actor: ANA as string as DomainUserId, bundle }));
    await save('licence', [
      licence('Microsoft', 'Microsoft 365', 'E5', 'user', 1000, 400, '2027-07'),
      licence('Microsoft', 'SQL Server', 'Enterprise core', 'core', 64, 2000, '2027-01'),
      licence('Adobe', 'Acrobat', 'Pro', 'user', 10, 300),
    ]);
    const usage = [
      segment('Microsoft', [need('Microsoft 365', 'F3')], 300, 0),
      segment('Microsoft', [need('Microsoft 365', 'E3')], 150, 0),
      segment('Microsoft', [need('Microsoft 365', 'E3'), need('Teams Phone', 'std')], 50, 0),
      segment('Microsoft', [need('Microsoft 365', 'E5')], 100, 400),
      segment('Microsoft', [need('SQL Server', 'Enterprise core')], 40, 0),
      segment('Adobe', [need('Acrobat', 'Pro')], 12, 0),
    ];
    const noUsage = await run({ data: { source: 'tenant' }, buffer: 0 });
    expect(noUsage.status).toBe(422);
    expect(await noUsage.json()).toMatchObject({ detail: expect.stringMatching(/no usage/i) });
    await save('usage', usage);
    const res = await run({ data: { source: 'tenant' }, buffer: 0 });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    const spec = r.spec as unknown as { params: { data: { hashes: { inv_licence: string; inv_usage: string } } } };
    expect(spec.params.data.hashes.inv_licence).toMatch(/^sha256:/);
    expect(spec.params.data.hashes.inv_usage).toMatch(/^sha256:/);
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(false);
    // harvest 160,000 + downgrade 91,200 + metric 52,000 - 2 seats at 300
    expect(d.headline.value).toBeCloseTo(0.3026, 6);
    expect(d.complianceGap.seats).toBe(2);
    const before = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'lic')!;
    expect(before).toMatchObject({ ready: true, run: { sample: false, stale: false } });
    await save('usage', usage.slice(0, 4));
    const after = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'lic')!;
    expect(after.run?.stale).toBe(true);
    // the same licences against an illustrative usage picture need no usage upload and pin only the licences
    const pictured = SolverRun.parse(await (await run({ data: { source: 'tenant' }, sampleUsage: true })).json());
    const pinned = (pictured.spec as unknown as { params: { data: { hashes: Record<string, string> } } }).params.data.hashes;
    expect(Object.keys(pinned)).toEqual(['inv_licence']);
  });

  it('another tenant\'s user cannot run it on this tenant', async () => {
    expect((await post('/api/t/aa/solver-runs/quick', { scenarioId: C, spec: { problem: 'licence_mix', params: { data: { source: 'sample' } } } }, asUser(BOB))).status).toBe(404);
  });
});
