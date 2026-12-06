import { listSolverRuns } from '@glidepath/data-access';
import type { SolverRunRecord, TenantTx } from '@glidepath/data-access';
import type { JsonValue } from '@glidepath/domain';
import { paramsHash } from './params-hash';

/**
 * The result cache key (03 section 4): `(problem, params hash, inputHash)`. `inputHash` is the engine's hash of
 * the scenario's inputs plus model version, so an unchanged scenario hashes alike.
 */
export interface CacheKey {
  readonly problem: string;
  readonly paramsHash: string;
  readonly inputHash: string;
}

/** A solver spec as stored in `solver_run.spec`: `{problem, params}`. */
export interface SpecLike {
  readonly problem: string;
  readonly params?: unknown;
}

/**
 * QNT-04: problems whose params hash also binds the tenant: their results are cached by params hash including the
 * tenant id (on top of the lookup itself, which only ever reads the tenant's own runs under RLS). The other problems
 * keep the key the demo cache warmer files its runs under.
 *
 * TEN-04: no cache entry is shared between tenants. The cache is the tenant's own finished `solver_run` rows: every
 * lookup (`findCachedRun`, `findLatestRun`, the worker's warmer) goes through `listSolverRuns`, which filters on the
 * transaction's tenant and the scenario (a tenant's own, by composite FK), with RLS on top. Two tenants with the same
 * inputs and params (same inputHash and params hash) therefore never answer each other; the route leak test proves it
 * on a copy of a tenant.
 */
export const TENANT_KEYED_PROBLEMS: readonly string[] = ['cvar_frontier', 'sobol', 'robust_plan', 'confidence', 'why_not', 'device_lifecycle', 'licence_mix', 'network_design', 'leaseback', 'location_plan'];

/** The key of `spec` on inputs `inputHash`; `tenantId` is bound into the params hash of a {@link TENANT_KEYED_PROBLEMS} problem. */
export const cacheKeyOf = (spec: SpecLike, inputHash: string, tenantId?: string): CacheKey => ({
  problem: spec.problem,
  paramsHash:
    tenantId !== undefined && TENANT_KEYED_PROBLEMS.includes(spec.problem)
      ? paramsHash({ tenant: tenantId, params: spec.params ?? null })
      : paramsHash(spec.params ?? null),
  inputHash,
});

/** How many of a scenario's newest finished runs a lookup looks through. */
export const CACHE_SCAN_LIMIT = 200;

/**
 * The key is stored on the run itself, next to the spec (`spec.cache`): `solver_run` has no column for it and
 * the cache is nothing but its finished runs. The contract's `SolverSpec` ignores the extra field.
 */
export function withCacheKey(spec: SpecLike, key: CacheKey, cachedFrom?: string): JsonValue {
  return {
    ...(spec as unknown as Record<string, JsonValue>),
    cache: { paramsHash: key.paramsHash, inputHash: key.inputHash, ...(cachedFrom ? { cachedFrom } : {}) },
  };
}

/** The key a stored spec carries, or null (a run enqueued without one). */
export function storedKey(spec: JsonValue): CacheKey | null {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) return null;
  const { problem, cache } = spec as { problem?: JsonValue; cache?: JsonValue };
  if (typeof problem !== 'string' || cache === null || typeof cache !== 'object' || Array.isArray(cache)) return null;
  const { paramsHash: p, inputHash: i } = cache as { paramsHash?: JsonValue; inputHash?: JsonValue };
  return typeof p === 'string' && typeof i === 'string' ? { problem, paramsHash: p, inputHash: i } : null;
}

const same = (a: CacheKey, b: CacheKey): boolean =>
  a.problem === b.problem && a.paramsHash === b.paramsHash && a.inputHash === b.inputHash;

/**
 * The newest finished (`done`) run of the tenant's scenario that carries `key`, or null. Failed and cancelled
 * runs are never reused. Runs that were themselves answered from the cache hold the same result, so they count.
 */
export async function findCachedRun(tx: TenantTx, scenarioId: string, key: CacheKey): Promise<SolverRunRecord | null> {
  const runs = await listSolverRuns(tx, { scenarioId, status: 'done', limit: CACHE_SCAN_LIMIT });
  return (
    runs.find((r) => {
      const k = storedKey(r.spec);
      return k !== null && same(k, key);
    }) ?? null
  );
}

/** What a lookup found: the run, and whether it was computed from the scenario's present inputs. */
export interface FoundRun {
  readonly run: SolverRunRecord | null;
  /** True: `run` carries the key of the present inputs (a cache hit). False: older inputs, or no run. */
  readonly current: boolean;
}

/**
 * Problems whose params change what the result is (`sensitivity`: a tornado, an elasticity or a spider), so a lookup
 * never answers one with a run of other params, even when it asks with none.
 */
export const LOOKUP_EXACT_PROBLEMS: readonly string[] = ['sensitivity'];

/**
 * True when a lookup for `spec` takes any params of its problem: it names none (`{}`, "whatever is held") and the
 * problem's params do not change the kind of result ({@link LOOKUP_EXACT_PROBLEMS}).
 */
export function lookupTakesAnyParams(spec: SpecLike): boolean {
  const params = spec.params;
  // RMO-11: a robust plan's `mode` alone only says which mode to look for, so it still takes any other params.
  const names = params !== null && typeof params === 'object' && !Array.isArray(params) ? Object.keys(params).filter((k) => !(spec.problem === 'robust_plan' && k === 'mode')) : [];
  const empty = params === undefined || params === null || names.length === 0;
  return empty && !LOOKUP_EXACT_PROBLEMS.includes(spec.problem);
}

/** RMO-11: the mode a stored robust_plan run was asked for (`bad_year` when it says none). */
const modeOf = (spec: JsonValue): string => {
  const params = spec !== null && typeof spec === 'object' && !Array.isArray(spec) ? (spec as { params?: JsonValue }).params : undefined;
  const mode = params !== null && typeof params === 'object' && !Array.isArray(params) ? (params as { mode?: JsonValue }).mode : undefined;
  return typeof mode === 'string' ? mode : 'bad_year';
};

/**
 * The newest finished run of the scenario for `(problem, params)`, read only (API-13): the newest one with the
 * present `inputHash` (`current`) when there is one, else the newest with any other hash (kept for display as
 * out of date), else none. `inputHash` null (no committed inputs hashed yet) finds only the out-of-date kind.
 * `tenantId` as for {@link cacheKeyOf} (the request's tenant). Writes nothing and enqueues nothing.
 *
 * A lookup with no params ({@link lookupTakesAnyParams}: the Cockpit tiles, the Path result, the Quant lab) finds the
 * scenario's most recent run of the problem whatever its params: the newest current one (a run started from Path or the
 * Quant lab with its own params shows on a revisit and on the Cockpit), else the newest out-of-date run with the same
 * params, else the newest out-of-date one with any.
 */
export async function findLatestRun(
  tx: TenantTx,
  scenarioId: string,
  spec: SpecLike,
  inputHash: string | null,
  tenantId?: string,
): Promise<FoundRun> {
  const wanted = cacheKeyOf(spec, inputHash ?? '', tenantId);
  const anyParams = lookupTakesAnyParams(spec);
  const runs = await listSolverRuns(tx, { scenarioId, status: 'done', limit: CACHE_SCAN_LIMIT });
  let older: SolverRunRecord | null = null;
  let olderAny: SolverRunRecord | null = null;
  for (const r of runs) {
    const k = storedKey(r.spec);
    if (k === null || k.problem !== wanted.problem) continue;
    // RMO-11: a lookup that names no params for a robust plan finds a plan of the mode it asked for (bad year when it says none).
    if (anyParams && spec.problem === 'robust_plan' && modeOf(r.spec) !== modeOf(spec as unknown as JsonValue)) continue;
    const sameParams = k.paramsHash === wanted.paramsHash;
    if (!sameParams && !anyParams) continue;
    if (inputHash !== null && k.inputHash === inputHash) return { run: r, current: true };
    if (sameParams) older ??= r;
    else olderAny ??= r;
  }
  return { run: older ?? olderAny, current: false };
}

/**
 * A finished run's result as a cache hit stores it: without the trace snapshot of the run that computed it (QNT-04),
 * which a new run never streamed.
 */
export function cachedResult(result: JsonValue): JsonValue {
  if (result === null || typeof result !== 'object' || Array.isArray(result) || !('trace' in result)) return result;
  return Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'trace')) as JsonValue;
}
