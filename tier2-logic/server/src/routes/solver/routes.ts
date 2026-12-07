import {
  QuickSolverRunRequest,
  RobustSetQuery,
  SolverApplyRequest,
  SolverLookupQuery,
  SolverRunParams,
  SolverRunRequest,
  SolverSpec as SolverSpecSchema,
  TenantParams,
  problemTypes,
} from '@glidepath/api-contract';
import type { QuickSolverSpec, ScenarioId, SolverApplyResponse, SolverLookup, SolverSpec } from '@glidepath/api-contract';
import { createSolverRun, getLatestCalcRun, getScenario, getSolverRun, latestBadYearPlan, updateSolverRun } from '@glidepath/data-access';
import type { SolverRunRecord, TenantTx } from '@glidepath/data-access';
import { ChangesetConflictError, applyChangeset, createScenario, runNote, studyOfProblem } from '@glidepath/domain';
import type { Change as DomainChange, JsonValue } from '@glidepath/domain';
import { EngineError } from '@glidepath/engine';
import type { ModelBundle } from '@glidepath/spec';
import { MONTE_CARLO_DEFAULTS, ROBUST_SET_DEFAULTS, STRESS_PRIORS, SolverError, resolveFamilies, runSolver } from '@glidepath/solvers';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import type { ScenarioLoader } from '../../session';
import { cacheKeyOf, findLatestRun, latestCalcInputHash, withCacheKey } from '../../jobs';
import type { SpecLike, InputHashOf, SolverSubmit, SolverSubmitted } from '../../jobs';
import { loadScenario, writeContext } from '../write/support';
import { guarded } from '../write/errors';
import { applyIntoDraft, intoDraftContext } from '../write/into-draft';
import { journalContext, recordJournalRun } from '../write/journal';
import type { JournalOptions } from '../write/journal';
import { afterCommit } from '../write/hub';
import type { SessionHub as CommitNotifier } from '../write/hub';
import { LruModelCache } from '../write/model-cache';
import type { SpecBundleSource } from '../read/spec-source';
import { registerParticipationRoute } from '../studies/participation';
import { solverKind } from './kinds';
import { solverModelFor, stressPresetsFromDir } from './model';
import type { StressPresets } from './model';
import { toEngineSpec } from './params';
import { toContractResult } from './result';
import { toSolverRun } from './run';
import { metaOf } from './run';
import type { RunMeta } from './run';
import { withTenantDefaults } from './wave-plan';

/** 03 section 2: a short solver runs inside the `logic` process with a time limit of 2 s; longer is a worker job. */
export const QUICK_LIMIT_MS = 2000;

export interface SolverRoutesDeps {
  /**
   * The sessions' scenario loader (`dbScenarioLoader`): its `ModelCache` is the model a what-if session holds, so
   * a quick run starts from the same compiled model and committed evaluation, with no recompile.
   */
  readonly loader: ScenarioLoader;
  /** Starts a worker job: the result cache, the `solver_run` row, the pg-boss send (`createSolverSubmitter`). */
  readonly submit: (request: SolverSubmit) => Promise<SolverSubmitted>;
  /** Needed to save a quick result as a scenario (`save: true`): the registry the changeset is checked against. */
  readonly specBundle: SpecBundleSource;
  /** Told when a saved result created a scenario (the scenario list is stale then). */
  readonly hub?: CommitNotifier;
  /** The named shocks of `solvers.json`; default: read from `SPEC_DIR` (else `docs/spec`) on first use. */
  readonly stressPresets?: () => Promise<StressPresets>;
  /** The quick limit in ms; default {@link QUICK_LIMIT_MS}. */
  readonly quickLimitMs?: number;
  /** The scenario's input hash for the result cache key; default the latest `calc_run` (as the submitter's). */
  readonly inputHashOf?: InputHashOf;
  /** Replaces `runSolver` (tests). */
  readonly solve?: typeof runSolver;
  /** Wall clock in ms (tests). */
  readonly now?: () => number;
  /** MUS-03: the decision journal's settings, for the run a saved result records. */
  readonly journal?: JournalOptions;
}

const SOLVER_STATUS: Readonly<Record<string, number>> = {
  BAD_PARAMS: 422,
  ILLEGAL_MOVE: 422,
  BAD_MODEL: 422,
  NOT_IMPLEMENTED: 501,
};

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Solver and engine errors the caller can fix, as problems; anything else is returned as is. */
function solverProblem(err: unknown): unknown {
  if (err instanceof SolverError) {
    const status = SOLVER_STATUS[err.code] ?? 422;
    return new ApiError({
      status,
      title: status === 501 ? 'Not implemented' : 'Validation failed',
      detail: oneLine(err.message),
      type: status === 501 ? 'about:blank' : problemTypes.validation,
    });
  }
  if (err instanceof EngineError) {
    return new ApiError({ status: 422, title: 'Validation failed', detail: oneLine(err.message), type: problemTypes.validation });
  }
  return err;
}

/** The spec a job is submitted with: the request's `{problem, params}` and its flags. */
const withRun = (spec: SolverSpec, run: RunMeta): SpecLike & { readonly run: RunMeta } => ({ ...spec, run });

/** The contract result of a finished run, or null when it holds none. */
function toRunResult(run: SolverRunRecord) {
  const r = toSolverRun(run).result;
  return r ?? null;
}

/** 409 of an apply: the scenario moved since the run (`conflict: true`; the person runs the study again). */
function applyConflict(c: Context<AppEnv>, err: ChangesetConflictError): Response {
  const body = {
    type: problemTypes.versionConflict,
    title: 'Conflict',
    status: 409,
    detail: 'The plan changed after this run. Run again to see the answer on the latest version.',
    instance: c.req.path,
    conflict: true,
    serverVersion: err.serverVersion,
  };
  return new Response(JSON.stringify(body), { status: 409, headers: { 'content-type': 'application/problem+json' } });
}

const noScenario = (): ApiError => ApiError.notFound('No such scenario in this tenant. Check the scenario id.');

/**
 * RMO-11: a worst-case plan is contrasted with the newest bad-year plan of the scenario. The request names it
 * (a `compare` of the caller is replaced), so the stored spec and its cache key say which one.
 */
async function withContrast(tx: TenantTx, scenarioId: string, version: number, spec: SolverSpec): Promise<SolverSpec> {
  if (spec.problem !== 'robust_plan' || spec.params.mode !== 'worst_case') return spec;
  const rest = Object.fromEntries(Object.entries(spec.params).filter(([k]) => k !== 'compare'));
  const latest = await latestBadYearPlan(tx, scenarioId, version);
  return { ...spec, params: latest === null ? rest : { ...rest, compare: { runId: latest.run.id } } };
}

/** A short, readable name for a saved result: `Goal seek result`. */
const resultLabel = (problem: string): string => {
  const words = problem.replace(/_/g, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} result`;
};

/**
 * Solver routes of 04 section 3 on `/api/t/:tenant/*`, after the tenant middleware (every POST and DELETE is
 * owner or editor by the role guard):
 *
 * - `POST solver-runs/quick`: goal seek, breakeven, scenario blend, tornado/elasticity/spider and stress presets on the
 *   session's model, 2 s limit. Within it: 200 with the finished `SolverRun` (`quick: true`). Over it, the run
 *   stops and the same spec is enqueued as a job (`solver.<problem>`): 202 with the queued `SolverRun`, whose id is the
 *   job id (an identical earlier result answers 200 at once, as `cached`).
 * - `POST solver-runs`: any problem, enqueued (cache first), 201 with the `SolverRun`; progress follows as WS `job`. A
 *   `wave_plan` request's absent caps and window are filled from the tenant's `sourcing_param` members first.
 * - `GET solver-runs/lookup`: the newest finished run held for `(scenario, problem, params)`; reads only, never runs,
 *   enqueues or writes (the Cockpit tiles; API-13).
 * - `GET solver-runs/:id`: status, progress and, once finished, the result.
 * - `DELETE solver-runs/:id`: sets `cancel_requested`; the worker stops at its next batch (idempotent, 200).
 */
export function registerSolverRoutes(app: Hono<AppEnv>, deps: SolverRoutesDeps): void {
  const limit = deps.quickLimitMs ?? QUICK_LIMIT_MS;
  const solve = deps.solve ?? runSolver;
  const now = deps.now ?? (() => performance.now());
  const inputHashOf = deps.inputHashOf ?? latestCalcInputHash;
  const presets = deps.stressPresets ?? stressPresetsFromDir();
  const cache = new LruModelCache();

  const guard = (c: Context<AppEnv>, fn: () => Promise<Response>): Promise<Response> =>
    guarded(c, async () => {
      try {
        return await fn();
      } catch (err) {
        throw solverProblem(err);
      }
    });

  /** The spec to store: what was sent, the request's flags, and the cache key when the scenario's inputs are hashed. */
  async function storedSpec(tx: TenantTx, tenantId: string, scenarioId: string, spec: SolverSpec, meta: RunMeta): Promise<JsonValue> {
    const withMeta = withRun(spec, meta);
    const hash = await inputHashOf(tx, scenarioId);
    return hash === null ? (withMeta as unknown as JsonValue) : withCacheKey(withMeta, cacheKeyOf(withMeta, hash, tenantId));
  }

  /** The `save: true` of a quick run: a `solver` scenario below the start point with the result's moves, origin `solver`. */
  async function saveResult(c: Context<AppEnv>, scenarioId: string, problem: string, changes: readonly { key: string; member: string; value: number | null }[]): Promise<string> {
    const t = c.get('tenant');
    const ctx = await writeContext(c, { specBundle: deps.specBundle, cache });
    const created = await createScenario(
      ctx.store,
      { mode: 'child', parent_id: scenarioId, kind: 'solver', label: resultLabel(problem) },
      { actor: t.userId, bundle: ctx.bundle, recompute: ctx.recompute, origin: 'solver' },
    );
    const draft: DomainChange[] = changes.map((ch) => ({
      target: 'variable',
      key: ch.key,
      member_key: ch.member,
      op: ch.value === null ? 'unset' : 'set',
      new_value: ch.value,
    }));
    const applied = await applyChangeset(
      ctx.store,
      { origin: 'solver', scenario_id: created.scenario.id, base_scenario_version: created.scenario.version, changes: draft },
      { actor: t.userId, bundle: ctx.bundle, recompute: ctx.recompute },
    );
    // MUS-03: a solver result kept as a scenario is a journal run.
    await recordJournalRun(journalContext(c, ctx, deps.journal ?? {}), {
      scenarioId: created.scenario.id,
      kind: 'solver',
      ...(applied.recomputed ? { outputs: applied.recomputed.outputs, inputHash: applied.recomputed.inputHash } : {}),
    });
    const scenario = await loadScenario(t.tx, created.scenario.id);
    if (deps.hub) {
      const hub = deps.hub;
      afterCommit(c, () => hub.scenarioChanged({ tenantId: t.tenantId, change: 'created', scenario }));
    }
    return created.scenario.id;
  }

  // ------------------------------------------------------------------------------------------ quick

  /** A quick run: finished within the limit and stored `done`, else the same spec as a worker job. */
  async function runStudyQuick(c: Context<AppEnv>, scenarioId: string, asked: QuickSolverSpec, save = false): Promise<{ run: SolverRunRecord; status: 200 | 202 }> {
    const t = c.get('tenant');
    // DEV-17: a study's data is pinned in the spec (and so in the stored run) before it runs.
    const spec = (await withTenantDefaults(t.tx, asked)) as QuickSolverSpec;
    const state = await deps.loader.load({ tenantId: t.tenantId, userId: t.userId }, scenarioId);
    if (state === null) throw noScenario();
    const meta: RunMeta = { quick: true, save, scenarioVersion: state.version };

    const model = await solverModelFor(t.tx, state, spec, { stressPresets: presets });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    const started = now();
    let result;
    try {
      result = await solve(model, toEngineSpec(spec), { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    const overLimit = result.status === 'cancelled' || controller.signal.aborted || now() - started > limit;

    if (overLimit) {
      // Too long for the session: the same problem as a worker job. The client follows it over WS or GET.
      const submitted = await deps.submit({
        tenantId: t.tenantId,
        userId: t.userId,
        scenarioId: scenarioId as ScenarioId,
        kind: solverKind(spec.problem),
        spec: withRun(spec, { ...meta, quick: false }),
        save: meta.save,
      });
      return { run: submitted.run, status: submitted.cached ? 200 : 202 };
    }

    const contract = toContractResult(result);
    const run = await createSolverRun(t.tx, {
      kind: solverKind(spec.problem),
      scenario_id: scenarioId,
      spec: await storedSpec(t.tx, t.tenantId, scenarioId, spec, meta),
    });
    let resultScenarioId: string | null = null;
    if (meta.save && (contract.status === 'optimal' || contract.status === 'feasible') && contract.changes.length > 0) {
      resultScenarioId = await saveResult(
        c,
        scenarioId,
        spec.problem,
        contract.changes.flatMap((ch) => (ch.target === 'variable' ? [{ key: ch.key, member: ch.member, value: ch.value }] : [])),
      );
    }
    const done = await updateSolverRun(t.tx, run.id, {
      status: 'done',
      progress: 1,
      result: contract as unknown as JsonValue,
      ...(resultScenarioId === null ? {} : { result_scenario_id: resultScenarioId }),
    });
    return { run: done ?? run, status: 200 };
  }

  app.post('/api/t/:tenant/solver-runs/quick', (c) =>
    guard(c, async () => {
      TenantParams.parse(c.req.param());
      const req = QuickSolverRunRequest.parse(await c.req.json());
      const { run, status } = await runStudyQuick(c, req.scenarioId, req.spec, req.save === true);
      return c.json(toSolverRun(run), status);
    }),
  );

  // ------------------------------------------------------------------------------------------ jobs

  app.post('/api/t/:tenant/solver-runs', (c) =>
    guard(c, async () => {
      TenantParams.parse(c.req.param());
      const req = SolverRunRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const scenario = await getScenario(t.tx, req.scenarioId);
      if (scenario === null) throw noScenario();
      const meta: RunMeta = { quick: false, save: req.save === true, scenarioVersion: scenario.version };
      // wave_plan: the tenant's caps fill what the request left out (SRC-15), so the stored spec says what was solved.
      const spec = await withContrast(t.tx, req.scenarioId, scenario.version, await withTenantDefaults(t.tx, req.spec));
      const submitted = await deps.submit({
        tenantId: t.tenantId,
        userId: t.userId,
        scenarioId: req.scenarioId,
        kind: solverKind(spec.problem),
        spec: withRun(spec, meta),
        save: meta.save,
      });
      return c.json(toSolverRun(submitted.run), 201);
    }),
  );

  // Registered before `:id`: `lookup` is not a run id. A GET, so every member may read it (viewers too).
  app.get('/api/t/:tenant/solver-runs/lookup', (c) =>
    guard(c, async () => {
      TenantParams.parse(c.req.param());
      const query = SolverLookupQuery.parse(c.req.query());
      const t = c.get('tenant');
      const scenario = await getScenario(t.tx, query.scenarioId);
      if (scenario === null) throw noScenario();
      // The same parse a start request gets, so the params hash to the key the run was filed under.
      const asked = SolverSpecSchema.parse({
        problem: query.problem,
        params: query.params === undefined ? {} : JSON.parse(query.params),
      });
      // The defaults a start request gets (wave_plan), so `{}` finds the run filed with the tenant's caps.
      const spec = await withTenantDefaults(t.tx, asked);
      const { run, current } = await findLatestRun(t.tx, query.scenarioId, spec, await inputHashOf(t.tx, query.scenarioId), t.tenantId);
      const answer: SolverLookup = {
        run: run === null ? null : { ...toSolverRun(run), ...(current ? { scenarioVersion: scenario.version } : {}) },
        current,
        trials: spec.problem === 'monte_carlo' ? (spec.params.iterations ?? MONTE_CARLO_DEFAULTS.iterations) : null,
        // CNF-01: the stress families a confidence run starts from, so the card shows the ranges before any run.
        ...(spec.problem === 'confidence' ? { priors: STRESS_PRIORS.map(({ id, label, unit, min, mode, max, bounds }) => ({ id, label, unit, min, mode, max, bounds })) } : {}),
      };
      return c.json(answer, 200, { 'cache-control': 'private, no-cache' });
    }),
  );

  // RMO-11: the worst-case families this tenant's model has, so the chips render before any run. Reads only.
  app.get('/api/t/:tenant/quant/robust-set', (c) =>
    guard(c, async () => {
      TenantParams.parse(c.req.param());
      const query = RobustSetQuery.parse(c.req.query());
      const t = c.get('tenant');
      const state = await deps.loader.load({ tenantId: t.tenantId, userId: t.userId }, query.scenarioId);
      if (state === null) throw noScenario();
      const model = { compiled: state.model.model, base: state.committed, bundle: state.model.bundle, members: state.model.members };
      const families = resolveFamilies(model).map(({ id, label, unit, lo, hi, symmetric, bounds, reach, text }) => ({ id, label, unit, lo, hi, symmetric, bounds, reach, text }));
      return c.json({ families, atOnce: ROBUST_SET_DEFAULTS.atOnce }, 200, { 'cache-control': 'private, no-cache' });
    }),
  );

  const runOf = async (c: Context<AppEnv>): Promise<SolverRunRecord> => {
    const { id } = SolverRunParams.parse(c.req.param());
    const run = await getSolverRun(c.get('tenant').tx, id);
    if (run === null) throw ApiError.notFound('No such solver run in this tenant. Check the run id.');
    return run;
  };

  app.get('/api/t/:tenant/solver-runs/:id', (c) =>
    guard(c, async () => c.json(toSolverRun(await runOf(c)), 200, { 'cache-control': 'private, no-cache' })),
  );

  /**
   * STU-01: the one hand-off of any finished run into the caller's own draft. The run's `changes` are written as one
   * changeset (origin `api`, so a locked preset forks, MUS-02) on the version the run started from; a scenario that moved
   * since is a `ChangesetConflictError` and nothing is written. The note is `study:<study>:<run>` (`solver:<problem>:<run>`
   * for a run that is no study); the journal keeps a `solver` run. Answers the net before and after, read from the engine.
   * UAT-09: `adjust` lets the participation toggle add to or replace the run's changes.
   */
  async function applyRun(
    c: Context<AppEnv>,
    run: SolverRunRecord,
    clientRequestId: string,
    adjust?: (changes: readonly DomainChange[], bundle: ModelBundle) => Promise<DomainChange[]>,
  ): Promise<SolverApplyResponse> {
    const t = c.get('tenant');
    const result = toRunResult(run);
    const nothing = (): ApiError => new ApiError({ status: 422, title: 'Validation failed', detail: 'Nothing to add: this run found no change to the plan.', type: problemTypes.validation });
    if (run.status !== 'done' || result === null || (result.status !== 'optimal' && result.status !== 'feasible')) throw nothing();
    const found: DomainChange[] = result.changes.flatMap((ch) =>
      ch.target === 'variable' ? [{ target: 'variable' as const, key: ch.key, member_key: ch.member, op: ch.value === null ? ('unset' as const) : ('set' as const), new_value: ch.value }] : [],
    );
    if (adjust === undefined && found.length === 0) throw nothing();
    const problem = result.problem;
    const study = studyOfProblem(problem);
    const ctx = await intoDraftContext(t.tx, t, { specBundle: deps.specBundle, cache });
    const changes = adjust === undefined ? found : await adjust(found, ctx.bundle);
    if (changes.length === 0) throw nothing();
    const before = (await getLatestCalcRun(t.tx, run.scenario_id))?.outputs as Record<string, number> | undefined;
    const into = await applyIntoDraft(ctx, { scenarioId: run.scenario_id, baseVersion: metaOf(run.spec).scenarioVersion, changes, note: runNote(problem, run.id), clientRequestId });
    await recordJournalRun(
      { tx: t.tx, actor: t.userId, bundle: ctx.bundle, options: deps.journal ?? {} },
      {
        scenarioId: into.scenarioId,
        kind: 'solver',
        note: study?.title ?? resultLabel(problem),
        ...(into.res.recomputed ? { outputs: into.res.recomputed.outputs, inputHash: into.res.recomputed.inputHash } : {}),
        changesetId: into.res.changesetId,
      },
    );
    const hub = deps.hub;
    if (hub) afterCommit(c, () => into.notice(hub));
    return {
      changesetId: into.res.changesetId as never,
      scenarioId: into.scenarioId as never,
      ...(into.res.forkedFrom === undefined ? {} : { forkedFrom: into.res.forkedFrom as never }),
      net: { from: before?.['res.net[]'] ?? null, to: (into.result.outputs as Record<string, number>)['res.net[]'] ?? null },
    };
  }

  app.post('/api/t/:tenant/solver-runs/:id/apply', (c) =>
    guard(c, async () => {
      const run = await runOf(c);
      const { clientRequestId } = SolverApplyRequest.parse(await c.req.json());
      try {
        return c.json(await applyRun(c, run, clientRequestId), 200, { 'cache-control': 'private, no-cache' });
      } catch (err) {
        if (err instanceof ChangesetConflictError) return applyConflict(c, err);
        throw err;
      }
    }),
  );

  // UAT-09: the study cards' "In plan" toggle runs and applies through the same two steps.
  registerParticipationRoute(app, {
    specBundle: deps.specBundle,
    hub: deps.hub,
    guard,
    runStudyQuick: async (c, scenarioId, spec) => (await runStudyQuick(c, scenarioId, spec)).run,
    applyRun,
    conflict: applyConflict,
  });

  app.delete('/api/t/:tenant/solver-runs/:id', (c) =>
    guard(c, async () => {
      const run = await runOf(c);
      const live = run.status === 'queued' || run.status === 'running';
      if (!live || run.cancel_requested) return c.json(toSolverRun(run), 200);
      const updated = await updateSolverRun(c.get('tenant').tx, run.id, { cancel_requested: true });
      return c.json(toSolverRun(updated ?? run), 200);
    }),
  );
}
