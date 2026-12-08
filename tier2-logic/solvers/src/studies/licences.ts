/**
 * LIC-20: `licence_mix`, the licence entitlement study. Owned against used by edition and metric, and the cheapest
 * compliant mix: harvest seats nobody uses, downgrade over-licensed users, rebundle add-ons, change the metric of a
 * core-licensed product where that pays. Also what the estate lacks (compliance) and when each saving lands (renewals).
 *
 * Steady state, annual, after renewal. Every segment is a set cover over at most three products, enumerated exactly.
 * Savings are attributed to the moves in a fixed order on the same estate: harvest, downgrade, rebundle, metric, and the
 * compliance cost of the seats the estate lacks (a negative step). Pure: the model, its catalog (in the params) and the
 * licence and usage rows (`model.studyData`) only. Usage rows hold counts of people by need, never a person.
 */
import type { CellKey } from '@glidepath/engine';
import { SolverError } from '../errors';
import type { SolverRun } from '../run';
import type { Change, LicenceMixParams, SolverDetailMap, SolverOutcome } from '../types';
import { buildHandoff, priceHandoff, rateFigure } from './handoff';
import type { Figure, HandoffTarget } from './handoff';

/** Dollars in a model $M (a unit conversion, not a business number). */
const USD_PER_M = 1e6;
const MONTHS = 12;
/** A seat count is a whole number; this is the slack for float noise before rounding up. */
const SEAT_EPS = 1e-9;
/** Most offer combinations enumerated for one segment (a guard: 3 needs of a few options each stay far below it). */
const COMBO_CAP = 20_000;
/** Rank step between a catalog edition and a tenant edition the catalog does not know, placed by price. */
const HALF = 0.5;
/** Digits of a year and of a month in a `YYYY-MM` text. */
const YEAR_DIGITS = 4;
const MONTH_DIGITS = 2;

// ------------------------------------------------------------------------------------------------ shapes

export type Move = 'harvest' | 'downgrade' | 'rebundle' | 'metric';
export type Metric = 'user' | 'device' | 'core' | 'subscription';

export interface Need {
  readonly product: string;
  readonly edition: string;
}

export interface CatalogProduct {
  readonly publisher: string;
  readonly product: string;
  readonly metric: Metric;
  readonly editions: readonly { readonly id: string; readonly rank: number; readonly price: number; readonly includes?: readonly Need[] }[];
  readonly bundles?: readonly { readonly id: string; readonly covers: readonly Need[]; readonly price: number }[];
  readonly metrics?: { readonly alt: 'user'; readonly userPrice: number; readonly basePrice: number };
}

export interface LicenceDefaults {
  readonly buffer: number;
  readonly moves: readonly Move[];
  readonly respectRenewals: boolean;
  readonly samOneTime?: number;
}

export interface LicenceCatalog {
  readonly products: readonly CatalogProduct[];
  readonly defaults: LicenceDefaults;
  readonly handoff: HandoffTarget;
  readonly sample: {
    readonly per: number;
    readonly basisShare: number;
    readonly licences: readonly { readonly publisher: string; readonly product: string; readonly edition: string; readonly metric: Metric; readonly owned: number; readonly renewal_month?: number }[];
    readonly usage: readonly UsageRow[];
    readonly profile: { readonly inactive: number; readonly shift: readonly (readonly [number, number])[]; readonly usersPerCore: number };
  };
}

export interface LicenceRow {
  readonly publisher: string;
  readonly product: string;
  readonly edition: string;
  readonly metric: Metric;
  readonly owned: number;
  readonly unit_price: number;
  /** `YYYY-MM` of the next renewal. */
  readonly renewal?: string;
  readonly cores?: number;
}

export interface UsageRow {
  readonly publisher: string;
  readonly needs: readonly Need[];
  readonly active: number;
  readonly inactive: number;
}

export interface Options {
  readonly buffer: number;
  readonly moves: readonly Move[];
  readonly respectRenewals: boolean;
  /** Calendar year of the plan: a renewal of a later year lands next year, of an earlier one at month 1. */
  readonly planYear?: number;
}

type Count = { item: string; kind: 'edition' | 'bundle' | 'metric'; n: number };

export interface ProductResult {
  readonly publisher: string;
  readonly product: string;
  readonly owned: readonly Count[];
  readonly best: readonly Count[];
  /** Dollars a year, before the compliance cost. */
  readonly saving: number;
  readonly renewal: string | null;
}

/** The estate analysed, money in dollars a year. */
export interface Analysis {
  readonly today: number;
  readonly best: number;
  readonly steps: readonly { move: Move | 'compliance'; saving: number }[];
  readonly saving: number;
  readonly complianceGap: { seats: number; cost: number };
  readonly inYear: number;
  readonly unused: number;
  readonly unpriced: number;
  readonly nextRenewalMonth: number | null;
  readonly products: readonly ProductResult[];
}

// ------------------------------------------------------------------------------------------------ the estate

const norm = (s: string): string => s.trim().toLowerCase();
const pkOf = (publisher: string, product: string): string => `${norm(publisher)}|${norm(product)}`;
const sum = (xs: Iterable<number>): number => {
  let s = 0;
  for (const x of xs) s += x;
  return s;
};

interface Edition {
  readonly id: string;
  readonly key: string;
  rank: number;
  price: number | null;
  readonly includes: readonly Need[];
}

interface Product {
  readonly pk: string;
  readonly publisher: string;
  readonly product: string;
  core: boolean;
  readonly editions: Map<string, Edition>;
  readonly alt?: { userPrice: number; basePrice: number };
}

/** The products and editions the estate knows: the catalog's, with the tenant's own prices and the editions it adds. */
function universe(licences: readonly LicenceRow[], catalog: readonly CatalogProduct[]): Map<string, Product> {
  const out = new Map<string, Product>();
  for (const c of catalog) {
    const pk = pkOf(c.publisher, c.product);
    const editions = new Map<string, Edition>();
    for (const e of c.editions) editions.set(norm(e.id), { id: e.id, key: norm(e.id), rank: e.rank, price: e.price, includes: e.includes ?? [] });
    out.set(pk, { pk, publisher: c.publisher, product: c.product, core: c.metric === 'core', editions, ...(c.metrics === undefined ? {} : { alt: { userPrice: c.metrics.userPrice, basePrice: c.metrics.basePrice } }) });
  }
  const priced = new Map<string, { owned: number; spend: number; price: number }>();
  for (const r of licences) {
    const pk = pkOf(r.publisher, r.product);
    let p = out.get(pk);
    if (p === undefined) {
      p = { pk, publisher: r.publisher, product: r.product, core: false, editions: new Map() };
      out.set(pk, p);
    }
    if (r.metric === 'core') p.core = true;
    const k = `${pk}|${norm(r.edition)}`;
    const a = priced.get(k) ?? { owned: 0, spend: 0, price: r.unit_price };
    a.owned += r.owned;
    a.spend += r.owned * r.unit_price;
    a.price = a.owned > 0 ? a.spend / a.owned : r.unit_price;
    priced.set(k, a);
  }
  for (const [k, a] of priced) {
    const sep = k.lastIndexOf('|');
    const pk = k.slice(0, sep);
    const ek = k.slice(sep + 1);
    const p = out.get(pk)!;
    const e = p.editions.get(ek);
    if (e !== undefined) e.price = a.price;
    else {
      const id = licences.find((r) => pkOf(r.publisher, r.product) === pk && norm(r.edition) === ek)!.edition;
      p.editions.set(ek, { id, key: ek, rank: Number.NaN, price: a.price, includes: [] });
    }
  }
  // A tenant edition the catalog does not know takes a rank by price: after the dearest catalog edition that costs no more.
  for (const p of out.values()) {
    const known = [...p.editions.values()].filter((e) => Number.isFinite(e.rank));
    const unknown = [...p.editions.values()].filter((e) => !Number.isFinite(e.rank)).sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
    if (known.length === 0) unknown.forEach((e, i) => (e.rank = i + 1));
    else for (const e of unknown) e.rank = known.filter((k) => (k.price ?? 0) <= (e.price ?? 0)).reduce((m, k) => Math.max(m, k.rank), 0) + HALF;
  }
  return out;
}

/** What an offer item covers: for each product, the highest rank it supplies. */
interface Item {
  readonly id: string;
  /** The edition id or the bundle id, as the screen names it. */
  readonly label: string;
  readonly kind: 'edition' | 'bundle';
  readonly price: number;
  readonly rank: number;
  /** The product the item is counted under (a bundle: its first cover). */
  readonly pk: string;
  readonly covers: ReadonlyMap<string, number>;
}

function itemsOf(publisher: string, prods: ReadonlyMap<string, Product>, catalog: readonly CatalogProduct[]): Item[] {
  const items: Item[] = [];
  const rankOf = (n: Need): { pk: string; rank: number } | null => {
    const p = [...prods.values()].find((x) => norm(x.publisher) === norm(publisher) && norm(x.product) === norm(n.product));
    const e = p?.editions.get(norm(n.edition));
    return p === undefined || e === undefined ? null : { pk: p.pk, rank: e.rank };
  };
  for (const p of prods.values()) {
    if (norm(p.publisher) !== norm(publisher) || p.core) continue;
    for (const e of p.editions.values()) {
      if (e.price === null) continue;
      const covers = new Map<string, number>([[p.pk, e.rank]]);
      for (const inc of e.includes) {
        const r = rankOf(inc);
        if (r !== null) covers.set(r.pk, Math.max(covers.get(r.pk) ?? -Infinity, r.rank));
      }
      items.push({ id: `${p.product}:${e.id}`, label: e.id, kind: 'edition', price: e.price, rank: e.rank, pk: p.pk, covers });
    }
  }
  for (const c of catalog) {
    if (norm(c.publisher) !== norm(publisher)) continue;
    for (const b of c.bundles ?? []) {
      const covers = new Map<string, number>();
      for (const n of b.covers) {
        const r = rankOf(n);
        if (r !== null) covers.set(r.pk, Math.max(covers.get(r.pk) ?? -Infinity, r.rank));
      }
      if (covers.size === 0) continue;
      items.push({ id: `bundle:${b.id}`, label: b.id, kind: 'bundle', price: b.price, rank: 0, pk: covers.keys().next().value as string, covers });
    }
  }
  return items;
}

interface Offer {
  readonly cost: number;
  readonly items: readonly Item[];
}

/** The cheapest cover of `needs`: cost, then the fewest items, then the lowest ranks. `filter` limits which items may be used. */
function cheapest(needs: readonly { pk: string; rank: number }[], items: readonly Item[], filter: (i: Item) => boolean): Offer | null {
  const options = needs.map((n) => items.filter((i) => filter(i) && (i.covers.get(n.pk) ?? -Infinity) >= n.rank));
  if (options.some((o) => o.length === 0)) return null;
  let best: { cost: number; items: Item[]; rankSum: number } | null = null;
  let seen = 0;
  const walk = (j: number, chosen: Item[]): void => {
    if (seen > COMBO_CAP) return;
    if (j === options.length) {
      seen++;
      const distinct = [...new Set(chosen)];
      const cost = sum(distinct.map((i) => i.price));
      const rankSum = sum(distinct.map((i) => i.rank));
      if (best === null || cost < best.cost - SEAT_EPS || (Math.abs(cost - best.cost) <= SEAT_EPS && (distinct.length < best.items.length || (distinct.length === best.items.length && rankSum < best.rankSum)))) best = { cost, items: distinct, rankSum };
      return;
    }
    for (const o of options[j]!) walk(j + 1, [...chosen, o]);
  };
  walk(0, []);
  return best === null ? null : { cost: (best as { cost: number }).cost, items: (best as { items: Item[] }).items };
}

/** Month of the plan year a renewal lands (1..12; 13 = after the plan year). */
export function renewalMonth(renewal: string | undefined, planYear: number | undefined): number {
  if (renewal === undefined) return 1;
  const m = /^(\d{4})-(\d{2})/.exec(renewal);
  if (m === null) return 1;
  const year = Number(m[1]);
  const month = Math.min(MONTHS, Math.max(1, Number(m[2])));
  if (planYear !== undefined && year > planYear) return MONTHS + 1;
  if (planYear !== undefined && year < planYear) return 1;
  return month;
}

const ceilSeats = (x: number): number => Math.ceil(x - SEAT_EPS);

interface Seg {
  readonly row: UsageRow;
  /** Seats the segment takes: its active people plus the buffer. */
  readonly n: number;
  /** Its active people (the buffer is not a licence the estate lacks). */
  readonly act: number;
  readonly needs: readonly { pk: string; rank: number; ed: string }[];
  readonly anchor: string;
  readonly best: Offer | null;
  readonly dg: Offer | null;
  /** Share of the segment's active people the estate has no licence for (compliance). */
  frac: number;
}

/** Analyse the estate: today, the cheapest compliant mix, each move's share, compliance, and when savings land. Dollars. */
export function analyseLicences(licences: readonly LicenceRow[], usage: readonly UsageRow[], catalog: readonly CatalogProduct[], opt: Options): Analysis {
  const moves = new Set(opt.moves);
  const prods = universe(licences, catalog);
  const today = sum(licences.map((r) => r.owned * r.unit_price));
  const itemCache = new Map<string, Item[]>();
  const items = (publisher: string): Item[] => {
    const k = norm(publisher);
    let v = itemCache.get(k);
    if (v === undefined) itemCache.set(k, (v = itemsOf(publisher, prods, catalog)));
    return v;
  };

  // Owned by product and edition (the estate as it is).
  interface Held { pk: string; ek: string; owned: number; price: number }
  const heldMap = new Map<string, Held>();
  for (const r of licences) {
    const pk = pkOf(r.publisher, r.product);
    const k = `${pk}|${norm(r.edition)}`;
    const h = heldMap.get(k) ?? { pk, ek: norm(r.edition), owned: 0, price: 0 };
    h.price = (h.price * h.owned + r.unit_price * r.owned) / Math.max(h.owned + r.owned, SEAT_EPS);
    h.owned += r.owned;
    heldMap.set(k, h);
  }
  const held = [...heldMap.values()];
  const isCore = (pk: string): boolean => prods.get(pk)?.core === true;

  // Segments of active people with what they need, priced at the cheapest cover and at the single-edition cover.
  const segs: Seg[] = [];
  let unpriced = 0;
  const cache = new Map<string, { best: Offer | null; dg: Offer | null }>();
  const spendOf = new Map<string, number>();
  for (const h of held) spendOf.set(h.pk, (spendOf.get(h.pk) ?? 0) + h.owned * h.price);
  for (const row of usage) {
    if (!(row.active > 0)) continue;
    const needs: { pk: string; rank: number; ed: string }[] = [];
    let ok = true;
    for (const n of row.needs) {
      const pk = pkOf(row.publisher, n.product);
      if (isCore(pk)) continue;
      const e = prods.get(pk)?.editions.get(norm(n.edition));
      if (e === undefined) ok = false;
      else needs.push({ pk, rank: e.rank, ed: e.key });
    }
    if (needs.length === 0) continue;
    const seats = ceilSeats(row.active * (1 + opt.buffer));
    if (!ok) {
      unpriced += seats;
      continue;
    }
    const sig = `${norm(row.publisher)}#${needs.map((n) => `${n.pk}:${n.rank}`).sort().join('+')}`;
    let offers = cache.get(sig);
    if (offers === undefined) {
      const pool = items(row.publisher);
      const best = cheapest(needs, pool, () => true);
      const single = pool.filter((i) => i.kind === 'edition').map((i) => ({ i, offer: cheapest(needs, [i], () => true) })).filter((x) => x.offer !== null);
      const one = single.length === 0 ? null : single.reduce((m, x) => (x.offer!.cost < m.offer!.cost ? x : m)).offer;
      const dg = one ?? cheapest(needs, pool, (i) => i.kind === 'edition') ?? best;
      offers = { best, dg: dg !== null && best !== null && dg.cost < best.cost ? best : dg };
      cache.set(sig, offers);
    }
    if (offers.best === null) {
      unpriced += seats;
      continue;
    }
    // The anchor is the product the segment's saving is counted under: the needed product with the most owned spend.
    const anchor = [...needs].sort((a, b) => (spendOf.get(b.pk) ?? 0) - (spendOf.get(a.pk) ?? 0) || (a.pk < b.pk ? -1 : 1))[0]!.pk;
    segs.push({ row, n: seats, act: ceilSeats(row.active), needs, anchor, best: offers.best, dg: offers.dg, frac: 0 });
  }

  // Compliance: where the people who need a product at a rank or above outnumber the seats that supply it.
  const supply = (pk: string, rank: number): number => {
    let s = 0;
    for (const h of held) {
      const p = prods.get(h.pk)!;
      const e = p.editions.get(h.ek);
      if (e === undefined) continue;
      if (h.pk === pk && e.rank >= rank) s += h.owned;
      else if (h.pk !== pk) for (const inc of e.includes) if (pkOf(p.publisher, inc.product) === pk) {
        const r = prods.get(pk)?.editions.get(norm(inc.edition));
        if (r !== undefined && r.rank >= rank) s += h.owned;
      }
    }
    return s;
  };
  const needPks = new Set(segs.flatMap((s) => s.needs.map((n) => n.pk)));
  const gaps = new Map<string, { rank: number; share: number }>();
  for (const pk of needPks) {
    const ranks = [...new Set(segs.flatMap((s) => s.needs.filter((n) => n.pk === pk).map((n) => n.rank)))];
    let worst: { rank: number; share: number; gap: number } | null = null;
    for (const r of ranks) {
      const demand = sum(segs.filter((s) => s.needs.some((n) => n.pk === pk && n.rank >= r)).map((s) => s.act));
      const gap = demand - supply(pk, r);
      if (gap > SEAT_EPS && (worst === null || gap > worst.gap)) worst = { rank: r, share: gap / demand, gap };
    }
    if (worst !== null) gaps.set(pk, { rank: worst.rank, share: worst.share });
  }
  for (const s of segs) for (const n of s.needs) {
    const g = gaps.get(n.pk);
    if (g !== undefined && n.rank >= g.rank) s.frac = Math.max(s.frac, g.share);
  }
  const gapSeats = sum(segs.map((s) => s.act * s.frac));
  const gapCost = sum(segs.map((s) => s.act * s.frac * s.best!.cost));

  // Harvest: seats of people nobody has seen for the importer's window, then seats owned beyond what the active need.
  const activeSeats = (pk: string): number => sum(segs.filter((s) => s.needs.some((n) => n.pk === pk)).map((s) => s.n));
  const inactiveAt = new Map<string, number>();
  for (const row of usage) {
    if (!(row.inactive > 0)) continue;
    for (const n of row.needs) {
      const k = `${pkOf(row.publisher, n.product)}|${norm(n.edition)}`;
      inactiveAt.set(k, (inactiveAt.get(k) ?? 0) + row.inactive);
    }
  }
  const remain = new Map<string, number>();
  const harvestBy = new Map<string, number>();
  let unused = 0;
  for (const h of held) {
    if (isCore(h.pk)) continue;
    const k = `${h.pk}|${h.ek}`;
    const keep = Math.max(0, h.owned - (inactiveAt.get(k) ?? 0));
    remain.set(k, keep);
    unused += h.owned - keep;
    harvestBy.set(h.pk, (harvestBy.get(h.pk) ?? 0) + (h.owned - keep) * h.price);
  }
  for (const pk of new Set(held.filter((h) => !isCore(h.pk)).map((h) => h.pk))) {
    const mine = held.filter((h) => h.pk === pk);
    const have = sum(mine.map((h) => remain.get(`${pk}|${h.ek}`)!));
    const surplus = Math.max(0, have - activeSeats(pk));
    if (surplus <= SEAT_EPS || have <= 0) continue;
    const avg = sum(mine.map((h) => remain.get(`${pk}|${h.ek}`)! * h.price)) / have;
    for (const h of mine) remain.set(`${pk}|${h.ek}`, remain.get(`${pk}|${h.ek}`)! * ((have - surplus) / have));
    unused += surplus;
    harvestBy.set(pk, (harvestBy.get(pk) ?? 0) + surplus * avg);
  }
  const holdCost = (pk: string): number => sum(held.filter((h) => h.pk === pk).map((h) => remain.get(`${pk}|${h.ek}`)! * h.price));
  const nonCore = [...new Set(held.filter((h) => !isCore(h.pk)).map((h) => h.pk))];
  const s0 = sum(nonCore.map((pk) => sum(held.filter((h) => h.pk === pk).map((h) => h.owned * h.price))));
  const s1h = sum(nonCore.map(holdCost));
  const harvest = moves.has('harvest') ? s0 - s1h : 0;
  const kept = moves.has('harvest') ? 0 : s0 - s1h;
  const s1 = s1h + kept;

  // Downgrade and rebundle, per segment on the seats the estate covers; a move that is off leaves the level before it.
  const cov = (s: Seg): number => s.n - s.act * s.frac;
  const dgByAnchor = new Map<string, number>();
  const rbByAnchor = new Map<string, number>();
  for (const s of segs) {
    dgByAnchor.set(s.anchor, (dgByAnchor.get(s.anchor) ?? 0) + cov(s) * s.dg!.cost);
    rbByAnchor.set(s.anchor, (rbByAnchor.get(s.anchor) ?? 0) + cov(s) * (s.dg!.cost - s.best!.cost));
  }
  const dgTotal = sum(dgByAnchor.values());
  const s2 = (moves.has('downgrade') ? dgTotal : s1h) + kept;
  const rebundle = moves.has('rebundle') ? sum(rbByAnchor.values()) : 0;
  const downgrade = s1 - s2;

  // Metric: a core-licensed product costs the lower of its cores at today's price and the per-user alternative.
  const metricBy = new Map<string, number>();
  const bestCount = new Map<string, Count[]>();
  const coreToday = new Map<string, number>();
  for (const pk of new Set(held.filter((h) => isCore(h.pk)).map((h) => h.pk))) {
    const rows = licences.filter((r) => pkOf(r.publisher, r.product) === pk);
    const owned = sum(rows.map((r) => r.owned));
    const cost = sum(rows.map((r) => r.owned * r.unit_price));
    coreToday.set(pk, cost);
    const cores = rows.some((r) => r.cores !== undefined) ? sum(rows.map((r) => r.cores ?? r.owned)) : owned;
    const price = owned > 0 ? cost / owned : 0;
    const users = sum(usage.filter((u) => u.active > 0 && u.needs.some((n) => pkOf(u.publisher, n.product) === pk)).map((u) => ceilSeats(u.active * (1 + opt.buffer))));
    const alt = prods.get(pk)?.alt;
    const viaCores = Math.min(cost, cores * price);
    const viaUsers = alt === undefined ? Infinity : users * alt.userPrice + alt.basePrice;
    const chosen = moves.has('metric') ? Math.min(viaCores, viaUsers) : cost;
    metricBy.set(pk, cost - chosen);
    bestCount.set(pk, [moves.has('metric') && viaUsers < viaCores ? { item: 'users', kind: 'metric', n: users } : { item: 'cores', kind: 'metric', n: moves.has('metric') ? cores : owned }]);
  }
  const metric = sum(metricBy.values());

  const compliance = -gapCost;
  const saving = harvest + downgrade + rebundle + metric + compliance;

  // Products: owned, the best mix, the saving that is the product's, and when it lands.
  const rowsOut = new Map<string, { pk: string; saving: number; best: Map<string, Count> }>();
  const rowOf = (pk: string) => {
    let r = rowsOut.get(pk);
    if (r === undefined) rowsOut.set(pk, (r = { pk, saving: 0, best: new Map() }));
    return r;
  };
  for (const pk of nonCore) {
    const r = rowOf(pk);
    if (moves.has('harvest')) r.saving += harvestBy.get(pk) ?? 0;
    if (moves.has('downgrade')) r.saving += holdCost(pk) - (dgByAnchor.get(pk) ?? 0);
    if (moves.has('rebundle')) r.saving += rbByAnchor.get(pk) ?? 0;
  }
  for (const pk of dgByAnchor.keys()) if (!rowsOut.has(pk)) {
    const r = rowOf(pk);
    if (moves.has('downgrade')) r.saving += -(dgByAnchor.get(pk) ?? 0);
    if (moves.has('rebundle')) r.saving += rbByAnchor.get(pk) ?? 0;
  }
  for (const [pk, v] of metricBy) rowOf(pk).saving += v;
  for (const [pk, counts] of bestCount) for (const c of counts) rowOf(pk).best.set(c.item, c);
  for (const s of segs) for (const it of (moves.has('rebundle') ? s.best! : moves.has('downgrade') ? s.dg! : s.best!).items) {
    const r = rowOf(it.pk);
    const prior = r.best.get(it.id);
    r.best.set(it.id, { item: it.label, kind: it.kind, n: (prior?.n ?? 0) + cov(s) });
  }
  const products: ProductResult[] = [...rowsOut.values()].map((r) => {
    const p = prods.get(r.pk)!;
    const mine = licences.filter((x) => pkOf(x.publisher, x.product) === r.pk);
    const months = mine.map((x) => x.renewal).filter((x): x is string => x !== undefined).sort();
    const owned = new Map<string, Count>();
    for (const x of mine) owned.set(norm(x.edition), { item: x.edition, kind: 'edition', n: (owned.get(norm(x.edition))?.n ?? 0) + x.owned });
    return { publisher: p.publisher, product: p.product, owned: [...owned.values()], best: [...r.best.values()], saving: r.saving, renewal: months[0] ?? null };
  });
  products.sort((a, b) => b.saving - a.saving || (a.product < b.product ? -1 : 1));

  // Timing: each product's saving lands at its renewal month; compliance costs from month 1.
  let inYear = compliance;
  let next: number | null = null;
  for (const p of products) {
    const m = opt.respectRenewals ? renewalMonth(p.renewal ?? undefined, opt.planYear) : 1;
    inYear += (p.saving * Math.max(0, MONTHS + 1 - m)) / MONTHS;
    if (p.saving > 0 && m <= MONTHS && (next === null || m < next)) next = m;
  }

  return {
    today,
    best: today - saving,
    steps: [
      { move: 'harvest', saving: harvest },
      { move: 'downgrade', saving: downgrade },
      { move: 'rebundle', saving: rebundle },
      { move: 'metric', saving: metric },
      { move: 'compliance', saving: compliance },
    ],
    saving,
    complianceGap: { seats: gapSeats, cost: gapCost },
    inYear,
    unused,
    unpriced,
    nextRenewalMonth: next,
    products,
  };
}

// ------------------------------------------------------------------------------------------------ the sample

/**
 * The labelled sample: the catalog's illustrative estate scaled so its entitlement cost is `basisShare` of the basis
 * (dollars). Counts are whole seats. With a tenant's own licences, `usageOver` reads them against an illustrative usage picture.
 */
export function sampleEstate(c: LicenceCatalog, basis: number | null, planYear: number | undefined): { licences: LicenceRow[]; usage: UsageRow[] } {
  const prods = universe([], c.products);
  const priceOf = (publisher: string, product: string, edition: string): number => prods.get(pkOf(publisher, product))?.editions.get(norm(edition))?.price ?? 0;
  const base = sum(c.sample.licences.map((l) => l.owned * priceOf(l.publisher, l.product, l.edition)));
  const factor = basis !== null && basis > 0 && base > 0 ? (c.sample.basisShare * basis) / base : 1;
  // Seats owned round up and people round down, so scaling never invents a compliance gap.
  const own = (n: number): number => (n > 0 ? Math.max(1, Math.ceil(n * factor - SEAT_EPS)) : 0);
  const people = (n: number): number => (n > 0 ? Math.max(1, Math.floor(n * factor + SEAT_EPS)) : 0);
  // Without a plan year the renewal carries a placeholder year; the month alone then decides (see `renewalMonth`).
  const year = String(planYear ?? 0).padStart(YEAR_DIGITS, '0');
  const licences = c.sample.licences.map((l) => ({
    publisher: l.publisher,
    product: l.product,
    edition: l.edition,
    metric: l.metric,
    owned: own(l.owned),
    unit_price: priceOf(l.publisher, l.product, l.edition),
    ...(l.renewal_month === undefined ? {} : { renewal: `${year}-${String(l.renewal_month).padStart(MONTH_DIGITS, '0')}` }),
  }));
  if (basis !== null && basis > 0 && base > 0) trimToTarget(licences, c.sample.basisShare * basis);
  // A sample with no usage rows of its own is read through the profile, as a tenant's licences without usage are.
  const usage =
    c.sample.usage.length === 0
      ? usageOver(licences, c)
      : c.sample.usage.map((u) => ({ publisher: u.publisher, needs: u.needs, active: people(u.active), inactive: people(u.inactive) }));
  return { licences, usage };
}

/** Rounding every line up overshoots over hundreds of lines: the excess comes back off the largest lines. */
function trimToTarget(licences: { owned: number; unit_price: number }[], target: number): void {
  let excess = sum(licences.map((l) => l.owned * l.unit_price)) - target;
  for (const l of [...licences].sort((a, b) => b.owned * b.unit_price - a.owned * a.unit_price)) {
    if (l.unit_price <= 0) continue;
    const seats = Math.min(l.owned - 1, Math.floor(excess / l.unit_price));
    if (seats <= 0) continue;
    l.owned -= seats;
    excess -= seats * l.unit_price;
  }
}

/** An illustrative usage picture over a tenant's own licences (no usage uploaded): the profile's inactive share and edition shifts. */
export function usageOver(licences: readonly LicenceRow[], c: LicenceCatalog): UsageRow[] {
  const prods = universe(licences, c.products);
  const out: UsageRow[] = [];
  const p = c.sample.profile;
  for (const l of licences) {
    const prod = prods.get(pkOf(l.publisher, l.product))!;
    if (prod.core || l.owned <= 0) {
      if (prod.core) out.push({ publisher: l.publisher, needs: [{ product: l.product, edition: l.edition }], active: Math.round((l.cores ?? l.owned) * p.usersPerCore), inactive: 0 });
      continue;
    }
    const inactive = Math.round(l.owned * p.inactive);
    const active = l.owned - inactive;
    const ladder = [...prod.editions.values()].sort((a, b) => a.rank - b.rank);
    const at = ladder.findIndex((e) => e.key === norm(l.edition));
    if (inactive > 0) out.push({ publisher: l.publisher, needs: [{ product: l.product, edition: l.edition }], active: 0, inactive });
    // Cumulative rounding: the shares never add up to more people than there are seats.
    let acc = 0;
    let given = 0;
    for (const [shift, share] of p.shift) {
      const e = ladder[Math.max(0, at - shift)] ?? ladder[0]!;
      acc += share;
      const n = Math.min(active, Math.round(active * acc)) - given;
      given += n;
      if (n > 0) out.push({ publisher: l.publisher, needs: [{ product: l.product, edition: e.id }], active: n, inactive: 0 });
    }
  }
  // One segment per product edition: the study rounds seats up once per segment, not once per source line.
  const merged = new Map<string, UsageRow>();
  for (const u of out) {
    const k = `${u.publisher}|${u.needs.map((n) => `${n.product}:${n.edition}`).join('+')}`;
    const prior = merged.get(k);
    merged.set(k, prior === undefined ? u : { ...u, active: u.active + prior.active, inactive: u.inactive + prior.inactive });
  }
  return [...merged.values()];
}

// ------------------------------------------------------------------------------------------------ the problem

type Detail = SolverDetailMap['licence_mix'];

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `licence_mix: ${message}`);

const labelOf = (run: SolverRun<'licence_mix'>, variable: string): { label: string; unit: string } => {
  const v = run.model.bundle.variables.find((d) => d.id === variable);
  return { label: v?.label ?? variable, unit: v?.unit ?? '' };
};

const perM = (x: number): number => x / USD_PER_M;

export async function licenceMixProblem(run: SolverRun<'licence_mix'>, params: LicenceMixParams): Promise<SolverOutcome<'licence_mix'>> {
  const catalog = params.catalog as LicenceCatalog | undefined;
  if (catalog === undefined || !Array.isArray(catalog.products) || catalog.products.length === 0) throw bad('the study catalog is missing');
  const d = catalog.defaults;
  const opt: Options = {
    buffer: params.buffer ?? d.buffer,
    moves: params.moves ?? d.moves,
    respectRenewals: params.respectRenewals ?? d.respectRenewals,
    ...(params.planYear === undefined ? {} : { planYear: params.planYear }),
  };
  const basis = params.basis ?? null;
  const basisValue = basis !== null && run.model.base.has(basis.node as CellKey) ? run.model.base.get(basis.node as CellKey) : null;

  const sample = params.data.source === 'sample';
  let licences: readonly LicenceRow[];
  let usage: readonly UsageRow[];
  if (sample) {
    ({ licences, usage } = sampleEstate(catalog, basisValue === null ? null : basisValue * USD_PER_M, params.planYear));
  } else {
    licences = run.model.studyData?.licences ?? [];
    if (licences.length === 0) throw bad('no licences. Upload them, or use the sample');
    const rows = run.model.studyData?.usage ?? [];
    if (params.sampleUsage === true) usage = usageOver(licences, catalog);
    else if (rows.length === 0) throw bad('no usage. Upload it, or use the sample usage');
    else usage = rows;
  }
  await run.batch();

  const a = analyseLicences(licences, usage, catalog.products, opt);
  await run.batch();

  const warnings: string[] = [];
  if (a.unpriced > 0) warnings.push(`${Math.round(a.unpriced)} seats have no price in the catalog or your licences: left as they are`);
  const entries: HandoffTarget[] = [];
  const figures: Record<string, Figure> = {};
  const entry = catalog.handoff;
  const variable = run.model.bundle.variables.find((v) => v.id === entry.var);
  const onCell = `lev.on[${entry.lever}]` as CellKey;
  if (a.saving > 0 && variable !== undefined && variable.min !== null && variable.max !== null && run.model.base.has(entry.var as CellKey) && run.model.base.has(onCell)) {
    // The study's rate on what it covers: saving over today's cost of the covered licences, clamped to the input's range.
    const rate = rateFigure(a.saving, a.today, [variable.min, variable.max]);
    if ('warning' in rate) warnings.push(rate.warning);
    else {
      entries.push(entry, { id: `${entry.id}.on`, lever: entry.lever, var: 'lev.on', target: entry.target, member: entry.lever });
      figures[entry.id] = { value: rate.value, capped: rate.capped };
      figures[`${entry.id}.on`] = { value: 1 };
      // One-time cost: only when the defaults carry a software-asset-management cost (a share of the run-rate).
      if (entry.ot !== undefined && d.samOneTime !== undefined) {
        const ot = run.model.bundle.variables.find((v) => v.id === entry.ot);
        if (ot !== undefined && ot.min !== null && ot.max !== null && run.model.base.has(entry.ot as CellKey)) {
          const want = d.samOneTime / perM(a.saving);
          const clamped = Math.min(ot.max, Math.max(ot.min, want));
          if (clamped !== want) warnings.push(`${labelOf(run, entry.ot).label}: clamped to its range`);
          figures[entry.id] = { ...figures[entry.id]!, oneTime: clamped };
        }
      }
    }
  }
  const handoff = buildHandoff(entries, figures, (v, member) => {
    const cell = (member === '' ? v : `${v}[${member}]`) as CellKey;
    return run.model.base.has(cell) ? run.model.base.get(cell) : undefined;
  });
  const changes: Change[] = handoff.changes.map((c) => ({ ...c, cell: c.cell.replace(/\[\]$/, '') as CellKey }));
  const priced = await priceHandoff(run, changes, handoff.rows);

  const detail: Detail = {
    sample,
    headline: { value: perM(a.saving), unit: '$M/yr', label: 'Run-rate' },
    kpis: [
      { id: 'unused', label: 'Unused seats', value: Math.round(a.unused), unit: 'units' },
      { id: 'shortfall', label: 'Compliance gap', value: Math.round(a.complianceGap.seats), unit: 'units', ...(a.complianceGap.seats > 0 ? { tone: 'warn' as const } : {}) },
      { id: 'renewal', label: 'Next renewal', value: a.nextRenewalMonth ?? 0, unit: 'month' },
    ],
    handoff: {
      rows: priced.rows.map((r) => ({ lever: r.lever, var: r.var, ...labelOf(run, r.var), from: r.from, to: r.to, rate: r.rate, rr: r.rr, capped: r.capped, kept: r.kept })),
      net: priced.net,
      assumed: priced.assumed,
      unmapped: [...handoff.unmapped],
      warnings: [...warnings, ...handoff.warnings],
    },
    basis: basis === null || basisValue === null ? null : { node: basis.node, label: basis.label, value: basisValue, covered: basisValue > 0 ? perM(a.today) / basisValue : 0 },
    today: perM(a.today),
    best: perM(a.best),
    steps: a.steps.map((s) => ({ move: s.move, saving: perM(s.saving) })),
    complianceGap: { seats: Math.round(a.complianceGap.seats), cost: perM(a.complianceGap.cost) },
    inYear: perM(a.inYear),
    products: a.products.map((p) => ({ ...p, saving: perM(p.saving), owned: p.owned.map((c) => ({ ...c })), best: p.best.map((c) => ({ ...c })) })),
  };
  return {
    status: changes.length > 0 ? 'optimal' : 'feasible',
    changes,
    metrics: { saving: perM(a.saving), in_year: perM(a.inYear), today: perM(a.today), best: perM(a.best) },
    seed: 0,
    detail,
  };
}
