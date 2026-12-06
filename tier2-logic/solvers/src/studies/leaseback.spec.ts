/**
 * SLB-15 leaseback study: the cash-flow map on two hand-checked cohorts (r 6%, tax 25%, haircut 5%, lease rate 3% a month,
 * 36 months, buyback, tax shield over 3 years), the choice under a cash target and the covenant, the carve-out column,
 * determinism, and a tiny seed smoke on the labelled sample.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readRepoJson, seedModel } from '../../test/helpers';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import { bandOf, carveOutOf, cohortsFrom, headSlackOf, irr, leasebackProblem, leverageOf, optionFlows, residualAt, solveChoice } from './leaseback';
import type { Cohort, Item, LeasebackCatalog, LeasebackClass, Rates } from './leaseback';

const lease = { lrf: { '24': 0.035, '36': 0.03, '48': 0.026 }, return_cost: 0 };
const base = {
  label: 'Toy',
  family: 'dc' as const,
  icon: '',
  current_cycle: 5,
  weibull: { k: 3, lambda: 6 },
  repair_cost: 100,
  tickets: { base: 0.1, growth: 0.1 },
  ticket_cost: 10,
  energy: { kwh: 1000, growth: 0 },
  downtime_hours: 0,
  lease,
  daas: { monthly_share: 0.03, ticket_reduction: 0.2 },
  tat_days: 5,
  book_life: 5,
  tax_life: 5,
};
// server: fair value 50% of price at age 3 and 15% at age 6; storage: 60% at age 2 and 25% at age 5
const SERVER: LeasebackClass = { ...base, id: 'server', price: 10000, residual: [1, 0.8, 0.65, 0.5, 0.35, 0.25, 0.15, 0.1, 0.05, 0.02, 0.01] };
const STORAGE: LeasebackClass = { ...base, id: 'storage', price: 4000, residual: [1, 0.8, 0.6, 0.45, 0.35, 0.25, 0.15, 0.1, 0.05, 0.02, 0.01] };
const RATES: Rates = { r: 0.06, t: 0.25, haircut: 0.05, horizon: 3 };
const C1: Cohort = { id: 'server|2-3', cls: SERVER, band: '2-3', count: 100, price: 10000, age: 3, nbv: 600000, wdv: 400000, remTax: 3, remBook: 2 };
const C2: Cohort = { id: 'storage|2-3', cls: STORAGE, band: '2-3', count: 50, price: 4000, age: 2, nbv: 160000, wdv: 120000, remTax: 3, remBook: 3 };
const noYield = () => Promise.resolve();

const head = (o: ReturnType<typeof optionFlows>) => o.cash - o.liability;
const item = (c: Cohort): Item => {
  const o = optionFlows(c, 36, 'buyback', RATES);
  return { cash: o.cash, npv: o.npv, head: head(o), loss: Math.max(0, -o.book) };
};

describe('SLB-15 cash-flow map of one option relative to Hold', () => {
  it('cohort 1: servers sold at 475,000, 18,750 tax, 456,250 cash, lease 171,000 a year, book -125,000', () => {
    const o = optionFlows(C1, 36, 'buyback', RATES);
    expect(o.cash).toBeCloseTo(456250, 6);
    expect(o.lease).toBeCloseTo(171000, 6);
    expect(o.book).toBeCloseTo(-125000, 6);
    expect(o.npv).toBeCloseTo(-70121.35, 1);
    expect(o.liability).toBeCloseTo(457085.04, 1);
    expect(o.flows).toHaveLength(4);
    expect(o.flows[0]).toBeCloseTo(456250, 6);
  });
  it('cohort 2: storage cash 115,500 (a tax credit of 1,500), NPV -24,991.15, liability 109,700.41', () => {
    const o = optionFlows(C2, 36, 'buyback', RATES);
    expect(o.cash).toBeCloseTo(115500, 6);
    expect(o.npv).toBeCloseTo(-24991.15, 1);
    expect(o.liability).toBeCloseTo(109700.41, 1);
  });
  it('a lease rate the catalog lacks is a clear error; the residual is interpolated and the bands are fixed', () => {
    expect(() => optionFlows(C1, 30, 'buyback', RATES)).toThrow(/no lease rate for 30 months/);
    expect(residualAt(SERVER, 3)).toBe(0.5);
    expect(residualAt(SERVER, 3.5)).toBeCloseTo(0.425, 9);
    expect(residualAt(SERVER, 40)).toBe(0.01);
    expect(['0', '1', '2', '3', '4', '5', '6', '9'].map((a) => bandOf(Number(a)))).toEqual(['0-1', '0-1', '2-3', '2-3', '4-5', '4-5', '6+', '6+']);
  });
  it('refresh returns the kit and leases new kit for the rest of the horizon, avoiding the replacement Hold would make', () => {
    const o = optionFlows(C1, 36, 'refresh', { ...RATES, horizon: 4 });
    expect(o.flows).toHaveLength(5);
    // year 3: lease and lost shield, then Hold's replacement outlay avoided (price less the old kit's value at age 6)
    expect(o.flows[3]).toBeCloseTo(-(0.75 * 171000 + (0.25 * 400000) / 3) + (1_000_000 - 150_000), 6);
    // year 4: the new kit's lease (list price x rate) after tax, and what Hold owns at the horizon (a 1-year-old kit) given up
    expect(o.flows[4]).toBeCloseTo(-0.75 * 12 * 100 * 10000 * 0.03 - 1_000_000 * 0.8, 6);
    // with the term as long as the horizon there is no new lease: refresh is the sale, the lease and the loss of what Hold ends with
    const same = optionFlows(C1, 36, 'refresh', RATES);
    expect(same.flows[3]).toBeCloseTo(-(0.75 * 171000 + (0.25 * 400000) / 3) + (1_000_000 - 150_000) - 1_000_000 * 1, 6);
  });
  it('the implied rate of 456,250 now against three payments of 161,583 and a buyback is a small positive rate', () => {
    const o = optionFlows(C1, 36, 'buyback', RATES);
    const r = irr(o.flows)!;
    expect(r).toBeGreaterThan(0.05);
    expect(r).toBeLessThan(0.3);
    expect(irr([1, 1, 1])).toBeNull();
  });
});

describe('SLB-15 choice under a cash target and the covenant', () => {
  const items = [[item(C1)], [item(C2)]];
  // EBITDAR 4,000,000, net debt 10,000,000, cap 3: headroom 2,000,000 before, leverage 2.5x
  const fin = { ebitdar: 4_000_000, netDebt: 10_000_000, cap: 3, leaseIsDebt: true };
  const lim = { headSlack: headSlackOf(fin), maxBookLoss: null };
  it('leverage 2.5x before; cohort 1 only gives (10,000,000 - 456,250 + 457,085.04) / 4,000,000 = 2.50020876x', () => {
    const o = optionFlows(C1, 36, 'buyback', RATES);
    const l = leverageOf(fin, o.cash, o.liability);
    expect(l.before).toBe(2.5);
    expect(l.after).toBeCloseTo(2.50020876, 8);
    expect(leverageOf({ ...fin, leaseIsDebt: false }, o.cash, o.liability).after).toBeCloseTo((10_000_000 - 456_250) / 4_000_000, 12);
    expect(lim.headSlack).toBe(2_000_000);
    expect(2_000_000 + items[0]![0]!.head).toBeCloseTo(1_999_164.96, 1);
  });
  it('a cap below today\'s leverage (cap 2.0 against 2.5x) is still feasible: the plan may not make it worse, and no cap is no constraint', () => {
    expect(headSlackOf({ ...fin, cap: 2 })).toBe(0);
    expect(headSlackOf({ ...fin, cap: null })).toBeNull();
    const c = solveChoice(items, 'max', { headSlack: headSlackOf({ ...fin, cap: 2 }), maxBookLoss: null });
    expect(c.status).toBe('optimal');
    const t = c.pick.reduce((a, o, i) => (o < 0 ? a : a + items[i]![o]!.head), 0);
    expect(t).toBeGreaterThanOrEqual(-1e-6);
    expect(leverageOf(fin, c.cash, c.cash - t).after).toBeLessThanOrEqual(2.5 + 1e-12);
  });
  it('a target of 400,000 leases back cohort 1 only (NPV -70,121.35)', () => {
    const c = solveChoice(items, 400_000, lim);
    expect(c.status).toBe('optimal');
    expect(c.pick).toEqual([0, -1]);
    expect(c.npv).toBeCloseTo(-70121.35, 1);
  });
  it('a target of 500,000 needs both (cash 571,750, NPV -95,112.50); max also takes both', () => {
    const c = solveChoice(items, 500_000, lim);
    expect(c.pick).toEqual([0, 0]);
    expect(c.cash).toBeCloseTo(571750, 6);
    expect(c.npv).toBeCloseTo(-95112.5, 1);
    expect(solveChoice(items, 'max', lim).pick).toEqual([0, 0]);
  });
  it('a target of 600,000 is infeasible and reports the most cash, 571,750', () => {
    const c = solveChoice(items, 600_000, lim);
    expect(c.status).toBe('infeasible');
    expect(c.maxCash).toBeCloseTo(571750, 6);
  });
  it('a covenant with no room keeps what hurts it on Hold; a book-loss cap keeps the loss-making sale out', () => {
    // cohort 1 alone lowers headroom (cash 456,250 against a lease liability of 457,085): with no room it stays on Hold
    expect(solveChoice([[item(C1)]], 'max', { headSlack: 0, maxBookLoss: null }).pick).toEqual([-1]);
    expect(solveChoice([[item(C2)]], 'max', { headSlack: 0, maxBookLoss: null }).pick).toEqual([0]);
    const capped = solveChoice(items, 'max', { headSlack: null, maxBookLoss: 50_000 });
    expect(capped.pick).toEqual([-1, 0]);
  });
  it('the same input gives the identical answer, and the LP rounds to an integral choice', () => {
    const a = solveChoice(items, 400_000, lim);
    const b = solveChoice(items, 400_000, lim);
    expect(b).toEqual(a);
    expect(a.pick.every((p) => Number.isInteger(p))).toBe(true);
  });
  it('picks the cheaper of two options for one cohort and respects a target that needs the dearer one', () => {
    const cheap: Item = { cash: 100, npv: -5, head: 100, loss: 0 };
    const dear: Item = { cash: 200, npv: -30, head: 200, loss: 0 };
    expect(solveChoice([[cheap, dear]], 90, { headSlack: 0, maxBookLoss: null }).pick).toEqual([0]);
    expect(solveChoice([[cheap, dear]], 150, { headSlack: 0, maxBookLoss: null }).pick).toEqual([1]);
  });
});

describe('SLB-15 carve-out column', () => {
  it('a service priced at the avoided cost has no IT run-cost change, and the NPV is the proceeds less the asset given up', () => {
    const cls: LeasebackClass = { ...SERVER, current_cycle: 5 };
    const c: Cohort = { ...C1, cls, wdv: 0, remTax: 0 };
    const cat = (price: number): LeasebackCatalog =>
      ({ service: { server: { unit: 'server-month', unitsPerAsset: 1, price } }, defaults: {}, classes: [], finance: {}, handoff: { cash: [] }, sample: {}, deviceSample: {} }) as unknown as LeasebackCatalog;
    const rates: Rates = { r: 0.06, t: 0, haircut: 0.05, horizon: 1 };
    const econ = { r: 0.06, energyPrice: 0, loadedHourly: 0 };
    const probe = carveOutOf([c], cat(0), rates, econ, { families: ['dc'], haircut: 0.15, premium: 0 })!;
    // with a zero-priced service the whole run cost avoided is the run-cost delta (negative); price it back to zero
    const price = -probe.run1 / (100 * 12);
    const co = carveOutOf([c], cat(price), rates, econ, { families: ['dc'], haircut: 0.15, premium: 0 })!;
    expect(co.run1).toBeCloseTo(0, 6);
    const proceeds = 100 * 10000 * 0.5 * 0.85;
    expect(co.cash).toBeCloseTo(proceeds, 6);
    const given = 100 * 10000 * residualAt(cls, 3 + 1);
    expect(co.npv).toBeCloseTo(proceeds - given / 1.06, 4);
    expect(carveOutOf([C1], cat(1), rates, econ, { families: ['facility'], haircut: 0.15, premium: 0 })).toBeNull();
  });
});

describe('SLB-15 cohorts from a register', () => {
  it('aggregates owned units to class x age band, derives book and tax values, and leaves leases and unknown classes out', () => {
    const classes = new Map([['server', SERVER]]);
    const cs = cohortsFrom(
      [
        { class: 'server', year: 2026, count: 2, unit_cost: 9000, ownership: 'own' },
        { class: 'server', year: 2025, count: 2, unit_cost: 11000, ownership: 'own' },
        { class: 'server', year: 2022, count: 4, unit_cost: 10000, ownership: 'own', nbv: 1000, tax_wdv: 500 },
        { class: 'server', year: 2026, count: 9, unit_cost: 1, ownership: 'lease', monthly: 5 },
        { class: 'other', year: 2026, count: 9, unit_cost: 1, ownership: 'own' },
      ],
      classes,
    );
    expect(cs.map((c) => [c.band, c.count])).toEqual([['0-1', 4], ['4-5', 4]]);
    expect(cs[0]!.price).toBeCloseTo(10000, 6);
    expect(cs[0]!.age).toBeCloseTo(0.5, 9);
    expect(cs[0]!.nbv).toBeCloseTo(2 * 9000 * (1 - 0 / 5) + 2 * 11000 * (1 - 1 / 5), 6);
    expect(cs[1]!.nbv).toBe(1000);
    expect(cs[1]!.wdv).toBe(500);
  });
});

describe('SLB-15 problem errors', () => {
  it('reports a clear error without a register or a catalog', async () => {
    await expect(leasebackProblem({} as never, { data: { source: 'tenant' } })).rejects.toThrow(/catalog is missing/);
  });
});

describe('SLB-15 seed smoke on the sample (seed tenant)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = await seedModel('C');
  });
  const dir = 'tier2-logic/domain/src/studies';
  const catalog = () => ({
    classes: readRepoJson<{ classes: unknown[] }>(`${dir}/assets/classes.json`).classes,
    defaults: readRepoJson<object>(`${dir}/leaseback/defaults.json`),
    finance: readRepoJson<object>(`${dir}/leaseback/finance-map.json`),
    service: Object.fromEntries(Object.entries(readRepoJson<Record<string, unknown>>(`${dir}/leaseback/service.json`)).filter(([k]) => k !== '$comment')),
    handoff: readRepoJson<object>(`${dir}/leaseback/handoff.json`),
    sample: readRepoJson<object>(`${dir}/leaseback/sample.json`),
    deviceSample: readRepoJson<object>(`${dir}/devices/sample.json`),
  });
  it('runs on the sample in well under a second, reads EBITDAR and net debt from the model and adds cash to corp.slb inside its range', async () => {
    const t0 = performance.now();
    const r = await runSolver(model, { problem: 'leaseback', params: { data: { source: 'sample' }, catalog: catalog(), carveOut: { enabled: true } } }, { yield: noYield });
    expect(performance.now() - t0).toBeLessThan(1000);
    const d = r.detail!;
    expect(d.sample).toBe(true);
    expect(d.finance.ebitdar.source).toBe('model');
    expect(d.finance.netDebt.source).toBe('model');
    expect(d.finance.taxRate.source).toBe('model');
    expect(d.headline.value).toBeGreaterThan(0);
    expect(d.plans.carveOut).toBeDefined();
    const slb = r.changes.find((c) => c.cell === 'corp.slb[fy27]');
    expect(slb).toBeDefined();
    expect(slb!.value).toBeGreaterThan(300);
    expect(slb!.value).toBeLessThanOrEqual(1500);
    expect(slb!.value as number).toBeCloseTo(300 + d.headline.value, 6);
    // leverage is the model's own (net debt over EBITDAR); no headroom, no invented covenant
    expect(d.leverage!.before).toBeCloseTo(model.base.get('pl.lev[fy27it]' as never), 6);
    expect(d.leverage!.cap).toBeNull();
    expect(d.leverage!.after).toBeLessThanOrEqual(d.leverage!.before);
    expect(JSON.stringify(d)).not.toContain('headroom');
    expect(d.kpis.map((k) => k.id)).toEqual(['pnl', 'lease', 'leverage']);
    expect(d.kpis[2]!.tone).toBeUndefined();
    expect(d.headline).toMatchObject({ unit: '$M', label: 'Cash' });
    expect(d.handoff.net).toBeNull();
    expect(d.handoff.assumed).toBeNull();
    expect(d.debtRate).toBeCloseTo(0.052, 9);
    expect(d.cohorts.every((c) => ['server_x86', 'server_hci', 'storage_array', 'backup_appliance', 'mainframe', 'switch_router', 'wan_appliance', 'wifi_ap', 'ups_power', 'cooling'].includes(c.class))).toBe(true);
    // cash never counts as a saving: no lever input is written
    expect(r.changes.every((c) => String(c.cell).startsWith('corp.slb'))).toBe(true);
    console.info('SLB-15 seed sample', JSON.stringify({ cash: d.plans.leaseback.cashNow, pnl: d.plans.leaseback.pnlY1, run: d.plans.leaseback.itRunDelta, npv: d.plans.leaseback.npv, rate: d.plans.leaseback.implicitRate, lev: d.leverage, carve: d.plans.carveOut, sold: d.soldShare, gap: d.gap }));
  });
  it('a cash target the sample cannot meet is infeasible and writes nothing', async () => {
    const r = await runSolver(model, { problem: 'leaseback', params: { data: { source: 'sample' }, catalog: catalog(), cashTarget: 100000 } }, { yield: noYield });
    expect(r.status).toBe('infeasible');
    expect(r.changes).toHaveLength(0);
    expect(r.detail!.feasible).toBe(false);
    expect(r.detail!.maxCash).toBeGreaterThan(0);
  });
  it('writing the proceeds into the plan moves corp.slb and not the savings of the plan', async () => {
    const r = await runSolver(model, { problem: 'leaseback', params: { data: { source: 'sample' }, catalog: catalog() } }, { yield: noYield });
    const before = model.base.get('res.tot_rr' as never);
    const after = model.compiled.rerun(model.base, r.changes).get('res.tot_rr' as never);
    expect(after).toBeCloseTo(before, 9);
  });
});
