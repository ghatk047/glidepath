/**
 * LIC-20: the licence entitlement study. The design's hand-computed estate (a suite with editions, an add-on, a bundle,
 * a core-licensed database and an under-licensed product), the moves and renewals on it, and a tiny seed smoke on the sample.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readRepoJson, seedModel } from '../../test/helpers';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import { analyseLicences, licenceMixProblem, renewalMonth, sampleEstate } from './licences';
import type { CatalogProduct, LicenceCatalog, LicenceRow, Options, UsageRow } from './licences';

const CATALOG: CatalogProduct[] = [
  {
    publisher: 'P1',
    product: 'Suite',
    metric: 'user',
    editions: [
      { id: 'S1', rank: 1, price: 100 },
      { id: 'S3', rank: 2, price: 250 },
      { id: 'S5', rank: 3, price: 400, includes: [{ product: 'Voice', edition: 'std' }] },
    ],
    bundles: [{ id: 'S3+Voice', covers: [{ product: 'Suite', edition: 'S3' }, { product: 'Voice', edition: 'std' }], price: 290 }],
  },
  { publisher: 'P1', product: 'Voice', metric: 'user', editions: [{ id: 'std', rank: 1, price: 60 }] },
  { publisher: 'P2', product: 'DB', metric: 'core', editions: [{ id: 'core', rank: 1, price: 2000 }], metrics: { alt: 'user', userPrice: 500, basePrice: 10000 } },
  { publisher: 'P3', product: 'CAD', metric: 'user', editions: [{ id: 'std', rank: 1, price: 1000 }] },
];
const need = (product: string, edition: string) => ({ product, edition });
const LICENCES: LicenceRow[] = [
  { publisher: 'P1', product: 'Suite', edition: 'S5', metric: 'user', owned: 1000, unit_price: 400, renewal: '2027-07' },
  { publisher: 'P2', product: 'DB', edition: 'core', metric: 'core', owned: 64, unit_price: 2000, renewal: '2027-01' },
  { publisher: 'P3', product: 'CAD', edition: 'std', metric: 'user', owned: 10, unit_price: 1000 },
];
const USAGE: UsageRow[] = [
  { publisher: 'P1', needs: [need('Suite', 'S1')], active: 300, inactive: 0 },
  { publisher: 'P1', needs: [need('Suite', 'S3')], active: 150, inactive: 0 },
  { publisher: 'P1', needs: [need('Suite', 'S3'), need('Voice', 'std')], active: 50, inactive: 0 },
  { publisher: 'P1', needs: [need('Suite', 'S5')], active: 100, inactive: 400 },
  { publisher: 'P2', needs: [need('DB', 'core')], active: 40, inactive: 0 },
  { publisher: 'P3', needs: [need('CAD', 'std')], active: 12, inactive: 0 },
];
const ALL: Options = { buffer: 0, moves: ['harvest', 'downgrade', 'rebundle', 'metric'], respectRenewals: true };
const step = (a: ReturnType<typeof analyseLicences>, move: string) => a.steps.find((s) => s.move === move)!.saving;

describe('LIC-20 the designed estate', () => {
  const a = analyseLicences(LICENCES, USAGE, CATALOG, ALL);
  it('today 538,000, best 164,000, saving 374,000', () => {
    expect(a.today).toBeCloseTo(538_000, 6);
    expect(a.best).toBeCloseTo(164_000, 6);
    expect(a.saving).toBeCloseTo(374_000, 6);
  });
  it('steps: harvest 160,000, downgrade 112,500, rebundle 5,500, metric 98,000, compliance -2,000', () => {
    expect(step(a, 'harvest')).toBeCloseTo(160_000, 6);
    expect(step(a, 'downgrade')).toBeCloseTo(112_500, 6);
    expect(step(a, 'rebundle')).toBeCloseTo(5_500, 6);
    expect(step(a, 'metric')).toBeCloseTo(98_000, 6);
    expect(step(a, 'compliance')).toBeCloseTo(-2_000, 6);
    expect(a.steps.reduce((s, x) => s + x.saving, 0)).toBeCloseTo(a.saving, 6);
    expect(a.complianceGap.seats).toBeCloseTo(2, 6);
    expect(a.unused).toBeCloseTo(400, 6);
  });
  it('the suite renews in month 7 and the database in month 1: in-year 235,000', () => {
    expect(a.inYear).toBeCloseTo(235_000, 6);
    expect(a.nextRenewalMonth).toBe(1);
  });
  it('the products show owned and the cheapest mix; the bundle is chosen for the suite and voice segment', () => {
    const suite = a.products.find((p) => p.product === 'Suite')!;
    expect(suite.owned).toEqual([{ item: 'S5', kind: 'edition', n: 1000 }]);
    expect(suite.best.find((c) => c.item === 'S3+Voice')).toMatchObject({ kind: 'bundle', n: 50 });
    expect(suite.saving).toBeCloseTo(278_000, 6);
    expect(a.products[0]!.product).toBe('Suite');
  });
  it('harvest only: the saving is 160,000 less the compliance cost', () => {
    const h = analyseLicences(LICENCES, USAGE, CATALOG, { ...ALL, moves: ['harvest'] });
    expect(h.saving).toBeCloseTo(160_000 - 2_000, 6);
    expect(step(h, 'downgrade')).toBe(0);
    expect(step(h, 'metric')).toBe(0);
  });
  it('without a wait for renewals every saving counts in the year', () => {
    const now = analyseLicences(LICENCES, USAGE, CATALOG, { ...ALL, respectRenewals: false });
    expect(now.inYear).toBeCloseTo(374_000, 6);
  });
  it('a buffer keeps seats above use and costs savings', () => {
    const b = analyseLicences(LICENCES, USAGE, CATALOG, { ...ALL, buffer: 0.1 });
    expect(b.saving).toBeLessThan(a.saving);
  });
  it('renewals: a later year lands next year, an earlier one at month 1', () => {
    expect(renewalMonth('2027-07', 2027)).toBe(7);
    expect(renewalMonth('2028-02', 2027)).toBe(13);
    expect(renewalMonth('2026-11', 2027)).toBe(1);
    expect(renewalMonth(undefined, 2027)).toBe(1);
  });
  it('an edition the catalog does not know ranks by price and is still covered', () => {
    const lic: LicenceRow[] = [{ publisher: 'Px', product: 'Tool', edition: 'Gold', metric: 'user', owned: 10, unit_price: 50 }, { publisher: 'Px', product: 'Tool', edition: 'Tin', metric: 'user', owned: 10, unit_price: 20 }];
    const use: UsageRow[] = [{ publisher: 'Px', needs: [need('Tool', 'Tin')], active: 20, inactive: 0 }];
    const r = analyseLicences(lic, use, [], ALL);
    expect(r.best).toBeCloseTo(400, 6);
    expect(r.complianceGap.seats).toBeCloseTo(0, 6);
  });
});

describe('LIC-20 the sample estate', () => {
  const catalog = licCatalog();
  it('scales to the share of the basis and never carries a person', () => {
    const { licences, usage } = sampleEstate(catalog, 10_000_000, 2027);
    const a = analyseLicences(licences, usage, catalog.products, { buffer: 0, moves: catalog.defaults.moves as never, respectRenewals: true, planYear: 2027 });
    expect(a.today / 10_000_000).toBeCloseTo(catalog.sample.basisShare, 2);
    expect(JSON.stringify(usage)).not.toMatch(/"user"|email|@/);
    expect(a.saving).toBeGreaterThan(0);
  });
});

function licCatalog(): LicenceCatalog {
  const dir = 'tier2-logic/domain/src/studies';
  return {
    products: readRepoJson<{ products: CatalogProduct[] }>(`${dir}/licences/catalog.json`).products,
    defaults: readRepoJson<LicenceCatalog['defaults']>(`${dir}/licences/defaults.json`),
    handoff: readRepoJson<LicenceCatalog['handoff']>(`${dir}/licences/handoff.json`),
    sample: readRepoJson<LicenceCatalog['sample']>(`${dir}/licences/sample.json`),
  };
}

async function runToy(licences: LicenceRow[], usage: UsageRow[], extra: object = {}) {
  const model = { base: { has: () => false, get: () => 0 }, bundle: { variables: [] }, studyData: { licences, usage } } as unknown as SolverModel;
  const out = await licenceMixProblem(
    { model, batch: async () => undefined, evaluateBatch: async () => ({}) } as never,
    { data: { source: 'tenant' }, catalog: { products: CATALOG, defaults: { buffer: 0, moves: ALL.moves, respectRenewals: true }, handoff: { id: 'x', lever: 'L', var: 'v', target: 't' }, sample: {} }, ...extra },
  );
  return out as typeof out & { detail: NonNullable<typeof out.detail> };
}

describe('LIC-20 the problem', () => {
  it('reports $M and no member stores a user id in the output', async () => {
    const out = await runToy(LICENCES, USAGE);
    expect(out.detail.headline.value).toBeCloseTo(0.374, 9);
    expect(out.detail.inYear).toBeCloseTo(0.235, 9);
    expect(out.detail.kpis.map((k) => k.id)).toEqual(['unused', 'shortfall', 'renewal']);
    expect(out.detail.kpis[1]).toMatchObject({ value: 2, tone: 'warn' });
    const json = JSON.stringify(out);
    for (const word of ['u1', 'user_id', 'email']) expect(json).not.toContain(word);
  });
  it('reads the tenant licences against an illustrative usage picture when asked', async () => {
    const out = await runToy(LICENCES, [], { sampleUsage: true, catalog: { products: CATALOG, defaults: { buffer: 0, moves: ALL.moves, respectRenewals: true }, handoff: { id: 'x', lever: 'L', var: 'v', target: 't' }, sample: { profile: { inactive: 0.2, shift: [[0, 1]], usersPerCore: 1 } } } });
    expect(out.detail.kpis[0]!.value).toBeGreaterThan(0);
  });
  it('is deterministic and reports clear errors without licences, usage or a catalog', async () => {
    expect(await runToy(LICENCES, USAGE)).toEqual(await runToy(LICENCES, USAGE));
    await expect(runToy([], USAGE)).rejects.toThrow(/no licences/);
    await expect(runToy(LICENCES, [])).rejects.toThrow(/no usage/);
    await expect(licenceMixProblem({} as never, { data: { source: 'tenant' } })).rejects.toThrow(/catalog is missing/);
  });
});

describe('LIC-20 seed smoke on the sample (seed tenant)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = await seedModel('C');
  });
  it('runs on the sample in well under a second, covers the basis and sets the lever inside its range', async () => {
    const t0 = performance.now();
    const r = await runSolver(model, { problem: 'licence_mix', params: { data: { source: 'sample' }, catalog: licCatalog(), basis: { node: 'lev.L09.sw9', label: 'Software spend' } } }, { yield: () => Promise.resolve() });
    expect(performance.now() - t0).toBeLessThan(1000);
    const d = r.detail!;
    expect(d.sample).toBe(true);
    // the sample is the whole estate: it ties to the software spend, with no compliance gap
    expect(d.basis!.covered).toBeCloseTo(1, 4);
    expect(d.headline.value).toBeCloseTo(17.5355, 4);
    expect(d.today).toBeCloseTo(152.2435, 3);
    const shelf = r.changes.find((c) => c.cell === 'lev.L10.shelf');
    expect(shelf).toBeDefined();
    const def = model.bundle.variables.find((v) => v.id === 'lev.L10.shelf')!;
    expect(shelf!.value).toBeGreaterThanOrEqual(def.min!);
    expect(shelf!.value).toBeLessThanOrEqual(def.max!);
    const after = model.compiled.rerun(model.base, r.changes);
    // the study's rate on what it covers, inside the input's range
    expect(shelf!.value).toBeCloseTo(d.headline.value / d.today, 9);
    expect(d.handoff.rows.find((x) => x.var === 'lev.L10.shelf')).toMatchObject({ rate: true });
    expect(d.steps.every((x) => x.saving >= 0)).toBe(true);
    expect(d.handoff.net!.to).toBeCloseTo(after.get('res.net' as never), 9);
    expect(d.kpis).toHaveLength(3);
    console.info('LIC-20 seed sample', JSON.stringify({ headline: d.headline.value, inYear: d.inYear, steps: d.steps.map((s) => `${s.move}:${s.saving.toFixed(3)}`), rows: d.handoff.rows.map((x) => `${x.var} ${x.from}->${x.to}`), warnings: d.handoff.warnings }));
  });
});
