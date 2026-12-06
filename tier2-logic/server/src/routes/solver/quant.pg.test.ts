import { ServerMessage, SolverRun, UserId, assertContract } from '@glidepath/api-contract';
import type { ScenarioId, TenantId } from '@glidepath/api-contract';
import { getSolverRun, withTenant } from '@glidepath/data-access';
import type { SolverRunRecord } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { bindWithTenant } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { RELAY_TRACE_MAX, createJobRelay, createSolverSubmitter, dbJobSource, storedKey } from '../../jobs';
import type { JobTarget } from '../../jobs';
import { dbScenarioLoader } from '../../session';
// Test wiring only (as solver.pg.test.ts): the worker's runtime and its own solver handler run the job this server enqueued.
import { defaultSolverDeps } from '../../../../worker/src/jobs/solver/deps';
import { registerQuantHandlers } from '../../../../worker/src/jobs/solver/register';
import type { SolverJobPayload } from '../../../../worker/src/jobs/solver/types';
import { HandlerRegistry, runJob, silentLogger, systemClock } from '../../../../worker/src/runtime';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, ZZ_SCENARIO, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/**
 * QNT-04 on the AA test database (app role, RLS applies): `cvar_frontier` and `sobol` submitted through
 * `POST /solver-runs` (wire-form cells kept in the stored spec), run by the worker's runtime and handler on
 * `solver.cvar_frontier` / `solver.sobol`, their trace relayed on the WS `job` messages while they run, the result read
 * back in the contract's shape, the result cache keyed by params hash and tenant, cancel, and tenant isolation.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;
let withTenantFn: ReturnType<typeof bindWithTenant>;
const registry = new HandlerRegistry();
const sent: { queue: string; payload: SolverJobPayload }[] = [];

const ana = asUser(ANA);
const bob = asUser(BOB);
const C = presetId('C');
const json = (headers: Record<string, string>) => ({ ...headers, 'content-type': 'application/json' });
const post = (path: string, body: unknown, who = ana) => app.request(path, { method: 'POST', headers: json(who.headers), body: JSON.stringify(body) });
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });
const del = (path: string, who = ana) => app.request(path, { method: 'DELETE', headers: who.headers });
const row = (id: string, tenant = AA_ID, user = ANA) => withTenant(env.app.db, tenant, user, (tx) => getSolverRun(tx, id)) as Promise<SolverRunRecord>;

const SOBOL_SMALL = { problem: 'sobol', params: { output: 'res.net[]', top: 3, samples: 64, bootstrap: 50 } } as const;
const CVAR_SMALL = { problem: 'cvar_frontier', params: { output: 'res.net[]', points: 2, scenarios: 40, levers: ['L01', 'L03'] } } as const;

/** Starts a run through the route and returns it with the job the server sent. */
async function start(spec: unknown): Promise<{ run: SolverRun; job: { queue: string; payload: SolverJobPayload } }> {
  const before = sent.length;
  const run = await assertContract('solverRunStart', await post('/api/t/aa/solver-runs', { scenarioId: C, spec }));
  expect(sent).toHaveLength(before + 1);
  return { run, job: sent[before]! };
}

/** Runs a sent job through the worker runtime (status, progress, trace, cancel, the stored result), as the worker does. */
async function work(job: { queue: string; payload: SolverJobPayload }): Promise<SolverRunRecord> {
  const reg = registry.get(job.queue);
  expect(reg, job.queue).toBeDefined();
  await runJob(
    { db: env.app.db, clock: systemClock, logger: silentLogger, cancelPollMs: 25, shutdown: new AbortController().signal },
    reg!,
    { id: `job-${job.payload.runId}`, data: job.payload, signal: new AbortController().signal },
  );
  return row(job.payload.runId);
}

const traceOf = (r: SolverRunRecord): { seq: number; events: unknown[] } | undefined =>
  (r.result as { trace?: { seq: number; events: unknown[] } } | null)?.trace;

beforeAll(async () => {
  env = await startAaDatabase();
  const { logger } = captureLogger();
  withTenantFn = bindWithTenant(env.app.db);
  const specBundle = specBundleFromDir();
  const submit = createSolverSubmitter({
    withTenant: withTenantFn,
    enqueue: async (queue, payload) => {
      sent.push({ queue, payload: payload as SolverJobPayload });
      return `job-${sent.length}`;
    },
    // The seed has no calc_run: a fixed hash turns the result cache on (the same for both tenants on purpose).
    inputHashOf: async () => 'input-hash-q',
  });
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c: { req: { header(n: string): string | undefined } }) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: env.membership,
    specBundle,
    solver: { loader: dbScenarioLoader({ withTenant: withTenantFn, specBundle }), submit, specBundle, inputHashOf: async () => 'input-hash-q' },
  });
  registerQuantHandlers(registry, () => defaultSolverDeps());
}, 180_000);

afterAll(() => env?.close());

let sobolRun: SolverRun;

describe('QNT-04 quant problems run as worker jobs through /solver-runs', () => {
  it('sobol: queued on solver.sobol with the spec as sent, run by the worker, the result read back in the contract shape', async () => {
    const { run, job } = await start(SOBOL_SMALL);
    expect(run).toMatchObject({ status: 'queued', scenarioId: C, quick: false, cached: false, result: null });
    expect(run.spec).toEqual(SOBOL_SMALL);
    expect(job).toEqual({ queue: 'solver.sobol', payload: { tenantId: AA_ID, userId: ANA, runId: run.id, save: false } });
    expect((await row(run.id)).kind).toBe('sensitivity');

    const t0 = performance.now();
    const done = await work(job);
    const ms = performance.now() - t0;
    expect(done.status).toBe('done');
    expect(traceOf(done)!.seq).toBeGreaterThan(0); // the stored result keeps the last trace snapshot

    sobolRun = await assertContract('solverRunGet', await get(`/api/t/aa/solver-runs/${run.id}`));
    expect(sobolRun).toMatchObject({ status: 'done', progress: 1, cached: false, error: null });
    const result = sobolRun.result!;
    expect(result).toMatchObject({ problem: 'sobol', status: 'feasible', changes: [], diagnostics: { seed: expect.any(Number) } });
    const detail = result.detail as Extract<NonNullable<SolverRun['result']>['detail'], { problem: 'sobol' }>;
    expect(detail).toMatchObject({ problem: 'sobol', output: 'res.net[]', samples: 64, bootstrap: 50 });
    expect(detail.rows).toHaveLength(3);
    expect(detail.rows.map((r) => r.total)).toEqual([...detail.rows.map((r) => r.total)].sort((a, b) => b - a));
    for (const r of detail.rows) {
      expect(r.input).toMatch(/^[^[\]]+\[[^\]]*\]$/);
      expect(r.label.length).toBeGreaterThan(0);
      expect(r.firstCi.lo).toBeLessThanOrEqual(r.firstCi.hi);
    }
    expect(result.metrics['res.net[]']).toEqual(expect.any(Number));
    expect(ms).toBeLessThan(30_000);
  }, 60_000);

  it('cvar_frontier: queued on solver.cvar_frontier; a wire-form output runs (converted for the engine); points carry the contract fields', async () => {
    const { run, job } = await start(CVAR_SMALL);
    expect(run.spec).toEqual(CVAR_SMALL);
    expect(job.queue).toBe('solver.cvar_frontier');
    expect((await row(run.id)).kind).toBe('optimize');
    const done = await work(job);
    expect(done.status).toBe('done');
    expect(traceOf(done)!.seq).toBeGreaterThan(0);

    const answered = await assertContract('solverRunGet', await get(`/api/t/aa/solver-runs/${run.id}`));
    const detail = answered.result!.detail as Extract<NonNullable<SolverRun['result']>['detail'], { problem: 'cvar_frontier' }>;
    expect(detail).toMatchObject({ problem: 'cvar_frontier', scenarios: 40, alpha: 0.95 });
    expect(detail.points).toHaveLength(2);
    for (const p of detail.points) {
      expect(p.scenarioId).toBeNull();
      expect(Object.keys(p.mix).sort()).toEqual(['L01', 'L03']);
      expect(p).not.toHaveProperty('changes');
      expect(typeof p.efficient).toBe('boolean');
    }
    expect(detail.current).not.toBeNull();
    expect(answered.result!.changes).toEqual([]);
  }, 60_000);

  it('the trace reaches the scenario\'s sessions on job messages while the run is live, bounded and in order, the last event with the done message', async () => {
    const got: ServerMessage[] = [];
    const target: JobTarget = {
      tenant: { tenantId: AA_ID as TenantId },
      userId: ANA as UserId,
      scenarioId: C as ScenarioId,
      isClosed: false,
      deliver: (m) => void got.push(m),
    };
    const relay = createJobRelay({ targets: () => [target], source: dbJobSource(withTenantFn), intervalMs: 40 });
    await relay.tick(); // the session's baseline: earlier finished runs are not replayed
    relay.start();
    const { run, job } = await start({ problem: 'sobol', params: { top: 20, samples: 6000, bootstrap: 20 } });
    await work(job);
    await relay.stop();
    await relay.tick();

    const mine = got.filter((m): m is Extract<ServerMessage, { type: 'job' }> => m.type === 'job' && m.id === run.id);
    for (const m of mine) ServerMessage.parse(m);
    const live = mine.filter((m) => m.status === 'running' && (m.trace?.length ?? 0) > 0);
    expect(live.length).toBeGreaterThan(0);
    const iters = mine.flatMap((m) => (m.trace ?? []).map((e) => e.iter));
    for (let i = 1; i < iters.length; i++) expect(iters[i]!).toBeGreaterThanOrEqual(iters[i - 1]!);
    expect(new Set(mine.flatMap((m) => (m.trace ?? []).map((e) => `${e.iter}|${e.note}`))).size).toBe(iters.length); // no event twice
    for (const m of mine) expect(m.trace?.length ?? 0).toBeLessThanOrEqual(RELAY_TRACE_MAX);
    const last = mine.at(-1)!;
    expect(last.status).toBe('done');
    expect(last.trace?.at(-1)?.note).toBe('indices of 20 inputs from 6000 samples');
    expect(live[0]!.trace![0]!.samples).toBeGreaterThan(0);
  }, 120_000);

  it('resubmitting the same problem and params on unchanged inputs is answered from the cache: nothing enqueued, no trace copied', async () => {
    const before = sent.length;
    const again = await assertContract('solverRunStart', await post('/api/t/aa/solver-runs', { scenarioId: C, spec: SOBOL_SMALL }));
    expect(sent).toHaveLength(before);
    expect(again).toMatchObject({ status: 'done', cached: true, progress: 1 });
    expect(again.id).not.toBe(sobolRun.id);
    expect(again.result).toEqual(sobolRun.result);
    expect(traceOf(await row(again.id))).toBeUndefined();
    // Other params miss.
    await start({ ...SOBOL_SMALL, params: { ...SOBOL_SMALL.params, seed: 2 } });
    // The frontier too.
    const frontier = await assertContract('solverRunStart', await post('/api/t/aa/solver-runs', { scenarioId: C, spec: CVAR_SMALL }));
    expect(frontier).toMatchObject({ status: 'done', cached: true });
    expect(sent).toHaveLength(before + 1);
  });

  it('lookup finds the finished quant run for the present inputs (the key binds the request\'s tenant)', async () => {
    const res = await get(`/api/t/aa/solver-runs/lookup?scenarioId=${C}&problem=sobol&params=${encodeURIComponent(JSON.stringify(SOBOL_SMALL.params))}`);
    expect(res.status).toBe(200);
    const answer = await assertContract('solverRunLookup', res);
    expect(answer.current).toBe(true);
    expect(answer.trials).toBeNull();
    expect(answer.run?.result).toEqual(sobolRun.result);
    const frontier = await assertContract(
      'solverRunLookup',
      await get(`/api/t/aa/solver-runs/lookup?scenarioId=${C}&problem=cvar_frontier&params=${encodeURIComponent(JSON.stringify(CVAR_SMALL.params))}`),
    );
    expect(frontier).toMatchObject({ current: true });
    expect(frontier.run?.result?.problem).toBe('cvar_frontier');
  });

  it('the cache key binds the tenant: another tenant with the same params and input hash is not answered from aa\'s run, and cannot read it', async () => {
    const before = sent.length;
    const theirs = await assertContract('solverRunStart', await post('/api/t/zz/solver-runs', { scenarioId: ZZ_SCENARIO, spec: SOBOL_SMALL }, bob));
    expect(theirs).toMatchObject({ status: 'queued', cached: false });
    expect(sent).toHaveLength(before + 1);
    expect(sent[before]!.payload.tenantId).not.toBe(AA_ID);
    const mineKey = storedKey((await row(sobolRun.id)).spec)!;
    const zz = await withTenant(env.app.db, sent[before]!.payload.tenantId, BOB, (tx) => getSolverRun(tx, theirs.id));
    const theirKey = storedKey(zz!.spec)!;
    expect(theirKey.inputHash).toBe(mineKey.inputHash);
    expect(theirKey.paramsHash).not.toBe(mineKey.paramsHash);
    // aa's run is not there for zz's user, under either tenant.
    expect((await get(`/api/t/zz/solver-runs/${sobolRun.id}`, bob)).status).toBe(404);
    expect((await get(`/api/t/aa/solver-runs/${sobolRun.id}`, bob)).status).toBe(404);
    expect((await del(`/api/t/zz/solver-runs/${sobolRun.id}`, bob)).status).toBe(404);
  });

  it('DELETE cancels a running quant job: it stops at its next batch and keeps the indices of the rows so far', async () => {
    const { run, job } = await start({ problem: 'sobol', params: { top: 30, samples: 8000, bootstrap: 20 } });
    const working = work(job);
    let seen: SolverRunRecord | undefined;
    for (let i = 0; i < 400; i++) {
      seen = await row(run.id);
      if (seen.status === 'running' && seen.progress > 0.1) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(seen?.status).toBe('running');
    const cancel = await assertContract('solverRunCancel', await del(`/api/t/aa/solver-runs/${run.id}`));
    expect(cancel).toMatchObject({ id: run.id, cancelRequested: true });
    const ended = await working;
    expect(ended.status).toBe('cancelled');
    const answered = await assertContract('solverRunGet', await get(`/api/t/aa/solver-runs/${run.id}`));
    expect(answered.status).toBe('cancelled');
    expect(answered.result?.status).toBe('cancelled');
    const detail = answered.result!.detail as Extract<NonNullable<SolverRun['result']>['detail'], { problem: 'sobol' }>;
    expect(detail.samples).toBeGreaterThan(0);
    expect(detail.samples).toBeLessThan(8000);
    expect(detail.rows).toHaveLength(30);
  }, 120_000);
});

describe('cvar_frontier points can be saved as scenarios (the builder accepts every mix)', () => {
  it('every point of a full frontier on the seed tenant passes the builder: no error on its lever mix from C', async () => {
    // Every lever (the reference decision bounds of the worker's model), as the Quant lab runs it.
    const { job } = await start({ problem: 'cvar_frontier', params: { points: 4, scenarios: 60, seed: 11 } });
    const done = await work(job);
    expect(done.status).toBe('done');
    const answered = await assertContract('solverRunGet', await get(`/api/t/aa/solver-runs/${job.payload.runId}`));
    const detail = answered.result!.detail as Extract<NonNullable<SolverRun['result']>['detail'], { problem: 'cvar_frontier' }>;
    expect(detail.points.length).toBeGreaterThanOrEqual(2);
    // The max-E end pushes levers to their caps: the reference bounds alone allow L01 up to k = 1.4 (cut 0.35 > max 0.3).
    expect(Math.max(...detail.points.map((p) => (p.mix as Record<string, number>).L01 ?? 0))).toBeGreaterThan(1);
    for (const p of detail.points) {
      // What the Quant lab's "Save as scenario" sends (FrontierPanel), previewed instead of saved.
      const recipe = { baseScenarioId: C, name: 'frontier point', leverIntensities: p.mix, inputOverrides: [], phasingShiftMonths: 0 };
      const preview = await assertContract('builderPreview', await post('/api/t/aa/builder/preview', { recipe }));
      expect(preview.violations.filter((v) => v.severity === 'error'), JSON.stringify(p.mix)).toEqual([]);
    }
  }, 180_000);
});

describe('RMO-11 worst-case plan through /solver-runs', () => {
  const BAD_YEAR = { problem: 'robust_plan', params: { scenarios: 40, levers: ['L01', 'L03'], bar: 20 } } as const;
  const WORST = { problem: 'robust_plan', params: { mode: 'worst_case', set: { atOnce: 1 }, levers: ['L01', 'L03'] } } as const;
  type Plan = Extract<NonNullable<SolverRun['result']>['detail'], { problem: 'robust_plan' }>;
  const detailOf = async (id: string): Promise<Plan> => {
    const run = await assertContract('solverRunGet', await get(`/api/t/aa/solver-runs/${id}`));
    return run.result!.detail as Plan;
  };

  it('quant/robust-set lists the families the tenant\'s model has, with Γ and the reach as text', async () => {
    const set = await assertContract('quantRobustSet', await get(`/api/t/aa/quant/robust-set?scenarioId=${C}`));
    expect(set.atOnce).toBe(2);
    expect(set.families.map((f) => f.id)).toEqual(['rates', 'adoption', 'delays', 'growth', 'one_time']);
    expect(set.families.map((f) => f.reach)).toEqual([0.15, 0.2, 3, 0.02, 0.25]);
    expect(set.families.map((f) => f.text)).toEqual(['±15%', '±20%', '+3 mo', '+2 pts', '+25%']);
    expect((await get(`/api/t/aa/quant/robust-set?scenarioId=${ZZ_SCENARIO}`)).status).toBe(404);
  });

  it('a worst-case run reports against today, without a bad-year plan the contrast is empty; with one it is on the same set', async () => {
    const first = await start(WORST);
    await work(first.job);
    const alone = await detailOf(first.run.id);
    expect(alone.mode).toBe('worst_case');
    expect(alone.worstCase!.badYear).toBeNull();
    expect(alone.worstCase!.plan.worst).toBeGreaterThanOrEqual(alone.worstCase!.current.worst - 0.02 * Math.max(1, Math.abs(alone.worstCase!.current.worst)));

    const bad = await start(BAD_YEAR);
    await work(bad.job);
    const second = await start(WORST);
    expect(second.run.id).not.toBe(first.run.id); // the bad-year plan is part of the key: not answered from the earlier run
    expect((second.run.spec as { params: { compare?: { runId: string } } }).params.compare).toEqual({ runId: bad.run.id });
    await work(second.job);
    const both = await detailOf(second.run.id);
    expect(both.worstCase!.badYear).toMatchObject({ runId: bad.run.id });
    expect(both.worstCase!.badYear!.worst).toBeLessThanOrEqual(both.worstCase!.plan.worst + 1e-6);
  }, 120_000);

  it('the lookup keeps the modes apart: a bad-year lookup never shows a worst-case run, and the other way round', async () => {
    const look = async (params: object) =>
      assertContract('solverRunLookup', await get(`/api/t/aa/solver-runs/lookup?scenarioId=${C}&problem=robust_plan&params=${encodeURIComponent(JSON.stringify(params))}`));
    const bad = await look({});
    expect(bad.run).not.toBeNull();
    expect(bad.run!.spec.params).not.toHaveProperty('mode');
    const worst = await look({ mode: 'worst_case' });
    expect(worst.run).not.toBeNull();
    expect(worst.run!.spec.params).toMatchObject({ mode: 'worst_case' });
  });

  it('another tenant\'s bad-year plan is never the contrast: tenant zz\'s worst-case run has none', async () => {
    const run = await assertContract('solverRunStart', await post('/api/t/zz/solver-runs', { scenarioId: ZZ_SCENARIO, spec: WORST }, bob));
    expect((run.spec as { params: object }).params).not.toHaveProperty('compare');
  });
});
