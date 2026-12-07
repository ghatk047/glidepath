/**
 * UAT-09 (docs/architecture/13_study_data.md section 5): the "In plan" toggle. Nothing is stored: the state is derived from
 * the scenario's `study:<id>:<run>` and `study-off:<id>:<run>` changesets. ON applies a current run (re-running first when
 * there is none), OFF restores the inputs the study wrote. Both write through `applyIntoDraft` → `applyChangeset()`.
 */
import { QuickSolverRunRequest, StudyDataParams, StudyParticipationRequest, StudyParticipationResponse } from '@glidepath/api-contract';
import type { QuickSolverSpec, SolverApplyResponse, StudyId, StudyParticipation } from '@glidepath/api-contract';
import {
  getSolverRun,
  latestRunsByProblem,
  listStudyChangeRows,
  listStudyChangesets,
  loadInventoryHashes,
  loadInventorySummary,
} from '@glidepath/data-access';
import type { SolverRunRecord, TenantTx } from '@glidepath/data-access';
import { ChangesetConflictError, STUDY_KINDS, offNote, parseStudyNote, participationOf, restoreStudyChanges, studyOf, writesSinceOff } from '@glidepath/domain';
import type { Change, StudyKind, StudyWrite } from '@glidepath/domain';
import { todayHeads } from '@glidepath/solvers';
import type { ModelBundle } from '@glidepath/spec';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../../app/tenant';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { metaOf } from '../solver/run';
import { footprintCatalog } from '../solver/wave-plan';
import { afterCommit } from '../write/hub';
import type { SessionHub } from '../write/hub';
import { applyIntoDraft, intoDraftContext } from '../write/into-draft';
import { LruModelCache } from '../write/model-cache';
import { runFactOf } from './fact';
import { scenarioCells } from './context';
import type { ScenarioCells } from './context';

type Json = { readonly [key: string]: unknown };
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export interface StudyState {
  readonly participation: StudyParticipation;
  /** The newest run of the study's problem on the scenario, and the run whose write is in place. */
  readonly latest: SolverRunRecord | null;
  readonly applied: SolverRunRecord | null;
}

export interface StudyStates {
  /** The study writes still counted (made after the study's last switch-off), newest first. */
  readonly writes: readonly StudyWrite[];
  readonly latest: readonly SolverRunRecord[];
  readonly hashes: Readonly<Record<string, string>>;
  readonly of: ReadonlyMap<StudyId, StudyState>;
}

/** Every study's toggle state on one scenario (the tiles and the toggle read the same derivation). */
export async function studyStates(tx: TenantTx, scenarioId: string, cells: ScenarioCells, studies: readonly StudyKind[] = STUDY_KINDS): Promise<StudyStates> {
  const latest = await latestRunsByProblem(tx, scenarioId, studies.map((s) => s.problem));
  const hashes = await loadInventoryHashes(tx);
  const all: StudyWrite[] = (await listStudyChangesets(tx, scenarioId, 200)).flatMap((r) => {
    const n = parseStudyNote(r.note);
    return n === null ? [] : [{ study: n.study, runId: n.runId, at: r.at, writes: r.writes }];
  });
  const counted: StudyWrite[] = [];
  const of = new Map<StudyId, StudyState>();
  for (const study of studies) {
    const own = all.filter((w) => w.study === study.id);
    const writes = own.length === 0 ? [] : writesSinceOff(own, await listStudyChangeRows(tx, scenarioId, study.id));
    counted.push(...writes);
    const newest = latest.find((r) => obj(r.spec).problem === study.problem) ?? null;
    // The applied run is loaded by its id: after a preset forked, it sits on the parent scenario.
    const applied = writes[0] === undefined ? null : await getSolverRun(tx, writes[0].runId);
    const detail = obj(obj(applied?.result).detail);
    const heads = study.id === 'loc' && applied !== null ? Object.values(obj(detail.today)).reduce<number>((n, v) => n + (finite(v) ?? 0), 0) : null;
    const participation = participationOf({
      study,
      writes,
      valueOf: cells.valueOf,
      latestRun: newest === null ? undefined : runFactOf(newest),
      appliedRun: applied === null ? undefined : runFactOf(applied),
      hashes,
      basisNow: study.basis === null ? null : cells.cell(study.basis.node),
      basisAtRun: finite(obj(detail.basis).value),
      ...(heads === null ? {} : { headsAtRun: heads, headsNow: todayHeads(await footprintCatalog(tx), cells.cell).total }),
    });
    // the run ids are the loader's own rows
    of.set(study.id, { participation: participation as StudyParticipation, latest: newest, applied });
  }
  counted.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return { writes: counted, latest, hashes, of };
}

// ------------------------------------------------------------------------------------------------ the route

export interface StudyRunner {
  readonly specBundle: SpecBundleSource;
  readonly hub?: SessionHub | undefined;
  /** The quick-run of `POST solver-runs/quick`: finished within the limit, else a worker job (`queued`). */
  readonly runStudyQuick: (c: Context<AppEnv>, scenarioId: string, spec: QuickSolverSpec) => Promise<SolverRunRecord>;
  /** The apply of `POST solver-runs/:id/apply`; `adjust` may add to or replace the run's changes. */
  readonly applyRun: (
    c: Context<AppEnv>,
    run: SolverRunRecord,
    clientRequestId: string,
    adjust: (changes: readonly Change[], bundle: ModelBundle) => Promise<Change[]>,
  ) => Promise<SolverApplyResponse>;
  readonly conflict: (c: Context<AppEnv>, err: ChangesetConflictError) => Response;
  /** The solver routes' error mapping. */
  readonly guard: (c: Context<AppEnv>, fn: () => Promise<Response>) => Promise<Response>;
}

/** Where the study's data comes from now: the tenant's rows of the kind an upload replaces, else the sample. */
export const sourceOf = (study: StudyKind, rows: ReadonlyMap<string, number>): 'tenant' | 'sample' | 'model' => {
  const kind = study.requires[0];
  return kind === undefined ? 'model' : (rows.get(kind) ?? 0) > 0 ? 'tenant' : 'sample';
};

/** A stored run solved the data held now: the same source, and every upload it pinned unchanged. */
function dataCurrent(study: StudyKind, run: SolverRunRecord, rows: ReadonlyMap<string, number>, hashes: Readonly<Record<string, string>>): boolean {
  const source = sourceOf(study, rows);
  if (source === 'model') return true;
  const params = obj(obj(run.spec).params);
  const data = obj(params.data);
  if (data.source !== source) return false;
  if (study.id === 'lic' && source === 'tenant' && (params.sampleUsage === true) !== ((rows.get('usage') ?? 0) === 0)) return false;
  return Object.entries(obj(data.hashes)).every(([dim, h]) => hashes[dim] === h);
}

/** What `withTenantDefaults` and this route fill: everything else in a run's params is a person's setting. */
const FILLED = new Set(['data', 'catalog', 'basis', 'planYear', 'sampleUsage']);

/** The spec of a re-run: the settings of the last run, on the data held now. */
function rerunSpec(study: StudyKind, last: SolverRunRecord | null, rows: ReadonlyMap<string, number>): QuickSolverSpec {
  const settings = Object.fromEntries(Object.entries(obj(obj(last?.spec).params)).filter(([k]) => !FILLED.has(k)));
  const source = sourceOf(study, rows);
  const data = source === 'model' ? {} : { data: { source }, ...(study.id === 'lic' && source === 'tenant' && (rows.get('usage') ?? 0) === 0 ? { sampleUsage: true } : {}) };
  return QuickSolverRunRequest.shape.spec.parse({ problem: study.problem, params: { ...settings, ...data } });
}

const cellId = (key: string, member: string): string => JSON.stringify([key, member]);
const setOf = (key: string, member: string, value: number): Change => ({ target: 'variable', key, member_key: member, op: 'set', new_value: value });

/**
 * The changes ON writes. A cash input the study already holds is rebased (the solver adds its cash to the current value,
 * which carries the last apply). Every hand-off input the run leaves alone is set to its current value (the "pin"), so ON
 * always leaves a write that names this run.
 */
async function onChanges(tx: TenantTx, study: StudyKind, run: SolverRunRecord, cells: ScenarioCells, changes: readonly Change[], bundle: ModelBundle): Promise<Change[]> {
  const out = new Map(changes.map((c) => [cellId(c.key, c.member_key), c]));
  if (study.handoff.cash.length > 0) {
    const held = restoreStudyChanges(await listStudyChangeRows(tx, run.scenario_id, study.id), study.id, cells.valueOf).changes;
    const found = finite(obj(obj(obj(obj(run.result).detail).plans).leaseback).cashNow) ?? 0;
    for (const e of study.handoff.cash) {
      const before = held.find((c) => c.key === e.var && c.member_key === e.member)?.new_value;
      if (typeof before !== 'number') continue;
      const def = bundle.variables.find((v) => v.id === e.var);
      const to = Math.min(def?.max ?? Infinity, Math.max(def?.min ?? -Infinity, before + Math.max(0, found)));
      out.set(cellId(e.var, e.member), setOf(e.var, e.member, to));
    }
  }
  const inputs = [
    ...study.handoff.savings.flatMap((e) => [e.var, ...(e.ot === undefined ? [] : [e.ot])].map((v) => ({ var: v, member: e.member ?? e.lever }))),
    ...study.handoff.cash,
  ];
  for (const i of inputs) {
    const now = cells.valueOf(i.var, i.member);
    if (now !== undefined && !out.has(cellId(i.var, i.member))) out.set(cellId(i.var, i.member), setOf(i.var, i.member, now));
  }
  return [...out.values()];
}

export function registerParticipationRoute(app: Hono<AppEnv>, runner: StudyRunner): void {
  const cellsOf = scenarioCells(runner.specBundle);
  const cache = new LruModelCache();
  const PRIVATE = { 'cache-control': 'private, no-cache', vary: 'Cookie' } as const;

  app.post('/api/t/:tenant/studies/:study/participation', (c) =>
    runner.guard(c, async () => {
      const { study: id } = StudyDataParams.parse(c.req.param());
      const req = StudyParticipationRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const study = studyOf(id)!;
      const cells = await cellsOf(t.tx, req.scenarioId);
      const net = cells.cell('res.net');
      const answer = (status: 200 | 202, body: Record<string, unknown>) =>
        c.json(checked('study participation', StudyParticipationResponse, { scenarioId: req.scenarioId, runId: null, changesetId: null, net: { from: net, to: net }, ...body }), status, PRIVATE);

      if (!req.on) {
        const restore = restoreStudyChanges(await listStudyChangeRows(t.tx, req.scenarioId, id), id, cells.valueOf);
        // Inputs changed by hand are left as they are; the contract has no field for them, so they are logged.
        if (restore.warnings.length > 0) c.get('log').info('study switched off with inputs changed by hand', { study: id, warnings: restore.warnings });
        if (restore.changes.length === 0 || restore.runId === null) return answer(200, { state: 'off' });
        const ctx = await intoDraftContext(t.tx, t, { specBundle: runner.specBundle, cache });
        let into;
        try {
          into = await applyIntoDraft(ctx, { scenarioId: req.scenarioId, baseVersion: cells.version, changes: restore.changes, note: offNote(id, restore.runId), clientRequestId: req.clientRequestId });
        } catch (err) {
          if (err instanceof ChangesetConflictError) return runner.conflict(c, err);
          throw err;
        }
        const hub = runner.hub;
        if (hub) afterCommit(c, () => into.notice(hub));
        return answer(200, {
          state: 'off',
          scenarioId: into.scenarioId,
          ...(into.res.forkedFrom === undefined ? {} : { forkedFrom: into.res.forkedFrom }),
          runId: restore.runId,
          changesetId: into.res.changesetId,
          net: { from: net, to: (into.result.outputs as Record<string, number>)['res.net[]'] ?? null },
        });
      }

      const rows = new Map<string, number>((await loadInventorySummary(t.tx)).map((s) => [s.kind, s.rows]));
      const states = await studyStates(t.tx, req.scenarioId, cells, [study]);
      const { participation, latest, applied } = states.of.get(id)!;

      /** A run solved on this version and this data, newer than the one in place. */
      const waiting =
        latest !== null &&
        latest.id !== participation.appliedRunId &&
        (applied === null || latest.created_at > applied.created_at) &&
        metaOf(latest.spec).scenarioVersion === cells.version &&
        dataCurrent(study, latest, rows, states.hashes);
      let run = waiting && latest.status === 'done' ? latest : null;
      if (waiting && (latest.status === 'queued' || latest.status === 'running')) return answer(202, { state: 'running', runId: latest.id });
      if (run === null) {
        // On and current with nothing newer to apply: nothing to write.
        if (participation.state === 'on') return answer(200, { state: 'on', runId: participation.appliedRunId });
        run = await runner.runStudyQuick(c, req.scenarioId, rerunSpec(study, latest ?? applied, rows));
        if (run.status !== 'done') return answer(202, { state: 'running', runId: run.id });
      }
      const done = run;
      let res: SolverApplyResponse;
      try {
        res = await runner.applyRun(c, done, req.clientRequestId, (changes, bundle) => onChanges(t.tx, study, done, cells, changes, bundle));
      } catch (err) {
        if (err instanceof ChangesetConflictError) return runner.conflict(c, err);
        throw err;
      }
      return answer(200, {
        state: 'on',
        scenarioId: res.scenarioId,
        ...(res.forkedFrom === undefined ? {} : { forkedFrom: res.forkedFrom }),
        runId: done.id,
        changesetId: res.changesetId,
        net: { from: net, to: res.net.to },
      });
    }),
  );
}
