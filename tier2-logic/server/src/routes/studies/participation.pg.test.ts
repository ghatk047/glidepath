import { StudiesView, StudyParticipationResponse, UserId } from '@glidepath/api-contract';
import type { StudyId, StudyParticipation } from '@glidepath/api-contract';
import {
  createChangesetStore,
  getSolverRun,
  listStudyChangeRows,
  loadInventoryMembers,
  loadResolvedInputs,
  replaceInventory,
  sql,
  updateSolverRun,
  withTenant,
} from '@glidepath/data-access';
import { applyChangeset, assetRowsOf, parseStudyNote } from '@glidepath/domain';
import type { UserId as DomainUserId, InvMember, JsonValue } from '@glidepath/domain';
import type { Hono } from 'hono';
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
import { pinnedModel } from '../write/support';

/**
 * UAT-09: the "In plan" toggle on the seeded AA tenant (app role, RLS on), with real quick runs. ON and OFF write through
 * `applyChangeset`; the state is derived from the changesets. The 202 path stubs the quick limit.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;
let slow: Hono<AppEnv>;
const C = presetId('C');
const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const inAa = <T>(fn: Parameters<typeof withTenant<T>>[3]) => withTenant(env.app.db, AA_ID, ANA, fn);
const specBundle = specBundleFromDir();

beforeAll(async () => {
  env = await startAaDatabase();
  const { logger } = captureLogger();
  const withT = bindWithTenant(env.app.db);
  const loader = dbScenarioLoader({ withTenant: withT, specBundle });
  const submit = createSolverSubmitter({ withTenant: withT, enqueue: async () => 'job-1', inputHashOf: async () => null });
  const make = (quickLimitMs?: number) =>
    createApp({
      logger,
      db: env.app,
      authenticate: (c: { req: { header(n: string): string | undefined } }) => {
        const u = c.req.header('x-test-user');
        return u ? UserId.parse(u) : null;
      },
      membership: env.membership,
      specBundle,
      solver: { loader, submit, specBundle, inputHashOf: async () => null, ...(quickLimitMs === undefined ? { quickLimitMs: 60_000 } : { quickLimitMs }) },
    });
  app = make();
  slow = make(-1);
}, 180_000);

afterAll(() => env?.close());

const post = (path: string, body: unknown, who = ANA, on: Hono<AppEnv> = app) => on.request(path, { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });
let requests = 0;
async function toggle(study: StudyId, scenarioId: string, on: boolean, status = 200, server: Hono<AppEnv> = app): Promise<StudyParticipationResponse> {
  const res = await post(`/api/t/aa/studies/${study}/participation`, { scenarioId, on, clientRequestId: `pt-${++requests}` }, ANA, server);
  expect(res.status, await res.clone().text()).toBe(status);
  return StudyParticipationResponse.parse(await res.json());
}
async function home(scenarioId: string): Promise<StudiesView> {
  const res = await app.request(`/api/t/aa/studies?scenarioId=${scenarioId}`, { headers: asUser(ANA).headers });
  expect(res.status, await res.clone().text()).toBe(200);
  return StudiesView.parse(await res.json());
}
const tile = async (scenarioId: string, study: StudyId) => (await home(scenarioId)).tiles.find((t) => t.study === study)!;
const stateOf = async (scenarioId: string, study: StudyId): Promise<StudyParticipation['state']> => (await tile(scenarioId, study)).participation!.state;
const valueOf = async (scenarioId: string, key: string, member = ''): Promise<number | undefined> =>
  (await inAa((tx) => loadResolvedInputs(tx, scenarioId)))!.values.find((v) => v.var_key === key && v.member_key === member)?.value;
const changesets = async (): Promise<number> => Number((await inAa((tx) => tx.execute<{ n: string }>(sql`select count(*)::text n from changeset`))).rows[0]!.n);
const noteOf = async (changesetId: string): Promise<string> =>
  (await inAa((tx) => tx.execute<{ note: string }>(sql`select messages->>'note' note from change where changeset_id = ${changesetId}::uuid and seq = 0`))).rows[0]!.note;
const paramsOf = async (runId: string) => ((await inAa((tx) => getSolverRun(tx, runId)))!.spec as { params: Record<string, unknown> }).params;

async function saveAssets(members: InvMember[]): Promise<void> {
  await inAa(async (tx) => {
    const bundle = (await specBundle((await pinnedModel(tx, AA_ID)).semver))!;
    await replaceInventory(tx, { kind: 'asset', members, fileName: 'a.xlsx', actor: ANA as string as DomainUserId, bundle });
  });
}
const cohort = (cls: string, year: number, count: number, unit: number, nbv?: number): InvMember => ({
  key: `${cls}|${year}|own`,
  label: `${cls} ${year}`,
  attrs: { class: cls, year, count, unit_cost: unit, ownership: 'own', ...(nbv === undefined ? {} : { nbv }) },
});

async function handEdit(scenarioId: string, key: string, value: number, member = ''): Promise<void> {
  await inAa(async (tx) => {
    const bundle = (await specBundle((await pinnedModel(tx, AA_ID)).semver))!;
    const version = Number((await tx.execute<{ v: number }>(sql`select version v from scenario where id = ${scenarioId}::uuid`)).rows[0]!.v);
    await applyChangeset(
      createChangesetStore(tx),
      { origin: 'api', scenario_id: scenarioId as never, base_scenario_version: version, changes: [{ target: 'variable', key, member_key: member, op: 'set', new_value: value }] },
      { actor: ANA as string as DomainUserId, bundle },
    );
  });
}

/** The caller's draft of preset C, where every write of this file lands. */
let D = '';
let before: { pct: number | undefined; ot: number | undefined };

describe('devices: on, refresh, off', () => {
  it('ON with no run solves, writes study:dev into the caller\'s draft and shows the card on', async () => {
    before = { pct: await valueOf(C, 'lev.L14.pct'), ot: await valueOf(C, 'lev.L14.ot_pct') };
    const out = await toggle('dev', C, true);
    expect(out.state).toBe('on');
    expect(out.forkedFrom).toBe(C);
    D = out.scenarioId;
    expect(parseStudyNote(await noteOf(out.changesetId!))).toEqual({ study: 'dev', runId: out.runId });
    expect(out.net.to).not.toBeNull();
    const t = await tile(D, 'dev');
    expect(t.inPlan).toBe(true);
    expect(t.participation).toEqual({ on: true, state: 'on', appliedRunId: out.runId, runId: null });
    expect(await stateOf(C, 'dev')).toBe('off');
  });

  it('ON again writes nothing', async () => {
    const n = await changesets();
    const out = await toggle('dev', D, true);
    expect(out).toMatchObject({ state: 'on', changesetId: null });
    expect(await changesets()).toBe(n);
  });

  it('a run that changes nothing is still recorded (the pin: a set equal to the current value is accepted)', async () => {
    const quick = await post('/api/t/aa/solver-runs/quick', { scenarioId: D, spec: { problem: 'device_lifecycle', params: { data: { source: 'sample' }, horizon: 3 } } });
    const run = (await quick.json()) as { id: string; result: { changes: unknown[] } };
    const first = await toggle('dev', D, true);
    expect(first).toMatchObject({ state: 'on', runId: run.id });
    // the same settings again: the plan already holds every figure, so the run changes nothing
    const again = (await (await post('/api/t/aa/solver-runs/quick', { scenarioId: D, spec: { problem: 'device_lifecycle', params: { data: { source: 'sample' }, horizon: 3 } } })).json()) as typeof run;
    expect(again.result.changes).toEqual([]);
    const pinned = await toggle('dev', D, true);
    expect(pinned).toMatchObject({ state: 'on', runId: again.id });
    expect(parseStudyNote(await noteOf(pinned.changesetId!))?.runId).toBe(again.id);
    expect(await stateOf(D, 'dev')).toBe('on');
  });

  it('a changed register makes the card out of date, and Refresh re-runs on the tenant\'s data with the last settings', async () => {
    const year = new Date().getUTCFullYear();
    await saveAssets([cohort('laptop', year - 4, 9000, 1400), cohort('laptop', year, 1000, 1400)]);
    expect(await stateOf(D, 'dev')).toBe('out_of_date');
    expect((await tile(D, 'dev')).source).toBe('tenant');
    const out = await toggle('dev', D, true);
    expect(await paramsOf(out.runId!)).toMatchObject({ data: { source: 'tenant' }, horizon: 3 });
    expect(await stateOf(D, 'dev')).toBe('on');
    // a column the solver does not read: the figure is the same, and Refresh still clears "out of date"
    const rows = await inAa((tx) => loadInventoryMembers(tx, 'asset'));
    expect(assetRowsOf(rows)).toHaveLength(2);
    await saveAssets(rows.map((m) => ({ ...m, attrs: { ...m.attrs, nbv: 1 as JsonValue } })));
    expect(await stateOf(D, 'dev')).toBe('out_of_date');
    const same = await toggle('dev', D, true);
    expect(same.changesetId).not.toBeNull();
    expect(await stateOf(D, 'dev')).toBe('on');
  });

  it('a second card turns on without a conflict, and OFF restores the exact values from before the study', async () => {
    // the network card holds a result solved before the devices card writes again: it re-runs instead of a 409
    const stale = (await (await post('/api/t/aa/solver-runs/quick', { scenarioId: D, spec: { problem: 'network_design', params: { data: { source: 'sample' } } } })).json()) as { id: string };
    await toggle('dev', D, false);
    expect((await toggle('dev', D, true)).state).toBe('on');
    const tel = await toggle('tel', D, true);
    expect(tel.state).toBe('on');
    expect(tel.runId).not.toBe(stale.id);
    expect(await stateOf(D, 'dev')).toBe('on');
    expect(await stateOf(D, 'tel')).toBe('on');
    const off = await toggle('dev', D, false);
    expect(off).toMatchObject({ state: 'off', scenarioId: D });
    expect(await noteOf(off.changesetId!)).toMatch(/^study-off:dev:/);
    expect(await valueOf(D, 'lev.L14.pct')).toBe(before.pct);
    expect(await valueOf(D, 'lev.L14.ot_pct')).toBe(before.ot);
    const t = await tile(D, 'dev');
    expect(t.inPlan).toBe(false);
    expect(t.participation!.state).toBe('off');
    expect(await stateOf(D, 'tel')).toBe('on');
    const n = await changesets();
    expect(await toggle('dev', D, false)).toMatchObject({ state: 'off', changesetId: null });
    expect(await changesets()).toBe(n);
  });

  it('after a hand edit the card reads moved; OFF leaves that input alone', async () => {
    expect((await toggle('dev', D, true)).state).toBe('on');
    await handEdit(D, 'lev.L14.pct', 0.111);
    expect(await stateOf(D, 'dev')).toBe('moved');
    expect((await toggle('dev', D, false)).state).toBe('off');
    expect(await valueOf(D, 'lev.L14.pct')).toBe(0.111);
    expect(await valueOf(D, 'lev.L14.ot_pct')).toBe(before.ot);
  });
});

describe('leaseback cash, licences and footprint', () => {
  it('Refresh replaces the study\'s cash instead of adding it again, and OFF restores the input', async () => {
    const start = (await valueOf(D, 'corp.slb', 'fy27'))!;
    const year = new Date().getUTCFullYear();
    const estate = (count: number) => [cohort('server_x86', year - 2, count, 9000, count * 9000 * 0.6), cohort('server_x86', year, 10, 9000)];
    await saveAssets(estate(1000));
    const first = await toggle('slb', D, true);
    const cash1 = (await valueOf(D, 'corp.slb', 'fy27'))! - start;
    expect(first.state).toBe('on');
    expect(cash1).toBeGreaterThan(0);
    await saveAssets(estate(2000));
    expect(await stateOf(D, 'slb')).toBe('out_of_date');
    const second = await toggle('slb', D, true);
    const detail = ((await inAa((tx) => getSolverRun(tx, second.runId!)))!.result as { detail: { plans: { leaseback: { cashNow: number } } } }).detail;
    expect((await valueOf(D, 'corp.slb', 'fy27'))! - start).toBeCloseTo(detail.plans.leaseback.cashNow, 9);
    expect(await stateOf(D, 'slb')).toBe('on');
    await toggle('slb', D, false);
    expect(await valueOf(D, 'corp.slb', 'fy27')).toBe(start);
    expect(await stateOf(D, 'slb')).toBe('off');
  });

  it.each(['lic', 'loc'] as const)('%s turns on and off', async (study) => {
    expect((await toggle(study, D, true)).state).toBe('on');
    expect(await stateOf(D, study)).toBe('on');
    expect((await toggle(study, D, false)).state).toBe('off');
    expect(await stateOf(D, study)).toBe('off');
  });
});

describe('a run over the quick limit', () => {
  it('answers 202 with the queued run, does not queue twice, and applies once the worker has finished it', async () => {
    const queued = await toggle('tel', C, true, 202, slow);
    expect(queued).toMatchObject({ state: 'running', changesetId: null, scenarioId: C });
    expect((await tile(C, 'tel')).participation).toMatchObject({ state: 'running', runId: queued.runId });
    expect((await toggle('tel', C, true, 202, slow)).runId).toBe(queued.runId);
    // the worker's part: the same result an in-session run of this study found
    const done = (await tile(D, 'tel')).participation!.appliedRunId!;
    const result = (await inAa((tx) => getSolverRun(tx, done)))!.result;
    await inAa((tx) => updateSolverRun(tx, queued.runId!, { status: 'done', progress: 1, result }));
    const out = await toggle('tel', C, true, 200, slow);
    expect(out).toMatchObject({ state: 'on', runId: queued.runId, scenarioId: D });
  });
});

describe('who may toggle and who sees the writes', () => {
  it('another tenant\'s user gets 404, and its repository reads see none of the study changesets', async () => {
    expect((await post('/api/t/aa/studies/dev/participation', { scenarioId: C, on: true, clientRequestId: 'bob' }, BOB)).status).toBe(404);
    expect((await inAa((tx) => listStudyChangeRows(tx, D, 'dev'))).length).toBeGreaterThan(0);
    expect(await withTenant(env.app.db, ZZ_ID, BOB, (tx) => listStudyChangeRows(tx, D, 'dev'))).toEqual([]);
  });
});
