/**
 * UAT-07: what applying an upload would change (section 3.3): members matched by the key the import replaces them by,
 * line-level moves, and every tile and the tie before and after, both sides through the same view. Pure.
 */
import type { LocationCatalog } from '../location';
import { EDITABLE, catalogOf, effectiveMembers } from './effective';
import { SHARED, buildView } from './view';
import type { Leaf } from './view';
import type { InvMember, InventoryRejected, Json, StudyDataInput, StudyDataView, StudyDelta, StudyDeltaLine } from './types';

/** Most line-level changes listed. */
const MAX_DELTA_LINES = 50;
/** A count within this is the same (sample counts are rounded to whole units in the file). */
const COUNT_TOL = 0.5;
/** Money is the same within half a cent, or this share. */
const CENT_TOL = 0.005;
const MONEY_REL = 1e-6;
const REL = 1e-9;
/** The workbook writes a sample site once per site it stands for while that stays within the importer's member cap. */
const MAX_SITE_COPIES = 5000;
const COPY_DIGITS = 2;

const COUNT_ATTRS: ReadonlySet<string> = new Set(['count', 'owned', 'users', 'active', 'inactive']);
const MONEY_ATTRS: ReadonlySet<string> = new Set(['unit_cost', 'monthly', 'nbv', 'tax_wdv', 'unit_price', 'install']);
const BOOK_ATTRS: ReadonlySet<string> = new Set(['nbv', 'tax_wdv']);
/** The column of each study's table that counts units. */
const UNITS: Readonly<Record<string, string>> = { tel: 'sites', dev: 'units', lic: 'owned', slb: 'units' };

function sameAttr(name: string, a: Json | undefined, b: Json | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    const diff = Math.abs(a - b);
    if (COUNT_ATTRS.has(name)) return diff <= COUNT_TOL + REL;
    if (MONEY_ATTRS.has(name)) return diff <= Math.max(CENT_TOL, MONEY_REL * Math.abs(a)) + REL;
    return diff <= REL * Math.max(1, Math.abs(a));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameAttr(name, x, b[i] as Json));
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null && !Array.isArray(a) && !Array.isArray(b)) {
    const x = a as { readonly [k: string]: Json };
    const y = b as { readonly [k: string]: Json };
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameAttr(k, x[k], y[k]));
  }
  return a === b;
}

function sameMember(a: InvMember, b: InvMember): boolean {
  // A sample cohort under half a unit is written as 0 units, and the importer keeps no unit price for none.
  for (const k of ['count', 'owned']) {
    const before = a.attrs[k];
    if (b.attrs[k] === 0 && typeof before === 'number' && before <= COUNT_TOL) return true;
  }
  // `weight` is the sample's own: no file carries it.
  return [...new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])].every(
    (k) => k === 'weight' || sameAttr(k, a.attrs[k], b.attrs[k]) || (BOOK_ATTRS.has(k) && perUnit(a, k) !== undefined && sameAttr(k, perUnit(a, k), perUnit(b, k))),
  );
}

/**
 * A row's book or tax value over its count. A blank value is worked out by the importer from the whole units in the
 * sheet, so beside the sample's fractional count the same row differs only by that rounding.
 */
function perUnit(m: InvMember, key: string): number | undefined {
  const value = m.attrs[key];
  const count = m.attrs.count;
  return typeof value === 'number' && typeof count === 'number' && count > 0 ? value / count : undefined;
}

/** The sample sites as the workbook writes them: `<id>-01`, `<id>-02`, ... when all copies fit under the cap. */
function copiesOfSites(members: readonly InvMember[]): readonly InvMember[] {
  const copies = (m: InvMember): number => (typeof m.attrs.weight === 'number' ? Math.max(1, Math.round(m.attrs.weight)) : 1);
  if (members.reduce((n, m) => n + copies(m), 0) > MAX_SITE_COPIES) return members;
  return members.flatMap((m) => {
    const n = copies(m);
    if (n === 1) return [m];
    const attrs = Object.fromEntries(Object.entries(m.attrs).filter(([k]) => k !== 'weight'));
    return Array.from({ length: n }, (_, i) => ({ key: `${m.key}-${String(i + 1).padStart(COPY_DIGITS, '0')}`, label: m.label, attrs }));
  });
}

interface Line {
  group: string;
  label: string;
  units: number;
  value: number;
}

/** The view's lines (never folded) of a set of members: where each sits, its units and, for licences, its money. */
function linesOf(input: StudyDataInput, members: readonly InvMember[]): Map<string, Line> {
  const kind = EDITABLE[input.study]!;
  if (members.length === 0) return new Map();
  const { groups, leaves } = buildView({ ...input, members: { ...input.members, [kind]: members } });
  const names = new Map(groups.map((g) => [g.id, g.label]));
  const out = new Map<string, Line>();
  const value = (l: Leaf): number => (input.study === 'lic' ? (l.v.annual ?? 0) : 0);
  for (const leaf of leaves) {
    const id = JSON.stringify([leaf.group, leaf.line]);
    const line = out.get(id) ?? { group: names.get(leaf.group) ?? leaf.group, label: leaf.label, units: 0, value: 0 };
    line.units += leaf.v[UNITS[input.study]!] ?? 0;
    line.value += value(leaf);
    out.set(id, line);
  }
  return out;
}

const tilesOf = (before: StudyDataView, after: StudyDataView): StudyDelta['tiles'] =>
  before.tiles.flatMap((t) => {
    const next = after.tiles.find((x) => x.id === t.id);
    return next === undefined ? [] : [{ id: t.id, label: t.label, unit: t.unit, before: t.value, after: next.value }];
  });

export function studyDataDelta(input: StudyDataInput, after: readonly InvMember[], rejected: { count: number; first: InventoryRejected[] }): StudyDelta {
  const kind = EDITABLE[input.study];
  if (kind === null) throw new Error('studyDataDelta: Footprint has no members; use footprintDelta');
  const effective = effectiveMembers(input);
  const own = effective.members[kind] ?? [];
  const before = effective.source === 'sample' && kind === 'site' ? copiesOfSites(own) : own;
  const next = { ...input, members: { ...input.members, [kind]: after } };

  const old = new Map(before.map((m) => [m.key, m]));
  const neu = new Map(after.map((m) => [m.key, m]));
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  const movedBefore: InvMember[] = [];
  const movedAfter: InvMember[] = [];
  for (const m of after) {
    const was = old.get(m.key);
    if (was === undefined) added++;
    else if (sameMember(was, m)) {
      unchanged++;
      continue;
    } else {
      changed++;
      movedBefore.push(was);
    }
    movedAfter.push(m);
  }
  const gone = before.filter((m) => !neu.has(m.key));
  movedBefore.push(...gone);

  // The lines a moved member sits in, on either side, with the whole line's units before and after.
  const touched = new Set([...linesOf(input, movedBefore).keys(), ...linesOf(input, movedAfter).keys()]);
  const allBefore = linesOf(input, before);
  const allAfter = linesOf(input, after);
  const moves = [...touched].map((id) => {
    const a = allBefore.get(id);
    const b = allAfter.get(id);
    const line: StudyDeltaLine = {
      group: (b ?? a)!.group,
      label: (b ?? a)!.label,
      status: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed',
      before: a?.units ?? null,
      after: b?.units ?? null,
    };
    const size = input.study === 'lic' ? Math.abs((b?.value ?? 0) - (a?.value ?? 0)) : Math.abs((b?.units ?? 0) - (a?.units ?? 0));
    return { line, size };
  });
  moves.sort((a, b) => b.size - a.size || (a.line.label < b.line.label ? -1 : 1));

  const viewBefore = buildView(input).view;
  const viewAfter = buildView(next).view;
  return {
    from: effective.source,
    added,
    changed,
    removed: gone.length,
    unchanged,
    lines: moves.slice(0, MAX_DELTA_LINES).map((m) => m.line),
    moreLines: Math.max(0, moves.length - MAX_DELTA_LINES),
    tiles: tilesOf(viewBefore, viewAfter),
    reconcile: { before: viewBefore.reconcile, after: viewAfter.reconcile },
    rejected,
    alsoChanges: [...SHARED[input.study]],
  };
}

/** Footprint: one line per editable channel (`hc.us`, `hc.gcc`) whose heads move, with the tile and tie before and after. */
export function footprintDelta(input: StudyDataInput, values: Readonly<Record<'hc.us' | 'hc.gcc', number>>): StudyDelta {
  const catalog = catalogOf<LocationCatalog>(input);
  const next: StudyDataInput = { ...input, cell: (id) => (input.cell(id) === null ? null : ((values as Readonly<Record<string, number | undefined>>)[id] ?? input.cell(id))) };
  const lines: StudyDeltaLine[] = [];
  let changed = 0;
  let unchanged = 0;
  for (const [id, to] of Object.entries(values)) {
    const from = input.cell(id);
    const channel = Object.keys(catalog.today).find((c) => catalog.today[c] === id);
    if (from === null || channel === undefined) continue;
    if (Math.abs(to - from) <= REL * Math.max(1, Math.abs(from))) {
      unchanged++;
      continue;
    }
    changed++;
    const name = channel.replace(/_/g, ' ');
    lines.push({ group: catalog.locations.find((l) => l.channel === channel)?.label ?? name, label: name.charAt(0).toUpperCase() + name.slice(1), status: 'changed', before: from, after: to });
  }
  const before = buildView(input).view;
  const after = buildView(next).view;
  return {
    from: 'model',
    added: 0,
    changed,
    removed: 0,
    unchanged,
    lines,
    moreLines: 0,
    tiles: tilesOf(before, after),
    reconcile: { before: before.reconcile, after: after.reconcile },
    rejected: { count: 0, first: [] },
    alsoChanges: [],
  };
}
