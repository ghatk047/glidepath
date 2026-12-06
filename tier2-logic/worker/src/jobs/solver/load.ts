import {
  getScenario,
  getSolverRun,
  getTenant,
  listScenarios,
  latestBadYearPlan,
  robustMixOf,
  loadInventoryMembers,
  loadMembers,
  loadModelDefs,
  loadResolvedInputs,
} from '@glidepath/data-access';
import type { ScenarioRecord, SolverRunRecord, TenantRow, TenantTx } from '@glidepath/data-access';
import type { JsonValue } from '@glidepath/domain';
import { assetRowsOf, engineOverrides, engineValues, isStale, licenceRowsOf, modelCacheKey, offerRowsOf, siteRowsOf, usageRowsOf } from '@glidepath/domain';
import { compile } from '@glidepath/engine';
import type { CellKey } from '@glidepath/engine';
import { SolverError, withDecisionBounds } from '@glidepath/solvers';
import type { ReferenceScenario, SolverModel, SolverSpec } from '@glidepath/solvers';
import { decisionBoundsFor } from '@glidepath/spec';
import type { ModelBundle } from '@glidepath/spec';
import { SolverJobError } from './types';
import type { SolverJobDeps } from './types';

/** What a solver job reads in its first transaction. */
export interface SolverJobInput {
  readonly run: SolverRunRecord;
  readonly spec: SolverSpec;
  readonly start: ScenarioRecord;
  readonly tenant: TenantRow;
  readonly bundle: ModelBundle;
  readonly model: SolverModel;
}

/**
 * Cell-valued parameters of each problem (`CellKey` in the contract's `SolverSpec`): single cells and lists. The
 * stored spec keeps the wire form a client sent (`res.net[]`), which `toSolverRun` parses and the result cache hashes.
 */
const CELL_PARAMS: Readonly<Record<string, { readonly one?: readonly string[]; readonly many?: readonly string[] }>> = {
  goal_seek: { one: ['var', 'output'] },
  breakeven: { one: ['output'], many: ['inputs'] },
  scenario_blend: { one: ['output'] },
  monte_carlo: { many: ['outputs'] },
  sensitivity: { many: ['outputs', 'inputs'] },
  cvar_frontier: { one: ['output'] },
  sobol: { one: ['output'], many: ['inputs'] },
  robust_plan: { one: ['output'] },
  confidence: { one: ['output'] },
};

const WIRE_SCALAR = /^[^[\]\s]+\[\]$/;

/** The engine's key of a cell (03 section 1): a scalar the wire names `id[]` is `id`; any other key is the same in both. */
export const engineCellKey = (cell: string): string => (WIRE_SCALAR.test(cell) ? cell.slice(0, -2) : cell);

/** WHY-01: the original plan a client sends is in the contract's change form (`key`, `member`); the solver takes engine cells. */
function whyNotParams(params: { readonly [key: string]: JsonValue }): { readonly [key: string]: JsonValue } {
  const original = params.original;
  if (original === null || typeof original !== 'object' || Array.isArray(original)) return params;
  const changes = (original as { readonly changes?: JsonValue }).changes;
  if (!Array.isArray(changes)) return params;
  const engine = changes.map((c) => {
    if (c === null || typeof c !== 'object' || Array.isArray(c) || typeof c.key !== 'string') return c;
    const member = typeof c.member === 'string' ? c.member : '';
    return { target: 'variable', cell: member === '' ? c.key : `${c.key}[${member}]`, value: c.value ?? null };
  });
  const metrics = (original as { readonly metrics?: JsonValue }).metrics;
  // metrics of a stored result are keyed by wire cell (`res.net[]`)
  const keyed =
    metrics !== null && typeof metrics === 'object' && !Array.isArray(metrics)
      ? Object.fromEntries(Object.entries(metrics).map(([k, v]) => [engineCellKey(k), v]))
      : metrics;
  return {
    ...params,
    original: { ...(original as { readonly [key: string]: JsonValue }), changes: engine, ...(keyed === undefined ? {} : { metrics: keyed }) },
  };
}

/**
 * QNT-04: a stored problem's parameters as the solvers take them, every cell-valued parameter in the engine's form
 * (as the server's `toEngineSpec` does for a quick run). Idempotent; everything else is passed as stored.
 */
export function toEngineParams(problem: string, params: { readonly [key: string]: JsonValue }): { readonly [key: string]: JsonValue } {
  if (problem === 'why_not') return whyNotParams(params);
  const cells = CELL_PARAMS[problem];
  if (cells === undefined) return params;
  const out: { [key: string]: JsonValue } = { ...params };
  for (const k of cells.one ?? []) {
    const v = params[k];
    if (typeof v === 'string') out[k] = engineCellKey(v);
  }
  for (const k of cells.many ?? []) {
    const v = params[k];
    if (Array.isArray(v)) out[k] = v.map((c) => (typeof c === 'string' ? engineCellKey(c) : c));
  }
  return out;
}

/**
 * `{problem, params}` from `solver_run.spec` (extra fields such as JOB-02's `cache` are ignored), with cell-valued
 * parameters in the engine's form ({@link toEngineParams}).
 */
export function specOf(run: SolverRunRecord): SolverSpec {
  const raw = run.spec;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SolverJobError('bad_spec', `Solver run ${run.id} has no problem in its spec.`);
  }
  const { problem, params } = raw as { readonly [key: string]: JsonValue };
  if (typeof problem !== 'string') throw new SolverJobError('bad_spec', `Solver run ${run.id} has no problem in its spec.`);
  return {
    problem,
    params:
      params !== null && typeof params === 'object' && !Array.isArray(params)
        ? toEngineParams(problem, params as { readonly [key: string]: JsonValue })
        : {},
  } as unknown as SolverSpec;
}

/**
 * RMO-11: a worst-case run is contrasted with a bad-year plan. The server names it (`compare.runId`, so the cached
 * result keys on it); its mix is read here, in the run's own tenant. A run enqueued without one takes the newest.
 */
async function badYearMix(tx: TenantTx, run: SolverRunRecord, spec: SolverSpec): Promise<{ runId: string; mix: { [key: string]: number } } | null> {
  const named = (spec.params as { compare?: { runId?: string } }).compare?.runId;
  if (typeof named === 'string') {
    const found = await getSolverRun(tx, named);
    const mix = found === null ? null : robustMixOf(found);
    return found === null || mix === null ? null : { runId: found.id, mix: { ...mix } };
  }
  const version = (run.spec as { run?: { scenarioVersion?: number } } | null)?.run?.scenarioVersion;
  const latest = await latestBadYearPlan(tx, run.scenario_id, version);
  return latest === null ? null : { runId: latest.run.id, mix: { ...latest.mix } };
}

/** Resolved inputs of a scenario as the engine's cell maps (`v_inputs_resolved`). */
async function resolvedMaps(
  tx: TenantTx,
  scenarioId: string,
): Promise<{ values: Map<CellKey, number>; overrides: Map<CellKey, number> }> {
  const resolved = await loadResolvedInputs(tx, scenarioId);
  if (resolved === null) {
    throw new SolverJobError('scenario_not_found', `Scenario ${scenarioId} is not visible to this job.`);
  }
  return { values: engineValues(resolved.values), overrides: engineOverrides(resolved.overrides) };
}

/**
 * Builds the solver's `SolverModel` for a run: the start scenario's resolved inputs (`v_inputs_resolved`,
 * pins included) evaluated once as the base, the tenant's active members, the stretch cap from the
 * tenant's stretch presets, and the decision bounds of the model version (SOL-12: `decisionBoundsFor`, generated
 * from docs/spec/reference/solvers_demo.py, so a job moves the same inputs within the same bounds as the
 * reference). Everything is read in the caller's transaction; the solver then runs without one.
 */
export async function loadSolverInput(tx: TenantTx, runId: string, deps: SolverJobDeps): Promise<SolverJobInput> {
  const run = await getSolverRun(tx, runId);
  if (run === null) throw new SolverJobError('run_not_found', `No solver run ${runId} in this tenant.`);
  let spec = specOf(run);
  if (spec.problem === 'robust_plan' && (spec.params as { mode?: string }).mode === 'worst_case') {
    const contrast = await badYearMix(tx, run, spec);
    const rest = Object.fromEntries(Object.entries(spec.params).filter(([k]) => k !== 'compare'));
    spec = { ...spec, params: contrast === null ? rest : { ...rest, compare: contrast } } as unknown as SolverSpec;
  }
  const start = await getScenario(tx, run.scenario_id);
  if (start === null) {
    throw new SolverJobError('scenario_not_found', `Start scenario ${run.scenario_id} is not visible to this job.`);
  }
  const tenant = await getTenant(tx);
  if (tenant === null) throw new SolverJobError('tenant_not_found', 'The tenant is not visible to this job.');
  const defs = await loadModelDefs(tx);
  if (defs === null) throw new SolverJobError('model_not_found', 'The tenant pins no readable model version.');
  const bundle = await deps.bundle(defs.modelVersion.semver);
  if (bundle === null) {
    throw new SolverJobError('model_not_found', `No spec bundle for model version ${defs.modelVersion.semver}.`);
  }
  const { members } = await loadMembers(tx);
  const compiled = deps.cache.getOrCompile(modelCacheKey(tenant.id, tenant.model_version_id, members), () =>
    compile(bundle, members),
  );

  const { values, overrides } = await resolvedMaps(tx, start.id);
  const wanted = new Set(deps.stretchPresets);
  const presets = (await listScenarios(tx)).filter((s) => s.kind === 'preset' && !s.archived && wanted.has(s.key));
  const stretch: ReadonlyMap<CellKey, number>[] = [];
  // The same presets are the Path scatter's reference points (SOL-13): a min_risk_mix result reports their net and risk.
  const references = new Map<string, ReferenceScenario>();
  for (const p of presets) {
    const resolved = await resolvedMaps(tx, p.id);
    stretch.push(resolved.values);
    references.set(p.key, resolved);
  }

  // DEV-17 and SLB-15: a tenant device or leaseback run reads the asset register it pinned; a changed register is a stale run.
  let studyData: SolverModel['studyData'];
  const dataParams = spec.problem === 'device_lifecycle' || spec.problem === 'leaseback' ? (spec.params as { data?: { source?: string; hashes?: { inv_asset?: string } } }).data : undefined;
  if (dataParams?.source === 'tenant') {
    const assets = await loadInventoryMembers(tx, 'asset');
    if (isStale(dataParams.hashes?.inv_asset, assets)) throw new SolverError('STALE_DATA', 'The data changed. Run again.');
    studyData = { assets: assetRowsOf(assets) };
  }
  // LIC-20: a tenant licence run reads the licences (and usage) it pinned; a changed upload is a stale run.
  const licParams = spec.problem === 'licence_mix' ? (spec.params as { data?: { source?: string; hashes?: { inv_licence?: string; inv_usage?: string } }; sampleUsage?: boolean }) : undefined;
  if (licParams?.data?.source === 'tenant') {
    const licences = await loadInventoryMembers(tx, 'licence');
    if (isStale(licParams.data.hashes?.inv_licence, licences)) throw new SolverError('STALE_DATA', 'The data changed. Run again.');
    if (licParams.sampleUsage === true) studyData = { licences: licenceRowsOf(licences) };
    else {
      const usage = await loadInventoryMembers(tx, 'usage');
      if (isStale(licParams.data.hashes?.inv_usage, usage)) throw new SolverError('STALE_DATA', 'The data changed. Run again.');
      studyData = { licences: licenceRowsOf(licences), usage: usageRowsOf(usage) };
    }
  }
  // TEL-16: a tenant network run reads the sites and price quotes it pinned; a changed upload is a stale run.
  const netParams = spec.problem === 'network_design' ? (spec.params as { data?: { source?: string; hashes?: { inv_site?: string; inv_offer?: string } } }) : undefined;
  if (netParams?.data?.source === 'tenant') {
    const sites = await loadInventoryMembers(tx, 'site');
    if (isStale(netParams.data.hashes?.inv_site, sites)) throw new SolverError('STALE_DATA', 'The data changed. Run again.');
    const offers = await loadInventoryMembers(tx, 'offer');
    if (isStale(netParams.data.hashes?.inv_offer, offers)) throw new SolverError('STALE_DATA', 'The data changed. Run again.');
    studyData = { sites: siteRowsOf(sites), offers: offerRowsOf(offers) };
  }

  const model: SolverModel = withDecisionBounds(
    {
      compiled,
      base: compiled.evaluate(values, overrides),
      bundle,
      members,
      ...(studyData === undefined ? {} : { studyData }),
      ...(stretch.length === 0 ? {} : { stretch }),
      ...(references.size === 0 ? {} : { references }),
    },
    decisionBoundsFor(bundle.specVersion),
  );
  return { run, spec, start, tenant, bundle, model };
}
