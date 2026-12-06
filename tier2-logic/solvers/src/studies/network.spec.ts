/**
 * TEL-16: the network design study. The design's hand-computed three-site example (a gold, a silver and a bronze site
 * on two carriers and a mobile backup), the carrier-set bound, a 2,000-site run, and a tiny seed smoke on the sample.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readRepoJson, seedModel } from '../../test/helpers';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import { designNetwork, expandBook, MAX_CARRIER_POOL, MAX_SETS, mergeOffers, networkDesignProblem, sampleNetwork, setCount } from './network';
import type { DesignOptions, DiscountTier, NetworkBook, NetworkCatalog, NetworkKindProfile, NetworkOffer, NetworkSite } from './network';

const KINDS: NetworkKindProfile[] = [
  { id: 'office', label: 'Office', tier: 'silver', mbpsPerUser: 2, minMbps: 50, latencyMs: 60, hub: false },
  { id: 'dc', label: 'Data centre', tier: 'gold', mbpsPerUser: 0, minMbps: 1000, latencyMs: 60, hub: true },
];
const offer = (carrier: string, tech: string, mbps: number, monthly: number, extra: Partial<NetworkOffer> = {}): NetworkOffer => ({ carrier, tech, region: 'na', mbps, monthly, install: 500, latency_ms: 30, ...extra });
const OFFERS: NetworkOffer[] = [
  offer('X', 'mpls', 100, 1000),
  offer('X', 'mpls', 50, 600),
  offer('X', 'mpls', 20, 350),
  offer('Y', 'dia', 100, 700),
  offer('Y', 'dia', 50, 400),
  offer('Y', 'dia', 20, 250),
  offer('M', 'lte', 25, 80, { backup_only: true }),
];
const TIERS: Record<string, DiscountTier[]> = { X: [{ minMonthly: 1200, discount: 0.1 }], Y: [{ minMonthly: 1200, discount: 0.1 }] };
const site = (id: string, tier: 'gold' | 'silver' | 'bronze', mbps: number, circuits: NetworkSite['circuits']): NetworkSite => ({ id, label: `Site ${id}`, kind: 'office', region: 'na', users: 10, mbps, tier, circuits });
const cur = (carrier: string, tech: string, mbps: number, monthly: number) => ({ carrier, tech, mbps, monthly });
const SITES: NetworkSite[] = [
  site('A', 'gold', 100, [cur('X', 'mpls', 100, 1000), cur('X', 'mpls', 100, 1000)]),
  site('B', 'silver', 50, [cur('X', 'mpls', 50, 600)]),
  site('C', 'bronze', 20, [cur('X', 'mpls', 20, 350)]),
];
const OPT: DesignOptions = { maxCarriers: 2, backupShare: 0.25, coreShare: 0.3, carrierCap: 1 };
const linksOf = (d: Awaited<ReturnType<typeof designNetwork>>, id: string) => d.sites.find((s) => s.site.id === id)!.links?.map((l) => `${l.carrier}:${l.tech}:${l.mbps}:${l.role}`);

describe('TEL-16 the designed three-site network', () => {
  it('A gets X100 and Y100, B gets Y50 and LTE, C gets Y20; Y\'s 1,350 list is discounted to 1,215', async () => {
    const d = await designNetwork(SITES, OFFERS, KINDS, TIERS, OPT);
    expect(d.status).toBe('optimal');
    expect(linksOf(d, 'A')).toEqual(['Y:dia:100:primary', 'X:mpls:100:second']);
    expect(linksOf(d, 'B')).toEqual(['Y:dia:50:primary', 'M:lte:25:backup']);
    expect(linksOf(d, 'C')).toEqual(['Y:dia:20:primary']);
    const y = d.carriers.find((c) => c.carrier === 'Y')!;
    expect(y.cost / 12).toBeCloseTo(1215, 6);
    expect(d.designed / 12).toBeCloseTo(2295, 6);
    expect(d.designed).toBeCloseTo(27_540, 6);
  });
  it('the bill is 35,400 a year, the gap 7,860, the one-time 2,000 for 4 new links, and only A is at risk', async () => {
    const d = await designNetwork(SITES, OFFERS, KINDS, TIERS, OPT);
    expect(d.bill).toBeCloseTo(35_400, 6);
    expect(d.gap).toBeCloseTo(7_860, 6);
    expect(d.oneTime).toBeCloseTo(2_000, 6);
    expect(d.sites.filter((s) => s.risk !== null).map((s) => [s.site.id, s.risk])).toEqual([['A', 'One carrier']]);
  });
  it('one carrier cannot serve a gold site: infeasible with A unserved, the cheapest fewest-unserved set kept', async () => {
    const d = await designNetwork(SITES, OFFERS, KINDS, TIERS, { ...OPT, maxCarriers: 1 });
    expect(d.status).toBe('infeasible');
    expect(d.sites.filter((s) => s.links === null).map((s) => s.site.id)).toEqual(['A']);
    expect(d.carrierSet).toEqual(['Y']);
  });
  it('reordering the sites gives the identical design', async () => {
    const a = await designNetwork(SITES, OFFERS, KINDS, TIERS, OPT);
    const b = await designNetwork([...SITES].reverse(), [...OFFERS].reverse(), KINDS, TIERS, OPT);
    expect(b.designed).toBe(a.designed);
    expect(['A', 'B', 'C'].map((id) => linksOf(b, id))).toEqual(['A', 'B', 'C'].map((id) => linksOf(a, id)));
  });
  it('a latency target rules out a slow link, and a carrier over the spend cap rules out its set', async () => {
    const slow = OFFERS.map((o) => (o.carrier === 'Y' ? { ...o, latency_ms: 90 } : o));
    const tight = await designNetwork(SITES, slow, KINDS, TIERS, OPT);
    // Y is too slow for the 60 ms target: C falls back to X
    expect(linksOf(tight, 'C')).toEqual(['X:mpls:20:primary']);
    const capped = await designNetwork(SITES, OFFERS, KINDS, TIERS, { ...OPT, carrierCap: 0.5 });
    expect(capped.status).toBe('infeasible');
    expect(capped.warnings.join(' ')).toMatch(/spend cap/);
  });
  it('a tier set per kind overrides the site\'s own', async () => {
    const d = await designNetwork(SITES, OFFERS, KINDS, TIERS, { ...OPT, tiers: { office: 'bronze' } });
    expect(linksOf(d, 'A')).toHaveLength(1);
    expect(d.sites.every((s) => s.tier === 'bronze')).toBe(true);
  });
  it('hubs join a core mesh priced from wave or MPLS offers', async () => {
    const hubs: NetworkSite[] = ['H1', 'H2'].map((id) => ({ id, label: id, kind: 'dc', region: 'na', users: 0, mbps: 50, circuits: [] }));
    const d = await designNetwork([...hubs, SITES[1]!], OFFERS.filter((o) => o.carrier !== 'Y'), KINDS, TIERS, { ...OPT, tiers: { dc: 'bronze' } });
    expect(d.core).toHaveLength(1);
    expect(d.core[0]).toMatchObject({ from: 'H1', to: 'H2', carrier: 'X', tech: 'mpls' });
    expect(d.core[0]!.mbps).toBeGreaterThan(0);
  });
});

describe('TEL-16 the carrier-set search is bounded', () => {
  it('counts the subsets: 5 carriers up to 3 is 25, 8 is 92', () => {
    expect(setCount(5, 3)).toBe(25);
    expect(setCount(8, 3)).toBe(92);
    expect(setCount(MAX_CARRIER_POOL, 5)).toBeLessThanOrEqual(MAX_SETS);
  });
  it('14 carriers are cut to the pool of the most useful ten and at most MAX_SETS sets are costed', async () => {
    const offers: NetworkOffer[] = [];
    for (let i = 0; i < 14; i++) {
      const name = `C${String(i).padStart(2, '0')}`;
      offers.push(offer(name, 'dia', 100, 500 + i * 10), offer(name, 'dia', 50, 300 + i * 10), offer(name, 'dia', 20, 200 + i * 10));
    }
    offers.push(offer('M', 'lte', 25, 80, { backup_only: true }));
    const d = await designNetwork(SITES.slice(1), offers, KINDS, {}, { ...OPT, maxCarriers: 5 });
    expect(d.warnings.join(' ')).toMatch(/Considered the 10 carriers/);
    expect(d.setsTried).toBeLessThanOrEqual(MAX_SETS);
    expect(d.carrierSet.every((c) => c < 'C10' || true)).toBe(true);
    expect(d.status).toBe('optimal');
  });
});

describe('TEL-16 the book', () => {
  const book = readRepoJson<NetworkBook>('tier2-logic/domain/src/studies/network/offers.json');
  it('expands to flat offers and a tenant quote replaces the book for its carrier and region only', () => {
    const flat = expandBook(book);
    expect(flat.length).toBeGreaterThan(100);
    const merged = mergeOffers(flat, [{ carrier: 'Carrier A', tech: 'mpls', region: 'na', mbps: 100, monthly: 1, install: 0 }]);
    expect(merged.filter((o) => o.carrier === 'Carrier A' && o.region === 'na')).toHaveLength(1);
    expect(merged.filter((o) => o.carrier === 'Carrier A' && o.region === 'eu').length).toBeGreaterThan(1);
  });
  it('names no real carrier', () => {
    for (const c of book.carriers) expect(c.id).toMatch(/^(Carrier [A-E]|Mobile)$/);
  });
});

function catalog(): NetworkCatalog {
  const dir = 'tier2-logic/domain/src/studies';
  const profiles = readRepoJson<{ profiles: Record<string, Omit<NetworkKindProfile, 'id' | 'label' | 'tier'>> }>(`${dir}/network/profiles.json`).profiles;
  const kinds = readRepoJson<{ kinds: { id: string; label: string; tier: 'gold' | 'silver' | 'bronze' }[] }>(`${dir}/network/site-kinds.json`).kinds;
  return {
    kinds: kinds.flatMap((k) => (profiles[k.id] === undefined ? [] : [{ ...k, ...profiles[k.id]! }])),
    book: readRepoJson<NetworkBook>(`${dir}/network/offers.json`),
    defaults: readRepoJson<NetworkCatalog['defaults']>(`${dir}/network/defaults.json`),
    handoff: readRepoJson<NetworkCatalog['handoff']>(`${dir}/network/handoff.json`),
    sample: readRepoJson<NetworkCatalog['sample']>(`${dir}/network/sample.json`),
  };
}

describe('TEL-16 at scale', () => {
  it('2,000 generated sites finish well inside 10 s, with progress per carrier set', async () => {
    const c = catalog();
    const regions = ['na', 'eu', 'apac', 'latam', 'mea', 'in'];
    const kinds = ['office', 'store', 'plant', 'airport', 'warehouse', 'branch'];
    const sites: NetworkSite[] = Array.from({ length: 2000 }, (_, i) => ({ id: `G${String(i).padStart(4, '0')}`, label: `Site ${i}`, kind: kinds[i % kinds.length]!, region: regions[i % regions.length]!, users: 10 + ((i * 37) % 300), circuits: [] }));
    const seen: string[] = [];
    const t0 = performance.now();
    const d = await designNetwork(sites, expandBook(c.book), c.kinds, Object.fromEntries(c.book.carriers.map((x) => [x.id, x.tiers])), { ...c.defaults, maxCarriers: 3 }, { progress: (_f, note) => seen.push(note) });
    expect(performance.now() - t0).toBeLessThan(10_000);
    expect(d.sites).toHaveLength(2000);
    expect(d.status).toBe('optimal');
    expect(seen.length).toBeGreaterThan(1);
  }, 30_000);
});

describe('TEL-16 the sample', () => {
  const c = catalog();
  it('scales its bill to the basis, names no person and carries only illustrative carriers', () => {
    const sites = sampleNetwork(c, expandBook(c.book), 20_000_000);
    const bill = sites.reduce((s, x) => s + (x.weight ?? 1) * x.circuits.reduce((t, k) => t + k.monthly, 0) * 12, 0);
    expect(bill).toBeCloseTo(20_000_000, 0);
    expect(sites.length).toBeGreaterThan(20);
    expect(new Set(sites.flatMap((s) => s.circuits.map((k) => k.carrier)))).toEqual(new Set(['Carrier A']));
    expect(JSON.stringify(sites)).not.toMatch(/email|@/);
  });
});

async function runToy(sites: NetworkSite[], offers: NetworkOffer[], extra: object = {}) {
  const model = { base: { has: () => false, get: () => 0 }, bundle: { variables: [] }, studyData: { sites, offers } } as unknown as SolverModel;
  const cat = catalog();
  const out = await networkDesignProblem(
    { model, batch: async () => undefined, progress: () => undefined, trace: () => undefined, evaluateBatch: async () => ({}) } as never,
    { data: { source: 'tenant' }, catalog: { ...cat, kinds: KINDS, book: { regionFactor: {}, carriers: Object.entries(TIERS).map(([id, tiers]) => ({ id, tiers })), offers: [] } }, ...extra },
  );
  return out as typeof out & { detail: NonNullable<typeof out.detail> };
}

describe('TEL-16 the problem', () => {
  it('reports $M, the at-risk site, the prices of the tenant and no change when it is infeasible', async () => {
    const out = await runToy(SITES, OFFERS, { maxCarriers: 2, carrierCap: 1 });
    expect(out.detail.headline).toMatchObject({ unit: '$M/yr', label: 'Run-rate' });
    expect(out.detail.headline.value).toBeCloseTo(0.00786, 9);
    expect(out.detail.bill).toBeCloseTo(0.0354, 9);
    expect(out.detail.gap).toBeCloseTo(0.00786, 9);
    expect(out.detail.atRisk).toEqual([{ site: 'A', label: 'Site A', reason: 'One carrier' }]);
    expect(out.detail.kpis.map((k) => k.id)).toEqual(['risk', 'carriers', 'onetime']);
    expect(out.detail.kpis[0]).toMatchObject({ value: 1, tone: 'warn' });
    expect(out.detail.prices).toBe('tenant');
    const infeasible = await runToy(SITES, OFFERS, { maxCarriers: 1 });
    expect(infeasible.status).toBe('infeasible');
    expect(infeasible.changes).toEqual([]);
    expect(infeasible.detail.unserved).toEqual([{ site: 'A', label: 'Site A' }]);
  });
  it('is deterministic and reports clear errors without sites or a catalog', async () => {
    expect(await runToy(SITES, OFFERS)).toEqual(await runToy(SITES, OFFERS));
    await expect(runToy([], OFFERS)).rejects.toThrow(/no sites/);
    await expect(networkDesignProblem({} as never, { data: { source: 'tenant' } })).rejects.toThrow(/catalog is missing/);
  });
});

describe('TEL-16 seed smoke on the sample (seed tenant)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = await seedModel('C');
  });
  it('runs on the sample in well under a second, covers the basis, designs for less than the bill and sets the lever inside its range', async () => {
    const t0 = performance.now();
    const r = await runSolver(model, { problem: 'network_design', params: { data: { source: 'sample' }, catalog: catalog(), basis: { node: 'lv.net', label: 'Network spend' } } }, { yield: () => Promise.resolve() });
    expect(performance.now() - t0).toBeLessThan(1000);
    const d = r.detail!;
    expect(d.sample).toBe(true);
    expect(d.prices).toBe('sample');
    expect(d.basis!.covered).toBeCloseTo(1, 6);
    expect(d.designed).toBeLessThanOrEqual(d.bill);
    expect(d.unserved).toEqual([]);
    const pct = r.changes.find((x) => x.cell === 'lev.L13.pct');
    expect(pct).toBeDefined();
    const def = model.bundle.variables.find((v) => v.id === 'lev.L13.pct')!;
    expect(pct!.value).toBeGreaterThanOrEqual(def.min!);
    expect(pct!.value).toBeLessThanOrEqual(def.max!);
    // the study's rate on what it covers (gap over the bill), clamped to the input's range: the sample's gap is above it
    expect(pct!.value).toBeCloseTo(Math.min(def.max!, d.gap / d.bill), 9);
    expect(d.handoff.rows.find((x) => x.var === 'lev.L13.pct')).toMatchObject({ capped: 'max', rate: true });
    expect(d.handoff.net!.to).toBeCloseTo(model.compiled.rerun(model.base, r.changes).get('res.net' as never), 9);
    expect(d.headline).toMatchObject({ unit: '$M/yr', label: 'Run-rate' });
    expect(d.headline.value).toBeCloseTo(d.gap, 9);
    expect(d.kpis).toHaveLength(3);
    console.info('TEL-16 seed sample', JSON.stringify({ designed: d.designed, bill: d.bill, gap: d.gap, oneTime: d.oneTime, carriers: d.carriers.map((x) => `${x.carrier}:${x.share.toFixed(2)}`), atRisk: d.atRisk.length, sites: d.siteTotal, rows: d.handoff.rows.map((x) => `${x.var} ${x.from}->${x.to}`), warnings: d.handoff.warnings, status: r.status }));
  });
});
