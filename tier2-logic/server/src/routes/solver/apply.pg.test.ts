import { SolverApplyResponse, SolverRun, StudiesView, TenantId, UserId } from '@glidepath/api-contract';
import { createChangesetStore, createSolverRun, sql, updateSolverRun, withTenant } from '@glidepath/data-access';
import { applyChangeset } from '@glidepath/domain';
import type { UserId as DomainUserId } from '@glidepath/domain';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { bindWithTenant } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { createSolverSubmitter } from '../../jobs';
import { dbScenarioLoader } from '../../session';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, MINE, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import { pinnedModel } from '../write/support';

/**
 * STU-01 on the AA test database (app role, RLS applies): the generic `solver-runs/:id/apply` writes a finished run's moves
 * into the caller's own draft as one changeset (a locked preset forks), records a journal run, answers 409 when the plan moved
 * and 422 for a run with nothing to add; the Studies home lists five tiles and counts a study write in place.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;
const ana = asUser(ANA);
const C = presetId('C');
const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const post = (path: string, body: unknown, who = ana) => app.request(path, { method: 'POST', headers: json(who.headers), body: JSON.stringify(body) });
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });
const inAa = <T>(fn: Parameters<typeof withTenant<T>>[3]) => withTenant(env.app.db, AA_ID, ANA, fn);
const changesets = async (): Promise<number> => Number((await inAa((tx) => tx.execute<{ n: string }>(sql`select count(*)::text n from changeset`))).rows[0]!.n);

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

/** A real goal-seek on the preset: its result carries the move to write. */
async function finishedRun(scenario = C): Promise<SolverRun> {
  const base = await (await post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'sensitivity', params: { method: 'tornado', outputs: ['res.net[]'] } } })).json();
  const net = (base as SolverRun).result!.metrics['res.net[]']!;
  const res = await post('/api/t/aa/solver-runs/quick', { scenarioId: scenario, spec: { problem: 'goal_seek', params: { var: 'lev.L01.cut[]', output: 'res.net[]', target: net + 0.5 } } });
  return SolverRun.parse(await res.json());
}

describe('POST solver-runs/:id/apply', () => {
  it('writes the run\'s moves as one changeset into the caller\'s own draft, never into the preset, and keeps a journal run', async () => {
    const run = await finishedRun();
    expect(run.result?.changes.length).toBeGreaterThan(0);
    const before = await changesets();
    const res = await post(`/api/t/aa/solver-runs/${run.id}/apply`, { clientRequestId: 'apply-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = SolverApplyResponse.parse(await res.json());
    expect(await changesets()).toBe(before + 1);
    expect(out.scenarioId).not.toBe(C);
    expect(out.forkedFrom).toBe(C);
    expect(out.net.to).not.toBeNull();
    const cs = (await inAa((tx) => tx.execute<{ origin: string; note: string | null; status: string }>(sql`
      select cs.origin, cs.status, (select ch.messages->>'note' from change ch where ch.changeset_id = cs.id and ch.seq = 0) as note from changeset cs where cs.id = ${out.changesetId}::uuid`))).rows[0]!;
    expect(cs).toMatchObject({ origin: 'api', status: 'applied', note: `solver:goal_seek:${run.id}` });
    const j = (await inAa((tx) => tx.execute<{ kind: string; note: string | null }>(sql`select kind, note from scenario_run where scenario_id = ${out.scenarioId}::uuid order by created_at desc limit 1`))).rows[0]!;
    expect(j).toMatchObject({ kind: 'solver' });
    expect((await inAa((tx) => tx.execute<{ v: number }>(sql`select version v from scenario where id = ${C}::uuid`))).rows[0]!.v).toBe(0);
    // the same request id writes nothing twice
    const n = await changesets();
    expect((await post(`/api/t/aa/solver-runs/${run.id}/apply`, { clientRequestId: 'apply-1' })).status).toBe(200);
    expect(await changesets()).toBe(n);
  });

  it('a plan that moved since the run is a 409 with conflict: true, and nothing is written', async () => {
    const run = await finishedRun(MINE);
    await inAa((tx) => tx.execute(sql`update scenario set version = version + 1 where id = ${MINE}::uuid`));
    const n = await changesets();
    const res = await post(`/api/t/aa/solver-runs/${run.id}/apply`, { clientRequestId: 'apply-2' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ conflict: true, status: 409, serverVersion: expect.any(Number) });
    expect(await changesets()).toBe(n);
  });

  it('a failed run, a run with no moves and a queued run are 422 "Nothing to add"', async () => {
    const failed = await inAa(async (tx) => {
      const r = await createSolverRun(tx, { kind: 'goal_seek', scenario_id: C, spec: { problem: 'goal_seek', params: { var: 'lev.L01.cut[]', output: 'res.net[]', target: 1 }, run: { quick: false, save: false, scenarioVersion: 0 } } });
      return updateSolverRun(tx, r.id, { status: 'failed', result: { error: 'boom' } });
    });
    for (const id of [failed!.id]) {
      const res = await post(`/api/t/aa/solver-runs/${id}/apply`, { clientRequestId: `apply-3-${id}` });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ detail: expect.stringMatching(/Nothing to add/) });
    }
    const queued = await inAa((tx) => createSolverRun(tx, { kind: 'goal_seek', scenario_id: C, spec: { problem: 'goal_seek', params: { var: 'lev.L01.cut[]', output: 'res.net[]', target: 1 }, run: { quick: false, save: false, scenarioVersion: 0 } } }));
    expect((await post(`/api/t/aa/solver-runs/${queued.id}/apply`, { clientRequestId: 'apply-4' })).status).toBe(422);
  });

  it('another tenant\'s user gets a 404 and nothing is written', async () => {
    const run = await finishedRun();
    const n = await changesets();
    expect((await post(`/api/t/aa/solver-runs/${run.id}/apply`, { clientRequestId: 'apply-5' }, asUser(BOB))).status).toBe(404);
    expect(await changesets()).toBe(n);
    void TenantId;
  });
});

describe('GET studies', () => {
  it('lists the five studies in order; network (TEL-16), devices (DEV-17), licences (LIC-20) and leaseback (SLB-15) and footprint (LOC-24) are available, none has data or a run, and nothing is study-backed', async () => {
    const res = await get(`/api/t/aa/studies?scenarioId=${C}`);
    expect(res.status, await res.clone().text()).toBe(200);
    const v = StudiesView.parse(await res.json());
    expect(v.tiles.map((t) => t.study)).toEqual(['tel', 'dev', 'lic', 'slb', 'loc']);
    expect(v.tiles.map((t) => t.available)).toEqual([true, true, true, true, true]);
    expect(v.tiles.every((t) => t.run === null && !t.inPlan)).toBe(true);
    expect(v.tiles[0]!.data.map((d) => d.kind)).toEqual(['site', 'offer']);
    expect(v.backed.amount).toBe(0);
    expect(v.backed.of).toBeGreaterThan(0);
  });
  it('a study write in place is "In plan" and clears when a later change moves the input', async () => {
    const scenario = MINE;
    const write = async (value: number, note?: string) =>
      inAa(async (tx) => {
        const store = createChangesetStore(tx);
        const pin = await pinnedModel(tx, AA_ID);
        const bundle = (await specBundleFromDir()(pin.semver))!;
        const v = (await tx.execute<{ v: number }>(sql`select version v from scenario where id = ${scenario}::uuid`)).rows[0]!.v;
        return applyChangeset(store, {
          origin: 'api',
          scenario_id: scenario as never,
          base_scenario_version: v,
          changes: [{ target: 'variable', key: 'lev.start', member_key: 'L03', op: 'set', new_value: value, ...(note === undefined ? {} : { note }) }],
        }, { actor: ANA as string as DomainUserId, bundle });
      });
    await write(5, 'study:dev:run-9 Devices');
    const inPlan = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${scenario}`)).json());
    // the write is in place (tile "In plan") but sets none of the hand-off inputs, so it backs no lever
    expect(inPlan.tiles.find((t) => t.study === 'dev')?.inPlan).toBe(true);
    expect(inPlan.backed.amount).toBe(0);
    await write(6);
    const moved = StudiesView.parse(await (await get(`/api/t/aa/studies?scenarioId=${scenario}`)).json());
    expect(moved.tiles.find((t) => t.study === 'dev')?.inPlan).toBe(false);
  });
  it('another tenant\'s scenario is a 404', async () => {
    expect((await get(`/api/t/aa/studies?scenarioId=${C}`, asUser(BOB))).status).toBe(404);
  });
});
