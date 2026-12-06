/**
 * DEV-17: the device lifecycle study. Closed forms on one toy class (hand-computed numbers of the design), the fleet
 * simulation and the draws on toy fleets, and a tiny seed smoke on the labelled sample.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readRepoJson, seedModel } from '../../test/helpers';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import {
  bestOf,
  candidates,
  deviceLifecycleProblem,
  eacBuy,
  eacDaas,
  eacLease,
  fleetsFrom,
  simulate,
  sparesFor,
  triangle,
} from './devices';
import type { Curve, DeviceCatalog, DeviceClass, DeviceDefaults, Econ } from './devices';

const TOY: DeviceClass = {
  id: 'toy',
  label: 'Toy',
  family: 'end_user',
  icon: '',
  price: 1000,
  current_cycle: 5,
  weibull: { k: 3, lambda: 4 },
  repair_cost: 300,
  tickets: { base: 1.5, growth: 0.25 },
  ticket_cost: 25,
  energy: { kwh: 0, growth: 0 },
  downtime_hours: 0,
  residual: [1, 0.45, 0.3, 0.2, 0.12, 0.07, 0.04, 0.02, 0.01],
  lease: { lrf: { '24': 0.04, '36': 0.031, '48': 0.026 }, return_cost: 0 },
  daas: { monthly_share: 0.035, ticket_reduction: 0.3 },
  tat_days: 10,
};
const NONE: Econ = { r: 0, energyPrice: 0, loadedHourly: 0 };
const curve = (cls: DeviceClass = TOY): Curve => ({ cls, price: cls.price, k: cls.weibull.k, lambda: cls.weibull.lambda, ticketCost: cls.ticket_cost, ticketBase: cls.tickets.base });
const DEFAULTS: DeviceDefaults = {
  horizon: 5,
  options: ['buy', 'lease', 'daas'],
  fill: 0.95,
  maxRefreshShare: 0.4,
  discountRate: 0,
  energyPrice: 0,
  loadedHourly: 0,
  draws: 50,
  seed: 1,
  spread: 0.2,
  cycles: [2, 8],
  terms: [24, 36, 48],
  daasTerm: 36,
};
const CATALOG: DeviceCatalog = { classes: [TOY], defaults: DEFAULTS, handoff: {}, sample: { per: 1000, classes: [] } };
const noYield = () => Promise.resolve();

describe('DEV-17 closed forms on one class', () => {
  it('buy: EAC by cycle, best cycle 4', () => {
    expect(eacBuy(curve(), 3, NONE)).toBeCloseTo(356.5104, 4);
    expect(eacBuy(curve(), 4, NONE)).toBeCloseTo(349.0527, 4);
    expect(eacBuy(curve(), 5, NONE)).toBeCloseTo(364.7402, 4);
    const best = bestOf(candidates(curve(), NONE, ['buy'], DEFAULTS));
    expect(best).toMatchObject({ option: 'buy', cycle: 4 });
  });
  it('lease 36 and DaaS, and buy wins', () => {
    expect(eacLease(curve(), 36, NONE)).toBeCloseTo(461.8438, 4);
    expect(eacDaas(curve(), 36, NONE)).toBeCloseTo(453.3594, 4);
    expect(bestOf(candidates(curve(), NONE, ['buy', 'lease', 'daas'], DEFAULTS))).toMatchObject({ option: 'buy', cycle: 4 });
  });
  it('1,000 devices on a 5-year cycle save 15,687.5 a year at the best cycle', async () => {
    const run = await runToy([{ class: 'toy', year: 2020, count: 1000, unit_cost: 1000, ownership: 'own' }]);
    expect(run.detail!.classes[0]!.saving * 1e6).toBeCloseTo(15687.5, 1);
    expect(run.detail!.classes[0]!.best).toMatchObject({ option: 'buy', cycle: 4 });
    expect(run.detail!.classes[0]!.today).toMatchObject({ option: 'buy', cycle: 5 });
  });
  it('spares at a 4-year cycle: mu 6.8493, 11 units at 95%', () => {
    const mu = (1000 * (1 / 4) * 10) / 365;
    expect(mu).toBeCloseTo(6.8493, 4);
    expect(sparesFor(mu, 0.95)).toBe(11);
  });
  it('the triangle is exactly 1 with no spread and stays in range', () => {
    expect(triangle(0.3, 0)).toBe(1);
    for (const u of [0.001, 0.25, 0.5, 0.75, 0.999]) expect(triangle(u, 0.2)).toBeGreaterThanOrEqual(0.8);
  });
});

async function runToy(rows: readonly { class: string; year: number; count: number; unit_cost: number; ownership: 'own' | 'lease' | 'daas'; monthly?: number }[], extra: object = {}) {
  const model = { base: { has: () => false, get: () => 0 }, bundle: { variables: [] }, studyData: { assets: rows } } as unknown as SolverModel;
  const out = await deviceLifecycleProblem(
    { model, batch: async () => undefined, evaluateBatch: async () => ({}) } as never,
    { data: { source: 'tenant' }, catalog: CATALOG, ...extra },
  );
  return out as typeof out & { detail: NonNullable<typeof out.detail> };
}

describe('DEV-17 simulation, draws and determinism', () => {
  it('replaces the oldest first, at most the share a year, and costs capex only on purchase', () => {
    const owned = new Map([[5, 100]]);
    const y = simulate(curve(), owned, 100, { option: 'buy', cycle: 4 }, 0.4, 3, NONE);
    expect(y.map((c) => c.capex)).toEqual([40000, 40000, 20000]);
    const today = simulate(curve(), owned, 100, { option: 'buy', cycle: 5 }, 1, 2, NONE);
    expect(today[0]!.capex).toBe(100000);
    expect(today[1]!.capex).toBe(0);
  });
  it('a lease moves devices to a fee with no capex', () => {
    const y = simulate(curve(), new Map([[5, 10]]), 10, { option: 'lease', cycle: 3 }, 1, 1, NONE);
    expect(y[0]!.capex).toBe(0);
    expect(y[0]!.opex).toBeGreaterThan(10 * 12 * 1000 * 0.031 - 1);
  });
  it('draws with no spread collapse to the point value; the same seed gives the same range', async () => {
    const rows = [{ class: 'toy', year: 2020, count: 1000, unit_cost: 1000, ownership: 'own' as const }];
    const flat = await runToy(rows, { catalog: { ...CATALOG, defaults: { ...DEFAULTS, spread: 0 } } });
    const { p10, p50, p90 } = flat.detail.range;
    expect(p10).toBeCloseTo(flat.detail.headline.value, 12);
    expect(p50).toBeCloseTo(p10, 12);
    expect(p90).toBeCloseTo(p10, 12);
    const a = await runToy(rows);
    const b = await runToy(rows);
    expect(a.detail.range).toEqual(b.detail.range);
    expect(a.detail.range.p10).toBeLessThanOrEqual(a.detail.range.p90);
  });
  it('a register of lease cohorts uses the actual monthly fee and never reports a negative saving', async () => {
    const out = await runToy([{ class: 'toy', year: 2020, count: 10, unit_cost: 1000, ownership: 'lease', monthly: 10 }]);
    expect(out.detail.classes[0]!.saving).toBeGreaterThanOrEqual(0);
    expect(out.detail.classes[0]!.today.option).toBe('lease');
  });
  it('fleetsFrom ages cohorts from the newest purchase year and drops unknown classes', () => {
    const f = fleetsFrom(
      [
        { class: 'toy', year: 2024, count: 2, unit_cost: 900, ownership: 'own' },
        { class: 'toy', year: 2022, count: 3, unit_cost: 1000, ownership: 'own' },
        { class: 'other', year: 2024, count: 1, unit_cost: 1, ownership: 'own' },
      ],
      new Map([['toy', TOY]]),
    );
    expect(f).toHaveLength(1);
    expect([...f[0]!.owned]).toEqual([[0, 2], [2, 3]]);
    expect(f[0]!.price).toBeCloseTo(960, 6);
  });
  it('reports a clear error without a register or a catalog', async () => {
    await expect(runToy([])).rejects.toThrow(/no asset register/);
    await expect(deviceLifecycleProblem({} as never, { data: { source: 'tenant' } })).rejects.toThrow(/catalog is missing/);
  });
});

describe('DEV-17 seed smoke on the sample (seed tenant)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = await seedModel('C');
  });
  it('runs on the sample in well under a second, covers the basis and sets the lever inside its range', async () => {
    const dir = 'tier2-logic/domain/src/studies';
    const catalog = {
      classes: readRepoJson<{ classes: unknown[] }>(`${dir}/assets/classes.json`).classes,
      defaults: readRepoJson<object>(`${dir}/devices/defaults.json`),
      handoff: readRepoJson<object>(`${dir}/devices/handoff.json`),
      sample: readRepoJson<object>(`${dir}/devices/sample.json`),
    };
    const t0 = performance.now();
    const r = await runSolver(
      model,
      { problem: 'device_lifecycle', params: { data: { source: 'sample' }, catalog, basis: { node: 'lv.euc', label: 'End-user spend' }, draws: 100 } },
      { yield: noYield },
    );
    expect(performance.now() - t0).toBeLessThan(1000);
    const d = r.detail!;
    expect(d.sample).toBe(true);
    expect(d.basis!.covered).toBeCloseTo(1, 6);
    expect(d.headline.value).toBeGreaterThan(0);
    const pct = r.changes.find((c) => c.cell === 'lev.L14.pct');
    expect(pct).toBeDefined();
    const def = model.bundle.variables.find((v) => v.id === 'lev.L14.pct')!;
    expect(pct!.value).toBeGreaterThanOrEqual(def.min!);
    expect(pct!.value).toBeLessThanOrEqual(def.max!);
    // the matched run-rate of L14 equals the end-user saving
    const after = model.compiled.rerun(model.base, r.changes);
    const eu = d.classes.filter((c) => c.family === 'end_user').reduce((s, c) => s + c.saving, 0);
    if (pct!.value < def.max!) expect(after.get('lev.rr[L14]')).toBeCloseTo(eu, 4);
    expect(d.kpis).toHaveLength(3);
    // data-centre kit is shown, not written: no change touches lever L12
    expect(r.changes.some((c) => /^lev\.L12\./.test(String(c.cell)))).toBe(false);
    expect(d.handoff.unmapped).toContain('Data-centre kit is shown, not written');
    // the hand-off is priced on the engine and never lowers the plan here
    expect(d.handoff.net!.to).toBeCloseTo(after.get('res.net' as never), 9);
    expect(d.handoff.net!.to).toBeGreaterThanOrEqual(d.handoff.net!.from);
    console.info('DEV-17 seed sample', JSON.stringify({ headline: d.headline.value, best: d.classes.slice(0, 3).map((c) => `${c.class}:${c.best.option}${c.best.cycle}`), rows: d.handoff.rows.map((x) => `${x.var} ${x.from}->${x.to}`), warnings: d.handoff.warnings }));
  });
});
