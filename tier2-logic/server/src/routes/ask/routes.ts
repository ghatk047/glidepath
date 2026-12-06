import { askAvailability, estimateAsk } from '@glidepath/ai';
import type { AskRunFigure } from '@glidepath/ai';
import {
  AskApplyRequest,
  AskJob,
  AskListQuery,
  AskParams,
  AskRequest,
  AskStatus,
  SolverSpec as SolverSpecSchema,
  TenantParams,
  problemTypes,
} from '@glidepath/api-contract';
import type { AskApplyResponse, AskTraceRow, ChangesetId, ScenarioId } from '@glidepath/api-contract';
import {
  createChangesetStore,
  getAskJob,
  getScenario,
  listAskJobs,
  loadMembers,
  loadModelDefs,
  loadResolvedInputs,
  updateAskJob,
} from '@glidepath/data-access';
import type { AskJobRecord, TenantTx } from '@glidepath/data-access';
import {
  ChangesetConflictError,
  applyChangeset,
  askCellKey,
  composeAnswer,
  explainFacts,
  previewAsk,
  recomputeHook,
} from '@glidepath/domain';
import type { AnswerPart, AskChange, UserId as DomainUserId, AskIntent, AskPreview, ChangesetDraft, JsonValue, ValidatedCall } from '@glidepath/domain';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv, WithTenant } from '../../app/tenant';
import { engineInputs } from '../explain/explain';
import { ModelCache } from '../explain/model-cache';
import { BundleError } from '../read/bundle';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { afterCommit, noSessionHub } from '../write/hub';
import type { SessionHub } from '../write/hub';
import { guarded } from '../write/errors';
import { LruModelCache } from '../write/model-cache';
import { authorOf, pinnedModel, toChangesetResult } from '../write/support';
import { solverKind } from '../solver/kinds';
import { withTenantDefaults } from '../solver/wave-plan';
import type { SolverSubmit, SolverSubmitted } from '../../jobs';
import type { AskStartInput } from './start';

export interface AskRoutesDeps {
  /** The spec bundle of the pinned model version: the engine evaluates it for the trace and the apply's answer. */
  specBundle: SpecBundleSource;
  /** The process environment: `askAvailability` and the recorded-replies switch are read from it. */
  env: Readonly<Record<string, string | undefined>>;
  /** Commits the `ask_job` row and sends `ai.ask` (`createAskStarter`). */
  start: (input: AskStartInput) => Promise<AskJobRecord>;
  /** Starts a worker solver run (`createSolverSubmitter`); absent: an ask that proposes a solver cannot be applied. */
  submit?: (request: SolverSubmit) => Promise<SolverSubmitted>;
  /** Own transactions: the apply commits its write before the solver run starts, so the run can see the draft. */
  withTenant: WithTenant;
  /** Told after an apply committed, like any other write (open sessions on the draft reload). */
  hub?: SessionHub;
}

const NO_ASK = 'No such question for you in this tenant. It may belong to someone else or no longer exist.';
const NO_SCENARIO = 'No such scenario in this tenant. Check the scenario id.';
const PRIVATE = { 'cache-control': 'private, no-cache', vary: 'Cookie' } as const;

type Json = { readonly [key: string]: JsonValue };
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): readonly Json[] => (Array.isArray(v) ? (v as Json[]).filter((x) => x !== null && typeof x === 'object') : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The stored result of a job, as the pieces the wire shape reads. */
function resultOf(job: AskJobRecord) {
  const r = obj(job.result);
  return {
    stage: str(r.stage),
    calls: arr(r.calls),
    preview: r.preview === undefined ? null : (r.preview as unknown as AskPreview),
    answer: Array.isArray(r.answer) ? (r.answer as unknown as AnswerPart[]) : [],
    summary: str(r.summary),
    solver: r.solver === undefined ? null : { problem: str(obj(r.solver).problem) },
    explainCells: Array.isArray(r.explainCells) ? (r.explainCells as unknown[]).filter((x): x is string => typeof x === 'string') : [],
    runId: str(r.runId),
    appliedScenarioId: str(r.appliedScenarioId),
  };
}

/** `lev.L03.pct` or `lev.start[L03]`, or the solver problem, of a stored call (spec ids, verbatim). */
function targetOf(c: Json): { target?: string } {
  const a = obj(c.args);
  const id = str(c.tool === 'run_solver' ? a.problem : a.var);
  if (id === null || id === '') return {};
  const member = str(a.member);
  return { target: member === null || member === '' ? id : `${id}[${member}]` };
}

/** The ask as the wire shape: the stored result, the usage's source, and the trace read from the engine. */
function toAskJob(job: AskJobRecord, trace: readonly AskTraceRow[]): AskJob {
  const r = resultOf(job);
  const source = str(obj(job.usage).source);
  return checked('ask', AskJob, {
    id: job.id,
    scenarioId: job.scenario_id,
    scenarioVersion: job.scenario_version,
    question: job.question,
    status: job.status,
    stage: job.status === 'queued' ? null : r.stage,
    intent: job.intent,
    calls: r.calls.map((c) => ({
      tool: c.tool,
      status: c.status,
      ...(c.reason === undefined ? {} : { reason: c.reason }),
      ...targetOf(c),
      ...(c.change === undefined ? {} : { change: c.change }),
      ...(c.cell === undefined ? {} : { cell: c.cell }),
    })),
    preview: r.preview,
    answer: r.answer,
    summary: r.summary,
    solver: r.solver === null || r.solver.problem === null ? null : { problem: r.solver.problem },
    trace,
    error: job.error === null ? null : { title: str(job.error.title) ?? 'Ask failed', detail: str(job.error.detail) ?? '' },
    source: source === 'fixture' ? 'fixture' : source === null ? null : 'provider',
    changesetId: job.changeset_id,
    runId: r.runId,
    appliedScenarioId: r.appliedScenarioId,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
  });
}

/** Tier-2 view of one tenant model: what the trace and the apply's answer evaluate. */
interface Engine {
  readonly model: ReturnType<ModelCache['get']>;
  readonly bundle: NonNullable<Awaited<ReturnType<SpecBundleSource>>>;
  readonly members: Awaited<ReturnType<typeof loadMembers>>['members'];
  readonly values: Map<string, number>;
  readonly overrides: Map<string, number>;
}

/**
 * `/api/t/:tenant/ask` (ASK-01, contract `askRoutes`). The question is answered by the worker (`ai.ask`); these routes
 * start it, read it, and apply or discard its preview. An ask is private to its author: another user's, or another
 * tenant's, is a 404 (the repository filters on the caller before anything is read).
 *
 * - `POST ask`: 409 when Ask is not set up; otherwise the committed `queued` job (201).
 * - `GET ask/:id`: the job with the engine's trace of each explained cell, read now.
 * - `POST ask/:id/apply`: only a `ready` ask with at least one valid input change or a solver proposal (else 422). The
 *   changes are one changeset through applyChangeset (origin `api`, so a locked preset forks into the caller's own draft,
 *   MUS-02), on the version the question was asked at (a moved scenario is a 409; nothing is written). A proposed solver
 *   run starts on the scenario that now holds the change. The answer is composed again from the engine after the write.
 * - `POST ask/:id/discard`: only sets the status.
 */
export function registerAskRoutes(app: Hono<AppEnv>, deps: AskRoutesDeps): void {
  const models = new ModelCache();
  const writeCache = new LruModelCache();
  const hub = deps.hub ?? noSessionHub;

  async function engineOf(tx: TenantTx, scenarioId: string): Promise<Engine | null> {
    const resolved = await loadResolvedInputs(tx, scenarioId);
    if (resolved === null) return null;
    const defs = await loadModelDefs(tx);
    if (defs === null) throw new Error('the tenant pins no readable model version');
    const bundle = await deps.specBundle(defs.modelVersion.semver);
    if (!bundle) throw new BundleError(`no spec bundle for model version ${defs.modelVersion.semver}`);
    const { members, membersHash } = await loadMembers(tx);
    const model = models.get(defs.modelVersion.id, membersHash, bundle, members);
    return { model, bundle, members, ...engineInputs(resolved) };
  }

  /** The engine's account of each explained cell, from the scenario as it is now. */
  async function traceOf(tx: TenantTx, scenarioId: string, cells: readonly string[]): Promise<AskTraceRow[]> {
    if (cells.length === 0) return [];
    const e = await engineOf(tx, scenarioId);
    if (e === null) return [];
    const at = e.model.evaluate(new Map(e.values), new Map(e.overrides));
    return cells.flatMap((cell) => {
      try {
        const f = explainFacts(e.model, at, cell);
        return [{
          cell: askCellKey(f.cell),
          label: f.label,
          unit: f.unit,
          value: f.value,
          drivers: f.drivers.map((d) => ({ cell: askCellKey(d.cell), label: d.label, unit: d.unit, value: d.value })),
        } as unknown as AskTraceRow];
      } catch {
        return []; // a cell the model no longer has: the answer stands without its trace
      }
    });
  }

  const send = (c: Context<AppEnv>, body: unknown, status: 200 | 201 = 200): Response => c.json(body as never, status, PRIVATE);

  async function jobOf(c: Context<AppEnv>): Promise<AskJobRecord> {
    const { id } = AskParams.parse(c.req.param());
    const job = await getAskJob(c.get('tenant').tx, id);
    if (job === null) throw ApiError.notFound(NO_ASK);
    return job;
  }

  async function view(tx: TenantTx, job: AskJobRecord): Promise<AskJob> {
    const r = resultOf(job);
    const scenario = r.appliedScenarioId ?? job.scenario_id;
    return toAskJob(job, job.status === 'ready' || job.status === 'applied' ? await traceOf(tx, scenario, r.explainCells) : []);
  }

  // Registered before `:id`: `status` is not an ask id.
  app.get('/api/t/:tenant/ask/status', async (c) => {
    TenantParams.parse(c.req.param());
    const t = c.get('tenant');
    const a = askAvailability(deps.env);
    const recent = await listAskJobs(t.tx, { limit: 10 });
    const runs: AskRunFigure[] = recent.flatMap((j) => {
      const u = obj(j.usage);
      const tokens = num(u.tokens);
      const durationMs = num(u.durationMs);
      return (j.status === 'ready' || j.status === 'applied') && u.source === 'provider' && tokens !== null && durationMs !== null ? [{ tokens, durationMs }] : [];
    });
    return send(c, checked('ask status', AskStatus, { ...a, estimate: estimateAsk({ fixture: a.fixture, runs }) }));
  });

  app.post('/api/t/:tenant/ask', async (c) => {
    TenantParams.parse(c.req.param());
    const req = AskRequest.parse(await c.req.json());
    const t = c.get('tenant');
    const a = askAvailability(deps.env);
    if (!a.available) {
      throw new ApiError({ status: 409, title: 'Ask is not set up', detail: a.hint ?? 'Ask is not set up on this server.', type: '/problems/ai-unavailable' });
    }
    const scenario = await getScenario(t.tx, req.scenarioId);
    if (scenario === null) throw ApiError.notFound(NO_SCENARIO);
    const job = await deps.start({ tenantId: t.tenantId, userId: t.userId, scenarioId: req.scenarioId, scenarioVersion: scenario.version, question: req.question });
    return send(c, toAskJob(job, []), 201);
  });

  app.get('/api/t/:tenant/ask', async (c) => {
    TenantParams.parse(c.req.param());
    const q = AskListQuery.parse(c.req.query());
    const t = c.get('tenant');
    // A scenario that is not this tenant's is "no such scenario", as on every scenario route.
    if (q.scenarioId !== undefined && (await getScenario(t.tx, q.scenarioId)) === null) throw ApiError.notFound(NO_SCENARIO);
    const jobs = await listAskJobs(t.tx, { ...(q.scenarioId === undefined ? {} : { scenarioId: q.scenarioId }), limit: q.limit ?? 5 });
    return send(c, { asks: jobs.map((j) => toAskJob(j, [])) });
  });

  app.get('/api/t/:tenant/ask/:id', async (c) => {
    const job = await jobOf(c);
    return send(c, await view(c.get('tenant').tx, job));
  });

  app.post('/api/t/:tenant/ask/:id/discard', async (c) => {
    const job = await jobOf(c);
    if (job.status !== 'ready' && job.status !== 'failed') throw cannot(job);
    const t = c.get('tenant');
    const next = await updateAskJob(t.tx, job.id, { status: 'discarded' });
    return send(c, await view(t.tx, next ?? job));
  });

  app.post('/api/t/:tenant/ask/:id/apply', (c) =>
    guarded(c, async () => {
      const job = await jobOf(c);
      const { clientRequestId } = AskApplyRequest.parse(await c.req.json());
      if (job.status !== 'ready') throw cannot(job);
      const t = c.get('tenant');
      const r = resultOf(job);
      const changes = r.calls.flatMap((x) => (x.status === 'ok' && x.change !== undefined ? [x.change as unknown as AskChange] : []));
      const solver = r.solver !== null && r.solver.problem !== null ? SolverSpecSchema.parse({ problem: r.solver.problem, params: obj(obj(job.result).solver).params ?? {} }) : null;
      if (changes.length === 0 && solver === null) {
        throw new ApiError({ status: 422, title: 'Validation failed', detail: 'Nothing to apply: no valid input change and no solver run in this answer.', type: problemTypes.validation });
      }
      if (deps.submit === undefined && solver !== null) {
        throw new ApiError({ status: 422, title: 'Validation failed', detail: 'This server cannot start a solver run from an answer.', type: problemTypes.validation });
      }

      const pin = await pinnedModel(t.tx, t.tenantId);
      const bundle = await deps.specBundle(pin.semver);
      if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
      const note = `ask:${job.id} ${job.question}`.replace(/\s+/g, ' ').slice(0, 280);

      // The write commits in its own transaction, so a solver run started after it can read the draft.
      let applied: { scenarioId: string; changesetId: string | null; version: number; answer: AnswerPart[]; notice?: () => Promise<void> };
      try {
        applied = await deps.withTenant(t.tenantId, t.userId, async (tx) => {
          if (changes.length === 0) {
            const s = await getScenario(tx, job.scenario_id);
            if (s === null) throw ApiError.notFound(NO_SCENARIO);
            const answer = await answerOf(tx, job, s.id, r, [], true);
            await updateAskJob(tx, job.id, { status: 'applied', result: { ...obj(job.result), answer: answer as unknown as JsonValue, appliedScenarioId: s.id } });
            return { scenarioId: s.id, changesetId: null, version: s.version, answer };
          }
          const store = createChangesetStore(tx);
          const author = await authorOf(tx, t.userId);
          const draft: ChangesetDraft = {
            origin: 'api',
            scenario_id: job.scenario_id as ScenarioId as never,
            base_scenario_version: job.scenario_version,
            changes: changes.map((ch, i) => ({
              target: 'variable' as const,
              key: ch.var,
              member_key: ch.member,
              op: 'set' as const,
              new_value: ch.to,
              ...(i === 0 ? { note } : {}),
            })),
          };
          const res = await applyChangeset(store, draft, {
            actor: t.userId as string as DomainUserId,
            ...(author === null ? {} : { actorName: author.name }),
            bundle,
            recompute: recomputeHook({ tenantId: t.tenantId, modelVersionId: pin.id, bundle, cache: writeCache }),
            clientRequestId,
          });
          if (res.scenarioId === null) throw new Error('an ask changeset answered no scenario');
          const answer = await answerOf(tx, job, res.scenarioId, r, changes, true);
          await updateAskJob(tx, job.id, {
            status: 'applied',
            changeset_id: res.changesetId,
            result: { ...obj(job.result), answer: answer as unknown as JsonValue, appliedScenarioId: res.scenarioId },
          });
          const result = await toChangesetResult(tx, res);
          return {
            scenarioId: res.scenarioId,
            changesetId: res.changesetId,
            version: res.version,
            answer,
            notice: async () => {
              if (res.replayed) return;
              await hub.changeApplied({
                tenantId: t.tenantId,
                kind: 'apply',
                result,
                origin: res.changeset.origin,
                author,
                changeCount: res.changeset.changes.length,
                tenantDefaults: false,
              });
            },
          };
        });
      } catch (err) {
        if (err instanceof ChangesetConflictError) return conflict(c, err);
        throw err;
      }
      if (applied.notice) afterCommit(c, applied.notice);

      let runId: string | null = null;
      if (solver !== null && deps.submit !== undefined) {
        const submit = deps.submit;
        const target = applied.scenarioId;
        const spec = await deps.withTenant(t.tenantId, t.userId, (tx) => withTenantDefaults(tx, solver));
        const sub = await submit({
          tenantId: t.tenantId,
          userId: t.userId,
          scenarioId: target as ScenarioId,
          kind: solverKind(spec.problem),
          spec: { ...spec, run: { quick: false, save: false, scenarioVersion: applied.version } } as never,
          save: false,
        });
        runId = sub.run.id;
        await deps.withTenant(t.tenantId, t.userId, (tx) =>
          updateAskJob(tx, job.id, { result: { ...obj(job.result), answer: applied.answer as unknown as JsonValue, appliedScenarioId: target, runId: sub.run.id } }),
        );
      }

      const fresh = await deps.withTenant(t.tenantId, t.userId, async (tx) => {
        const j = await getAskJob(tx, job.id);
        return j === null ? null : view(tx, j);
      });
      if (fresh === null) throw ApiError.notFound(NO_ASK);
      const body: AskApplyResponse = {
        changesetId: applied.changesetId as ChangesetId | null,
        scenarioId: applied.scenarioId as ScenarioId,
        runId: runId as never,
        answer: applied.answer as AskApplyResponse['answer'],
        job: fresh,
      };
      return c.json(body as never, 200, PRIVATE);
    }),
  );

  /**
   * The answer composed again from the engine on the scenario that now holds the change: the preview's "before" is the same
   * scenario with the changed cells put back to their old values, so before and after differ by exactly this ask.
   */
  async function answerOf(tx: TenantTx, job: AskJobRecord, scenarioId: string, r: ReturnType<typeof resultOf>, changes: readonly AskChange[], applied: boolean): Promise<AnswerPart[]> {
    const e = await engineOf(tx, scenarioId);
    if (e === null) return r.answer;
    const before = new Map(e.values);
    for (const ch of changes) if (ch.from !== null) before.set(ch.member === '' ? ch.var : `${ch.var}[${ch.member}]`, ch.from);
    const { preview, after } = previewAsk({ model: e.model, bundle: e.bundle, members: e.members, values: before, overrides: e.overrides, changes });
    const facts = r.explainCells.flatMap((cell) => {
      try {
        return [explainFacts(e.model, after, cell)];
      } catch {
        return [];
      }
    });
    const validated: ValidatedCall[] = r.calls.map((x) => ({
      tool: x.tool as ValidatedCall['tool'],
      args: obj(x.args),
      status: x.status as 'ok' | 'rejected',
      ...(typeof x.reason === 'string' ? { reason: x.reason } : {}),
      ...(x.change === undefined ? {} : { change: x.change as unknown as AskChange }),
      ...(typeof x.cell === 'string' ? { cell: x.cell } : {}),
      ...(x.tool === 'run_solver' && x.status === 'ok' && r.solver !== null && r.solver.problem !== null
        ? { solver: { problem: r.solver.problem as never, params: obj(obj(job.result).solver).params as never ?? {} } }
        : {}),
    }));
    return composeAnswer({ intent: (job.intent ?? 'what_if') as AskIntent, validated, preview, facts, applied });
  }
}

const cannot = (job: AskJobRecord): ApiError =>
  new ApiError({
    status: 422,
    title: 'Validation failed',
    detail: job.status === 'applied' ? 'This answer was already applied.' : job.status === 'discarded' ? 'This answer was discarded.' : `This ask is ${job.status}; only a ready answer can be applied or discarded.`,
    type: problemTypes.validation,
  });

function conflict(c: Context<AppEnv>, err: ChangesetConflictError): Response {
  const body = {
    type: problemTypes.versionConflict,
    title: 'Conflict',
    status: 409,
    detail: 'The scenario changed after you asked. Ask again to see the answer on the latest version.',
    instance: c.req.path,
    conflict: true,
    serverVersion: err.serverVersion,
  };
  return new Response(JSON.stringify(body), { status: 409, headers: { 'content-type': 'application/problem+json' } });
}
