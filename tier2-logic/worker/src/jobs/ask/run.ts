import {
  AiNotConfiguredError,
  ClaudeCliError,
  ModelIncompleteError,
  ModelOutputError,
  ModelRefusalError,
  askStep,
  type AskReply,
} from '@glidepath/ai';
import { SolverSpec } from '@glidepath/api-contract';
import {
  getAskJob,
  getScenario,
  getTenant,
  loadMembers,
  loadModelDefs,
  loadResolvedInputs,
  updateAskJob,
  type AskJobPatch,
  type AskJobRecord,
} from '@glidepath/data-access';
import {
  ASK_MAX_CALLS,
  COPY,
  buildCatalog,
  composeAnswer,
  engineOverrides,
  engineValues,
  explainFacts,
  guardSummary,
  modelCacheKey,
  okChanges,
  previewAsk,
  validateCalls,
} from '@glidepath/domain';
import type { AskCall, AskCatalog, AskSolverProblem, JsonValue, SolverCheck, ValidatedCall } from '@glidepath/domain';
import { compile } from '@glidepath/engine';
import type { CompiledModel } from '@glidepath/engine';
import type { ModelBundle, TenantMembers } from '@glidepath/spec';
import { redact, secretsOf } from '../ai/redact';
import type { AskDeps } from './deps';
import { AskJobError, type AskPayload, type AskStage } from './types';
import type { JobContext } from '../../runtime';

/** What the handler uses of the runtime's JobContext (tests pass a plain object). */
export type AskJobContext = Pick<JobContext<AskPayload>, 'tenantId' | 'userId' | 'withTenant' | 'payload'>;

export interface AskJobResult {
  readonly askId: string;
  readonly status: 'ready' | 'failed';
}

const encoder = new TextEncoder();

const oneLine = (s: string, max = 300): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Cell params of a solver call: the contract wants `id[member]`; a bare id from the model is a scalar. */
const wireCell = (c: string): string => (c.includes('[') ? c : `${c}[]`);

const stripUndefined = (v: unknown): JsonValue => JSON.parse(JSON.stringify(v ?? null)) as JsonValue;

/**
 * The contract's `SolverSpec` check of a model-proposed run: the problem's params parse, cells in the wire form. Messages
 * are the contract's own, one line.
 */
export const checkSolver: SolverCheck = (problem: AskSolverProblem, params) => {
  const fixed: Record<string, JsonValue> = { ...params };
  for (const k of ['var', 'output']) if (typeof fixed[k] === 'string') fixed[k] = wireCell(fixed[k] as string);
  if (Array.isArray(fixed['inputs'])) fixed['inputs'] = (fixed['inputs'] as JsonValue[]).map((c) => (typeof c === 'string' ? wireCell(c) : c));
  const parsed = SolverSpec.safeParse({ problem, params: fixed });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, reason: oneLine(`Solver settings are not valid: ${issue === undefined ? 'unknown problem' : `${issue.path.slice(1).join('.') || 'params'}: ${issue.message}`}.`) };
  }
  return { ok: true, params: stripUndefined(parsed.data.params) as { readonly [key: string]: JsonValue } };
};

/** What a failure is shown as: title and detail, one line each, no secrets. */
export function describeAskFailure(err: unknown, secrets: readonly string[]): { code: string; title: string; detail: string } {
  if (err instanceof AskJobError) return { code: err.code, title: err.title, detail: oneLine(redact(err.detail, secrets)) };
  if (err instanceof AiNotConfiguredError) return { code: 'ai_unavailable', title: 'Ask is not set up', detail: oneLine(redact(err.hint, secrets)) };
  if (err instanceof ClaudeCliError)
    return { code: `claude_cli_${err.kind}`, title: 'Claude Code could not answer', detail: oneLine(redact(err.message.replace(/^step [^:]+: /, ''), secrets)) };
  if (err instanceof ModelOutputError || err instanceof ModelIncompleteError || err instanceof ModelRefusalError)
    return { code: 'bad_reply', title: COPY.readFailTitle, detail: COPY.readFailDetail };
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return { code: 'failed', title: 'Ask failed', detail: oneLine(redact(text, secrets)) || 'failed' };
}

/** The scenario as the ask reads it: its inputs, the model compiled for its members, the catalog told to the model. */
interface Context {
  readonly job: AskJobRecord;
  readonly slug: string;
  readonly bundle: ModelBundle;
  readonly members: TenantMembers;
  readonly model: CompiledModel;
  readonly values: ReadonlyMap<string, number>;
  readonly overrides: ReadonlyMap<string, number>;
  readonly catalog: AskCatalog;
}

/**
 * Handler `ai.ask` (ASK-01). Stages, each visible on the job as `result.stage`:
 *
 * 1. `context`: the caller's own scenario and tenant read inside `withTenant`: the pinned bundle, members, resolved inputs,
 *    and the id-only catalog (ids, labels, units, bounds, never a value).
 * 2. `model`: step `ask` on the configured provider or the recorded replies. No transaction is open while it runs.
 * 3. `validate`: every call against the registry (`validateCalls`), the summary through the prose guard.
 * 4. `preview`: the scenario as it is and with the ok changes, evaluated in memory; explain calls read the engine now;
 *    the answer is composed from the engine's numbers. Status `ready`.
 *
 * Nothing is written to the model here. A failure ends the job `failed` with a title and detail; the handler resolves.
 */
export async function runAsk(ctx: AskJobContext, deps: AskDeps): Promise<AskJobResult> {
  const askId = ctx.payload.askId;
  const secrets = secretsOf(deps.env);
  const started = deps.now();

  const patch = (p: AskJobPatch): Promise<AskJobRecord | null> => ctx.withTenant((tx) => updateAskJob(tx, askId, p));
  const stage = (s: AskStage, extra: Record<string, JsonValue> = {}): Promise<AskJobRecord | null> => patch({ status: 'running', result: { stage: s, ...extra } });

  const job = await ctx.withTenant((tx) => getAskJob(tx, askId));
  if (job === null) throw new AskJobError('not_found', 'Not found', `No ask ${askId} for this user in this tenant.`);
  if (job.status !== 'queued') return { askId, status: job.status === 'failed' ? 'failed' : 'ready' };

  try {
    await stage('context');
    const c = await readContext(ctx, deps, job);

    await stage('model');
    const objects = deps.objects({ tenantId: ctx.tenantId, userId: ctx.userId });
    const sink = { put: (b: 'ai', k: string, body: Uint8Array, o: { contentType: string }) => objects.put(b, k, body, o) };
    const { client, source, provider } = deps.model({ jobId: askId, audit: sink });
    const run = await client.run(askStep, { question: job.question, catalog: c.catalog, tenantSlug: c.slug });

    await stage('validate');
    const reply: AskReply = run.output;
    if (reply.calls.length > ASK_MAX_CALLS) throw new ModelOutputError('ask', [{ path: ['calls'], message: 'too many calls' }]);
    const validated = validateCalls(reply.calls as readonly AskCall[], {
      bundle: c.bundle,
      members: c.members,
      current: (cell) => c.values.get(cell),
      evaluation: c.model.evaluate(new Map(c.values), new Map(c.overrides)),
      checkSolver,
    });
    const guard = guardSummary(reply.summary);

    await stage('preview');
    const changes = okChanges(validated);
    const { preview, before } = previewAsk({ model: c.model, bundle: c.bundle, members: c.members, values: c.values, overrides: c.overrides, changes });
    const explainCells = validated.flatMap((v) => (v.status === 'ok' && v.cell !== undefined ? [v.cell] : []));
    const facts = explainCells.map((cell) => explainFacts(c.model, before, cell));
    const answer = composeAnswer({ intent: reply.intent, validated, preview, facts });
    const solver = validated.find((v) => v.status === 'ok' && v.solver !== undefined)?.solver;

    const result = stripUndefined({
      stage: 'done',
      intent: reply.intent,
      calls: validated.map(callRow),
      preview,
      answer,
      explainCells,
      ...(guard.summary === null ? {} : { summary: guard.summary }),
      ...(guard.summaryBlocked ? { guard: { summaryBlocked: true } } : {}),
      ...(solver === undefined ? {} : { solver: { problem: solver.problem, params: solver.params } }),
    }) as { readonly [key: string]: JsonValue };
    await sink.put('ai', `${askId}/ask-validation.json`, encoder.encode(JSON.stringify({
      askId,
      question: job.question,
      reply: { intent: reply.intent, calls: reply.calls },
      calls: validated.map(callRow),
      guard,
      model: run.model,
    }, null, 2)), { contentType: 'application/json' });
    const tokens = run.usage.inputTokens + run.usage.outputTokens + run.usage.cacheCreationInputTokens + run.usage.cacheReadInputTokens;
    await patch({
      status: 'ready',
      intent: reply.intent,
      result,
      error: null,
      usage: stripUndefined({
        source,
        provider,
        model: run.model,
        ...run.usage,
        tokens,
        durationMs: Math.max(0, deps.now().getTime() - started.getTime()),
        ...(run.costUsd === undefined ? {} : { costUsd: run.costUsd }),
      }) as { readonly [key: string]: JsonValue },
    });
    return { askId, status: 'ready' };
  } catch (err) {
    const f = describeAskFailure(err, secrets);
    deps.log('ask failed', { askId, code: f.code });
    await patch({ status: 'failed', error: { title: f.title, detail: f.detail }, result: { stage: 'failed', code: f.code } });
    return { askId, status: 'failed' };
  }
}

/** A validated call as the job stores it: the call, its status, the reason when rejected. */
const callRow = (v: ValidatedCall): { tool: string; args: JsonValue; status: string; reason?: string; change?: JsonValue; cell?: string } => ({
  tool: v.tool,
  args: v.args,
  status: v.status,
  ...(v.reason === undefined ? {} : { reason: v.reason }),
  ...(v.change === undefined ? {} : { change: stripUndefined(v.change) }),
  ...(v.cell === undefined ? {} : { cell: v.cell }),
});

async function readContext(ctx: AskJobContext, deps: AskDeps, job: AskJobRecord): Promise<Context> {
  return ctx.withTenant(async (tx) => {
    const scenario = await getScenario(tx, job.scenario_id);
    if (scenario === null) throw new AskJobError('scenario_not_found', 'Scenario not found', 'The scenario this question was asked on is no longer there.');
    const tenant = await getTenant(tx);
    if (tenant === null) throw new AskJobError('tenant_not_found', 'Not found', 'The tenant is not visible to this job.');
    const defs = await loadModelDefs(tx);
    if (defs === null) throw new AskJobError('model_not_found', 'Model not found', 'The tenant pins no readable model version.');
    const bundle = await deps.bundle(defs.modelVersion.semver);
    if (bundle === null) throw new AskJobError('model_not_found', 'Model not found', `No spec bundle for model version ${defs.modelVersion.semver}.`);
    const { members } = await loadMembers(tx);
    const model = deps.cache.getOrCompile(modelCacheKey(tenant.id, tenant.model_version_id, members), () => compile(bundle, members));
    const resolved = await loadResolvedInputs(tx, job.scenario_id);
    if (resolved === null) throw new AskJobError('scenario_not_found', 'Scenario not found', 'The scenario this question was asked on is no longer there.');
    return {
      job,
      slug: tenant.slug,
      bundle,
      members,
      model,
      values: engineValues(resolved.values),
      overrides: engineOverrides(resolved.overrides),
      catalog: buildCatalog(bundle, members),
    };
  });
}
