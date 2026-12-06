import { norm } from '../studies/catalogs';
import columnsFile from './columns.json';
import { DETECT_MIN_SCORE, MIN_PREFIX } from './limits';
import type { ColumnField, ColumnMatch, Detected, InventoryKind, KindCatalog, MappingResult } from './types';
import { INVENTORY_KINDS } from './types';

/** The column catalog of every kind (columns.json). */
export const COLUMN_CATALOG: Readonly<Record<InventoryKind, KindCatalog>> = columnsFile.kinds as unknown as Record<InventoryKind, KindCatalog>;

export const fieldsOf = (kind: InventoryKind): readonly ColumnField[] => COLUMN_CATALOG[kind].fields;
export const requiredOf = (kind: InventoryKind): readonly ColumnField[] => fieldsOf(kind).filter((f) => f.required);

const namesOf = (f: ColumnField): string[] => [f.id, f.label, ...f.synonyms].map(norm);

/**
 * Which of the file's headers is which field of `kind`. An exact match on a field's id, label or synonym wins, then a
 * header that starts with a synonym of at least four letters. A column serves one field. `override` (field → header)
 * is the person's choice and wins over the automatic match. `missing` lists the required fields left without a column.
 */
export function mapColumns(kind: InventoryKind, headers: readonly string[], override: Readonly<Record<string, string>> = {}): MappingResult {
  const used = new Set<number>();
  const found = new Map<string, ColumnMatch>();
  const fields = fieldsOf(kind);
  for (const f of fields) {
    const want = override[f.id];
    if (want === undefined || want === '') continue;
    const i = headers.indexOf(want);
    if (i < 0 || used.has(i)) continue;
    used.add(i);
    found.set(f.id, { column: headers[i]!, field: f.id, auto: false });
  }
  const pass = (accept: (header: string, names: readonly string[]) => boolean): void => {
    for (const f of fields) {
      if (found.has(f.id) || override[f.id] === '') continue;
      const names = namesOf(f);
      const i = headers.findIndex((h, idx) => !used.has(idx) && h.trim() !== '' && accept(norm(h), names));
      if (i < 0) continue;
      used.add(i);
      found.set(f.id, { column: headers[i]!, field: f.id, auto: true });
    }
  };
  pass((h, names) => names.includes(h));
  pass((h, names) => names.some((n) => n.length >= MIN_PREFIX && h.startsWith(n)));
  return {
    mapping: fields.flatMap((f) => (found.has(f.id) ? [found.get(f.id)!] : [])),
    missing: fields.filter((f) => f.required && !found.has(f.id)).map((f) => f.id),
  };
}

/**
 * What a file looks like: the share of each kind's required fields its headers match. The best kind wins when it
 * reaches 0.6 (ties go in the order site, asset, licence, usage, offer); below that, `kind` is null and the person picks.
 */
export function detectKind(headers: readonly string[]): Detected {
  let best: Detected = { kind: null, score: 0, matched: [] };
  let bestScore = -1;
  for (const kind of INVENTORY_KINDS) {
    const req = requiredOf(kind);
    const m = mapColumns(kind, headers);
    const matched = req.filter((f) => !m.missing.includes(f.id)).map((f) => f.id);
    const score = req.length === 0 ? 0 : matched.length / req.length;
    if (score > bestScore) {
      bestScore = score;
      best = { kind, score, matched };
    }
  }
  return best.score >= DETECT_MIN_SCORE ? best : { kind: null, score: best.score, matched: best.matched };
}

/** The downloadable template of a kind: the headers and two illustrative rows (required fields first). */
export function templateOf(kind: InventoryKind): { readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[] } {
  const fields = fieldsOf(kind).filter((f) => f.example !== undefined);
  return {
    headers: fields.map((f) => f.label),
    rows: [0, 1].map((i) => fields.map((f) => f.example?.[i] ?? '')),
  };
}

/** The template as csv text. */
export function templateCsv(kind: InventoryKind): string {
  const q = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const t = templateOf(kind);
  return `${[t.headers, ...t.rows].map((r) => r.map(q).join(',')).join('\n')}\n`;
}
