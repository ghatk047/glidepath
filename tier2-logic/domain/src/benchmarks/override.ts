/**
 * BMK-02: a tenant's own value for a global market benchmark, held as a member of the data-only tenant dimension
 * `bmk_override` (validation/data-dimensions.ts) and written as one structural change through `applyChangeset`.
 * Pure: the caller reads the stored member row and passes the author and the time.
 */
import type { JsonObject, JsonValue, StructuralChange } from '../changeset';
import { BMK_OVERRIDE_DIM, isIsoTimestamp } from '../validation';

/** What a `bmk_override` member's attrs hold: the value (in the benchmark's unit), who set it (user id) and when. */
export interface BenchmarkOverrideAttrs {
  readonly value: number;
  readonly by: string;
  readonly at: string;
}

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);

/**
 * The override a stored member's attrs describe; null when they are not a well-formed override (a finite value, the
 * user who set it, an ISO timestamp), as `benchmarkOverrideRowEntries` requires of every write.
 */
export function benchmarkOverrideOf(attrs: JsonValue | undefined): BenchmarkOverrideAttrs | null {
  if (!isObject(attrs)) return null;
  const { value, by, at } = attrs;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (typeof by !== 'string' || by.trim() === '' || !isIsoTimestamp(at)) return null;
  return { value, by, at };
}

/** The value in use: the tenant's override when it has one, else the published value. */
export const effectiveBenchmarkValue = (published: number, override: { readonly value: number } | null): number =>
  override === null ? published : override.value;

export interface BenchmarkOverrideInput {
  /** The benchmark id (market_benchmark.id), the member key. */
  readonly id: string;
  /** The benchmark's name, the member's label. */
  readonly label: string;
  /** The stored member row (`ChangesetTx.loadMemberRows` content), null when the tenant has no override. */
  readonly current: JsonObject | null;
  /** The new value, or null to go back to the published one. */
  readonly value: number | null;
  /** The user id that sets it. */
  readonly by: string;
  /** When (ISO 8601). */
  readonly at: string;
}

/**
 * The structural change that sets or resets the override: `insert` when the tenant has none, `set` when it has
 * another value, `delete` on reset. null when nothing changes (a reset without an override, or the same value
 * again). The stored row is the change's `old_value`, so a concurrent edit is caught as stale.
 */
export function benchmarkOverrideChange(input: BenchmarkOverrideInput): StructuralChange | null {
  const { id, label, current, value, by, at } = input;
  const stored = current === null ? null : benchmarkOverrideOf(current.attrs);
  if (value === null) {
    if (current === null) return null;
    return { target: 'structural', key: BMK_OVERRIDE_DIM, member_key: id, op: 'delete', old_value: current, new_value: null, note: 'Benchmark override reset' };
  }
  if (stored !== null && stored.value === value) return null;
  const attrs: JsonObject = { value, by, at };
  const sort = current !== null && typeof current.sort === 'number' ? current.sort : 0;
  return {
    target: 'structural',
    key: BMK_OVERRIDE_DIM,
    member_key: id,
    op: current === null ? 'insert' : 'set',
    old_value: current,
    new_value: { label, attrs, sort, active: true },
    note: 'Benchmark override',
  };
}
