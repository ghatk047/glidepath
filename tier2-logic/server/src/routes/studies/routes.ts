import { FootprintToday, FootprintTodayRequest, ProblemId, StudiesQuery, StudiesParams, StudiesView } from '@glidepath/api-contract';
import {
  getScenario,
  latestRunsByProblem,
  listStudyChangesets,
  loadInventoryHashes,
  loadInventorySummary,
  loadMembers,
  loadModelDefs,
  loadResolvedInputs,
} from '@glidepath/data-access';
import type { SolverRunRecord, TenantTx } from '@glidepath/data-access';
import { todayHeads } from '@glidepath/solvers';
import { STUDY_KINDS, buildStudiesView, engineCell, parseStudyNote } from '@glidepath/domain';
import type { InventoryKind, RunFact, StudyWrite } from '@glidepath/domain';
import type { Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { engineInputs } from '../explain/explain';
import { ModelCache } from '../explain/model-cache';
import { BundleError } from '../read/bundle';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { metaOf } from '../solver/run';
import { footprintCatalog } from '../solver/wave-plan';

export interface StudiesRoutesDeps {
  /** The spec bundle of the pinned model version: the engine reads `lev.rr` and `res.tot_rr` of the scenario. */
  specBundle: SpecBundleSource;
}

type Json = { readonly [key: string]: unknown };
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

/** A stored run as the view reads it: its status, the version and data it was solved on, and the headline of its result. */
export function runFactOf(run: SolverRunRecord): RunFact {
  const params = obj(obj(run.spec).params);
  const data = obj(params.data);
  const detail = obj(obj(run.result).detail);
  const h = obj(detail.headline);
  return {
    runId: run.id,
    at: run.created_at,
    status: run.status,
    scenarioVersion: metaOf(run.spec).scenarioVersion,
    sample: data.source === 'sample',
    hashes: Object.fromEntries(Object.entries(obj(data.hashes)).filter((e): e is [string, string] => typeof e[1] === 'string')),
    headline: typeof h.value === 'number' && typeof h.unit === 'string' && typeof h.label === 'string' ? { value: h.value, unit: h.unit, label: h.label } : null,
  };
}

/**
 * `GET /api/t/:tenant/studies?scenarioId=` (STU-01, contract `studiesRoutes`): the five study tiles of a scenario and the
 * study-backed amount, from the tenant's inventory, the newest run of each study problem and the study changesets still in
 * place (domain `buildStudiesView`). The engine is read only for the backed levers' run-rate. Reads only, every member.
 */
export function registerStudiesRoutes(app: Hono<AppEnv>, deps: StudiesRoutesDeps): void {
  const models = new ModelCache();

  async function engine(tx: TenantTx, scenarioId: string, resolved: NonNullable<Awaited<ReturnType<typeof loadResolvedInputs>>>) {
    const defs = await loadModelDefs(tx);
    if (defs === null) throw new Error('the tenant pins no readable model version');
    const bundle = await deps.specBundle(defs.modelVersion.semver);
    if (!bundle) throw new BundleError(`no spec bundle for model version ${defs.modelVersion.semver}`);
    const { members, membersHash } = await loadMembers(tx);
    const model = models.get(defs.modelVersion.id, membersHash, bundle, members);
    const { values, overrides } = engineInputs(resolved);
    void scenarioId;
    return { values, ev: model.evaluate(new Map(values), new Map(overrides)) };
  }

  app.get('/api/t/:tenant/studies', async (c) => {
    StudiesParams.parse(c.req.param());
    const { scenarioId } = StudiesQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const scenario = await getScenario(tx, scenarioId);
    if (scenario === null) throw ApiError.notFound('No such scenario in this tenant. Check the scenario id.');
    const resolved = await loadResolvedInputs(tx, scenarioId);
    if (resolved === null) throw ApiError.notFound('No such scenario in this tenant. Check the scenario id.');

    const summary = await loadInventorySummary(tx);
    const runs = await latestRunsByProblem(tx, scenarioId, STUDY_KINDS.map((s) => s.problem));
    const writes: StudyWrite[] = (await listStudyChangesets(tx, scenarioId)).flatMap((r) => {
      const n = parseStudyNote(r.note);
      return n === null ? [] : [{ study: n.study, runId: n.runId, at: r.at, writes: r.writes }];
    });
    // The engine is read only when a study write may back levers (a plan with none shows 0 of the total).
    const { values, ev } = await engine(tx, scenarioId, resolved);
    const view = buildStudiesView({
      studies: STUDY_KINDS,
      problems: new Set<string>(ProblemId.options),
      inventory: new Map<InventoryKind, { rows: number; at: string | null }>(summary.map((s) => [s.kind, { rows: s.rows, at: s.at }])),
      runs: new Map(runs.map((r) => [String(obj(r.spec).problem), runFactOf(r)])),
      scenarioVersion: scenario.version,
      hashes: await loadInventoryHashes(tx),
      writes,
      valueOf: (v, m) => values.get(m === '' ? v : `${v}[${m}]`),
      runRate: (lever) => (ev.has(engineCell('lev.rr', lever)) ? ev.get(engineCell('lev.rr', lever)) : 0),
      totalRunRate: ev.has(engineCell('res.tot_rr')) ? ev.get(engineCell('res.tot_rr')) : 0,
    });
    return c.json(checked('studies', StudiesView, view), 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });

  /**
   * `POST /api/t/:tenant/studies/footprint` (LOC-24): today's heads by role family and location, read from the scenario's own
   * cells (the study's data map) with the tenant's benchmark values in the location figures, and the run's family split
   * normalised. A read; POST only to carry the split. Reads only, every member.
   */
  app.post('/api/t/:tenant/studies/footprint', async (c) => {
    StudiesParams.parse(c.req.param());
    const body = FootprintTodayRequest.parse(await c.req.json());
    const { tx } = c.get('tenant');
    const scenario = await getScenario(tx, body.scenarioId);
    const resolved = scenario === null ? null : await loadResolvedInputs(tx, body.scenarioId);
    if (scenario === null || resolved === null) throw ApiError.notFound('No such scenario in this tenant. Check the scenario id.');
    const { ev } = await engine(tx, body.scenarioId, resolved);
    const today = todayHeads(await footprintCatalog(tx), (id) => (ev.has(id as never) ? ev.get(id as never) : null), body.split === undefined ? {} : { split: body.split });
    return c.json(checked('footprint', FootprintToday, today), 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });
}
