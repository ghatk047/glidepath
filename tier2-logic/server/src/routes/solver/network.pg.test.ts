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
 * TEL-16 on the AA test database (app role, RLS applies): the network study runs on the labelled sample scaled to the tenant's
 * network spend, on uploaded sites (and price quotes), and not at all without sites; "Add to plan" writes the matched lever
 * input into the caller's draft and the Studies home then counts the gap as study-backed. Another tenant's sites never load.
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

const run = async (params: object, scenario: string = C) => post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'network_design', params } });

const site = (id: string, kind: string, tier: string, mbps: number, circuits: { carrier: string; tech: string; mbps: number; monthly: number }[]): InvMember => ({
  key: id,
  label: `Site ${id}`,
  attrs: { label: `Site ${id}`, kind, region: 'na', users: 10, mbps, tier, circuits },
});
const quote = (carrier: string, tech: string, mbps: number, monthly: number, backup = false): InvMember => ({
  key: `${carrier}|${tech}|na|${mbps}`,
  label: `${carrier} ${tech} ${mbps}`,
  attrs: { carrier, tech, region: 'na', mbps, monthly, install: 500, latency_ms: 30, ...(backup ? { backup_only: true } : {}) },
});
const cur = (carrier: string, tech: string, mbps: number, monthly: number) => ({ carrier, tech, mbps, monthly });

type Detail = { sample: boolean; prices: string; headline: { value: number }; bill: number; gap: number; oneTime: number; basis: { covered: number }; atRisk: { site: string }[]; unserved: unknown[] };

describe('network_design on the seed tenant', () => {
  it('has no sites: a tenant run is a 422 that says so, a sample run answers on the labelled sample', async () => {
    const none = await run({ data: { source: 'tenant' } });
    expect(none.status).toBe(422);
    expect(await none.json()).toMatchObject({ detail: expect.stringMatching(/no sites/i) });
    const res = await run({ data: { source: 'sample' } });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    expect(r.status).toBe('done');
    expect(r.spec).toMatchObject({ problem: 'network_design', params: { data: { source: 'sample' }, basis: { node: 'lv.net' } } });
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(true);
    expect(d.prices).toBe('sample');
    expect(d.basis.covered).toBeCloseTo(1, 6);
    expect(d.headline.value).toBeLessThanOrEqual(d.bill);
    expect(r.result!.changes.some((c) => c.key === 'lev.L13.pct')).toBe(true);
  });

  it('Add to plan writes the lever input into the caller\'s draft, as study:tel, and the Studies home counts the gap', async () => {
    const r = SolverRun.parse(await (await run({ data: { source: 'sample' } })).json());
    const res = await post(`/api/t/aa/solver-runs/${r.id}/apply`, { clientRequestId: 'tel-apply-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = SolverApplyResponse.parse(await res.json());
    expect(out.forkedFrom).toBe(C);
    console.info('TEL-16 seed apply', JSON.stringify({ net: out.net, designed: (r.result!.detail as unknown as Detail).headline.value, bill: (r.result!.detail as unknown as Detail).bill }));
    const note = (await inAa((tx) => tx.execute<{ note: string | null }>(sql`select (select ch.messages->>'note' from change ch where ch.changeset_id = ${out.changesetId}::uuid and ch.seq = 0) as note`))).rows[0]!.note;
    expect(note).toBe(`study:tel:${r.id}`);
    const view = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${out.scenarioId}`)).json());
    expect(view.tiles.find((t) => t.study === 'tel')).toMatchObject({ available: true, inPlan: true });
    expect(view.backed.levers.map((l) => l.lever)).toContain('L13');
  });

  it('runs on uploaded sites and quotes, pins both hashes, and a changed upload makes the run stale', async () => {
    const pin = await inAa((tx) => pinnedModel(tx, AA_ID));
    const bundle = (await specBundleFromDir()(pin.semver))!;
    const save = (kind: 'site' | 'offer', members: InvMember[]) => inAa((tx) => replaceInventory(tx, { kind, members, fileName: `${kind}.csv`, actor: ANA as string as DomainUserId, bundle }));
    const sites = [
      site('A', 'office', 'gold', 100, [cur('X', 'mpls', 100, 1000), cur('X', 'mpls', 100, 1000)]),
      site('B', 'office', 'silver', 50, [cur('X', 'mpls', 50, 600)]),
      site('C', 'office', 'bronze', 20, [cur('X', 'mpls', 20, 350)]),
    ];
    await save('site', sites);
    // no quotes of the tenant's: the labelled book prices the design, and the tenant's sites still run
    const book = await run({ data: { source: 'tenant' } });
    expect(book.status, await book.clone().text()).toBe(200);
    expect(((SolverRun.parse(await book.json()).result!.detail as unknown) as Detail).prices).toBe('sample');
    await save('offer', [quote('X', 'mpls', 100, 1000), quote('X', 'mpls', 50, 600), quote('X', 'mpls', 20, 350), quote('Y', 'dia', 100, 700), quote('Y', 'dia', 50, 400), quote('Y', 'dia', 20, 250), quote('Mob', 'lte', 25, 80, true)]);
    const res = await run({ data: { source: 'tenant' }, maxCarriers: 2, carrierCap: 1 });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = SolverRun.parse(await res.json());
    const spec = r.spec as unknown as { params: { data: { hashes: { inv_site: string; inv_offer: string } } } };
    expect(spec.params.data.hashes.inv_site).toMatch(/^sha256:/);
    expect(spec.params.data.hashes.inv_offer).toMatch(/^sha256:/);
    const d = r.result!.detail as unknown as Detail;
    expect(d.sample).toBe(false);
    expect(d.prices).toBe('tenant');
    // 35,400 a year today; the quotes alone (no volume tiers outside the book's carriers) design 2,430 a month
    expect(d.bill).toBeCloseTo(0.0354, 9);
    expect(d.atRisk.map((x) => x.site)).toEqual(['A']);
    const before = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'tel')!;
    expect(before).toMatchObject({ ready: true, run: { sample: false, stale: false } });
    await save('site', sites.slice(0, 2));
    const after = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${C}`)).json()).tiles.find((t) => t.study === 'tel')!;
    expect(after.run?.stale).toBe(true);
  });

  it('another tenant\'s user cannot run it on this tenant', async () => {
    expect((await post('/api/t/aa/solver-runs/quick', { scenarioId: C, spec: { problem: 'network_design', params: { data: { source: 'sample' } } } }, asUser(BOB))).status).toBe(404);
  });
});
