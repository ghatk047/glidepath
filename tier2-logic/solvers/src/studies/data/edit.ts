/**
 * UAT-11: one figure of a study's summary typed over, turned back into the rows (or the model inputs) behind it. A group
 * or line total is shared out over its rows in proportion; a unit price or an age is set on each. The first edit of a
 * study on the sample keeps the sample as the tenant's own data. Pure.
 */
import { SolverError } from '../../errors';
import type { LeasebackClass } from '../leaseback';
import { todayHeads } from '../location';
import type { LocationCatalog } from '../location';
import { EDITABLE, USD_PER_M, catalogOf, effectiveMembers, straightLine } from './effective';
import type { AssetViewCatalog, InvMember, InventoryKind, Json, StudyDataInput } from './types';

const MONTHS = 12;
/** An input check, not a model figure: kit older than this is a typing slip. */
const MAX_AGE_YEARS = 50;
/** Two money sums agree (relative). */
const SUM_TOL = 1e-9;
const SHOWN_DECIMALS = 2;
/** The model inputs the footprint study may write (spec ids). */
export const EDITABLE_HEADS: readonly string[] = ['hc.us', 'hc.gcc'];

export interface StudyEdit {
  readonly group: string;
  /** Absent: the whole group. */
  readonly line?: string;
  readonly column: string;
  readonly value: number;
}

export type StudyEditResult =
  | { readonly target: 'inventory'; readonly kind: InventoryKind; readonly members: InvMember[] }
  | { readonly target: 'inputs'; readonly values: Readonly<Record<string, number>> };

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', message);
const num = (v: Json | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const text = (v: Json | undefined): string => (typeof v === 'string' ? v : '');
const sumOf = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);

/** Whole units adding up to `total`, in proportion to `weights` (largest remainder). */
export function apportion(total: number, weights: readonly number[]): number[] {
  const whole = Math.round(total);
  const sum = sumOf(weights, (w) => w);
  const exact = weights.map((w) => (sum > 0 ? (whole * w) / sum : whole / weights.length));
  const out = exact.map(Math.floor);
  let left = whole - sumOf(out, (x) => x);
  const order = exact.map((x, i) => [x - out[i]!, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i] = out[i]! + 1;
    left -= 1;
  }
  return out;
}

const scaled = (m: InvMember, attrs: Record<string, Json>): InvMember => ({ ...m, attrs: { ...m.attrs, ...attrs } });

// ------------------------------------------------------------------------------------------------ network

function editSites(rows: readonly InvMember[], e: StudyEdit): InvMember[] {
  const weight = (m: InvMember): number => (typeof m.attrs.weight === 'number' ? m.attrs.weight : 1);
  const circuits = (m: InvMember): Record<string, Json>[] => (Array.isArray(m.attrs.circuits) ? (m.attrs.circuits as unknown as Record<string, Json>[]) : []);
  if (e.column === 'sites') {
    const now = sumOf(rows, weight);
    if (e.value === 0) return [];
    if (!(now > 0)) throw bad('There are no sites here to scale.');
    return rows.map((m) => scaled(m, { weight: (weight(m) * e.value) / now }));
  }
  if (e.column === 'users') {
    const now = sumOf(rows, (m) => weight(m) * num(m.attrs.users));
    const sites = sumOf(rows, weight);
    return rows.map((m) => scaled(m, { users: now > 0 ? (num(m.attrs.users) * e.value) / now : e.value / sites }));
  }
  if (e.column === 'bill') {
    const now = sumOf(rows, (m) => weight(m) * sumOf(circuits(m), (c) => num(c.monthly))) * MONTHS;
    if (!(now > 0)) throw bad('There is no bill here to scale. Upload the circuits first.');
    const factor = (e.value * USD_PER_M) / now;
    return rows.map((m) => (circuits(m).length === 0 ? m : scaled(m, { circuits: circuits(m).map((c) => ({ ...c, monthly: num(c.monthly) * factor })) })));
  }
  throw bad(`${e.column} cannot be edited here.`);
}

// ------------------------------------------------------------------------------------------------ the asset register

interface Cohort {
  readonly m: InvMember;
  readonly cls: LeasebackClass;
  readonly count: number;
  /** Purchase cost, dollars. */
  readonly cost: number;
  readonly nbv: number;
  readonly wdv: number;
}

const keyOf = (a: Readonly<Record<string, Json>>): string => {
  const base = `${text(a.class)}|${num(a.year)}|${text(a.ownership)}`;
  const make = text(a.make);
  const model = text(a.model);
  return make === '' && model === '' ? base : `${base}|${make}|${model}`;
};

/** Rows that now share a key (their purchase year was made the same) become one cohort. */
function merged(rows: readonly InvMember[]): InvMember[] {
  const out = new Map<string, InvMember>();
  for (const r of rows) {
    const key = keyOf(r.attrs);
    const prior = out.get(key);
    if (prior === undefined) {
      out.set(key, { ...r, key });
      continue;
    }
    const a = prior.attrs;
    const b = r.attrs;
    const count = num(a.count) + num(b.count);
    const mean = (k: string): number => (count > 0 ? (num(a[k]) * num(a.count) + num(b[k]) * num(b.count)) / count : num(a[k]));
    const both = (k: string): Record<string, Json> => (a[k] === undefined && b[k] === undefined ? {} : { [k]: num(a[k]) + num(b[k]) });
    out.set(key, { ...prior, attrs: { ...a, count, unit_cost: mean('unit_cost'), ...(a.monthly === undefined ? {} : { monthly: mean('monthly') }), ...both('tickets'), ...both('nbv'), ...both('tax_wdv') } });
  }
  return [...out.values()];
}

function cohorts(input: StudyDataInput, rows: readonly InvMember[]): { asOf: number; of: (m: InvMember) => Cohort | null } {
  const catalog = catalogOf<AssetViewCatalog>(input);
  const classes = new Map((catalog.classes as readonly LeasebackClass[]).map((c) => [c.id, c]));
  const years = rows.filter((m) => num(m.attrs.count) > 0).map((m) => num(m.attrs.year));
  // As the view counts ages: from the newest purchase year in the register.
  const asOf = years.length === 0 ? input.asOf : Math.max(...years);
  return {
    asOf,
    of: (m) => {
      const cls = classes.get(text(m.attrs.class));
      const count = num(m.attrs.count);
      if (cls === undefined || !(count > 0)) return null;
      const age = Math.max(0, asOf - num(m.attrs.year));
      const cost = count * (num(m.attrs.unit_cost) > 0 ? num(m.attrs.unit_cost) : cls.price);
      return {
        m,
        cls,
        count,
        cost,
        nbv: typeof m.attrs.nbv === 'number' ? m.attrs.nbv : straightLine(cost, age, cls.book_life),
        wdv: typeof m.attrs.tax_wdv === 'number' ? m.attrs.tax_wdv : straightLine(cost, age, cls.tax_life),
      };
    },
  };
}

function editAssets(input: StudyDataInput, all: readonly InvMember[], e: StudyEdit): InvMember[] {
  const { asOf, of } = cohorts(input, all);
  const mine: Cohort[] = [];
  const rest: InvMember[] = [];
  for (const m of all) {
    const c = of(m);
    const names = `${text(m.attrs.make)}|${text(m.attrs.model)}`;
    const hit =
      c !== null &&
      (input.study === 'dev'
        ? c.cls.id === e.group && (e.line === undefined || names === e.line)
        : m.attrs.ownership === 'own' && c.cls.family === e.group && (e.line === undefined || `${c.cls.id}|${names}` === e.line));
    if (hit) mine.push(c);
    else rest.push(m);
  }
  if (mine.length === 0) throw bad('No rows are behind that line any more. Reload the page.');
  let next: InvMember[];
  if (e.column === 'units') {
    const counts = apportion(e.value, mine.map((c) => c.count));
    next = mine.flatMap((c, i) => {
      const count = counts[i]!;
      if (count <= 0) return [];
      const f = count / c.count;
      return [scaled(c.m, { count, nbv: c.nbv * f, tax_wdv: c.wdv * f })];
    });
  } else if (e.column === 'unit' && input.study === 'dev') {
    if (!(e.value > 0)) throw bad('A unit cost must be above 0.');
    next = mine.map((c) => {
      const f = (c.count * e.value) / c.cost;
      return scaled(c.m, { unit_cost: e.value, nbv: c.nbv * f, tax_wdv: c.wdv * f });
    });
  } else if (e.column === 'age') {
    if (e.value > MAX_AGE_YEARS) throw bad(`An age must be between 0 and ${MAX_AGE_YEARS} years.`);
    const year = asOf - Math.round(e.value);
    // A new age sets a new purchase year: book and tax values follow from the class's lives again.
    next = mine.map((c) => ({ ...c.m, label: c.m.label, attrs: Object.fromEntries(Object.entries({ ...c.m.attrs, year }).filter(([k]) => k !== 'nbv' && k !== 'tax_wdv')) }));
  } else if (e.column === 'book' || e.column === 'tax') {
    const field = e.column === 'book' ? 'nbv' : 'tax_wdv';
    const held = (c: Cohort): number => (e.column === 'book' ? c.nbv : c.wdv);
    const target = e.value * USD_PER_M;
    const now = sumOf(mine, held);
    const cost = sumOf(mine, (c) => c.cost);
    if (target > cost * (1 + SUM_TOL)) throw bad(`That is above what these cost (${(cost / USD_PER_M).toFixed(SHOWN_DECIMALS)} $M).`);
    next = mine.map((c) => scaled(c.m, { [field]: now > 0 ? (held(c) * target) / now : (c.cost * target) / cost }));
  } else {
    throw bad(`${e.column} cannot be edited here.`);
  }
  return merged([...rest, ...next]);
}

// ------------------------------------------------------------------------------------------------ licences

function editLicences(all: readonly InvMember[], e: StudyEdit): InvMember[] {
  const hit = (m: InvMember): boolean => text(m.attrs.publisher) === e.group && (e.line === undefined || `${text(m.attrs.product)}|${text(m.attrs.edition)}|${text(m.attrs.metric)}` === e.line);
  const mine = all.filter(hit);
  if (mine.length === 0) throw bad('No rows are behind that line any more. Reload the page.');
  let next: InvMember[];
  if (e.column === 'owned') {
    const counts = apportion(e.value, mine.map((m) => num(m.attrs.owned)));
    next = mine.map((m, i) => scaled(m, { owned: counts[i]! }));
  } else if (e.column === 'price' && e.line !== undefined) {
    next = mine.map((m) => scaled(m, { unit_price: e.value }));
  } else if (e.column === 'annual') {
    const now = sumOf(mine, (m) => num(m.attrs.owned) * num(m.attrs.unit_price));
    if (!(now > 0)) throw bad('There is no cost here to scale. Set the owned count and unit price first.');
    const factor = (e.value * USD_PER_M) / now;
    next = mine.map((m) => scaled(m, { unit_price: num(m.attrs.unit_price) * factor }));
  } else {
    throw bad(`${e.column} cannot be edited here.`);
  }
  const by = new Map(next.map((m) => [m.key, m]));
  return all.map((m) => by.get(m.key) ?? m);
}

// ------------------------------------------------------------------------------------------------ footprint

/** The location rows whose heads are (partly) a model input, with the input and the heads there that are not. */
export function headsInputs(input: StudyDataInput): Map<string, { id: string; fixed: number }> {
  const catalog = catalogOf<LocationCatalog>(input);
  const today = todayHeads(catalog, input.cell, input.split === undefined ? {} : { split: input.split });
  const out = new Map<string, { id: string; fixed: number }>();
  const holder = new Map<string, string>();
  for (const l of today.locations) if (!holder.has(l.channel)) holder.set(l.channel, l.id);
  for (const [channel, at] of holder) {
    const id = catalog.today[channel];
    if (id === undefined || !EDITABLE_HEADS.includes(id) || input.cell(id) === null) continue;
    const fixed = sumOf([...holder], ([c, l]) => (l === at && c !== channel && catalog.today[c] !== undefined ? Math.max(0, input.cell(catalog.today[c]!) ?? 0) : 0));
    out.set(at, { id, fixed });
  }
  return out;
}

export function editStudyData(input: StudyDataInput, e: StudyEdit): StudyEditResult {
  if (!Number.isFinite(e.value) || e.value < 0) throw bad('Enter a number of 0 or more.');
  if (input.study === 'loc') {
    const found = headsInputs(input).get(e.group);
    if (found === undefined || e.column !== 'heads' || e.line !== undefined) throw bad('Those heads come from the levers, not from a study input.');
    if (e.value < found.fixed) throw bad(`At least ${Math.round(found.fixed)} heads there are set by other inputs.`);
    return { target: 'inputs', values: { [found.id]: e.value - found.fixed } };
  }
  const kind = EDITABLE[input.study]!;
  const rows = effectiveMembers(input).members[kind] ?? [];
  if (input.study === 'dev' || input.study === 'slb') return { target: 'inventory', kind, members: editAssets(input, rows, e) };
  if (input.study === 'lic') return { target: 'inventory', kind, members: editLicences(rows, e) };
  const mine = rows.filter((m) => text(m.attrs.kind) === e.group && (e.line === undefined || text(m.attrs.region) === e.line));
  if (mine.length === 0) throw bad('No rows are behind that line any more. Reload the page.');
  const next = new Map(editSites(mine, e).map((m) => [m.key, m]));
  const touched = new Set(mine.map((m) => m.key));
  return { target: 'inventory', kind, members: rows.flatMap((m) => (touched.has(m.key) ? (next.has(m.key) ? [next.get(m.key)!] : []) : [m])) };
}
