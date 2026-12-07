/**
 * UAT-07: one study's data summarised by group and line, with totals tiles and the tie to the model (section 2). It uses
 * the solvers' own maths (end-user EAC, the network bill, the entitlement cost, today's heads), so the tie is exact.
 * Nothing is forced: what the data does not itemise is the signed remainder. Pure.
 */
import { curveOf, fleetsFrom, todayOf } from '../devices';
import type { AssetRow, DeviceCatalog } from '../devices';
import { residualAt } from '../leaseback';
import type { LeasebackCatalog, LeasebackClass } from '../leaseback';
import { todayHeads } from '../location';
import type { LocationCatalog } from '../location';
import type { NetworkCatalog } from '../network';
import { BASIS, EDITABLE, USD_PER_M, catalogOf, effectiveMembers, straightLine } from './effective';
import type {
  AssetViewCatalog,
  InvMember,
  InventoryKind,
  Json,
  Members,
  StudyDataColumn,
  StudyDataGroup,
  StudyDataInput,
  StudyDataLine,
  StudyDataTile,
  StudyDataUnit,
  StudyDataValues,
  StudyDataView,
  StudyId,
  StudyReconcile,
} from './types';

const MONTHS = 12;
/** Most lines a group lists; the rest fold into one "Other" line. */
const MAX_LINES = 12;
/** Two sums of the same figures agree (relative). */
const SUM_TOL = 1e-9;

const near = (a: number, b: number): boolean => Math.abs(a - b) <= SUM_TOL * Math.max(1, Math.abs(a), Math.abs(b));

export const SHARED: Readonly<Record<StudyId, readonly StudyId[]>> = { tel: [], dev: ['slb'], lic: [], slb: ['dev'], loc: [] };
const READS: Readonly<Record<StudyId, readonly InventoryKind[]>> = { tel: ['site', 'offer'], dev: ['asset'], lic: ['licence', 'usage'], slb: ['asset'], loc: [] };
const REGIONS: Readonly<Record<string, string>> = { na: 'North America', latam: 'Latin America', eu: 'Europe', mea: 'Middle East and Africa', in: 'India', apac: 'Asia Pacific' };
const FAMILIES: Readonly<Record<string, string>> = { dc: 'Data centre', network: 'Network', facility: 'Facility', end_user: 'End-user' };
const FAMILY_ORDER: readonly string[] = ['dc', 'network', 'facility', 'end_user'];

// ------------------------------------------------------------------------------------------------ the grouped table

/** A column of the table. A `per` column is a ratio of two hidden or shown sums (an average), the others are sums. */
interface Column extends StudyDataColumn {
  readonly per?: readonly [string, string];
}

/** One contribution to a line: sums by column id (null: the column does not apply). */
export interface Leaf {
  readonly group: string;
  readonly line: string;
  readonly label: string;
  readonly sub?: string;
  readonly v: Readonly<Record<string, number | null>>;
}

interface Shape {
  readonly columns: readonly Column[];
  readonly leaves: readonly Leaf[];
  readonly groups: readonly { readonly id: string; readonly label: string; readonly icon?: string }[];
  /** The column lines are ordered by, largest first, and the label of the folded rest. */
  readonly order: string;
  readonly other: string;
}

type Sums = Record<string, number | null>;

const add = (into: Sums, v: Readonly<Record<string, number | null>>): Sums => {
  for (const [k, x] of Object.entries(v)) into[k] = x === null ? (into[k] ?? null) : (into[k] ?? 0) + x;
  return into;
};

const valuesOf = (columns: readonly Column[], sums: Sums): StudyDataValues =>
  Object.fromEntries(
    columns.map((c) => {
      if (c.per === undefined) return [c.id, sums[c.id] ?? null];
      const n = sums[c.per[0]] ?? null;
      const d = sums[c.per[1]] ?? 0;
      return [c.id, n === null || d === 0 ? null : n / d];
    }),
  );

function table(shape: Shape): { columns: StudyDataColumn[]; groups: StudyDataGroup[]; totals: StudyDataValues } {
  const totals: Sums = {};
  const groups: StudyDataGroup[] = [];
  for (const g of shape.groups) {
    const lines = new Map<string, { leaf: Leaf; sums: Sums }>();
    const own: Sums = {};
    for (const leaf of shape.leaves) {
      if (leaf.group !== g.id) continue;
      const line = lines.get(leaf.line) ?? { leaf, sums: {} };
      add(line.sums, leaf.v);
      lines.set(leaf.line, line);
      add(own, leaf.v);
      add(totals, leaf.v);
    }
    if (lines.size === 0) continue;
    const sorted = [...lines.values()].sort((a, b) => (b.sums[shape.order] ?? 0) - (a.sums[shape.order] ?? 0) || (a.leaf.line < b.leaf.line ? -1 : 1));
    const shown: StudyDataLine[] = sorted.slice(0, MAX_LINES).map((l) => ({ id: l.leaf.line, label: l.leaf.label, ...(l.leaf.sub === undefined ? {} : { sub: l.leaf.sub }), values: valuesOf(shape.columns, l.sums) }));
    const rest = sorted.slice(MAX_LINES);
    if (rest.length > 0) shown.push({ id: 'other', label: shape.other, values: valuesOf(shape.columns, rest.reduce<Sums>((s, l) => add(s, l.sums), {})) });
    groups.push({ id: g.id, label: g.label, ...(g.icon === undefined ? {} : { icon: g.icon }), values: valuesOf(shape.columns, own), lines: shown, moreLines: rest.length });
  }
  return { columns: shape.columns.map(({ id, label, unit, total }) => ({ id, label, unit, total })), groups, totals: valuesOf(shape.columns, totals) };
}

const column = (id: string, label: string, unit: StudyDataUnit, per?: readonly [string, string]): Column => ({ id, label, unit, total: per === undefined, ...(per === undefined ? {} : { per }) });

// ------------------------------------------------------------------------------------------------ the register

const num = (v: Json | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: Json | undefined): string => (typeof v === 'string' ? v : '');

interface AssetLine extends AssetRow {
  readonly make: string;
  readonly model: string;
  readonly nbv?: number;
  readonly tax_wdv?: number;
}

/** The asset members the register readers accept (as domain `assetLinesOf`: a count above 0, known ownership). */
function assetLines(members: readonly InvMember[]): AssetLine[] {
  return members.flatMap((m) => {
    const a = m.attrs;
    const year = num(a.year);
    const count = num(a.count);
    const cost = num(a.unit_cost);
    const own = a.ownership;
    if (typeof a.class !== 'string' || year === undefined || count === undefined || count <= 0 || cost === undefined || (own !== 'own' && own !== 'lease' && own !== 'daas')) return [];
    const monthly = num(a.monthly);
    const tickets = num(a.tickets);
    const nbv = num(a.nbv);
    const wdv = num(a.tax_wdv);
    return [{
      class: a.class,
      year,
      count,
      unit_cost: cost,
      ownership: own,
      make: text(a.make),
      model: text(a.model),
      ...(monthly === undefined ? {} : { monthly }),
      ...(tickets === undefined ? {} : { tickets }),
      ...(nbv === undefined || nbv < 0 ? {} : { nbv }),
      ...(wdv === undefined || wdv < 0 ? {} : { tax_wdv: wdv }),
    }];
  });
}

interface Valued {
  readonly row: AssetLine;
  readonly cls: LeasebackClass;
  readonly age: number;
  /** Dollars. */
  readonly cost: number;
  readonly nbv: number;
  readonly residual: number;
  readonly wdv: number;
  readonly depreciation: number;
}

/** Each cohort's book, market and tax value. Ages count from the newest purchase year in the register, as the solvers do. */
function valued(rows: readonly AssetLine[], classes: ReadonlyMap<string, LeasebackClass>, asOf: number): Valued[] {
  return rows.flatMap((row) => {
    const cls = classes.get(row.class);
    if (cls === undefined) return [];
    const age = Math.max(0, asOf - row.year);
    const cost = row.count * (row.unit_cost > 0 ? row.unit_cost : cls.price);
    return [{
      row,
      cls,
      age,
      cost,
      nbv: row.nbv ?? straightLine(cost, age, cls.book_life),
      residual: cost * residualAt(cls, age),
      wdv: row.tax_wdv ?? straightLine(cost, age, cls.tax_life),
      depreciation: age < cls.book_life ? cost / cls.book_life : 0,
    }];
  });
}

const sumOf = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);
const modelName = (row: AssetLine): string => [row.make, row.model].filter((x) => x !== '').join(' ');

// ------------------------------------------------------------------------------------------------ per study

interface Built extends Shape {
  readonly tiles: readonly (readonly [id: string, label: string, unit: StudyDataUnit, value: number | null, ties?: boolean])[];
  readonly measure: { readonly id: string; readonly label: string; readonly unit: StudyDataUnit };
  /** The model node(s) and their value; a string is why there is nothing to tie to. */
  readonly model: { ids: string[]; label: string; value: number } | string;
  readonly note?: string;
  readonly sharedTie?: StudyReconcile['sharedTie'];
  readonly asOf?: number;
  readonly warnings?: readonly string[];
}

type Build = (input: StudyDataInput, members: Members, tenant: boolean) => Built;

const basisOf = (input: StudyDataInput, basis: { readonly node: string; readonly label: string }): Built['model'] => {
  const value = input.cell(basis.node);
  return value === null ? `This model has no ${basis.node}` : { ids: [basis.node], label: basis.label, value };
};

const network: Build = (input, members) => {
  const catalog = catalogOf<NetworkCatalog>(input);
  const leaves: Leaf[] = [];
  for (const m of members.site ?? []) {
    const a = m.attrs;
    const kind = text(a.kind);
    const region = text(a.region);
    const users = num(a.users);
    if (kind === '' || region === '' || users === undefined) continue;
    const weight = num(a.weight) ?? 1;
    const circuits = (Array.isArray(a.circuits) ? a.circuits : []) as readonly { readonly mbps?: number; readonly monthly?: number }[];
    leaves.push({
      group: kind,
      line: region,
      label: REGIONS[region] ?? region,
      v: {
        sites: weight,
        users: weight * users,
        circuits: weight * circuits.length,
        mbps: weight * sumOf(circuits, (c) => c.mbps ?? 0),
        bill: (weight * sumOf(circuits, (c) => c.monthly ?? 0) * MONTHS) / USD_PER_M,
      },
    });
  }
  const known = catalog.kinds.map((k) => ({ id: k.id, label: k.label }));
  const unknown = [...new Set(leaves.map((l) => l.group))].filter((g) => !known.some((k) => k.id === g)).map((g) => ({ id: g, label: g }));
  const total = (k: string): number => sumOf(leaves, (l) => l.v[k] ?? 0);
  return {
    columns: [column('sites', 'Sites', 'count'), column('users', 'Users', 'count'), column('circuits', 'Circuits', 'count'), column('mbps', 'Mbps', 'mbps'), column('bill', 'Annual bill', 'usd_m')],
    leaves,
    groups: [...known, ...unknown],
    order: 'bill',
    other: 'Other',
    tiles: [['sites', 'Sites', 'count', total('sites')], ['users', 'Users', 'count', total('users')], ['circuits', 'Circuits', 'count', total('circuits')], ['bill', 'Annual bill', 'usd_m', total('bill'), true]],
    measure: { id: 'bill', label: 'Annual bill', unit: 'usd_m' },
    model: basisOf(input, BASIS.tel),
  };
};

function register(input: StudyDataInput, members: Members) {
  const catalog = catalogOf<AssetViewCatalog>(input);
  const classes = new Map((catalog.classes as readonly LeasebackClass[]).map((c) => [c.id, c]));
  const rows = assetLines(members.asset ?? []);
  const asOf = rows.length === 0 ? input.asOf : rows.reduce((m, r) => Math.max(m, r.year), -Infinity);
  const all = valued(rows, classes, asOf);
  const endUser = all.filter((x) => x.cls.family === 'end_user');
  /** End-user book value as each card counts it, $M: Devices the whole register, Leaseback what is owned. */
  const endUserBook = { dev: sumOf(endUser, (x) => x.nbv) / USD_PER_M, slb: sumOf(endUser.filter((x) => x.row.ownership === 'own'), (x) => x.nbv) / USD_PER_M };
  return { catalog, classes, rows, all, asOf, endUserBook };
}

const sharedTie = (study: StudyId, label: string, value: number, own: number): StudyReconcile['sharedTie'] => ({ study, label, value, same: near(value, own) });

const devices: Build = (input, members, tenant) => {
  const { catalog, classes, rows, all, asOf, endUserBook } = register(input, members);
  const d = (catalog as DeviceCatalog).defaults;
  const econ = { r: d.discountRate, energyPrice: d.energyPrice, loadedHourly: d.loadedHourly };
  // Today's cost per end-user class at default settings; a line takes its share of the class by units.
  const perUnit = new Map(
    fleetsFrom(rows, classes)
      .filter((f) => f.cls.family === 'end_user')
      .map((f) => [f.cls.id, todayOf(f, curveOf(f), econ, f.cls.current_cycle).eac]),
  );
  const leaves = all.map((x): Leaf => {
    const eac = perUnit.get(x.cls.id);
    return {
      group: x.cls.id,
      line: `${x.row.make}|${x.row.model}`,
      label: modelName(x.row) || 'Unspecified model',
      v: {
        units: x.row.count,
        ageUnits: x.row.count * x.age,
        cost: x.cost / USD_PER_M,
        book: x.nbv / USD_PER_M,
        residual: x.residual / USD_PER_M,
        depreciation: x.depreciation / USD_PER_M,
        annual: eac === undefined ? null : (x.row.count * eac) / USD_PER_M,
      },
    };
  });
  const groups = [...classes.values()]
    .sort((a, b) => Number(b.family === 'end_user') - Number(a.family === 'end_user'))
    .map((c) => ({ id: c.id, label: c.label, icon: c.icon }));
  const total = (k: string): number => sumOf(leaves, (l) => l.v[k] ?? 0);
  return {
    columns: [
      column('units', 'Units', 'count'),
      column('age', 'Avg age', 'years', ['ageUnits', 'units']),
      column('cost', 'Purchase cost', 'usd_m'),
      column('book', 'Net book value', 'usd_m'),
      column('residual', 'Residual value', 'usd_m'),
      column('depreciation', 'Depreciation / yr', 'usd_m'),
      column('annual', 'Annual cost', 'usd_m'),
    ],
    leaves,
    groups,
    order: 'units',
    other: 'Other models',
    tiles: [
      ['units', 'Units', 'count', total('units')],
      ['book', 'Net book value', 'usd_m', total('book')],
      ['residual', 'Residual value', 'usd_m', total('residual')],
      ['depreciation', 'Depreciation / yr', 'usd_m', total('depreciation')],
      ['annual', 'Annual cost', 'usd_m', total('annual'), true],
    ],
    measure: { id: 'annual', label: 'Annual cost', unit: 'usd_m' },
    model: basisOf(input, BASIS.dev),
    note: 'Book value is not in the model',
    sharedTie: tenant ? sharedTie('slb', 'Leaseback end-user book value', endUserBook.slb, endUserBook.dev) : null,
    asOf,
  };
};

const leaseback: Build = (input, members, tenant) => {
  const { catalog, all, asOf, endUserBook } = register(input, members);
  const leaves = all
    .filter((x) => x.row.ownership === 'own')
    .map((x): Leaf => ({
      group: x.cls.family,
      line: `${x.cls.id}|${x.row.make}|${x.row.model}`,
      label: [x.cls.label, modelName(x.row)].filter((s) => s !== '').join(' · '),
      v: { units: x.row.count, ageUnits: x.row.count * x.age, book: x.nbv / USD_PER_M, residual: x.residual / USD_PER_M, tax: x.wdv / USD_PER_M, depreciation: x.depreciation / USD_PER_M },
    }));
  const total = (k: string): number => sumOf(leaves, (l) => l.v[k] ?? 0);
  const cash = (catalog as LeasebackCatalog).handoff.cash.map((c) => `${c.var}, ${c.member.toUpperCase()}`).join('; ');
  return {
    columns: [
      column('units', 'Units', 'count'),
      column('age', 'Avg age', 'years', ['ageUnits', 'units']),
      column('book', 'Net book value', 'usd_m'),
      column('residual', 'Residual value', 'usd_m'),
      column('tax', 'Tax value', 'usd_m'),
      column('depreciation', 'Depreciation / yr', 'usd_m'),
    ],
    leaves,
    groups: FAMILY_ORDER.map((f) => ({ id: f, label: FAMILIES[f]! })),
    order: 'book',
    other: 'Other',
    tiles: [['units', 'Owned units', 'count', total('units')], ['book', 'Book value', 'usd_m', total('book')], ['residual', 'Market value', 'usd_m', total('residual')], ['depreciation', 'Depreciation / yr', 'usd_m', total('depreciation')]],
    measure: { id: 'book', label: 'Book value', unit: 'usd_m' },
    model: `Not in the model. When on, only the cash enters the plan (${cash}).`,
    sharedTie: tenant ? sharedTie('dev', 'Devices end-user book value', endUserBook.dev, endUserBook.slb) : null,
    asOf,
  };
};

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

const licences: Build = (input, members, tenant) => {
  const usage = members.usage ?? [];
  const activeOf = (publisher: string, product: string, edition: string): number | null => {
    if (usage.length === 0) return null;
    return sumOf(usage, (u) => {
      const needs = (Array.isArray(u.attrs.needs) ? u.attrs.needs : []) as readonly { readonly product: string; readonly edition: string }[];
      return same(text(u.attrs.publisher), publisher) && needs.some((n) => same(n.product, product) && same(n.edition, edition)) ? (num(u.attrs.active) ?? 0) : 0;
    });
  };
  const leaves: Leaf[] = [];
  for (const m of members.licence ?? []) {
    const a = m.attrs;
    const publisher = text(a.publisher);
    const product = text(a.product);
    const edition = text(a.edition);
    const metric = text(a.metric);
    const owned = num(a.owned);
    const price = num(a.unit_price);
    if (publisher === '' || product === '' || edition === '' || owned === undefined || price === undefined) continue;
    const active = activeOf(publisher, product, edition);
    leaves.push({
      group: publisher,
      line: `${product}|${edition}|${metric}`,
      label: `${product} · ${edition}`,
      sub: metric,
      v: { owned, active, unused: active === null ? null : Math.max(0, owned - active), spend: owned * price, annual: (owned * price) / USD_PER_M },
    });
  }
  const total = (k: string): number => sumOf(leaves, (l) => l.v[k] ?? 0);
  return {
    columns: [column('owned', 'Owned', 'count'), column('active', 'Active users', 'count'), column('unused', 'Unused', 'count'), column('price', 'Unit price / yr', 'usd', ['spend', 'owned']), column('annual', 'Annual cost', 'usd_m')],
    leaves,
    groups: [...new Set(leaves.map((l) => l.group))].sort().map((p) => ({ id: p, label: p })),
    order: 'annual',
    other: 'Other',
    tiles: [['owned', 'Licences owned', 'count', total('owned')], ['unused', 'Unused', 'count', usage.length === 0 ? null : total('unused')], ['annual', 'Annual cost', 'usd_m', total('annual'), true]],
    measure: { id: 'annual', label: 'Annual cost', unit: 'usd_m' },
    model: basisOf(input, BASIS.lic),
    ...(tenant && usage.length === 0 ? { note: 'Usage stays sample' } : {}),
  };
};

const footprint: Build = (input) => {
  const catalog = catalogOf<LocationCatalog>(input);
  const today = todayHeads(catalog, input.cell, input.split === undefined ? {} : { split: input.split });
  const leaves: Leaf[] = [];
  for (const loc of today.locations) {
    for (const f of today.families) {
      const heads = f.today[loc.id] ?? 0;
      if (!(heads > 0)) continue;
      const rate = loc.rate[f.family] ?? 0;
      leaves.push({ group: loc.id, line: f.family, label: f.label, v: { heads, pay: heads * rate, annual: (heads * rate) / USD_PER_M } });
    }
  }
  const total = (k: string): number => sumOf(leaves, (l) => l.v[k] ?? 0);
  const cells = [...new Set(Object.values(catalog.today))];
  const present = cells.filter((id) => input.cell(id) !== null);
  return {
    columns: [column('heads', 'Heads', 'fte'), column('rate', 'Rate / yr', 'usd', ['pay', 'heads']), column('annual', 'Annual cost', 'usd_m')],
    leaves,
    groups: today.locations.map((l) => ({ id: l.id, label: l.label })),
    order: 'heads',
    other: 'Other',
    tiles: [['heads', 'Heads', 'fte', total('heads'), true], ['locations', 'Locations', 'count', new Set(leaves.map((l) => l.group)).size], ['annual', 'Annual cost', 'usd_m', total('annual')]],
    measure: { id: 'heads', label: 'Heads', unit: 'fte' },
    model: present.length === 0 ? `This model has no ${cells.join(', ')}` : { ids: cells, label: "Today's heads", value: sumOf(present, (id) => Math.max(0, input.cell(id)!)) },
    note: 'Rates are benchmarks',
    warnings: today.warnings,
  };
};

const BUILDERS: Readonly<Record<StudyId, Build>> = { tel: network, dev: devices, lic: licences, slb: leaseback, loc: footprint };

/** The view and the unfolded leaves behind it (the delta names lines the view may have folded). */
export function buildView(input: StudyDataInput): { view: StudyDataView; groups: Shape['groups']; leaves: readonly Leaf[] } {
  const { source, members } = effectiveMembers(input);
  const built = BUILDERS[input.study](input, members, source === 'tenant');
  const { columns, groups, totals } = table(built);
  const { measure } = built;
  const total = (totals[measure.id] as number | null | undefined) ?? 0;
  const grouped = sumOf(groups, (g) => (g.values[measure.id] as number | null) ?? 0);
  const model = typeof built.model === 'string' ? null : built.model;
  const editable = EDITABLE[input.study];
  const view: StudyDataView = {
    study: input.study,
    source,
    kinds: READS[input.study].map((kind) => ({ kind, rows: input.members[kind]?.length ?? 0, at: null, editable: kind === editable })),
    shared: [...SHARED[input.study]],
    columns,
    groups,
    totals,
    tiles: built.tiles.flatMap(([id, label, unit, value, ties]): StudyDataTile[] => (value === null ? [] : [{ id, label, unit, value, ties: ties === true }])),
    reconcile: {
      measure,
      itemised: total,
      model,
      remainder: model === null ? null : model.value - total,
      covered: model === null || !(model.value > 0) ? null : total / model.value,
      internal: { groups: grouped, total, ok: near(grouped, total) },
      sharedTie: built.sharedTie ?? null,
      note: typeof built.model === 'string' ? built.model : (built.note ?? null),
    },
    asOf: built.asOf ?? input.asOf,
    members: editable === null ? 0 : (members[editable]?.length ?? 0),
    warnings: [...(built.warnings ?? [])],
  };
  return { view, groups: built.groups, leaves: built.leaves };
}

export const studyDataView = (input: StudyDataInput): StudyDataView => buildView(input).view;
