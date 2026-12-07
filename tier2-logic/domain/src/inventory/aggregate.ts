import type { JsonObject, JsonValue } from '../changeset';
import { ASSET_CLASSES, LICENCE_METRICS, OFFER_TECHS, OWNERSHIPS, SITE_REGIONS, SITE_TIERS, assetClassOf, norm, siteKindOf } from '../studies/catalogs';
import type { AssetClass } from '../studies/catalogs';
import { fieldsOf } from './catalog';
import { INACTIVE_DAYS, MAX_CIRCUITS, MAX_MEMBERS, REJECTED_LISTED } from './limits';
import type { Aggregated, InvMember, InventoryKind, MappingResult, Rejected } from './types';

/** Options of one aggregation: the plan year (net book value of a register with none) and the usage file's date. */
export interface AggregateOptions {
  /** The calendar year the plan starts; straight-line values are as of this year. */
  readonly planYear: number;
  /** The date of a usage file (ISO `YYYY-MM-DD`); default: the latest `last_active` in the file. */
  readonly asOf?: string;
}

type Row = { readonly n: number; readonly v: Readonly<Record<string, string>> };

const DAY_MS = 86_400_000;

/** A number from text: `1,200`, `$1 200.50`, `12%`-free. NaN when it is not one. */
export function parseNumber(s: string): number {
  const t = s.replace(/[\s$€£,_]/g, '');
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return Number(t);
}

/** The four-digit year in a date text (`2023`, `2023-05-01`, `05/01/2023`), or NaN. */
export function parseYear(s: string): number {
  const m = /(?:^|[^0-9])((?:19|20)\d{2})(?:[^0-9]|$)/.exec(s.trim());
  return m === null ? NaN : Number(m[1]);
}

/** A date text as epoch ms (UTC), or NaN. Reads `YYYY-MM-DD`, `YYYY/MM/DD`, `DD/MM/YYYY`-free ISO-first, then `Date.parse`. */
export function parseDay(s: string): number {
  const t = s.trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(t);
  if (iso !== null) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  if (us !== null) return Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2]));
  const p = Date.parse(t);
  return Number.isNaN(p) ? NaN : p;
}

/** `YYYY-MM` of a renewal text, or null. */
function parseMonth(s: string): string | null {
  const t = s.trim();
  const m = /^(\d{4})[-/](\d{1,2})/.exec(t);
  if (m !== null) return `${m[1]}-${m[2]!.padStart(2, '0')}`;
  const d = parseDay(t);
  if (Number.isNaN(d)) return null;
  const x = new Date(d);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`;
}

const round = (x: number, d = 4): number => Math.round(x * 10 ** d) / 10 ** d;

/** A required text or enum value of a row, else the reason it is missing. */
class Reader {
  constructor(private readonly row: Row) {}
  text(f: string): string {
    return (this.row.v[f] ?? '').trim();
  }
  has(f: string): boolean {
    return this.text(f) !== '';
  }
  num(f: string, label: string, opts: { min?: number; required?: boolean } = {}): number | null {
    const raw = this.text(f);
    if (raw === '') {
      if (opts.required === true) throw new Reject(`${label} is missing`);
      return null;
    }
    const n = parseNumber(raw);
    if (!Number.isFinite(n)) throw new Reject(`${label} "${raw}" is not a number`);
    if (opts.min !== undefined && n < opts.min) throw new Reject(`${label} ${raw} is below ${opts.min}`);
    return n;
  }
  oneOf<T extends string>(f: string, label: string, allowed: readonly T[], required: boolean): T | null {
    const raw = this.text(f);
    if (raw === '') {
      if (required) throw new Reject(`${label} is missing`);
      return null;
    }
    const hit = allowed.find((a) => norm(a) === norm(raw));
    if (hit === undefined) throw new Reject(`${label} "${raw}" is not one of ${allowed.join(', ')}`);
    return hit;
  }
}

class Reject extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** Source rows of a file as text by field id, using the mapping (a field with no column reads as empty). */
export function rowsOf(mapping: MappingResult, headers: readonly string[], rows: readonly (readonly string[])[]): Row[] {
  const at = new Map<string, number>();
  for (const m of mapping.mapping) at.set(m.field, headers.indexOf(m.column));
  return rows.map((r, i) => {
    const v: Record<string, string> = {};
    for (const [f, idx] of at) v[f] = idx < 0 ? '' : (r[idx] ?? '');
    return { n: i + 2, v };
  });
}

/**
 * Group the rows of a file into the members of the kind's dimension. Nothing person-level survives: usage rows are
 * counted into segments and the user column is dropped here. A row with a value the catalogs do not know is rejected
 * with that value in the reason; the rest is never guessed.
 */
export function aggregate(kind: InventoryKind, rows: readonly Row[], options: AggregateOptions): Aggregated {
  const rejected: Rejected[] = [];
  const reject = (row: Row, reason: string): void => void rejected.push({ row: row.n, reason });
  let members: InvMember[];
  let kept: number;
  let totals: Record<string, number>;
  switch (kind) {
    case 'site': ({ members, kept, totals } = sites(rows, reject)); break;
    case 'asset': ({ members, kept, totals } = assets(rows, reject, options.planYear)); break;
    case 'licence': ({ members, kept, totals } = licences(rows, reject)); break;
    case 'usage': ({ members, kept, totals } = usage(rows, reject, options.asOf)); break;
    case 'offer': ({ members, kept, totals } = offers(rows, reject)); break;
  }
  members.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  rejected.sort((a, b) => a.row - b.row);
  return { members, rejected, rows: rows.length, kept, totals, overCap: members.length > MAX_MEMBERS };
}

/** The first rejected rows a preview lists. */
export const listedRejections = (rejected: readonly Rejected[]): readonly Rejected[] => rejected.slice(0, REJECTED_LISTED);

type Reporter = (row: Row, reason: string) => void;

function guard(rows: readonly Row[], reject: Reporter, each: (r: Reader, row: Row) => void): number {
  let kept = 0;
  for (const row of rows) {
    try {
      each(new Reader(row), row);
      kept++;
    } catch (e) {
      if (e instanceof Reject) reject(row, e.reason);
      else throw e;
    }
  }
  return kept;
}

const attrsOf = (o: Record<string, JsonValue | undefined>): JsonObject => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as JsonObject;

// ---------------------------------------------------------------------------------- sites

function sites(rows: readonly Row[], reject: Reporter) {
  const by = new Map<string, { attrs: Record<string, JsonValue | undefined>; circuits: JsonObject[] }>();
  const kept = guard(rows, reject, (r) => {
    const id = r.text('id');
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(id)) throw new Reject(`Site ID "${id}" is not 1-40 letters, digits, . _ or -`);
    let entry = by.get(id);
    if (entry === undefined) {
      const kindWord = r.text('kind');
      const kind = siteKindOf(kindWord);
      if (kind === undefined) throw new Reject(kindWord === '' ? 'Type is missing' : `Type "${kindWord}" is not a known site type`);
      const region = r.oneOf('region', 'Region', SITE_REGIONS, true)!;
      const label = r.text('label');
      if (label === '') throw new Reject('Site name is missing');
      const tier = r.oneOf('tier', 'Tier', SITE_TIERS, false);
      const lat = r.num('lat', 'Latitude');
      const lon = r.num('lon', 'Longitude');
      if (lat !== null && (lat < -90 || lat > 90)) throw new Reject(`Latitude ${lat} is out of range`);
      if (lon !== null && (lon < -180 || lon > 180)) throw new Reject(`Longitude ${lon} is out of range`);
      entry = {
        circuits: [],
        attrs: {
          label,
          kind: kind.id,
          region,
          users: r.num('users', 'Users', { min: 0, required: true }) ?? 0,
          lat: lat ?? undefined,
          lon: lon ?? undefined,
          utc_offset: r.num('utc_offset', 'UTC offset') ?? undefined,
          mbps: r.num('mbps', 'Need (Mbps)', { min: 0 }) ?? undefined,
          tier: tier ?? undefined,
        },
      };
    }
    if (r.has('carrier')) {
      const tech = r.oneOf('tech', 'Circuit type', OFFER_TECHS, true)!;
      if (entry.circuits.length >= MAX_CIRCUITS) throw new Reject(`More than ${MAX_CIRCUITS} circuits for site ${id}`);
      const term = r.text('term_end');
      const termEnd = term === '' ? null : parseMonth(term);
      if (term !== '' && termEnd === null) throw new Reject(`Term end "${term}" is not a date`);
      entry.circuits.push(attrsOf({
        carrier: r.text('carrier'),
        tech,
        mbps: r.num('circuit_mbps', 'Circuit Mbps', { min: 0, required: true }),
        monthly: r.num('circuit_monthly', 'Circuit monthly', { min: 0, required: true }),
        term_end: termEnd ?? undefined,
      }));
    }
    by.set(id, entry);
  });
  const members: InvMember[] = [...by].map(([key, e]) => ({
    key,
    label: String(e.attrs.label),
    attrs: attrsOf({ ...e.attrs, ...(e.circuits.length > 0 ? { circuits: e.circuits } : {}) }),
  }));
  const totals = { sites: members.length, users: members.reduce((n, m) => n + (m.attrs.users as number), 0) };
  return { members, kept, totals };
}

// ---------------------------------------------------------------------------------- assets

interface AssetAcc { cls: AssetClass; year: number; own: string; make: string; model: string; count: number; cost: number; monthly: number; tickets: number; nbv: number; tax: number; nbvGiven: boolean; taxGiven: boolean }

function assets(rows: readonly Row[], reject: Reporter, planYear: number) {
  const by = new Map<string, AssetAcc>();
  const kept = guard(rows, reject, (r) => {
    const word = r.text('class');
    const cls = assetClassOf(word);
    if (cls === undefined) throw new Reject(word === '' ? 'Asset class is missing' : `Asset class "${word}" is not a known class`);
    const yearText = r.text('year');
    const year = parseYear(yearText);
    if (!Number.isFinite(year)) throw new Reject(yearText === '' ? 'Purchase year is missing' : `Purchase year "${yearText}" is not a year`);
    const own = r.oneOf('ownership', 'Ownership', OWNERSHIPS, false) ?? 'own';
    const count = r.num('count', 'Count', { min: 0 }) ?? 1;
    const cost = r.num('unit_cost', 'Unit cost', { min: 0, required: true })!;
    const monthly = r.num('monthly', 'Monthly fee', { min: 0 });
    const tickets = r.num('tickets', 'Tickets', { min: 0 });
    const nbv = r.num('nbv', 'Net book value', { min: 0 });
    const tax = r.num('tax_wdv', 'Tax value', { min: 0 });
    const make = r.text('make');
    const model = r.text('model');
    if (make.includes('|') || model.includes('|')) throw new Reject('Make and model cannot contain |');
    // Blank make and model keep the key as it was, so existing members, hashes and runs do not go stale.
    const base = `${cls.id}|${year}|${own}`;
    const key = make === '' && model === '' ? base : `${base}|${make}|${model}`;
    const a = by.get(key) ?? { cls, year, own, make, model, count: 0, cost: 0, monthly: 0, tickets: 0, nbv: 0, tax: 0, nbvGiven: false, taxGiven: false };
    a.count += count;
    a.cost += count * cost;
    a.monthly += count * (monthly ?? 0);
    a.tickets += count * (tickets ?? 0);
    const straight = (life: number): number => count * cost * Math.max(0, 1 - Math.max(0, planYear - year) / life);
    a.nbv += nbv ?? straight(cls.book_life);
    a.tax += tax ?? straight(cls.tax_life);
    a.nbvGiven ||= nbv !== null;
    a.taxGiven ||= tax !== null;
    by.set(key, a);
  });
  const members: InvMember[] = [...by].map(([key, a]) => ({
    key,
    label: `${[a.make, a.model].filter((x) => x !== '').join(' ') || a.cls.label} ${a.year}`,
    attrs: attrsOf({
      class: a.cls.id,
      make: a.make || undefined,
      model: a.model || undefined,
      year: a.year,
      count: a.count,
      unit_cost: a.count === 0 ? 0 : round(a.cost / a.count),
      ownership: a.own,
      monthly: a.own !== 'own' && a.count > 0 ? round(a.monthly / a.count) : undefined,
      nbv: round(a.nbv, 2),
      tax_wdv: round(a.tax, 2),
      tickets: a.count > 0 && a.tickets > 0 ? round(a.tickets / a.count) : undefined,
    }),
  }));
  const totals = {
    devices: members.reduce((n, m) => n + (m.attrs.count as number), 0),
    value: round(members.reduce((n, m) => n + (m.attrs.count as number) * (m.attrs.unit_cost as number), 0), 2),
  };
  return { members, kept, totals };
}

// ---------------------------------------------------------------------------------- licences

function licences(rows: readonly Row[], reject: Reporter) {
  const by = new Map<string, { publisher: string; product: string; edition: string; metric: string; owned: number; spend: number; renewal: string | null; cores: number | null }>();
  const kept = guard(rows, reject, (r) => {
    const publisher = r.text('publisher');
    const product = r.text('product');
    const edition = r.text('edition');
    if (publisher === '' || product === '' || edition === '') throw new Reject('Publisher, product and edition are all needed');
    if ([publisher, product, edition].some((x) => x.includes('|'))) throw new Reject('Publisher, product and edition cannot contain |');
    const metric = r.oneOf('metric', 'Metric', LICENCE_METRICS, true)!;
    const owned = r.num('owned', 'Owned', { min: 0, required: true })!;
    const price = r.num('unit_price', 'Unit price', { min: 0, required: true })!;
    const renewalText = r.text('renewal');
    const renewal = renewalText === '' ? null : parseMonth(renewalText);
    if (renewalText !== '' && renewal === null) throw new Reject(`Renewal "${renewalText}" is not a date`);
    const cores = r.num('cores', 'Cores deployed', { min: 0 });
    const key = `${publisher}|${product}|${edition}|${metric}`;
    const a = by.get(key) ?? { publisher, product, edition, metric, owned: 0, spend: 0, renewal: null, cores: null };
    a.owned += owned;
    a.spend += owned * price;
    if (renewal !== null && (a.renewal === null || renewal < a.renewal)) a.renewal = renewal;
    if (cores !== null) a.cores = (a.cores ?? 0) + cores;
    by.set(key, a);
  });
  const members: InvMember[] = [...by].map(([key, a]) => ({
    key,
    label: `${a.product} ${a.edition}`,
    attrs: attrsOf({ publisher: a.publisher, product: a.product, edition: a.edition, metric: a.metric, owned: a.owned, unit_price: a.owned === 0 ? 0 : round(a.spend / a.owned), renewal: a.renewal ?? undefined, cores: a.cores ?? undefined }),
  }));
  return { members, kept, totals: { licences: members.reduce((n, m) => n + (m.attrs.owned as number), 0), spend: round(members.reduce((n, m) => n + (m.attrs.owned as number) * (m.attrs.unit_price as number), 0), 2) } };
}

// ---------------------------------------------------------------------------------- usage

interface Need { product: string; assigned: string; needed: string }

function usage(rows: readonly Row[], reject: Reporter, asOf?: string) {
  // person -> publisher -> needs and last activity. The person is held only inside this function.
  const people = new Map<string, { publisher: string; needs: Map<string, Need>; last: number }>();
  const parsed: { row: Row; person: string; publisher: string; need: Need; last: number }[] = [];
  const kept = guard(rows, reject, (r, row) => {
    const publisher = r.text('publisher');
    const product = r.text('product');
    const edition = r.text('edition');
    const user = r.text('user');
    if (publisher === '' || product === '' || edition === '') throw new Reject('Publisher, product and edition are all needed');
    if (user === '') throw new Reject('User is missing');
    const lastText = r.text('last_active');
    const last = parseDay(lastText);
    if (!Number.isFinite(last)) throw new Reject(lastText === '' ? 'Last active is missing' : `Last active "${lastText}" is not a date`);
    const needed = r.text('needed_edition') || edition;
    parsed.push({ row, person: user, publisher, need: { product, assigned: edition, needed }, last });
  });
  const latest = parsed.reduce((m, p) => Math.max(m, p.last), -Infinity);
  const fileDay = asOf === undefined ? latest : parseDay(asOf);
  for (const p of parsed) {
    const key = `${p.publisher}\u0000${p.person}`;
    const e = people.get(key) ?? { publisher: p.publisher, needs: new Map<string, Need>(), last: -Infinity };
    e.needs.set(p.need.product, p.need);
    e.last = Math.max(e.last, p.last);
    people.set(key, e);
  }
  const seg = new Map<string, { publisher: string; needs: JsonObject[]; active: number; inactive: number }>();
  for (const e of people.values()) {
    const inactive = Number.isFinite(fileDay) && fileDay - e.last > INACTIVE_DAYS * DAY_MS;
    const needs = [...e.needs.values()].map((n) => ({ product: n.product, edition: inactive ? n.assigned : n.needed })).sort((a, b) => (a.product + ':' + a.edition < b.product + ':' + b.edition ? -1 : 1));
    const segment = needs.map((n) => `${n.product}:${n.edition}`).join('+');
    const key = `${e.publisher}|${segment}`;
    const s = seg.get(key) ?? { publisher: e.publisher, needs: needs as unknown as JsonObject[], active: 0, inactive: 0 };
    if (inactive) s.inactive++;
    else s.active++;
    seg.set(key, s);
  }
  const members: InvMember[] = [...seg].map(([key, s]) => ({ key, label: key.slice(key.indexOf('|') + 1), attrs: { publisher: s.publisher, needs: s.needs, active: s.active, inactive: s.inactive } }));
  const active = members.reduce((n, m) => n + (m.attrs.active as number), 0);
  const inactive = members.reduce((n, m) => n + (m.attrs.inactive as number), 0);
  return { members, kept, totals: { people: active + inactive, active, inactive } };
}

// ---------------------------------------------------------------------------------- price quotes

function offers(rows: readonly Row[], reject: Reporter) {
  const by = new Map<string, JsonObject>();
  const kept = guard(rows, reject, (r) => {
    const carrier = r.text('carrier');
    if (carrier === '') throw new Reject('Carrier is missing');
    if (carrier.includes('|')) throw new Reject('Carrier cannot contain |');
    const tech = r.oneOf('tech', 'Circuit type', OFFER_TECHS, true)!;
    const region = r.oneOf('region', 'Region', SITE_REGIONS, true)!;
    const mbps = r.num('mbps', 'Mbps', { min: 0, required: true })!;
    const monthly = r.num('monthly', 'Monthly price', { min: 0, required: true })!;
    const backup = r.text('backup_only');
    const key = `${carrier}|${tech}|${region}|${mbps}`;
    const prior = by.get(key);
    if (prior !== undefined && (prior.monthly as number) <= monthly) return;
    by.set(key, attrsOf({
      carrier, tech, region, mbps, monthly,
      install: r.num('install', 'Install fee', { min: 0 }) ?? undefined,
      latency_ms: r.num('latency_ms', 'Latency', { min: 0 }) ?? undefined,
      backup_only: backup === '' ? undefined : /^(y|yes|true|1)$/i.test(backup),
    }));
  });
  const members: InvMember[] = [...by].map(([key, attrs]) => ({ key, label: `${attrs.carrier} ${attrs.tech} ${attrs.mbps}`, attrs }));
  return { members, kept, totals: { quotes: members.length } };
}

/** Field ids of a kind, for callers that list what a mapping covers. */
export const fieldIdsOf = (kind: InventoryKind): readonly string[] => fieldsOf(kind).map((f) => f.id);
/** Re-exported so tests and the worker read one list of asset class ids. */
export const ASSET_CLASS_IDS = ASSET_CLASSES.map((c) => c.id);
