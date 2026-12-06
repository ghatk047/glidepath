import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type AskFixture,
  MemoryAuditSink,
  createClaudeCliModelClient,
  type CliRunner,
  type ModelClient,
} from '@glidepath/ai';
import { createDb, getAskJob, createAskJob, listScenarios, loadResolvedInputs, withTenant, sql } from '@glidepath/data-access';
import type { AskJobRecord, DbHandle, TenantTx } from '@glidepath/data-access';
import type { AnswerPart } from '@glidepath/domain';
import { start, stop } from '@glidepath/pg-local';
import type { PgLocalInstance } from '@glidepath/pg-local';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findTier3Data } from '../../seed/files';
import { seedIds } from '../../seed/ids';
import { runMigrate } from '../../seed/run';
import { defaultSolverDeps } from '../solver/deps';
import { ASK_FIXTURES, askModelFromEnv } from './deps';
import type { AskDeps } from './deps';
import { runAsk } from './run';

/**
 * ASK-01 on pg-local with the AA seed (roles glidepath_owner / glidepath_app, RLS applies): the job runs from `queued` to
 * `ready` with a preview, on the recorded replies and on a fake Claude Code CLI runner. The real CLI is never started and
 * nothing here reaches a network. Nothing is written to the model by an ask: the changeset count does not move.
 */

const tier3Data = findTier3Data();
const specDir = resolve(tier3Data, '../docs/spec');
const tenantId = seedIds.tenant('aa');
const userId = seedIds.seedActor();

let instance: PgLocalInstance;
let stateFile: string;
let app: DbHandle;
let owner: DbHandle;
let scenarioId: string;
let version: number;

const asRole = (url: string, role: string): string => {
  const u = new URL(url);
  u.username = role;
  return u.toString();
};
const inTenant = <T>(fn: (tx: TenantTx) => Promise<T>, user = userId): Promise<T> => withTenant(app.db, tenantId, user, fn);

beforeAll(async () => {
  stateFile = join(tmpdir(), `gp-ask01-${process.pid}.json`);
  instance = await start({ stateFile, init: resolve(tier3Data, 'postgres/init') });
  await runMigrate({ databaseUrl: asRole(instance.url, 'glidepath_owner'), seed: 'aa', tier3Data });
  app = createDb(asRole(instance.url, 'glidepath_app'));
  owner = createDb(asRole(instance.url, 'glidepath_owner'));
  const c = (await inTenant((tx) => listScenarios(tx))).find((s) => s.key === 'C')!;
  scenarioId = c.id;
  version = c.version;
}, 300_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  if (instance) stop({ instance, stateFile });
});

const solver = defaultSolverDeps({ specDir });
const baseDeps = (model: AskDeps['model'], env: Record<string, string | undefined> = {}): AskDeps => ({
  env,
  bundle: solver.bundle,
  cache: solver.cache,
  model,
  objects: () => {
    throw new Error('replaced below');
  },
  now: () => new Date(),
  log: () => undefined,
});
const memoryObjects = (audit: Map<string, string>): AskDeps['objects'] => () =>
  ({
    put: (bucket: string, key: string, body: Uint8Array) => {
      audit.set(`${bucket}/${key}`, new TextDecoder().decode(body));
      return Promise.resolve({});
    },
  }) as never;

const fixtureDeps = (audit = new Map<string, string>(), fixtures: readonly AskFixture[] = ASK_FIXTURES): AskDeps => ({
  ...baseDeps((job) => askModelFromEnv({ AI_ASK_FIXTURES: '1' }, job, fixtures)),
  objects: memoryObjects(audit),
});

const ctxFor = (askId: string, user = userId) => ({
  tenantId,
  userId: user,
  payload: { tenantId, userId: user, askId },
  withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => inTenant(fn, user),
});

const ask = (question: string): Promise<AskJobRecord> => inTenant((tx) => createAskJob(tx, { scenario_id: scenarioId, scenario_version: version, question }));
const reread = (id: string): Promise<AskJobRecord> => inTenant(async (tx) => (await getAskJob(tx, id))!);
const changesetCount = async (): Promise<number> =>
  (await inTenant((tx) => tx.execute<{ n: string }>(sql`select count(*)::text as n from changeset where tenant_id = ${tenantId}::uuid`))).rows[0]!.n as unknown as number;

interface Stored {
  stage: string;
  intent: string;
  calls: { tool: string; status: string; reason?: string; change?: { var: string; from: number | null; to: number } }[];
  preview: { changes: unknown[]; results: { node: string; before: number; after: number; delta: number; unit: string }[]; violations: unknown[] };
  answer: AnswerPart[];
  explainCells: string[];
  summary?: string;
  guard?: { summaryBlocked: boolean };
  solver?: { problem: string };
}
const resultOf = (j: AskJobRecord): Stored => j.result as unknown as Stored;

describe('ai.ask on the seed', () => {
  it('a recorded question goes from queued to ready with a preview, an answer from the engine, and writes nothing', async () => {
    const before = await changesetCount();
    const queued = await ask('What if we move 150 contractors to India in Q2?');
    expect(queued.status).toBe('queued');
    const audit = new Map<string, string>();
    const out = await runAsk(ctxFor(queued.id), fixtureDeps(audit));
    expect(out).toEqual({ askId: queued.id, status: 'ready' });

    const job = await reread(queued.id);
    expect(job).toMatchObject({ status: 'ready', intent: 'what_if', error: null, usage: { source: 'fixture', provider: null, tokens: 0 } });
    const r = resultOf(job);
    expect(r.stage).toBe('done');
    const lev = r.calls.find((c) => c.change?.var === 'lev.L03.pct');
    expect(lev?.status, JSON.stringify(r.calls)).toBe('ok');
    // 150 contractors divided by the model's onshore contractor FTE, from the engine, never from the model
    const per = (await inTenant((tx) => loadResolvedInputs(tx, scenarioId)))!.values.find((v) => v.var_key === 'lev.L03.pct')!.value;
    expect(lev!.change!.from).toBeCloseTo(per, 9);
    expect(lev!.change!.to).toBeGreaterThan(0);
    expect(lev!.change!.to).toBeLessThanOrEqual(0.7);
    expect(r.calls.find((c) => c.change?.var === 'lev.start')).toMatchObject({ status: 'ok', change: { from: expect.any(Number), to: 4 } });
    expect(r.preview.changes).toHaveLength(2);
    const net = r.preview.results.find((x) => x.node === 'res.net')!;
    expect(net.delta).toBeCloseTo(net.after - net.before, 9);
    expect(net.after).not.toBe(net.before);
    expect(r.answer.filter((p) => p.kind === 'text').every((p) => !/[0-9]/.test((p as { text: string }).text))).toBe(true);
    expect(r.answer.find((p) => p.kind === 'value')).toMatchObject({ cell: 'res.net[]', value: net.after, unit: '$M' });
    // the audit record names the validated calls
    expect(JSON.parse(audit.get(`ai/${queued.id}/ask-validation.json`)!)).toMatchObject({ askId: queued.id, model: 'fixture' });
    // nothing was written to the model: no changeset, scenario untouched
    expect(await changesetCount()).toBe(before);
    expect((await inTenant((tx) => listScenarios(tx))).find((s) => s.id === scenarioId)!.version).toBe(version);
  });

  it('an explain question reads the engine now: the cell, its value and the top drivers in the answer', async () => {
    const q = await ask('Why is the gap $24M?');
    await runAsk(ctxFor(q.id), fixtureDeps());
    const r = resultOf(await reread(q.id));
    expect(r.explainCells).toEqual(['res.gap']);
    const parts = r.answer;
    expect(parts[0]).toMatchObject({ kind: 'label', text: expect.stringMatching(/gap/i) });
    const gap = (await inTenant((tx) => loadResolvedInputs(tx, scenarioId)))!;
    expect(gap).not.toBeNull();
    expect(parts.some((p) => p.kind === 'value' && p.cell === 'res.gap[]')).toBe(true);
    expect(parts.filter((p) => p.kind === 'label').length).toBeGreaterThan(1);
  });

  it('a solver question proposes the run; the job starts none', async () => {
    const q = await ask('Plan the launch waves for me');
    await runAsk(ctxFor(q.id), fixtureDeps());
    const j = await reread(q.id);
    expect(j.intent).toBe('solve');
    expect(resultOf(j).solver).toMatchObject({ problem: 'wave_plan' });
    expect(resultOf(j).answer.map((p) => (p.kind === 'text' ? p.text : '')).join('')).toMatch(/Will start/);
    const runs = (await inTenant((tx) => tx.execute<{ n: string }>(sql`select count(*)::text n from solver_run where tenant_id = ${tenantId}::uuid and created_at > now() - interval '1 minute'`))).rows[0]!.n;
    expect(Number(runs)).toBe(0);
  });

  it('a question nobody recorded is unsupported, never another tenant\'s recording', async () => {
    const q = await ask('Please rebuild everything from scratch');
    await runAsk(ctxFor(q.id), fixtureDeps());
    const j = await reread(q.id);
    expect(j).toMatchObject({ status: 'ready', intent: 'unsupported' });
    expect(resultOf(j).answer).toEqual([{ kind: 'text', text: 'No model input matches that question.' }]);
    // a recording for the same question under another tenant's slug is not used
    const other: AskFixture[] = [{ tenant: 'zz', question: 'Please rebuild everything from scratch', reply: { intent: 'what_if', calls: [{ tool: 'set_input', var: 'g.target_net', op: 'set', value: 60 }], summary: 'x' } }];
    const q2 = await ask('Please rebuild everything from scratch');
    await runAsk(ctxFor(q2.id), fixtureDeps(new Map(), other));
    expect((await reread(q2.id)).intent).toBe('unsupported');
  });
});

/** A model client that answers one scripted reply and keeps what it was asked. */
const scripted = (reply: unknown, seen: { prompt: string; system: string }[] = []): ModelClient => ({
  run: (step, input) => {
    seen.push({ prompt: step.prompt(input), system: step.system.join('\n') });
    return Promise.resolve({
      output: step.output.parse(reply),
      sources: [],
      model: 'scripted',
      fallback: false,
      usage: { inputTokens: 9_000, outputTokens: 400, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      audit: [],
    });
  },
});
const withClient = (client: ModelClient | (() => never)): AskDeps => ({
  ...baseDeps(() => ({ client: typeof client === 'function' ? client() : client, source: 'provider', provider: 'claude-cli' })),
  objects: memoryObjects(new Map()),
});

describe('validation and the prose guard on the registry', () => {
  it('an input outside its bounds, an unknown id, a simulation input and a fraction on an integer are rejected with a reason; no change reaches the preview', async () => {
    const reply = {
      intent: 'what_if',
      calls: [
        { tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 0.95 },
        { tool: 'set_input', var: 'lev.nope', op: 'set', value: 1 },
        { tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 4.5 },
        { tool: 'set_input', var: 'lev.start', member: 'L99', op: 'set', value: 4 },
      ],
      summary: 'Try some things.',
    };
    const q = await ask('Try something wild');
    await runAsk(ctxFor(q.id), withClient(scripted(reply)));
    const j = await reread(q.id);
    const r = resultOf(j);
    expect(j.status).toBe('ready');
    expect(r.calls.map((c) => c.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
    expect(r.calls[0]!.reason).toMatch(/allowed range \(0 to 0\.7\)/);
    expect(r.calls[1]!.reason).toMatch(/No such input/);
    expect(r.calls[2]!.reason).toMatch(/whole numbers/);
    expect(r.calls[3]!.reason).toMatch(/No such member/);
    expect(r.preview.changes).toEqual([]);
    expect(r.answer).toEqual([{ kind: 'text', text: 'Nothing to change: every proposed input was rejected.' }]);
    expect(j.usage).toMatchObject({ source: 'provider', provider: 'claude-cli', model: 'scripted', tokens: 9_400 });
  });

  it('a summary with a number in it is dropped whole and the drop is recorded; a clean one is kept as READING', async () => {
    const call = { tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 4 };
    const bad = await ask('q1');
    await runAsk(ctxFor(bad.id), withClient(scripted({ intent: 'what_if', calls: [call], summary: 'This saves about $24M a year.' })));
    const b = resultOf(await reread(bad.id));
    expect(b.summary).toBeUndefined();
    expect(b.guard).toEqual({ summaryBlocked: true });
    expect(JSON.stringify(b)).not.toContain('24M');
    const good = await ask('q2');
    await runAsk(ctxFor(good.id), withClient(scripted({ intent: 'what_if', calls: [call], summary: 'Start the relocation lever later.' })));
    const g = resultOf(await reread(good.id));
    expect(g.summary).toBe('Start the relocation lever later.');
    expect(g.guard).toBeUndefined();
  });

  it('a model that writes a number into the answer cannot: every digit in the stored answer is in a value or label part', async () => {
    const q = await ask('q3');
    await runAsk(ctxFor(q.id), withClient(scripted({ intent: 'what_if', calls: [{ tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 5 }], summary: 'Start it in month nine of the year.' })));
    const j = await reread(q.id);
    const r = resultOf(j);
    expect(r.summary).toBeUndefined(); // "nine"
    for (const p of r.answer) if (p.kind === 'text') expect(p.text).not.toMatch(/[0-9]/);
  });
});

describe('failures and availability', () => {
  it('a malformed reply from the CLI fails the job "Could not read the reply"; no secret in the row', async () => {
    const runner: CliRunner = () =>
      Promise.resolve({ exitCode: 0, stderr: '', timedOut: false, stdout: `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: { intent: 'what_if', calls: 'everything', summary: '' } })}\n` });
    const deps: AskDeps = {
      ...baseDeps((job) => ({
        client: createClaudeCliModelClient({ jobId: job.jobId, config: { provider: 'claude-cli', oauthToken: 'sk-ant-oat01-secret-token', models: { primary: 'p', light: 'l' }, timeoutMs: 1000, maxTurns: 2, retry: { attempts: 1, baseMs: 0, maxMs: 0 } }, audit: new MemoryAuditSink(), runner, env: {} }),
        source: 'provider',
        provider: 'claude-cli',
      })),
      objects: memoryObjects(new Map()),
    };
    const q = await ask('q4');
    expect(await runAsk(ctxFor(q.id), deps)).toEqual({ askId: q.id, status: 'failed' });
    const j = await reread(q.id);
    expect(j.status).toBe('failed');
    expect(j.error).toEqual({ title: 'Could not read the reply', detail: expect.stringContaining('Try again') });
    expect(JSON.stringify(j)).not.toContain('secret-token');
  });

  it('with no sign-in and no recorded replies the job fails "Ask is not set up" with the hint', async () => {
    const deps: AskDeps = { ...baseDeps((job) => askModelFromEnv({}, job), {}), objects: memoryObjects(new Map()) };
    const q = await ask('q5');
    await runAsk(ctxFor(q.id), deps);
    const j = await reread(q.id);
    expect(j.error).toEqual({ title: 'Ask is not set up', detail: 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.' });
  });

  it('a paid Anthropic key is not a way to run an ask', () => {
    const job = { jobId: 'j', audit: { put: () => Promise.resolve() } };
    expect(() => askModelFromEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-api-x' }, job)).toThrow(/not on an Anthropic API key/);
  });

  it('a job that already ran is not run twice, and another user\'s ask is not found', async () => {
    const q = await ask('Why is the gap $24M?');
    await runAsk(ctxFor(q.id), fixtureDeps());
    expect(await runAsk(ctxFor(q.id), fixtureDeps())).toEqual({ askId: q.id, status: 'ready' });
    const stranger = '00000000-0000-4000-8000-0000000000aa';
    await owner.db.execute(sql`insert into app_user (id, email, name) values (${stranger}::uuid, 'ask-stranger@example.test', 'Stranger')`);
    await expect(runAsk(ctxFor(q.id, stranger), fixtureDeps())).rejects.toThrow(/No ask/);
  });

  it('the prompt of this tenant holds this tenant\'s catalog only: ids, labels and bounds, no value, no slug', async () => {
    const seen: { prompt: string; system: string }[] = [];
    const q = await ask('Some question');
    await runAsk(ctxFor(q.id), withClient(scripted({ intent: 'unsupported', calls: [], summary: '' }, seen)));
    expect(seen).toHaveLength(1);
    const { prompt, system } = seen[0]!;
    expect(prompt).toContain('"id": "lev.L03.pct"');
    expect(prompt).toContain('Relocate onshore contractor roles to the GCC');
    expect(prompt).toContain('"id": "lv.on0"');
    expect(prompt).toContain('lev.start is month 1..12; Q1=1, Q2=4, Q3=7, Q4=10');
    expect(prompt).not.toMatch(/"aa"/);
    // a value of the tenant (lev.L03.pct is 0.5 in the seed) is not in the catalog
    expect(prompt).not.toContain('"value"');
    expect(system).not.toContain('Relocate onshore contractor roles');
    // the catalog stays about 10k tokens: ids and labels of ~190 inputs, not the model's values
    expect(prompt.length).toBeLessThan(120_000);
  });
});
