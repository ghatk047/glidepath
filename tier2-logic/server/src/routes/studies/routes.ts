import { FootprintToday, FootprintTodayRequest, ProblemId, StudiesQuery, StudiesParams, StudiesView } from '@glidepath/api-contract';
import { loadInventorySummary } from '@glidepath/data-access';
import type { SolverRunRecord } from '@glidepath/data-access';
import { todayHeads } from '@glidepath/solvers';
import { STUDY_KINDS, buildStudiesView, engineCell, studyOf } from '@glidepath/domain';
import type { InventoryKind } from '@glidepath/domain';
import type { Hono } from 'hono';
import type { AppEnv } from '../../app/tenant';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { footprintCatalog } from '../solver/wave-plan';
import { scenarioCells } from './context';
import { registerStudyDataRoutes } from './data';
import { runFactOf } from './fact';
import { sourceOf, studyStates } from './participation';

export interface StudiesRoutesDeps {
  /** The spec bundle of the pinned model version: the engine reads `lev.rr` and `res.tot_rr` of the scenario. */
  specBundle: SpecBundleSource;
}

const studyProblem = (run: SolverRunRecord): string => String((run.spec as { problem?: unknown } | null)?.problem);

/**
 * `GET /api/t/:tenant/studies?scenarioId=` (STU-01, contract `studiesRoutes`): the five study tiles of a scenario and the
 * study-backed amount, from the tenant's inventory, the newest run of each study problem and the study changesets still in
 * place (domain `buildStudiesView`). The engine is read only for the backed levers' run-rate. Reads only, every member.
 */
export function registerStudiesRoutes(app: Hono<AppEnv>, deps: StudiesRoutesDeps): void {
  const cellsOf = scenarioCells(deps.specBundle);

  app.get('/api/t/:tenant/studies', async (c) => {
    StudiesParams.parse(c.req.param());
    const { scenarioId } = StudiesQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const cells = await cellsOf(tx, scenarioId);

    const summary = await loadInventorySummary(tx);
    // One derivation for the tiles and the toggle: a study switched off no longer counts its earlier writes.
    const states = await studyStates(tx, scenarioId, cells);
    const view = buildStudiesView({
      studies: STUDY_KINDS,
      problems: new Set<string>(ProblemId.options),
      inventory: new Map<InventoryKind, { rows: number; at: string | null }>(summary.map((s) => [s.kind, { rows: s.rows, at: s.at }])),
      runs: new Map(states.latest.map((r) => [studyProblem(r), runFactOf(r)])),
      scenarioVersion: cells.version,
      hashes: states.hashes,
      writes: states.writes,
      valueOf: cells.valueOf,
      runRate: (lever) => cells.cell(engineCell('lev.rr', lever)) ?? 0,
      totalRunRate: cells.cell(engineCell('res.tot_rr')) ?? 0,
    });
    const rows = new Map<string, number>(summary.map((s) => [s.kind, s.rows]));
    const tiles = view.tiles.map((t) => ({ ...t, source: sourceOf(studyOf(t.study)!, rows), participation: states.of.get(t.study)!.participation }));
    return c.json(checked('studies', StudiesView, { ...view, tiles }), 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });

  // UAT-09: the data behind a card and its Excel download.
  registerStudyDataRoutes(app, { cells: cellsOf });

  /**
   * `POST /api/t/:tenant/studies/footprint` (LOC-24): today's heads by role family and location, read from the scenario's own
   * cells (the study's data map) with the tenant's benchmark values in the location figures, and the run's family split
   * normalised. A read; POST only to carry the split. Reads only, every member.
   */
  app.post('/api/t/:tenant/studies/footprint', async (c) => {
    StudiesParams.parse(c.req.param());
    const body = FootprintTodayRequest.parse(await c.req.json());
    const { tx } = c.get('tenant');
    const cells = await cellsOf(tx, body.scenarioId);
    const today = todayHeads(await footprintCatalog(tx), cells.cell, body.split === undefined ? {} : { split: body.split });
    return c.json(checked('footprint', FootprintToday, today), 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
  });
}
