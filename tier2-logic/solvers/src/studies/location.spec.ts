/**
 * LOC-24 footprint study: the LP on the hand-checked one-family, two-location case of the design (status quo, year 1 and 2
 * heads and cost, binding rows, the severance switch), determinism, the time-zone and onshore rows, language and the
 * moves, then a small seed smoke on the AA model (today's heads from its cells, the three levers inside their range).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readRepoJson, seedModel } from '../../test/helpers';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import { locationPlanProblem, movesOf, overlapHours, planFootprint, todayHeads } from './location';
import type { FamilyRow, FootprintInput, LocationCatalog, LocationRow } from './location';

const noYield = () => Promise.resolve();

const DEV: FamilyRow = { id: 'dev', label: 'Development', icon: '', split: { employee_onshore: 1 } };
const US: LocationRow = { id: 'US', label: 'United States', country: 'US', channel: 'employee_onshore', utcOffset: -6, language: 5, talentShare: 1, attrition: 0.1, wageInflation: 0.03, uplift: 0, hireCost: 20000, severance: 50000, rate: { dev: 150000 }, productivity: { dev: 1 }, home: true };
const IN: LocationRow = { id: 'IN', label: 'India', country: 'IN', channel: 'captive', utcOffset: 5.5, language: 4, talentShare: 0.4, attrition: 0.15, wageInflation: 0.1, uplift: 0, hireCost: 5000, severance: 8000, rate: { dev: 50000 }, productivity: { dev: 0.8 } };
const input = (over: Partial<FootprintInput> = {}): FootprintInput => ({
  locs: [US, IN],
  allowed: new Set(['US', 'IN']),
  fams: [DEV],
  h0: { dev: { US: 100, IN: 0 } },
  horizon: 2,
  cap: 0.6,
  rate: 0,
  growth: 0,
  allowSeverance: true,
  kt: 0,
  ...over,
});
const heads = (p: ReturnType<typeof planFootprint>, y: number, l: number): number => p.heads[y]![0]![l]!;

describe('LOC-24 the hand-checked case: one family, US home and an India captive', () => {
  const p = planFootprint(input());
  it('is optimal, and the status quo holds US at 100 with 10 replacement hires a year: 15,650k then 16,113.5k', () => {
    expect(p.status).toBe('optimal');
    expect(p.statusQuo[0]! / 1000).toBeCloseTo(15650, 6);
    expect(p.statusQuo[1]! / 1000).toBeCloseTo(16113.5, 6);
  });
  it('year 1: US 68 (10 by attrition, 22 reduced), India 40 (talent binds); cost 14,006k, saving 1,644k', () => {
    expect(heads(p, 1, 0)).toBeCloseTo(68, 6);
    expect(heads(p, 1, 1)).toBeCloseTo(40, 6);
    expect(p.sev[1]![0]![0]!).toBeCloseTo(22, 6);
    expect(p.cost[0]! / 1000).toBeCloseTo(14006, 6);
    expect((p.statusQuo[0]! - p.cost[0]!) / 1000).toBeCloseTo(1644, 6);
  });
  it('year 2: India keeps 34 and hires 34.1818, US is 45.4545 (15.7455 reduced), India 68.1818 (the cap binds); cost 12,316.59k, saving 3,796.91k', () => {
    expect(p.up[2]![0]![1]!).toBeCloseTo(34.1818, 3);
    expect(heads(p, 2, 0)).toBeCloseTo(45.4545, 3);
    expect(p.sev[2]![0]![0]!).toBeCloseTo(15.7455, 3);
    expect(heads(p, 2, 1)).toBeCloseTo(68.1818, 3);
    expect(p.cost[1]! / 1000).toBeCloseTo(12316.59, 1);
    expect((p.statusQuo[1]! - p.cost[1]!) / 1000).toBeCloseTo(3796.91, 1);
  });
  it('binding: talent in India in year 1, the cap on India in year 2; demand is met every year', () => {
    expect(p.binding.filter((b) => b.year === 1).map((b) => `${b.kind}:${b.ref}`)).toContain('talent:IN');
    expect(p.binding.filter((b) => b.year === 2).map((b) => `${b.kind}:${b.ref}`)).toContain('cap:IN');
    expect(p.binding.filter((b) => b.year === 1).map((b) => b.kind)).not.toContain('cap');
    for (let y = 1; y <= 2; y++) expect(heads(p, y, 0) + 0.8 * heads(p, y, 1)).toBeGreaterThanOrEqual(100 - 1e-6);
  });
  it('without severance only attrition moves: year 1 US 90, India 12.5', () => {
    const q = planFootprint(input({ allowSeverance: false }));
    expect(q.status).toBe('optimal');
    expect(heads(q, 1, 0)).toBeCloseTo(90, 6);
    expect(heads(q, 1, 1)).toBeCloseTo(12.5, 6);
  });
  it('year-1 moves: 22 heads leave US for India beyond attrition (only reductions count for an employee channel), the rest of the growth is new hiring', () => {
    const moves = movesOf(p, [US, IN], 2);
    expect(moves.filter((m) => m.year === 1)).toEqual([{ from: 'US', to: 'IN', year: 1, heads: expect.closeTo(22, 6) }]);
    // year 2: US loses 15.7455 by reduction, India grows 28.18 net of attrition: the smaller moves
    const y2 = moves.filter((m) => m.year === 2);
    expect(y2).toHaveLength(1);
    expect(y2[0]!.heads).toBeCloseTo(15.7455, 3);
  });
  it('the same input gives the identical output', () => {
    const q = planFootprint(input());
    expect(JSON.stringify(q)).toBe(JSON.stringify(p));
  });
});

describe('LOC-24 the limits', () => {
  it('overlap hours use a fixed 8-hour day against the home offset', () => {
    expect([overlapHours(-6, -6), overlapHours(1, -6), overlapHours(5.5, -6), overlapHours(8, -6)]).toEqual([8, 1, 0, 0]);
  });
  it('a time-zone row keeps at least its share of the family in locations that overlap the home day', () => {
    const fam: FamilyRow = { ...DEV, overlap: { hours: 3, share: 0.6 } };
    const q = planFootprint(input({ fams: [fam], cap: 1 }));
    for (let y = 1; y <= 2; y++) expect(heads(q, y, 0)).toBeGreaterThanOrEqual(0.6 * (heads(q, y, 0) + heads(q, y, 1)) - 1e-6);
    expect(q.binding.some((b) => b.kind === 'zone' && b.ref === 'dev')).toBe(true);
  });
  it('an onshore minimum keeps that share in onshore channels', () => {
    const fam: FamilyRow = { ...DEV, onshoreMin: 0.7 };
    const q = planFootprint(input({ fams: [fam], cap: 1 }));
    expect(heads(q, 2, 0)).toBeGreaterThanOrEqual(0.7 * (heads(q, 2, 0) + heads(q, 2, 1)) - 1e-6);
  });
  it('a family\'s language level shuts out a location below it: nothing is hired there', () => {
    const fam: FamilyRow = { ...DEV, language: 5 };
    const q = planFootprint(input({ fams: [fam] }));
    expect(heads(q, 2, 1)).toBe(0);
  });
  it('a location left out of the run does not hire; demand growth raises the heads needed', () => {
    const q = planFootprint(input({ allowed: new Set(['US']) }));
    expect(heads(q, 2, 1)).toBe(0);
    const g = planFootprint(input({ growth: 0.1, cap: 1, allowSeverance: false }));
    expect(heads(g, 2, 0) + 0.8 * heads(g, 2, 1)).toBeGreaterThanOrEqual(121 - 1e-6);
  });
  it('limits that cannot be met are infeasible (a cap below what the work needs with no severance and no hiring)', () => {
    const q = planFootprint(input({ allowed: new Set(['US']), allowSeverance: false, growth: 0.2, locs: [{ ...US, talentShare: 0 }, IN] }));
    expect(q.status).toBe('infeasible');
  });
});

const catalog = (over: Partial<LocationCatalog> = {}): LocationCatalog => ({
  locations: [US, IN, { ...IN, id: 'IN2', label: 'India SI', channel: 'si_offshore' }],
  families: [DEV],
  today: { employee_onshore: 'hc.us', captive: 'hc.gcc', si_offshore: 'lev.L01.off1' },
  defaults: { horizon: 3, concentrationCap: 0.6, discountRate: 0, demandGrowth: 0, allowSeverance: true },
  handoff: [],
  handoffYear: 1,
  kt: 0,
  ...over,
});

describe('LOC-24 today from the model', () => {
  it('puts a channel\'s heads in its first location, splits them across families, and reports a missing cell as 0', () => {
    const cells: Record<string, number> = { 'hc.us': 3000, 'hc.gcc': 900 };
    const t = todayHeads(catalog({ families: [{ ...DEV, split: { employee_onshore: 0.4, captive: 1, si_offshore: 1 } }, { ...DEV, id: 'run', label: 'Run', split: { employee_onshore: 0.6 } }] }), (id) => cells[id] ?? null);
    expect(t.families[0]!.today).toEqual({ US: 1200, IN: 900, IN2: 0 });
    expect(t.families[1]!.today).toEqual({ US: 1800, IN: 0, IN2: 0 });
    expect(t.total).toBe(3900);
    expect(t.warnings).toEqual(['lev.L01.off1 is not in the model: si offshore counts as 0 heads']);
    expect(t.locations.find((l) => l.id === 'US')!.home).toBe(true);
  });
  it('a run\'s split is normalised per channel and its overrides change a location\'s figures', () => {
    const t = todayHeads(catalog({ families: [DEV, { ...DEV, id: 'run', label: 'Run', split: { employee_onshore: 0 } }] }), () => 100, { split: { dev: { employee_onshore: 1 }, run: { employee_onshore: 1 } }, overrides: { IN: { attrition: 0.3, rate: { dev: 40000 } } } });
    expect(t.families[0]!.today['US']).toBe(50);
    expect(t.families[0]!.split['employee_onshore']).toBe(0.5);
    const inn = t.locations.find((l) => l.id === 'IN')!;
    expect([inn.attrition, inn.rate['dev']]).toEqual([0.3, 40000]);
  });
});

describe('LOC-24 problem errors', () => {
  it('reports a clear error without a catalog', async () => {
    await expect(locationPlanProblem({} as never, {})).rejects.toThrow(/catalog is missing/);
  });
  it('refuses more than 8 locations or 6 role families, and an unknown location id', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...IN, id: `L${i}` }));
    expect(() => planFootprint(input({ locs: [US, ...many], allowed: new Set(['US']) }))).toThrow(/at most 8 locations/);
    const fams = Array.from({ length: 7 }, (_, i) => ({ ...DEV, id: `f${i}` }));
    expect(() => planFootprint(input({ fams }))).toThrow(/at most 6 role families/);
  });
});

describe('LOC-24 seed smoke (seed tenant, 3 years, all seven locations)', () => {
  let model: SolverModel;
  beforeAll(async () => {
    model = await seedModel('C');
  });
  const dir = 'tier2-logic/domain/src/studies';
  /** The domain's files with every benchmark link at its fallback (the route resolves them against the tenant's benchmarks). */
  const resolved = (): LocationCatalog => {
    const loc = readRepoJson<{ locations: Record<string, unknown>[] }>(`${dir}/location/locations.json`).locations;
    const val = (x: unknown): number => (typeof x === 'number' ? x : (x as { fallback: number }).fallback);
    return {
      locations: loc.map((l) => ({ ...l, rate: Object.fromEntries(Object.entries(l['rate'] as Record<string, unknown>).map(([f, v]) => [f, val(v)])), wageInflation: val(l['wageInflation']) })) as unknown as LocationRow[],
      families: readRepoJson<{ families: FamilyRow[] }>(`${dir}/location/families.json`).families,
      today: readRepoJson<Record<string, string>>(`${dir}/location/today-map.json`),
      defaults: readRepoJson<LocationCatalog['defaults']>(`${dir}/location/defaults.json`),
      handoff: readRepoJson<{ pairs: LocationCatalog['handoff'] }>(`${dir}/location/handoff.json`).pairs,
      handoffYear: readRepoJson<{ year: number }>(`${dir}/location/handoff.json`).year,
      kt: 0.15,
    };
  };
  it('runs in well under a second, meets demand every year, keeps the three levers inside their range and does not lower the plan\'s net', async () => {
    const t0 = performance.now();
    const r = await runSolver(model, { problem: 'location_plan', params: { catalog: resolved(), horizon: 3 } }, { yield: noYield });
    const ms = performance.now() - t0;
    const d = r.detail!;
    console.info('LOC-24 seed', JSON.stringify({ ms: Math.round(ms), cum: d.cumulative, npv: d.npv, gcc: d.gccPath, bind: d.binding.map((b) => b.label), moves: d.moves.slice(0, 6), handoff: d.handoff, status: r.status, y1: d.years[0], today: d.today }));
    expect(ms).toBeLessThan(1000);
    expect(d.years).toHaveLength(3);
    expect(d.sample).toBe(false);
    expect(d.kpis).toHaveLength(3);
    expect(d.today['us']).toBeCloseTo(3000, 6);
    for (const f of d.families) expect(Object.values(f.end).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    const vars = new Map(model.bundle.variables.map((v) => [v.id, v]));
    for (const c of r.changes) {
      const id = String(c.cell).replace(/\[.*$/, '');
      const v = vars.get(id)!;
      if (id === 'lev.on') continue;
      expect(c.value as number).toBeGreaterThanOrEqual(v.min!);
      expect(c.value as number).toBeLessThanOrEqual(v.max!);
    }
    expect(r.changes.every((c) => /^lev\.(L03|L04|L05|on)/.test(String(c.cell)))).toBe(true);
    // heads meet the work every year: productivity-weighted heads against today's
    const cat = resolved();
    for (const f of cat.families) {
      const fam = d.families.find((x) => x.family === f.id)!;
      const prod = (id: string): number => cat.locations.find((l) => l.id === id)!.productivity[f.id]!;
      const need = Object.entries(fam.today).reduce((a, [id, n]) => a + prod(id) * n, 0);
      const end = Object.entries(fam.end).reduce((a, [id, n]) => a + prod(id) * n, 0);
      expect(end).toBeGreaterThanOrEqual(need - 1e-6);
    }
    const before = model.base.get('res.net' as never);
    const after = model.compiled.rerun(model.base, r.changes).get('res.net' as never);
    expect(after).toBeGreaterThanOrEqual(before - 1e-9);
    console.info('LOC-24 seed net', before, after);
    // the hand-off is priced and the headline is the run-rate year
    expect(d.headline.unit).toBe('$M/yr');
    expect(d.headline.value).toBeCloseTo(d.years[1]!.saving, 9);
    expect(d.handoff.net!.to).toBeCloseTo(after, 9);
    // a lever whose route the study did not pick is kept, never written to its minimum
    expect(r.changes.some((c) => /^lev\.(L04|L05)\./.test(String(c.cell)))).toBe(false);
    expect(d.handoff.rows.filter((x) => x.lever === 'L04' || x.lever === 'L05').map((x) => [x.kept, x.from === x.to])).toEqual([[true, true], [true, true]]);
  });
  it('a pair with no moves leaves its lever input unchanged (toy catalog: no SI location, no onshore staff to move)', async () => {
    const full = resolved();
    const toy: LocationCatalog = { ...full, locations: full.locations.filter((l) => l.channel === 'employee_onshore' || l.channel === 'captive') };
    const r = await runSolver(model, { problem: 'location_plan', params: { catalog: toy, horizon: 3, locations: toy.locations.map((l) => l.id), allowSeverance: false } }, { yield: noYield });
    const rows = r.detail!.handoff.rows;
    for (const row of rows.filter((x) => x.kept)) expect(row.to).toBe(row.from);
    expect(rows.find((x) => x.lever === 'L04')?.kept).toBe(true);
    expect(r.changes.some((c) => /^lev\.L04\./.test(String(c.cell)))).toBe(false);
  });
});
