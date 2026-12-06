/**
 * TEL-16: `network_design`, the network design study. What the WAN would cost if it were designed today for each site's
 * bandwidth, latency and redundancy: which carriers, which links, which backup, and the gap to the current bill.
 *
 * Each site takes the cheapest feasible design for its tier (bronze one link; silver a primary and a backup of a different
 * technology; gold two links on two carriers). Hubs join a core mesh. The search enumerates carrier sets (at most
 * `maxCarriers`, never more than {@link MAX_SETS}), and for each set settles the carriers' volume discounts with a fixed
 * point. The cheapest feasible set wins; ties go to the lexicographically first. Deterministic and pure: the model, its
 * catalog (in the params) and the site and offer rows (`model.studyData`) only. A site holds no person, only a user count.
 */
import type { CellKey } from '@glidepath/engine';
import { SolverError } from '../errors';
import { seek } from '../problems/seek';
import type { SolverRun } from '../run';
import type { Change, NetworkDesignParams, SolverDetailMap, SolverOutcome } from '../types';
import { buildHandoff } from './handoff';
import type { Figure, HandoffTarget } from './handoff';

/** Dollars in a model $M (a unit conversion, not a business number). */
const USD_PER_M = 1e6;
const MONTHS = 12;
/** Fixed-point rounds per carrier set (a method constant: it settles in two or three). */
const MAX_ITER = 10;
/** Carriers considered at once: the ones that can serve the most sites (a cap on the search, not a business number). */
export const MAX_CARRIER_POOL = 10;
/** Most carrier sets one run enumerates; `maxCarriers` is lowered until the count fits. */
export const MAX_SETS = 700;
/** Hubs joined in the core mesh (pairs grow with the square): the ones with the most access bandwidth behind them. */
const MAX_HUBS = 20;
/** Most sites a result lists; `siteTotal` counts them all. */
const SITES_DETAIL_CAP = 1000;
/** Links of a gold design (two carriers) and the smallest set that can serve it. */
const PAIR = 2;
/** Slack for comparing floats. */
const EPS = 1e-9;
/** Order the legacy sample circuits when the sample's sites are numbered: digits of a site id. */
const ID_DIGITS = 3;

// ------------------------------------------------------------------------------------------------ shapes

export type Tier = 'gold' | 'silver' | 'bronze';
export type Role = 'primary' | 'backup' | 'second';

export interface NetworkKindProfile {
  readonly id: string;
  readonly label: string;
  readonly tier: Tier;
  readonly mbpsPerUser: number;
  readonly minMbps: number;
  readonly latencyMs: number;
  readonly hub: boolean;
}

export interface NetworkOffer {
  readonly carrier: string;
  readonly tech: string;
  readonly region: string;
  readonly mbps: number;
  readonly monthly: number;
  readonly install?: number;
  readonly latency_ms?: number;
  readonly backup_only?: boolean;
}

export interface NetworkSite {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly region: string;
  readonly users: number;
  readonly lat?: number;
  readonly lon?: number;
  readonly mbps?: number;
  readonly tier?: Tier;
  readonly circuits: readonly { readonly carrier: string; readonly tech: string; readonly mbps: number; readonly monthly: number; readonly term_end?: string }[];
  /** How many sites this one stands for (the sample's scale; 1 for a tenant's own sites). */
  readonly weight?: number;
}

export interface DiscountTier {
  readonly minMonthly: number;
  readonly discount: number;
}

export interface NetworkBook {
  readonly regionFactor: Readonly<Record<string, number>>;
  readonly carriers: readonly { readonly id: string; readonly tiers: readonly DiscountTier[] }[];
  readonly offers: readonly {
    readonly carrier: string;
    readonly tech: string;
    readonly regions: readonly string[];
    readonly latency_ms: number;
    readonly backup_only: boolean;
    readonly steps: readonly (readonly [number, number, number])[];
  }[];
}

export interface NetworkDefaults {
  readonly maxCarriers: number;
  readonly backupShare: number;
  readonly coreShare: number;
  readonly carrierCap: number;
}

export interface NetworkCatalog {
  readonly kinds: readonly NetworkKindProfile[];
  readonly book: NetworkBook;
  readonly defaults: NetworkDefaults;
  readonly handoff: HandoffTarget;
  readonly sample: {
    readonly per: number;
    readonly copies: number;
    readonly headroom: number;
    readonly premium: number;
    readonly legacy: { readonly carrier: string; readonly tech: string };
    readonly sites: readonly { readonly kind: string; readonly region: string; readonly n: number; readonly users: number }[];
  };
}

export interface DesignOptions {
  readonly maxCarriers: number;
  readonly backupShare: number;
  readonly coreShare: number;
  readonly carrierCap: number;
  /** Redundancy per site kind: it overrides a site's own tier and the kind's default. */
  readonly tiers?: Readonly<Record<string, Tier>>;
  readonly latencyMs?: Readonly<Record<string, number>>;
  readonly latencyScale?: number;
  readonly mbpsPerUser?: Readonly<Record<string, number>>;
}

export interface Hooks {
  /** Awaited before each carrier set (abort and yield live there). */
  readonly tick?: () => Promise<void>;
  readonly progress?: (fraction: number, note: string) => void;
  readonly trace?: (iter: number, objective: number, bestSoFar: number) => void;
}

export interface DesignedLink {
  readonly carrier: string;
  readonly tech: string;
  readonly mbps: number;
  /** Dollars a month before and after the carrier's volume discount. */
  readonly list: number;
  readonly monthly: number;
  readonly install: number;
  readonly role: Role;
}

export interface SiteResult {
  readonly site: NetworkSite;
  readonly tier: Tier;
  readonly bw: number;
  /** Null: no design could serve the site. */
  readonly links: readonly DesignedLink[] | null;
  /** Why today's circuits fail the site's tier, or null. */
  readonly risk: string | null;
  /** Install of the links that are not identical to a current circuit, dollars. */
  readonly install: number;
  /** The hub the site reaches the core through (null for a hub itself, or when there is none). */
  readonly hub: string | null;
}

export interface CoreLink {
  readonly from: string;
  readonly to: string;
  readonly carrier: string;
  readonly tech: string;
  /** Total capacity (parallel links of the offer's size). */
  readonly mbps: number;
  readonly list: number;
  readonly install: number;
}

export interface NetworkDesign {
  readonly status: 'optimal' | 'infeasible';
  readonly carrierSet: readonly string[];
  /** Dollars a year. */
  readonly designed: number;
  readonly bill: number;
  readonly gap: number;
  /** Install of every new link, dollars once. */
  readonly oneTime: number;
  readonly sites: readonly SiteResult[];
  readonly core: readonly CoreLink[];
  readonly carriers: readonly { carrier: string; cost: number; share: number }[];
  readonly warnings: readonly string[];
  readonly setsTried: number;
}

// ------------------------------------------------------------------------------------------------ the price book

/** The book's offers as flat rows (one per bandwidth step, region and carrier), with the region factor on the price. */
export function expandBook(book: NetworkBook): NetworkOffer[] {
  const out: NetworkOffer[] = [];
  for (const o of book.offers) {
    for (const region of o.regions) {
      const factor = book.regionFactor[region] ?? 1;
      for (const [mbps, monthly, install] of o.steps) {
        out.push({ carrier: o.carrier, tech: o.tech, region, mbps, monthly: Math.round(monthly * factor), install: Math.round(install * factor), latency_ms: o.latency_ms, backup_only: o.backup_only });
      }
    }
  }
  return out;
}

/** The tenant's quotes replace the book's for their carrier and region; the rest of the book stays. */
export function mergeOffers(book: readonly NetworkOffer[], tenant: readonly NetworkOffer[]): NetworkOffer[] {
  const replaced = new Set(tenant.map((o) => `${o.carrier}|${o.region}`));
  return [...book.filter((o) => !replaced.has(`${o.carrier}|${o.region}`)), ...tenant];
}

// ------------------------------------------------------------------------------------------------ helpers

const sum = (xs: Iterable<number>): number => {
  let s = 0;
  for (const x of xs) s += x;
  return s;
};
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Number of carrier sets of size 1..k out of n (the search's size). */
export function setCount(n: number, k: number): number {
  let total = 0;
  let c = 1;
  for (let i = 1; i <= Math.min(k, n); i++) {
    c = (c * (n - i + 1)) / i;
    total += Math.round(c);
  }
  return total;
}

/** Every subset of `pool` of size 1..k, smaller first, each in pool order (the pool is sorted: lexicographic). */
function* subsets(pool: readonly string[], k: number): Generator<string[]> {
  for (let size = 1; size <= Math.min(k, pool.length); size++) {
    const idx = Array.from({ length: size }, (_, i) => i);
    for (;;) {
      yield idx.map((i) => pool[i]!);
      let i = size - 1;
      while (i >= 0 && idx[i] === pool.length - size + i) i--;
      if (i < 0) break;
      idx[i]!++;
      for (let j = i + 1; j < size; j++) idx[j] = idx[j - 1]! + 1;
    }
  }
}

const discountOf = (tiers: readonly DiscountTier[] | undefined, spend: number): number => {
  let d = 0;
  for (const t of tiers ?? []) if (spend + EPS >= t.minMonthly && t.discount > d) d = t.discount;
  return d;
};

interface Cand {
  readonly carrier: string;
  readonly tech: string;
  readonly mbps: number;
  readonly list: number;
  readonly install: number;
  readonly latency: number;
}

interface Cls {
  readonly region: string;
  readonly tier: Tier;
  readonly bw: number;
  readonly w: number;
  readonly members: number[];
  readonly prim: readonly Cand[];
  readonly back: readonly Cand[];
}

interface ClsDesign {
  readonly links: readonly { readonly cand: Cand; readonly role: Role }[];
}

// ------------------------------------------------------------------------------------------------ the search

/**
 * Designs the network. `tiers` is each carrier's volume discount table (by carrier id). Money is dollars. Sites of the
 * same region, tier, bandwidth and latency share one design (the class), so the answer never depends on their order.
 */
export async function designNetwork(
  sites: readonly NetworkSite[],
  offers: readonly NetworkOffer[],
  kinds: readonly NetworkKindProfile[],
  tiers: Readonly<Record<string, readonly DiscountTier[]>>,
  opt: DesignOptions,
  hooks: Hooks = {},
): Promise<NetworkDesign> {
  const warnings: string[] = [];
  const kindOf = new Map(kinds.map((k) => [k.id, k]));
  const usable = sites.filter((s) => kindOf.has(s.kind));
  if (usable.length < sites.length) warnings.push(`${sites.length - usable.length} sites have a type with no network profile: left out`);
  const ordered = [...usable].sort((a, b) => cmp(a.id, b.id));

  // Mobile carriers sell only backup links: they never count toward the number of carriers.
  const byCarrier = new Map<string, NetworkOffer[]>();
  for (const o of offers) {
    const list = byCarrier.get(o.carrier) ?? [];
    list.push(o);
    byCarrier.set(o.carrier, list);
  }
  const mobile = new Set([...byCarrier].filter(([, os]) => os.every((o) => o.backup_only === true)).map(([c]) => c));
  const sorted = [...offers].sort((a, b) => cmp(a.carrier, b.carrier) || cmp(a.tech, b.tech) || a.mbps - b.mbps || a.monthly - b.monthly);
  const byRegion = new Map<string, Map<string, NetworkOffer[]>>();
  for (const o of sorted) {
    const r = byRegion.get(o.region) ?? new Map<string, NetworkOffer[]>();
    const key = `${o.carrier}|${o.tech}`;
    const l = r.get(key) ?? [];
    l.push(o);
    r.set(key, l);
    byRegion.set(o.region, r);
  }

  // Needs per site.
  const need = (s: NetworkSite) => {
    const k = kindOf.get(s.kind)!;
    const perUser = opt.mbpsPerUser?.[s.kind] ?? k.mbpsPerUser;
    const bw = s.mbps ?? Math.max(k.minMbps, s.users * perUser);
    const tier: Tier = opt.tiers?.[s.kind] ?? s.tier ?? k.tier;
    const lat = (opt.latencyMs?.[s.kind] ?? k.latencyMs) * (opt.latencyScale ?? 1);
    return { bw, tier, lat };
  };

  // Classes: sites that need the same thing in the same region.
  const classes: Cls[] = [];
  const classOf = new Map<string, number>();
  const siteClass: number[] = [];
  ordered.forEach((s, i) => {
    const n = need(s);
    const key = `${s.region}|${n.tier}|${n.bw}|${n.lat}`;
    let ci = classOf.get(key);
    if (ci === undefined) {
      const regional = byRegion.get(s.region) ?? new Map<string, NetworkOffer[]>();
      const prim: Cand[] = [];
      const back: Cand[] = [];
      const backNeed = opt.backupShare * n.bw;
      for (const [, os] of regional) {
        let p: NetworkOffer | undefined;
        let b: NetworkOffer | undefined;
        for (const o of os) {
          if (o.backup_only !== true && o.mbps + EPS >= n.bw && (o.latency_ms ?? 0) <= n.lat + EPS && (p === undefined || o.monthly < p.monthly)) p = o;
          if (o.mbps + EPS >= backNeed && (b === undefined || o.monthly < b.monthly)) b = o;
        }
        const cand = (o: NetworkOffer): Cand => ({ carrier: o.carrier, tech: o.tech, mbps: o.mbps, list: o.monthly, install: o.install ?? 0, latency: o.latency_ms ?? 0 });
        if (p !== undefined) prim.push(cand(p));
        if (b !== undefined) back.push(cand(b));
      }
      ci = classes.length;
      classes.push({ region: s.region, tier: n.tier, bw: n.bw, w: 0, members: [], prim, back });
      classOf.set(key, ci);
    }
    const c = classes[ci]!;
    (c as { w: number }).w += s.weight ?? 1;
    c.members.push(i);
    siteClass.push(ci);
  });

  // Carriers that can serve at least one site, ranked by the sites they can serve; the pool is capped.
  const serves = new Map<string, number>();
  for (const c of classes) for (const p of c.prim) if (!mobile.has(p.carrier)) serves.set(p.carrier, (serves.get(p.carrier) ?? 0) + c.members.length);
  let ranked = [...serves].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([c]) => c);
  if (ranked.length > MAX_CARRIER_POOL) {
    warnings.push(`Considered the ${MAX_CARRIER_POOL} carriers that can serve the most sites`);
    ranked = ranked.slice(0, MAX_CARRIER_POOL);
  }
  const pool = [...ranked].sort(cmp);
  let k = Math.max(1, Math.min(opt.maxCarriers, pool.length));
  while (k > 1 && setCount(pool.length, k) > MAX_SETS) k--;

  // Hubs and their access load (for the core mesh).
  const hubSites = ordered.map((s, i) => ({ s, i })).filter(({ s }) => kindOf.get(s.kind)!.hub);
  const bwOf = ordered.map((s) => need(s).bw);
  const hubLoad = new Map<number, number>(hubSites.map(({ i }) => [i, 0]));
  const hubOf = new Map<number, string>();
  const near = (a: NetworkSite, b: NetworkSite): number => (a.lat !== undefined && a.lon !== undefined && b.lat !== undefined && b.lon !== undefined ? (a.lat - b.lat) ** PAIR + (a.lon - b.lon) ** PAIR : Number.POSITIVE_INFINITY);
  if (hubSites.length > 0) {
    ordered.forEach((s, i) => {
      if (hubLoad.has(i)) return;
      const same = hubSites.filter((h) => h.s.region === s.region);
      const from = same.length > 0 ? same : hubSites;
      let best = from[0]!;
      let bestD = near(s, best.s);
      for (const h of from) {
        const d = near(s, h.s);
        if (d < bestD) {
          best = h;
          bestD = d;
        }
      }
      hubLoad.set(best.i, hubLoad.get(best.i)! + (s.weight ?? 1) * bwOf[i]!);
      hubOf.set(i, best.s.id);
    });
  }
  let hubs = hubSites;
  if (hubs.length > MAX_HUBS) {
    warnings.push(`The core joins the ${MAX_HUBS} largest hubs; the others attach to them`);
    hubs = [...hubs].sort((a, b) => hubLoad.get(b.i)! - hubLoad.get(a.i)! || cmp(a.s.id, b.s.id)).slice(0, MAX_HUBS).sort((a, b) => a.i - b.i);
  }
  const pairs: { a: NetworkSite; b: NetworkSite; size: number }[] = [];
  for (let x = 0; x < hubs.length; x++)
    for (let y = x + 1; y < hubs.length; y++) pairs.push({ a: hubs[x]!.s, b: hubs[y]!.s, size: opt.coreShare * (hubLoad.get(hubs[x]!.i)! + hubLoad.get(hubs[y]!.i)!) });

  // One class's cheapest design inside a carrier set at the carriers' price factors.
  const designClass = (c: Cls, inSet: ReadonlySet<string>, f: (carrier: string) => number): ClsDesign | null => {
    const prim = c.prim.filter((p) => inSet.has(p.carrier));
    if (prim.length === 0) return null;
    if (c.tier === 'bronze') {
      let best = prim[0]!;
      for (const p of prim) if (p.list * f(p.carrier) < best.list * f(best.carrier) - EPS) best = p;
      return { links: [{ cand: best, role: 'primary' }] };
    }
    if (c.tier === 'gold') {
      // The cheapest link of each carrier, then the two cheapest carriers.
      const per = new Map<string, Cand>();
      for (const p of prim) {
        const cur = per.get(p.carrier);
        if (cur === undefined || p.list * f(p.carrier) < cur.list * f(cur.carrier) - EPS) per.set(p.carrier, p);
      }
      if (per.size < PAIR) return null;
      const two = [...per.values()].sort((a, b) => a.list * f(a.carrier) - b.list * f(b.carrier) || cmp(a.carrier, b.carrier)).slice(0, PAIR);
      return { links: [{ cand: two[0]!, role: 'primary' }, { cand: two[1]!, role: 'second' }] };
    }
    // silver: a primary and the cheapest backup of another technology
    const backBy = new Map<string, Cand>();
    for (const b of c.back) {
      if (!inSet.has(b.carrier) && !mobile.has(b.carrier)) continue;
      const cur = backBy.get(b.tech);
      if (cur === undefined || b.list * f(b.carrier) < cur.list * f(cur.carrier) - EPS) backBy.set(b.tech, b);
    }
    let best: { p: Cand; b: Cand; cost: number } | null = null;
    for (const p of prim) {
      for (const [tech, b] of backBy) {
        if (tech === p.tech) continue;
        const cost = p.list * f(p.carrier) + b.list * f(b.carrier);
        if (best === null || cost < best.cost - EPS) best = { p, b, cost };
      }
    }
    return best === null ? null : { links: [{ cand: best.p, role: 'primary' }, { cand: best.b, role: 'backup' }] };
  };

  // The core: every hub pair on the cheapest wave or MPLS offer of a carrier in the set.
  const coreFor = (inSet: ReadonlySet<string>, f: (carrier: string) => number): { links: CoreLink[]; gaps: number } => {
    const links: CoreLink[] = [];
    let gaps = 0;
    for (const p of pairs) {
      let best: (CoreLink & { net: number }) | null = null;
      for (const [, os] of byRegion.get(p.a.region) ?? []) {
        for (const o of os) {
          if (!inSet.has(o.carrier) || (o.tech !== 'wave' && o.tech !== 'mpls') || o.backup_only === true) continue;
          const count = Math.max(1, Math.ceil(p.size / o.mbps - EPS));
          const list = count * o.monthly;
          const net = list * f(o.carrier);
          if (best === null || net < best.net - EPS) best = { from: p.a.id, to: p.b.id, carrier: o.carrier, tech: o.tech, mbps: count * o.mbps, list, install: count * (o.install ?? 0), net };
        }
      }
      if (best === null) gaps++;
      else links.push({ from: best.from, to: best.to, carrier: best.carrier, tech: best.tech, mbps: best.mbps, list: best.list, install: best.install });
    }
    return { links, gaps };
  };

  interface Evaluated {
    readonly set: readonly string[];
    readonly designs: readonly (ClsDesign | null)[];
    readonly core: readonly CoreLink[];
    readonly coreGaps: number;
    readonly disc: ReadonlyMap<string, number>;
    readonly spend: ReadonlyMap<string, number>;
    /** Dollars a month after discounts. */
    readonly cost: number;
    readonly unserved: number;
    readonly capped: boolean;
  }

  const unservedOf = (designs: readonly (ClsDesign | null)[]): number => sum(designs.map((d, i) => (d === null ? classes[i]!.members.length : 0)));
  const sig = (designs: readonly (ClsDesign | null)[], core: readonly CoreLink[]): string =>
    designs.map((d) => (d === null ? '-' : d.links.map((l) => `${l.cand.carrier}/${l.cand.tech}/${l.cand.mbps}`).join('+'))).join(';') + '#' + core.map((c) => `${c.carrier}/${c.tech}/${c.mbps}`).join(';');

  const evaluate = (set: readonly string[]): Evaluated => {
    const inSet = new Set(set);
    let disc: Map<string, number> = new Map();
    let designs: (ClsDesign | null)[] = [];
    let core: CoreLink[] = [];
    let coreGaps = 0;
    let spend = new Map<string, number>();
    let prev = '';
    for (let it = 0; it < MAX_ITER; it++) {
      const f = (c: string): number => 1 - (disc.get(c) ?? 0);
      designs = classes.map((c) => designClass(c, inSet, f));
      const cf = coreFor(inSet, f);
      core = cf.links;
      coreGaps = cf.gaps;
      spend = new Map();
      designs.forEach((d, i) => {
        if (d !== null) for (const l of d.links) spend.set(l.cand.carrier, (spend.get(l.cand.carrier) ?? 0) + classes[i]!.w * l.cand.list);
      });
      for (const c of core) spend.set(c.carrier, (spend.get(c.carrier) ?? 0) + c.list);
      const next = new Map<string, number>();
      for (const [c, s] of spend) next.set(c, discountOf(tiers[c], s));
      const now = sig(designs, core);
      disc = next;
      if (now === prev) break;
      prev = now;
    }
    let cost = 0;
    for (const [c, s] of spend) cost += s * (1 - (disc.get(c) ?? 0));
    const capped = set.length >= PAIR && cost > 0 && [...spend].some(([c, s]) => !mobile.has(c) && (s * (1 - (disc.get(c) ?? 0))) / cost > opt.carrierCap + EPS);
    return { set, designs, core, coreGaps, disc, spend, cost, unserved: unservedOf(designs), capped };
  };

  // Phase 1: which sets serve every site (feasibility does not depend on discounts). Phase 2: cost those that do.
  const all = [...subsets(pool, k)];
  const none = (): Evaluated => ({ set: [], designs: classes.map(() => null), core: [], coreGaps: 0, disc: new Map(), spend: new Map(), cost: 0, unserved: ordered.length, capped: false });
  const flat = (): ((c: string) => number) => () => 1;
  const feasibility = all.map((set) => unservedOf(classes.map((c) => designClass(c, new Set(set), flat()))));
  const fewest = feasibility.length === 0 ? ordered.length : Math.min(...feasibility);
  const todo = all.filter((_, i) => feasibility[i] === fewest);
  let bestOk: Evaluated | null = null;
  let bestAny: Evaluated | null = null;
  for (let i = 0; i < todo.length; i++) {
    await hooks.tick?.();
    const e = evaluate(todo[i]!);
    const better = (cur: Evaluated | null): boolean => cur === null || e.cost < cur.cost - EPS;
    if (e.unserved === 0 && !e.capped && better(bestOk)) bestOk = e;
    if (better(bestAny)) bestAny = e;
    const objective = (e.cost * MONTHS) / USD_PER_M;
    hooks.progress?.((i + 1) / todo.length, `Carrier set ${i + 1} of ${todo.length}`);
    hooks.trace?.(i, objective, (((bestOk ?? bestAny)!.cost * MONTHS) / USD_PER_M));
  }
  const chosen = bestOk ?? bestAny ?? none();
  if (bestOk === null && chosen.unserved === 0 && chosen.capped) warnings.push('No carrier set keeps every carrier under the spend cap');

  // The chosen design, site by site.
  const spend = chosen.spend;
  const disc = chosen.disc;
  const results: SiteResult[] = ordered.map((s, i) => {
    const n = need(s);
    const d = chosen.designs[siteClass[i]!] ?? null;
    const links: DesignedLink[] | null = d === null ? null : d.links.map((l) => ({ carrier: l.cand.carrier, tech: l.cand.tech, mbps: l.cand.mbps, list: l.cand.list, monthly: l.cand.list * (1 - (disc.get(l.cand.carrier) ?? 0)), install: l.cand.install, role: l.role }));
    let install = 0;
    if (links !== null) {
      const have = s.circuits.map((c) => `${c.carrier}|${c.tech}|${c.mbps}`);
      for (const l of links) {
        const at = have.indexOf(`${l.carrier}|${l.tech}|${l.mbps}`);
        if (at >= 0) have.splice(at, 1);
        else install += l.install;
      }
    }
    return { site: s, tier: n.tier, bw: n.bw, links, risk: riskOf(s, n.tier, n.bw), install, hub: hubOf.get(i) ?? null };
  });
  const weightOf = (r: SiteResult): number => r.site.weight ?? 1;
  const carrierCost = [...spend].map(([carrier, s]) => ({ carrier, cost: s * (1 - (disc.get(carrier) ?? 0)) * MONTHS }));
  const designed = sum(carrierCost.map((c) => c.cost));
  const bill = sum(results.map((r) => weightOf(r) * sum(r.site.circuits.map((c) => c.monthly)) * MONTHS));
  const oneTime = sum(results.map((r) => weightOf(r) * r.install)) + sum(chosen.core.map((c) => c.install));
  if (chosen.coreGaps > 0) warnings.push(`${chosen.coreGaps} core links have no wave or MPLS price in this set`);
  const unserved = results.filter((r) => r.links === null);
  if (unserved.length > 0) warnings.push(`${unserved.length} sites cannot be served with ${k} carrier${k === 1 ? '' : 's'}`);
  return {
    status: unserved.length === 0 && !chosen.capped && bestOk !== null ? 'optimal' : 'infeasible',
    carrierSet: chosen.set,
    designed,
    bill,
    gap: bill - designed,
    oneTime,
    sites: results,
    core: chosen.core,
    carriers: carrierCost.filter((c) => c.cost > 0).map((c) => ({ ...c, share: designed > 0 ? c.cost / designed : 0 })).sort((a, b) => b.cost - a.cost || cmp(a.carrier, b.carrier)),
    warnings,
    setsTried: todo.length,
  };
}

/** Why today's circuits fail a site's tier, or null. A silver site's missing backup is not counted as a failure. */
function riskOf(s: NetworkSite, tier: Tier, bw: number): string | null {
  if (bw <= 0) return null;
  if (s.circuits.length === 0) return 'No circuit';
  const fast = s.circuits.filter((c) => c.mbps + EPS >= bw);
  if (fast.length === 0) return 'Under capacity';
  if (tier === 'gold') {
    if (new Set(s.circuits.map((c) => c.carrier)).size < PAIR) return 'One carrier';
    if (new Set(fast.map((c) => c.carrier)).size < PAIR) return 'Under capacity';
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ the sample

/**
 * The labelled sample: the catalog's illustrative site mix, its current circuits priced at the book list price times a
 * premium, and one weight per site so today's bill equals `basisAnnual` (dollars a year). Sites carry no coordinates.
 */
export function sampleNetwork(c: NetworkCatalog, offers: readonly NetworkOffer[], basisAnnual: number | null): NetworkSite[] {
  const kinds = new Map(c.kinds.map((k) => [k.id, k]));
  const counts = new Map<string, number>();
  const sites: NetworkSite[] = [];
  let n = 0;
  for (let copy = 0; copy < c.sample.copies; copy++) {
    for (const row of c.sample.sites) {
      const k = kinds.get(row.kind);
      if (k === undefined) continue;
      for (let i = 0; i < row.n; i++) {
        n++;
        const tag = `${row.kind}|${row.region}`;
        const nth = (counts.get(tag) ?? 0) + 1;
        counts.set(tag, nth);
        const bw = Math.max(k.minMbps, row.users * k.mbpsPerUser);
        const want = bw * c.sample.headroom;
        const steps = offers.filter((o) => o.carrier === c.sample.legacy.carrier && o.tech === c.sample.legacy.tech && o.region === row.region).sort((a, b) => a.mbps - b.mbps);
        const pick = steps.find((o) => o.mbps + EPS >= want) ?? steps[steps.length - 1];
        const circuits = pick === undefined ? [] : Array.from({ length: k.tier === 'gold' ? PAIR : 1 }, () => ({ carrier: pick.carrier, tech: pick.tech, mbps: pick.mbps, monthly: Math.round(pick.monthly * c.sample.premium) }));
        sites.push({ id: `S-${String(n).padStart(ID_DIGITS, '0')}`, label: `${k.label} ${row.region.toUpperCase()} ${nth}`, kind: row.kind, region: row.region, users: row.users, circuits });
      }
    }
  }
  const raw = sum(sites.map((s) => sum(s.circuits.map((x) => x.monthly)) * MONTHS));
  const weight = basisAnnual !== null && basisAnnual > 0 && raw > 0 ? basisAnnual / raw : 1;
  return sites.map((s) => ({ ...s, weight }));
}

// ------------------------------------------------------------------------------------------------ the problem

type Detail = SolverDetailMap['network_design'];

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `network_design: ${message}`);

/** A seek of one input so that the `output` cell equals `target`, evaluated lane by lane on the engine. */
async function seekInput(
  run: SolverRun<'network_design'>,
  input: CellKey,
  output: CellKey,
  target: number,
  range: readonly [number, number],
  fixed: ReadonlyMap<CellKey, number>,
): Promise<{ value: number; reachable: boolean }> {
  const gen = seek(range[0], range[1], target);
  let step = gen.next([]);
  while (!step.done) {
    const xs = step.value;
    const lanes = new Map<CellKey, Float64Array>([[input, Float64Array.from(xs)]]);
    for (const [cell, v] of fixed) lanes.set(cell, new Float64Array(xs.length).fill(v));
    const batch = await run.evaluateBatch({ size: xs.length, values: lanes });
    for (const err of batch.errors.values()) throw err;
    const ys = batch.values.get(output);
    if (ys === undefined) throw bad(`the model has no output ${output}`);
    step = gen.next(Array.from(ys));
  }
  return { value: step.value.value, reachable: step.value.reachable };
}

const labelOf = (run: SolverRun<'network_design'>, variable: string): { label: string; unit: string } => {
  const v = run.model.bundle.variables.find((d) => d.id === variable);
  return { label: v?.label ?? variable, unit: v?.unit ?? '' };
};

const perM = (x: number): number => x / USD_PER_M;

export async function networkDesignProblem(run: SolverRun<'network_design'>, params: NetworkDesignParams): Promise<SolverOutcome<'network_design'>> {
  const catalog = params.catalog as NetworkCatalog | undefined;
  if (catalog === undefined || !Array.isArray(catalog.kinds) || catalog.kinds.length === 0 || catalog.book === undefined) throw bad('the study catalog is missing');
  const d = catalog.defaults;
  const opt: DesignOptions = {
    maxCarriers: params.maxCarriers ?? d.maxCarriers,
    backupShare: d.backupShare,
    coreShare: d.coreShare,
    carrierCap: params.carrierCap ?? d.carrierCap,
    ...(params.tiers === undefined ? {} : { tiers: params.tiers }),
    ...(params.latencyMs === undefined ? {} : { latencyMs: params.latencyMs }),
    ...(params.latencyScale === undefined ? {} : { latencyScale: params.latencyScale }),
    ...(params.mbpsPerUser === undefined ? {} : { mbpsPerUser: params.mbpsPerUser }),
  };
  const basis = params.basis ?? null;
  const basisValue = basis !== null && run.model.base.has(basis.node as CellKey) ? run.model.base.get(basis.node as CellKey) : null;

  // The book, with the tenant's quotes over it for their carriers and regions.
  const book = expandBook(catalog.book);
  const quotes = (run.model.studyData?.offers ?? []).filter((o) => params.data.source === 'tenant' && o.mbps > 0);
  const offers = mergeOffers(
    book,
    quotes.map((o) => ({ ...o, latency_ms: o.latency_ms ?? book.find((b) => b.tech === o.tech)?.latency_ms ?? 0 })),
  );
  const discounts = Object.fromEntries(catalog.book.carriers.map((c) => [c.id, c.tiers]));

  const sample = params.data.source === 'sample';
  let sites: readonly NetworkSite[];
  if (sample) sites = sampleNetwork(catalog, book, basisValue === null ? null : basisValue * USD_PER_M);
  else {
    sites = run.model.studyData?.sites ?? [];
    if (sites.length === 0) throw bad('no sites. Upload them, or use the sample');
  }
  await run.batch();

  const out = await designNetwork(sites, offers, catalog.kinds, discounts, opt, {
    tick: () => run.batch(),
    progress: (f, note) => run.progress(f, note),
    trace: (iter, objective, bestSoFar) => run.trace(() => ({ iter, objective, bestSoFar, constraints: [], note: 'carrier set' })),
  });
  run.trace(() => ({ iter: out.setsTried, objective: perM(out.designed), bestSoFar: perM(out.designed), constraints: [] }), true);

  const warnings: string[] = [...out.warnings];
  const entries: HandoffTarget[] = [];
  const figures: Record<string, Figure> = {};
  const entry = catalog.handoff;
  const valueM = perM(Math.max(0, out.gap));
  const variable = run.model.bundle.variables.find((v) => v.id === entry.var);
  const onCell = `lev.on[${entry.lever}]` as CellKey;
  if (out.status === 'optimal' && valueM > 0 && variable !== undefined && variable.min !== null && variable.max !== null && run.model.base.has(entry.var as CellKey) && run.model.base.has(entry.target as CellKey) && run.model.base.has(onCell)) {
    const found = await seekInput(run, entry.var as CellKey, entry.target as CellKey, valueM, [variable.min, variable.max], new Map([[onCell, 1]]));
    if (!found.reachable) warnings.push(found.value <= variable.min ? `${labelOf(run, entry.var).label}: study finds less than the lever's other terms give` : `${labelOf(run, entry.var).label}: study finds more than the lever allows`);
    entries.push(entry, { id: `${entry.id}.on`, lever: entry.lever, var: 'lev.on', target: entry.target, member: entry.lever });
    figures[entry.id] = { value: found.value };
    figures[`${entry.id}.on`] = { value: 1 };
    // One-time cost: the install of the new links as a share of the lever's run-rate.
    const oneTimeM = perM(out.oneTime);
    if (entry.ot !== undefined && oneTimeM > 0) {
      const ot = run.model.bundle.variables.find((v) => v.id === entry.ot);
      if (ot !== undefined && ot.min !== null && ot.max !== null && run.model.base.has(entry.ot as CellKey)) {
        const want = oneTimeM / valueM;
        const clamped = Math.min(ot.max, Math.max(ot.min, want));
        if (clamped !== want) warnings.push(`${labelOf(run, entry.ot).label}: clamped to its range`);
        figures[entry.id] = { value: found.value, oneTime: clamped };
      }
    }
  }
  const handoff = buildHandoff(entries, figures, (v, member) => {
    const cell = (member === '' ? v : `${v}[${member}]`) as CellKey;
    return run.model.base.has(cell) ? run.model.base.get(cell) : undefined;
  });
  const changes: Change[] = handoff.changes.map((c) => ({ ...c, cell: c.cell.replace(/\[\]$/, '') as CellKey }));

  const atRisk = out.sites.filter((r) => r.risk !== null);
  const unserved = out.sites.filter((r) => r.links === null);
  const shown = [...out.sites]
    .sort((a, b) => sum((b.links ?? []).map((l) => l.monthly)) - sum((a.links ?? []).map((l) => l.monthly)) || cmp(a.site.id, b.site.id))
    .slice(0, SITES_DETAIL_CAP);
  const kindCounts = new Map<string, number>();
  for (const r of out.sites) kindCounts.set(r.site.kind, (kindCounts.get(r.site.kind) ?? 0) + 1);
  const kindsShown = catalog.kinds
    .filter((k) => kindCounts.has(k.id))
    .map((k) => ({ kind: k.id, label: k.label, tier: params.tiers?.[k.id] ?? k.tier, sites: kindCounts.get(k.id)! }));
  const prices: 'tenant' | 'sample' = quotes.length > 0 ? 'tenant' : 'sample';

  const detail: Detail = {
    sample,
    headline: { value: perM(out.designed), unit: '$M/yr', label: 'Designed' },
    kpis: [
      { id: 'risk', label: 'Sites at risk', value: atRisk.length, unit: 'units', ...(atRisk.length > 0 ? { tone: 'warn' as const } : {}) },
      { id: 'carriers', label: 'Carriers', value: out.carrierSet.length, unit: 'units' },
      { id: 'onetime', label: 'One-time', value: perM(out.oneTime), unit: '$M' },
    ],
    handoff: {
      rows: handoff.rows.map((r) => ({ lever: r.lever, var: r.var, ...labelOf(run, r.var), from: r.from, to: r.to })),
      unmapped: [...handoff.unmapped],
      warnings: [...warnings, ...handoff.warnings],
    },
    basis: basis === null || basisValue === null ? null : { node: basis.node, label: basis.label, value: basisValue, covered: basisValue > 0 ? perM(out.bill) / basisValue : 0 },
    prices,
    bill: perM(out.bill),
    designed: perM(out.designed),
    gap: perM(out.gap),
    oneTime: perM(out.oneTime),
    atRisk: atRisk.map((r) => ({ site: r.site.id, label: r.site.label, reason: r.risk! })),
    unserved: unserved.map((r) => ({ site: r.site.id, label: r.site.label })),
    carriers: out.carriers.map((c) => ({ carrier: c.carrier, share: c.share, cost: perM(c.cost) })),
    kinds: kindsShown,
    sites: shown.map((r) => ({
      site: r.site.id,
      label: r.site.label,
      kind: r.site.kind,
      region: r.site.region,
      ...(r.site.lat === undefined ? {} : { lat: r.site.lat }),
      ...(r.site.lon === undefined ? {} : { lon: r.site.lon }),
      tier: r.tier,
      ...(r.hub === null ? {} : { hub: r.hub }),
      links: (r.links ?? []).map((l) => ({ carrier: l.carrier, tech: l.tech, mbps: l.mbps, monthly: l.monthly, role: l.role })),
    })),
    siteTotal: out.sites.length,
    core: out.core.map((c) => ({ from: c.from, to: c.to, carrier: c.carrier, tech: c.tech, mbps: c.mbps })),
  };
  return {
    status: out.status === 'optimal' ? (changes.length > 0 ? 'optimal' : 'feasible') : 'infeasible',
    changes,
    metrics: { designed: perM(out.designed), bill: perM(out.bill), gap: perM(out.gap), one_time: perM(out.oneTime) },
    seed: 0,
    detail,
  };
}
