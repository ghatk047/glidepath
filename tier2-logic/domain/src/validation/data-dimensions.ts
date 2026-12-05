/**
 * Data-only tenant dimensions: tenant rows (`dimension_member`) that the model does not define. No formula
 * expands over them and the engine never sees them, so writing one moves no number and leaves the members hash
 * and every calc_run input hash as they are. They are still written as structural changes through
 * `applyChangeset` (audited, versioned, under RLS) like any tenant dimension.
 *
 * - the sourcing dimensions (SRC-02, ./sourcing);
 * - `bmk_override` (BMK-02): a tenant's own value for a global market benchmark (`market_benchmark`, manual
 *   migration 0009). member_key = the benchmark id, label = the benchmark's name, attrs `{ value, by, at }`:
 *   the value in the benchmark's unit, the user id that set it and when (ISO 8601).
 */
import type { JsonObject, JsonValue } from '../changeset';
import type { ValidationEntry } from './catalog';
import { SOURCING_DIMENSIONS, sourcingRowEntries } from './sourcing';
import { toCellKey } from './state';

/** The dimension holding a tenant's benchmark overrides (BMK-02). */
export const BMK_OVERRIDE_DIM = 'bmk_override';

/** Every data-only tenant dimension: the sourcing ones, then `bmk_override`. */
export const DATA_DIMENSIONS: readonly string[] = [...SOURCING_DIMENSIONS, BMK_OVERRIDE_DIM];

const DATA = new Set<string>(DATA_DIMENSIONS);

/** True for a data-only tenant dimension (sourcing, benchmark overrides). */
export const isDataDimension = (dim: string): boolean => DATA.has(dim);

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);

/** A canonical ISO 8601 UTC timestamp, as `Date.prototype.toISOString` writes it. */
export const isIsoTimestamp = (v: unknown): v is string =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;

/**
 * The problems of one `bmk_override` row as it will be stored, as VR04 errors (as for `sourcing_param`): `value`
 * must be a finite number, `by` a user id (non-empty) and `at` a canonical ISO timestamp, whichever write path
 * (the benchmarks route or a generic structural change) wrote it. Empty for a valid row or another dimension.
 */
export function benchmarkOverrideRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (dim !== BMK_OVERRIDE_DIM) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const problems: string[] = [];
  if (typeof attrs.value !== 'number' || !Number.isFinite(attrs.value)) problems.push('value must be a finite number');
  if (typeof attrs.by !== 'string' || attrs.by.trim() === '') problems.push('by must name the user who set it');
  if (!isIsoTimestamp(attrs.at)) problems.push('at must be an ISO 8601 timestamp');
  if (problems.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}

/** The problems of one data-dimension row as it will be stored (sourcing parameters, benchmark overrides). */
export function dataRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  return [...sourcingRowEntries(dim, memberKey, row), ...benchmarkOverrideRowEntries(dim, memberKey, row)];
}
