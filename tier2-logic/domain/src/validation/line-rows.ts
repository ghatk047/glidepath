/**
 * UAT-02: a baseline line's addressability and confidence are edited in place (Baseline line table), as a merged
 * structural change of its line_item row. The database only checks the addressability's foreign key, and nothing
 * checks the confidence, so `applyChangeset` checks both here before anything is written: the addressability tag
 * must be one of the tenant's `addr_tag` members and the confidence one of the spec's grades (`H`, `M`, `L`, as
 * schema.json `line_item.confidence`). Only the columns a change moves are checked (all of them on an insert), so a
 * stored line is never refused for a value it already had.
 */
import type { Member } from '@glidepath/spec';
import type { JsonObject, JsonValue } from '../changeset';
import type { ValidationEntry } from './catalog';
import { toCellKey } from './state';

/** The line_item columns checked here. */
export const LINE_ADDR_COLUMN = 'addr_tag';
export const LINE_CONFIDENCE_COLUMN = 'confidence';

/** Confidence grades of a line (schema.json `line_item.confidence`: H/M/L). */
export const LINE_CONFIDENCE_GRADES: readonly string[] = ['H', 'M', 'L'];

const moved = (row: JsonObject, current: JsonObject | null, column: string): JsonValue | undefined => {
  const next = row[column];
  if (next === undefined) return undefined;
  if (current !== null && current[column] === next) return undefined;
  return next;
};

/**
 * The problems of one line_item row as it will be stored, as VR04 errors (a value outside its allowed set):
 * `addr_tag` not an `addr_tag` member (checked only when the tenant's members carry that dimension) and
 * `confidence` not a grade. `current` is the stored row (null on an insert). Empty for a valid row.
 */
export function lineRowEntries(
  memberKey: string,
  row: JsonObject,
  current: JsonObject | null,
  addrTags: readonly Member[] | undefined,
): ValidationEntry[] {
  const problems: string[] = [];
  const addr = moved(row, current, LINE_ADDR_COLUMN);
  if (addr !== undefined && addrTags !== undefined && addrTags.length > 0) {
    if (typeof addr !== 'string' || !addrTags.some((t) => t.id === addr)) {
      problems.push(`addressability '${String(addr)}' is not one of ${addrTags.map((t) => t.id).join(', ')}`);
    }
  }
  const conf = moved(row, current, LINE_CONFIDENCE_COLUMN);
  if (conf !== undefined && (typeof conf !== 'string' || !LINE_CONFIDENCE_GRADES.includes(conf))) {
    problems.push(`confidence '${String(conf)}' is not one of ${LINE_CONFIDENCE_GRADES.join(', ')}`);
  }
  if (problems.length === 0) return [];
  const cell = toCellKey('line', memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}
