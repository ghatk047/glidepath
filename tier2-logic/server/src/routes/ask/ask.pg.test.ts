import { AskApplyResponse, AskJob, AskListResponse, AskStatus, UserId, askRoutes } from '@glidepath/api-contract';
import { createAskJob, getAskJob, listAskJobs, sql, updateAskJob, withTenant } from '@glidepath/data-access';
import type { AskJobRecord } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { QueueUnavailableError } from '../../compose/queue';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, MINE, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import { createAskStarter } from './start';

/**
 * ASK-01 routes on the seeded AA tenant (pg-local, app role, RLS on). The worker is not started: a test plays its part by
 * writing the stored result a finished `ai.ask` leaves (the worker's own pg test covers that side). ANA owns the tenant and
 * a draft (`MINE`) of preset C; EDI is a second editor, VIC a viewer; BOB belongs to zz only.
 */
const EDI = '00000000-0000-4000-8000-0000000000e7';
const VIC = '00000000-0000-4000-8000-0000000000e8';

let env: AaDatabase;
let app: Hono<AppEnv>;
const enqueued: { queue: string; payload: Record<string, unknown> }[] = [];
let enqueueFails = false;
const submit = vi.fn((req: { scenarioId: string; kind: string }) => Promise.resolve({ run: { id: `run-for-${req.scenarioId}` }, cached: false, jobId: null }));
let logLines: string[] = [];
/** The process environment the routes read; `setEnv` swaps its content in place (the app holds this object). */
const envVars: Record<string, string | undefined> = { AI_ASK_FIXTURES: '1' };
const setEnv = (next: Record<string, string | undefined>): void => {
  for (const k of Object.keys(envVars)) delete envVars[k];
  Object.assign(envVars, next);
};

const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const P = (route: keyof typeof askRoutes, tenant = 'aa', id = ':id') => askRoutes[route].path.replace(':tenant', tenant).replace(':id', id);
const get = (path: string, who = ANA) => app.request(path, { headers: asUser(who).headers });
const post = (path: string, body: unknown, who = ANA) => app.request(path, { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });
const inAa = <T>(fn: Parameters<typeof withTenant<T>>[3], who: string = ANA) => withTenant(env.app.db, AA_ID, who, fn);

beforeAll(async () => {
  env = await startAaDatabase();
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'edi@example.test', 'Edi'), ($2, 'vic@example.test', 'Vic')`, [EDI, VIC]);
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'viewer')`, [AA_ID, EDI, VIC]);
    await c.query('commit');
  });
  const { logger, lines } = captureLogger();
  logLines = lines;
  const withT = (tenantId: string, userId: string, fn: never) => withTenant(env.app.db, tenantId, userId, fn);
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: env.membership,
    specBundle: specBundleFromDir(),
    ask: {
      env: envVars,
      start: (input) =>
        createAskStarter({
          withTenant: withT as never,
          enqueue: (queue, payload) => {
            if (enqueueFails) return Promise.reject(new QueueUnavailableError('The job queue is down.'));
            enqueued.push({ queue, payload });
            return Promise.resolve('job-1');
          },
        })(input),
      submit: submit as never,
    },
  });
}, 180_000);

afterAll(() => env?.close());

const C = () => presetId('C');

/** A finished ask as the worker leaves it. */
async function readyJob(over: { scenario?: string; version?: number; who?: string; calls?: unknown[]; solver?: unknown; explain?: string[]; intent?: AskJobRecord['intent']; question?: string } = {}): Promise<AskJobRecord> {
  const calls = over.calls ?? [{ tool: 'set_input', args: {}, status: 'ok', change: { var: 'lev.start', member: 'L03', label: 'Start month in 2027 (1 = Jan)', memberLabel: 'Relocate', unit: 'month', from: 3, to: 4 } }];
  return inAa(async (tx) => {
    const j = await createAskJob(tx, { scenario_id: over.scenario ?? C(), scenario_version: over.version ?? 0, question: over.question ?? 'What if we start the relocation in Q2?' });
    return (await updateAskJob(tx, j.id, {
      status: 'ready',
      intent: over.intent ?? 'what_if',
      result: {
        stage: 'done',
        intent: over.intent ?? 'what_if',
        calls: calls as never,
        preview: { changes: [], results: [], violations: [] },
        answer: [{ kind: 'text', text: 'stale' }],
        explainCells: over.explain ?? [],
        ...(over.solver === undefined ? {} : { solver: over.solver as never }),
      } as never,
      usage: { source: 'fixture', tokens: 0, durationMs: 5 },
    }))!;
  }, over.who ?? ANA);
}

const changesets = async (): Promise<number> => Number((await inAa((tx) => tx.execute<{ n: string }>(sql`select count(*)::text n from changeset`))).rows[0]!.n);
const versionOf = async (id: string): Promise<number> => (await inAa((tx) => tx.execute<{ v: number }>(sql`select version v from scenario where id = ${id}::uuid`))).rows[0]!.v;

describe('GET ask/status', () => {
  it('recorded replies are available with a fixture estimate; no sign-in is off with the hint; a marker counts as set up', async () => {
    setEnv({ AI_ASK_FIXTURES: '1' });
    let s = AskStatus.parse(await (await get(P('askStatus'))).json());
    expect(s).toMatchObject({ available: true, fixture: true, estimate: { basis: 'fixture' } });
    setEnv({});
    s = AskStatus.parse(await (await get(P('askStatus'))).json());
    expect(s).toMatchObject({ available: false, fixture: false, provider: 'claude-cli', hint: 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.', estimate: { basis: 'default', seconds: { low: 10, high: 40 } } });
    setEnv({ ASK_CLAUDE_TOKEN_SET: '1' });
    expect(AskStatus.parse(await (await get(P('askStatus'))).json())).toMatchObject({ available: true, provider: 'claude-cli', hint: null });
    setEnv({ AI_ASK_FIXTURES: '1' });
  });
  it('the estimate follows the person\'s own finished asks once there are three', async () => {
    setEnv({ CLAUDE_CODE_OAUTH_TOKEN: 'x' });
    for (const ms of [20_000, 24_000, 28_000]) {
      await inAa(async (tx) => {
        const j = await createAskJob(tx, { scenario_id: C(), scenario_version: 0, question: 'timing' });
        await updateAskJob(tx, j.id, { status: 'ready', usage: { source: 'provider', tokens: 12_000, durationMs: ms } });
      }, EDI);
    }
    const s = AskStatus.parse(await (await get(P('askStatus'), EDI)).json());
    expect(s.estimate.basis).toBe('actuals');
    expect(s.estimate.tokens).toEqual({ low: 12_000, high: 12_000 });
    // ANA's own estimate does not use EDI's asks
    expect(AskStatus.parse(await (await get(P('askStatus'))).json()).estimate.basis).toBe('default');
    setEnv({ AI_ASK_FIXTURES: '1' });
  });
});

describe('POST ask', () => {
  it('commits a queued ask, then queues ai.ask for it', async () => {
    enqueued.length = 0;
    const res = await post(P('askCreate'), { scenarioId: C(), question: '  What if we move 150 contractors to India in Q2?  ' });
    expect(res.status, await res.clone().text()).toBe(201);
    const job = AskJob.parse(await res.json());
    expect(job).toMatchObject({ status: 'queued', stage: null, scenarioId: C(), scenarioVersion: 0, question: 'What if we move 150 contractors to India in Q2?', answer: [], calls: [] });
    expect(enqueued).toEqual([{ queue: 'ai.ask', payload: { tenantId: AA_ID, userId: ANA, askId: job.id } }]);
    expect((await inAa((tx) => getAskJob(tx, job.id)))?.status).toBe('queued');
  });
  it('is refused with 409 and the hint when Ask is not set up, and writes nothing', async () => {
    setEnv({});
    enqueued.length = 0;
    const before = (await inAa((tx) => listAskJobs(tx, { limit: 50 }))).length;
    const res = await post(P('askCreate'), { scenarioId: C(), question: 'Why?' });
    expect(res.status, `${await res.clone().text()}`).toBe(409);
    expect(await res.json()).toMatchObject({ type: '/problems/ai-unavailable', title: 'Ask is not set up', detail: 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.' });
    expect(enqueued).toEqual([]);
    expect((await inAa((tx) => listAskJobs(tx, { limit: 50 }))).length).toBe(before);
    setEnv({ AI_ASK_FIXTURES: '1' });
  });
  it('an unknown scenario is 404, an empty or over-long question is 422, a viewer is 403', async () => {
    expect((await post(P('askCreate'), { scenarioId: '00000000-0000-4000-8000-00000000dead', question: 'Why?' })).status).toBe(404);
    expect((await post(P('askCreate'), { scenarioId: presetId('C'), question: '   ' })).status).toBe(422);
    expect((await post(P('askCreate'), { scenarioId: presetId('C'), question: 'x'.repeat(501) })).status).toBe(422);
    expect((await post(P('askCreate'), { scenarioId: presetId('C'), question: 'Why?' }, VIC)).status).toBe(403);
  });
  it('a queue that is down ends the ask failed and answers 503', async () => {
    enqueueFails = true;
    const res = await post(P('askCreate'), { scenarioId: C(), question: 'Queue down?' });
    enqueueFails = false;
    expect(res.status).toBe(503);
    const failed = (await inAa((tx) => listAskJobs(tx, { limit: 50 }))).find((j) => j.question === 'Queue down?')!;
    expect(failed.status).toBe('failed');
    expect(failed.error).toMatchObject({ title: 'Ask could not be queued' });
  });
});

describe('GET ask', () => {
  it('lists only the caller\'s asks, newest first, and filters by scenario', async () => {
    const mine = await readyJob({ scenario: MINE, version: 4, question: 'on my draft' });
    const theirs = await readyJob({ who: EDI, question: 'edi question' });
    const list = AskListResponse.parse(await (await get(`${P('askList')}?scenarioId=${MINE}&limit=3`)).json());
    expect(list.asks.map((a) => a.id)).toEqual([mine.id]);
    const all = AskListResponse.parse(await (await get(P('askList'))).json());
    expect(all.asks.length).toBeLessThanOrEqual(5);
    expect(all.asks.map((a) => a.id)).not.toContain(theirs.id);
    expect((await get(`${P('askList')}?limit=11`)).status).toBe(422);
  });
  it('an ask is private to its author, and to its tenant', async () => {
    const j = await readyJob({ question: 'ana only' });
    expect((await get(P('askGet', 'aa', j.id))).status).toBe(200);
    expect((await get(P('askGet', 'aa', j.id), EDI)).status).toBe(404);
    expect((await post(P('askApply', 'aa', j.id), { clientRequestId: 'x-1' }, EDI)).status).toBe(404);
    expect((await post(P('askDiscard', 'aa', j.id), {}, EDI)).status).toBe(404);
    expect((await get(P('askGet', 'zz', j.id), BOB)).status).toBe(404); // another tenant: the id does not exist there
    expect((await get(P('askGet', 'aa', j.id), BOB)).status).toBeGreaterThanOrEqual(403); // not a member of aa
    expect((await inAa((tx) => getAskJob(tx, j.id)))?.status).toBe('ready');
  });
  it('an explain ask carries the engine\'s trace of the cell, read now', async () => {
    const j = await readyJob({ intent: 'explain', explain: ['res.gap'], calls: [{ tool: 'explain', args: {}, status: 'ok', cell: 'res.gap' }] });
    const a = AskJob.parse(await (await get(P('askGet', 'aa', j.id))).json());
    expect(a.trace).toHaveLength(1);
    expect(a.trace[0]).toMatchObject({ cell: 'res.gap[]', label: expect.stringMatching(/gap/i) });
    expect(Number.isFinite(a.trace[0]!.value)).toBe(true);
    expect(a.trace[0]!.drivers.length).toBeGreaterThan(0);
  });
});

describe('POST ask/:id/apply', () => {
  it('writes one changeset into the caller\'s own draft, never into the preset, and recomposes the answer from the engine', async () => {
    const j = await readyJob();
    const before = await changesets();
    const res = await post(P('askApply', 'aa', j.id), { clientRequestId: 'ask-apply-1' });
    expect(res.status, `${await res.clone().text()} ${logLines.slice(-3).join('\n')}`).toBe(200);
    const out = AskApplyResponse.parse(await res.json());
    expect(await changesets()).toBe(before + 1);
    expect(out.scenarioId).not.toBe(C());
    expect(await versionOf(C())).toBe(0); // the locked preset is untouched
    expect(out.changesetId).not.toBeNull();
    expect(out.job).toMatchObject({ status: 'applied', changesetId: out.changesetId, appliedScenarioId: out.scenarioId });
    const row = (await inAa((tx) => tx.execute<{ origin: string; created_by: string; status: string }>(sql`select origin, created_by::text, status from changeset where id = ${out.changesetId}::uuid`))).rows[0]!;
    expect(row).toMatchObject({ origin: 'api', created_by: ANA, status: 'applied' });
    const value = (await inAa((tx) => tx.execute<{ value: string }>(sql`select value::text from scenario_value where scenario_id = ${out.scenarioId}::uuid and var_key = 'lev.start' and member_key = 'L03'`))).rows[0]!.value;
    expect(Number(value)).toBe(4);
    // the answer is composed from the engine: no digit in a text part, a delta on the changed cell and the net savings
    expect(out.answer.filter((p) => p.kind === 'text').every((p) => !/[0-9]/.test(p.text))).toBe(true);
    expect(out.answer.some((p) => p.kind === 'delta' && p.cell === ('lev.start[L03]' as never))).toBe(true);
    expect(out.answer.some((p) => 'cell' in p && p.cell === 'res.net[]')).toBe(true);
    expect(out.answer).not.toEqual([{ kind: 'text', text: 'stale' }]);
    expect(out.runId).toBeNull();
  });
  it('is done once: a second apply or a discard is 422, and a replay with the same request id writes nothing twice', async () => {
    const j = await readyJob();
    const first = await post(P('askApply', 'aa', j.id), { clientRequestId: 'ask-apply-2' });
    expect(first.status).toBe(200);
    const n = await changesets();
    for (const r of [await post(P('askApply', 'aa', j.id), { clientRequestId: 'ask-apply-2' }), await post(P('askDiscard', 'aa', j.id), {})]) {
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ detail: 'This answer was already applied.' });
    }
    expect(await changesets()).toBe(n);
  });
  it('a scenario that moved since the question is a 409 with conflict: true, and nothing is written', async () => {
    const j = await readyJob({ scenario: MINE, version: 1, question: 'stale ask' });
    const n = await changesets();
    const res = await post(P('askApply', 'aa', j.id), { clientRequestId: 'ask-apply-3' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ conflict: true, status: 409, serverVersion: expect.any(Number) });
    expect(await changesets()).toBe(n);
    expect((await inAa((tx) => getAskJob(tx, j.id)))?.status).toBe('ready');
  });
  it('an explain-only or unsupported ask has nothing to apply (422), and a failed or queued one is not ready (422)', async () => {
    const ex = await readyJob({ intent: 'explain', explain: ['res.gap'], calls: [{ tool: 'explain', args: {}, status: 'ok', cell: 'res.gap' }] });
    expect((await post(P('askApply', 'aa', ex.id), { clientRequestId: 'a-1' })).status).toBe(422);
    const rej = await readyJob({ calls: [{ tool: 'set_input', args: {}, status: 'rejected', reason: 'Outside the allowed range (0 to 0.7).' }] });
    const r = await post(P('askApply', 'aa', rej.id), { clientRequestId: 'a-2' });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ detail: expect.stringMatching(/Nothing to apply/) });
    const queued = await inAa((tx) => createAskJob(tx, { scenario_id: C(), scenario_version: 0, question: 'not yet' }));
    expect((await post(P('askApply', 'aa', queued.id), { clientRequestId: 'a-3' })).status).toBe(422);
  });
  it('a proposed solver run starts on the scenario that holds the change, after the write has committed', async () => {
    submit.mockClear();
    const j = await readyJob({ intent: 'solve', calls: [{ tool: 'run_solver', args: {}, status: 'ok' }], solver: { problem: 'wave_plan', params: {} } });
    const res = await post(P('askApply', 'aa', j.id), { clientRequestId: 'ask-apply-4' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = AskApplyResponse.parse(await res.json());
    expect(out.changesetId).toBeNull();
    expect(out.scenarioId).toBe(C());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toMatchObject({ scenarioId: C(), kind: 'optimize', spec: { problem: 'wave_plan' }, save: false });
    expect(out.runId).toBe(`run-for-${C()}`);
    expect(out.job).toMatchObject({ status: 'applied', runId: out.runId });
    expect(out.answer.map((p) => (p.kind === 'text' ? p.text : '')).join('')).toMatch(/Started/);
  });
});

describe('POST ask/:id/discard', () => {
  it('only sets the status: nothing is written to the model', async () => {
    const j = await readyJob();
    const n = await changesets();
    const res = await post(P('askDiscard', 'aa', j.id), {});
    expect(res.status).toBe(200);
    expect(AskJob.parse(await res.json())).toMatchObject({ status: 'discarded' });
    expect(await changesets()).toBe(n);
    expect((await post(P('askApply', 'aa', j.id), { clientRequestId: 'd-1' })).status).toBe(422);
  });
});
