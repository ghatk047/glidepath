import { canonicalJson } from '../bundle/build';
import type { JsonObject, StructuralChange } from '../changeset';
import type { InvMember } from './types';

/** The note of an import's changeset: `inventory:<kind> <file name>` (the Studies read it back). */
export const importNote = (kind: string, fileName: string): string => `inventory:${kind} ${fileName}`.replace(/\s+/g, ' ').slice(0, 280);

const sameRow = (a: JsonObject, b: JsonObject): boolean => canonicalJson([a.label, a.attrs, a.active]) === canonicalJson([b.label, b.attrs, b.active]);

/**
 * Replace a dimension's members with a new set, as structural changes: every current member that is not in the new
 * set is deleted, the rest are inserted or set (a member that is already identical is left alone). `current` is the
 * stored rows by member key (`{ label, attrs, sort, active }`), so each change carries its `old_value` and a
 * concurrent edit is caught as stale. The first change carries the note. One draft, `scenario_id: null` (tenant data).
 */
export function toChangeset(dim: string, current: ReadonlyMap<string, JsonObject>, members: readonly InvMember[], note: string): StructuralChange[] {
  const next = new Map(members.map((m) => [m.key, m]));
  const out: StructuralChange[] = [];
  for (const [key, row] of [...current].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (next.has(key)) continue;
    out.push({ target: 'structural', key: dim, member_key: key, op: 'delete', old_value: row, new_value: null });
  }
  let i = 0;
  for (const m of members) {
    const old = current.get(m.key) ?? null;
    const sort = old !== null && typeof old.sort === 'number' ? old.sort : i;
    const row: JsonObject = { label: m.label, attrs: m.attrs, sort, active: true };
    i++;
    if (old !== null && sameRow(old, row)) continue;
    out.push({ target: 'structural', key: dim, member_key: m.key, op: old === null ? 'insert' : 'set', old_value: old, new_value: row });
  }
  const first = out[0];
  if (first !== undefined) out[0] = { ...first, note };
  return out;
}
