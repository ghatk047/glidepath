import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCATIONS, LOCATION_CHANNELS, LOCATION_DEFAULTS, LOCATION_FAMILIES, LOCATION_HANDOFF, LOCATION_TODAY, knowledgeTransferShare, locationCatalog, resolveLocationCatalog, ASSET_CLASSES, LEASEBACK_DEFAULTS, LEASEBACK_SAMPLE, LEASEBACK_SERVICE, leasebackCatalog, assetRowsOf, DEVICE_DEFAULTS, DEVICE_SAMPLE, LICENCE_PRODUCTS, LICENCE_SAMPLE, NETWORK_BOOK, NETWORK_KINDS, NETWORK_SAMPLE, SITE_KINDS, STUDY_KINDS, deviceCatalog, licenceCatalog, licenceRowsOf, networkCatalog, offerRowsOf, siteRowsOf, usageRowsOf, buildStudiesView, parseStudyNote, runNote, studyOf, studyOfProblem } from './index';
import type { RunFact, StudyKind, StudyWrite } from './index';

const inv = (rows: Record<string, number>) => new Map(Object.entries(rows).map(([k, n]) => [k as never, { rows: n, at: n > 0 ? '2026-12-01T00:00:00.000Z' : null }]));

describe('study registry (STU-01)', () => {
  it('declares five studies, each with a problem, and only leaseback is not savings', () => {
    expect(STUDY_KINDS.map((s) => s.id)).toEqual(['tel', 'dev', 'lic', 'slb', 'loc']);
    expect(new Set(STUDY_KINDS.map((s) => s.problem)).size).toBe(5);
    expect(STUDY_KINDS.filter((s) => !s.savings).map((s) => s.id)).toEqual(['slb']);
    expect(studyOf('dev')?.problem).toBe('device_lifecycle');
    expect(studyOfProblem('network_design')?.id).toBe('tel');
  });
  it('notes round-trip: study:<id>:<run> for a study, solver:<problem>:<run> otherwise', () => {
    expect(runNote('device_lifecycle', 'r1')).toBe('study:dev:r1');
    expect(runNote('goal_seek', 'r1')).toBe('solver:goal_seek:r1');
    expect(parseStudyNote('study:dev:r1')).toEqual({ study: 'dev', runId: 'r1' });
    expect(parseStudyNote('solver:goal_seek:r1')).toBeNull();
    expect(parseStudyNote(undefined)).toBeNull();
  });
});

describe('buildStudiesView (STU-01)', () => {
  const toy: StudyKind[] = [
    { id: 'dev', problem: 'device_lifecycle', title: 'Devices', reads: ['asset'], requires: ['asset'], basis: null, savings: true, handoff: { savings: [{ id: 'eu', lever: 'L14', var: 'lev.L14.pct', target: 'lev.rr[L14]' }, { id: 'dc', lever: 'L12', var: 'lev.L12.life', target: 'x' }], cash: [] } },
    { id: 'slb', problem: 'leaseback', title: 'Leaseback', reads: ['asset'], requires: ['asset'], basis: null, savings: false, handoff: { savings: [], cash: [{ var: 'corp.slb', member: 'fy27' }] } },
  ];
  const run: RunFact = { runId: 'r1', at: '2026-12-02T00:00:00.000Z', status: 'done', scenarioVersion: 3, sample: false, hashes: { inv_asset: 'h1' }, headline: { value: 4.2, unit: '$M/yr', label: 'Run-rate' } };
  const values = new Map<string, number>([['lev.L14.pct|', 0.2], ['lev.L12.life|', 7]]);
  const base = {
    studies: toy,
    problems: new Set(['device_lifecycle']),
    inventory: inv({ asset: 12 }),
    runs: new Map([['device_lifecycle', run]]),
    scenarioVersion: 3,
    hashes: { inv_asset: 'h1' },
    valueOf: (v: string, m: string) => values.get(`${v}|${m}`),
    runRate: (l: string) => ({ L14: 5, L12: 2 })[l] ?? 0,
    totalRunRate: 143,
  };
  const write = (value: number): StudyWrite => ({ study: 'dev', runId: 'r1', at: '2026-12-03T00:00:00.000Z', writes: [{ var: 'lev.L14.pct', member: '', value }, { var: 'lev.L12.life', member: '', value: 7 }] });

  it('reports data, readiness, availability and a fresh run', () => {
    const v = buildStudiesView({ ...base, writes: [] });
    expect(v.tiles[0]).toMatchObject({ study: 'dev', available: true, ready: true, inPlan: false, run: { runId: 'r1', stale: false } });
    expect(v.tiles[1]).toMatchObject({ study: 'slb', available: false, run: null });
    expect(v.backed).toEqual({ amount: 0, of: 143, levers: [] });
  });
  it('a run is stale when the scenario version or the data hash moved', () => {
    expect(buildStudiesView({ ...base, scenarioVersion: 4, writes: [] }).tiles[0]?.run?.stale).toBe(true);
    expect(buildStudiesView({ ...base, hashes: { inv_asset: 'h2' }, writes: [] }).tiles[0]?.run?.stale).toBe(true);
    const sample = new Map([['device_lifecycle', { ...run, sample: true }]]);
    expect(buildStudiesView({ ...base, runs: sample, hashes: { inv_asset: 'h2' }, writes: [] }).tiles[0]?.run?.stale).toBe(false);
  });
  it('inPlan holds while the written values hold; backed.amount is the sum of those levers\' run-rates', () => {
    const v = buildStudiesView({ ...base, writes: [write(0.2)] });
    expect(v.tiles[0]?.inPlan).toBe(true);
    expect(v.backed.levers.map((l) => l.lever)).toEqual(['L14', 'L12']);
    expect(v.backed.amount).toBe(7);
  });
  it('inPlan clears when a later change moves the var, and nothing is backed then', () => {
    values.set('lev.L14.pct|', 0.25);
    const v = buildStudiesView({ ...base, writes: [write(0.2)] });
    expect(v.tiles[0]?.inPlan).toBe(false);
    expect(v.backed).toEqual({ amount: 0, of: 143, levers: [] });
    values.set('lev.L14.pct|', 0.2);
  });
  it('a cash study (leaseback) is in plan but never study-backed', () => {
    const w: StudyWrite = { study: 'slb', runId: 'r2', at: '2026-12-03T00:00:00.000Z', writes: [{ var: 'corp.slb', member: 'fy27', value: 12 }] };
    const v = buildStudiesView({ ...base, valueOf: (a, b) => (a === 'corp.slb' ? 12 : values.get(`${a}|${b}`)), writes: [w] });
    expect(v.tiles[1]?.inPlan).toBe(true);
    expect(v.backed.amount).toBe(0);
  });
  it('a missing required kind is not ready', () => {
    expect(buildStudiesView({ ...base, inventory: inv({ asset: 0 }), writes: [] }).tiles[0]?.ready).toBe(false);
  });
});

describe('device catalog (DEV-17)', () => {
  it('every class carries a full illustrative curve set, the sample names known classes, and the registry maps both families', () => {
    expect(ASSET_CLASSES.map((c) => c.id)).toEqual([
      'laptop', 'desktop', 'thin_client', 'mobile', 'tablet', 'rugged_handheld', 'printer', 'kiosk', 'server_x86', 'server_hci', 'storage_array', 'backup_appliance', 'mainframe', 'switch_router', 'wan_appliance', 'wifi_ap', 'ups_power', 'cooling',
    ]);
    for (const c of ASSET_CLASSES) {
      expect(c.residual, c.id).toHaveLength(11);
      expect(c.residual[0]).toBe(1);
      expect(Object.keys(c.lease.lrf), c.id).toEqual(['24', '36', '48']);
      expect(c.current_cycle).toBeGreaterThanOrEqual(DEVICE_DEFAULTS.cycles[0]);
      expect(c.current_cycle).toBeLessThanOrEqual(DEVICE_DEFAULTS.cycles[1]);
    }
    const ids = new Set(ASSET_CLASSES.map((c) => c.id));
    for (const s of DEVICE_SAMPLE.classes) {
      expect(ids.has(s.class), s.class).toBe(true);
      expect(s.ages.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    }
    expect(deviceCatalog().handoff.end_user).toMatchObject({ lever: 'L14', var: 'lev.L14.pct', target: 'lev.rr[L14]', ot: 'lev.L14.ot_pct' });
    expect(studyOf('dev')?.handoff.savings.map((e) => e.lever)).toEqual(['L14']);
  });
});

describe('licence catalog (LIC-20)', () => {
  it('every product has unique ranks, the sample and includes name known products and editions, and the registry maps the software lever', () => {
    const editions = new Map(LICENCE_PRODUCTS.map((p) => [`${p.publisher}|${p.product}`, new Set(p.editions.map((e) => e.id))]));
    for (const p of LICENCE_PRODUCTS) {
      expect(new Set(p.editions.map((e) => e.rank)).size, p.product).toBe(p.editions.length);
      for (const e of p.editions) for (const inc of e.includes ?? []) expect(editions.get(`${p.publisher}|${inc.product}`)?.has(inc.edition), `${p.product} ${e.id}`).toBe(true);
      for (const b of p.bundles ?? []) for (const c of b.covers) expect(editions.get(`${p.publisher}|${c.product}`)?.has(c.edition), b.id).toBe(true);
      if (p.metric === 'core') expect(p.metrics?.alt).toBe('user');
    }
    for (const l of LICENCE_SAMPLE.licences) expect(editions.get(`${l.publisher}|${l.product}`)?.has(l.edition), l.product).toBe(true);
    for (const u of LICENCE_SAMPLE.usage) for (const n of u.needs) expect(editions.get(`${u.publisher}|${n.product}`)?.has(n.edition), n.product).toBe(true);
    expect(licenceCatalog().handoff).toMatchObject({ lever: 'L10', var: 'lev.L10.shelf', target: 'lev.rr[L10]', ot: 'lev.L10.ot_pct' });
    expect(studyOf('lic')?.handoff.savings.map((e) => e.lever)).toEqual(['L10']);
    expect(licenceCatalog().defaults).not.toHaveProperty('samOneTime');
  });

  it('licence and usage members become study rows with counts only; a broken member is left out', () => {
    const lic = licenceRowsOf([
      { key: 'a', label: 'a', attrs: { publisher: 'P', product: 'Suite', edition: 'E5', metric: 'user', owned: 10, unit_price: 400, renewal: '2027-07' } },
      { key: 'b', label: 'b', attrs: { publisher: 'P', product: 'Suite', edition: 'E3', metric: 'weird', owned: 10, unit_price: 250 } },
    ]);
    expect(lic).toEqual([{ publisher: 'P', product: 'Suite', edition: 'E5', metric: 'user', owned: 10, unit_price: 400, renewal: '2027-07' }]);
    const use = usageRowsOf([
      { key: 'a', label: 'a', attrs: { publisher: 'P', needs: [{ product: 'Suite', edition: 'E3' }, { product: 'Voice', edition: 'std' }], active: 5, inactive: 2, user: 'u1' } },
      { key: 'b', label: 'b', attrs: { publisher: 'P', needs: [], active: 1, inactive: 0 } },
    ]);
    expect(use).toEqual([{ publisher: 'P', needs: [{ product: 'Suite', edition: 'E3' }, { product: 'Voice', edition: 'std' }], active: 5, inactive: 2 }]);
    expect(JSON.stringify(use)).not.toContain('u1');
  });
});

describe('network catalog (TEL-16)', () => {
  it('every site kind has a profile, the book and the sample name known carriers, regions and kinds, and the registry maps the network lever', () => {
    expect(NETWORK_KINDS.map((k) => k.id)).toEqual(SITE_KINDS.map((k) => k.id));
    expect(NETWORK_KINDS.some((k) => k.hub)).toBe(true);
    const carriers = new Set(NETWORK_BOOK.carriers.map((c) => c.id));
    for (const o of NETWORK_BOOK.offers) {
      expect(carriers.has(o.carrier), o.carrier).toBe(true);
      for (const r of o.regions) expect(NETWORK_BOOK.regionFactor[r], r).toBeGreaterThan(0);
      expect(o.steps.map((s) => s[0])).toEqual([...o.steps.map((s) => s[0])].sort((a, b) => a - b));
    }
    for (const c of NETWORK_BOOK.carriers) expect(c.id).toMatch(/^(Carrier [A-E]|Mobile)$/);
    const kinds = new Set(NETWORK_KINDS.map((k) => k.id));
    for (const s of NETWORK_SAMPLE.sites) expect(kinds.has(s.kind), s.kind).toBe(true);
    expect(networkCatalog().handoff).toMatchObject({ lever: 'L13', var: 'lev.L13.pct', target: 'lev.rr[L13]', ot: 'lev.L13.ot_pct' });
    expect(studyOf('tel')?.handoff.savings.map((e) => e.lever)).toEqual(['L13']);
  });

  it('site and offer members become study rows; a broken member is left out and no person is kept', () => {
    const sites = siteRowsOf([
      { key: 'S-1', label: 'Main', attrs: { label: 'Main', kind: 'hq', region: 'na', users: 120, lat: 40.7, lon: -74, tier: 'gold', circuits: [{ carrier: 'Carrier A', tech: 'mpls', mbps: 100, monthly: 900 }, { carrier: 'x' }] } },
      { key: 'S-2', label: 'Bad', attrs: { kind: 'hq', region: 'na' } },
    ]);
    expect(sites).toEqual([{ id: 'S-1', label: 'Main', kind: 'hq', region: 'na', users: 120, lat: 40.7, lon: -74, tier: 'gold', circuits: [{ carrier: 'Carrier A', tech: 'mpls', mbps: 100, monthly: 900 }] }]);
    const offers = offerRowsOf([
      { key: 'a', label: 'a', attrs: { carrier: 'Carrier A', tech: 'dia', region: 'eu', mbps: 100, monthly: 700, install: 400, backup_only: false } },
      { key: 'b', label: 'b', attrs: { carrier: 'Carrier A', tech: 'dia', region: 'eu', mbps: 0, monthly: 1 } },
    ]);
    expect(offers).toEqual([{ carrier: 'Carrier A', tech: 'dia', region: 'eu', mbps: 100, monthly: 700, install: 400 }]);
  });
});

describe('leaseback catalog (SLB-15)', () => {
  it('every sample, service and carve-out family names a known class, every class prices every term, and the registry maps cash not savings', () => {
    const ids = new Set(ASSET_CLASSES.map((c) => c.id));
    const families = new Set(ASSET_CLASSES.map((c) => c.family));
    for (const s of LEASEBACK_SAMPLE.dc) expect(ids.has(s.class), s.class).toBe(true);
    for (const id of Object.keys(LEASEBACK_SERVICE)) expect(ids.has(id), id).toBe(true);
    for (const f of LEASEBACK_DEFAULTS.carveOut.families) expect(families.has(f as never), f).toBe(true);
    for (const c of ASSET_CLASSES) for (const t of LEASEBACK_DEFAULTS.terms) expect(c.lease.lrf[String(t)], `${c.id} ${t}`).toBeGreaterThan(0);
    for (const s of Object.values(LEASEBACK_SERVICE)) expect(s.price).toBeGreaterThan(0);
    const slb = studyOf('slb')!;
    expect(slb.savings).toBe(false);
    expect(slb.handoff.savings).toEqual([]);
    expect(slb.handoff.cash).toEqual([{ var: 'corp.slb', member: 'fy27' }]);
    expect(leasebackCatalog().finance).toEqual({ ebitdar: 'pl.ebitdar[fy27it]', netDebt: 'pl.net_debt[fy27it]', taxRate: 'corp.cash_tax[fy27]', debtRate: 'corp.fix_rate[fy27]' });
    // no invented covenant; end-user kit is opt-in
    expect(LEASEBACK_DEFAULTS.covenant).toEqual({ cap: null, leaseIsDebt: true });
    expect(LEASEBACK_DEFAULTS.families).toEqual(['dc', 'network', 'facility']);
    for (const f of LEASEBACK_DEFAULTS.families) expect(families.has(f as never), f).toBe(true);
    expect(JSON.stringify(leasebackCatalog())).not.toMatch(/\b(AA|American|Delta|United)\b/);
  });
  it('the asset rows carry the net book and tax values the register holds', () => {
    const rows = assetRowsOf([{ key: 'a', label: 'a', attrs: { class: 'laptop', year: 2024, count: 2, unit_cost: 1000, ownership: 'own', nbv: 1500, tax_wdv: 1200 } }]);
    expect(rows[0]).toMatchObject({ nbv: 1500, tax_wdv: 1200 });
  });
});

describe('footprint catalog (LOC-24)', () => {
  const market = (JSON.parse(readFileSync(resolve(__dirname, '../../../../tier3-data/seed/benchmarks/market.json'), 'utf8')) as { benchmarks: { id: string; value: number; category: string }[] }).benchmarks;
  const byId = new Map(market.map((b) => [b.id, b]));
  const links = LOCATIONS.flatMap((l) => [...Object.values(l.rate), l.wageInflation].filter((x) => typeof x !== 'number'));

  it('has within the caps, one home, known channels, and each channel\'s family shares add up to 1', () => {
    expect(LOCATIONS.length).toBeLessThanOrEqual(8);
    expect(LOCATION_FAMILIES.length).toBeLessThanOrEqual(6);
    expect(LOCATIONS.filter((l) => l.home === true)).toHaveLength(1);
    for (const l of LOCATIONS) {
      expect(LOCATION_CHANNELS, l.id).toContain(l.channel);
      for (const f of LOCATION_FAMILIES) {
        expect(l.rate[f.id], `${l.id} rate ${f.id}`).toBeDefined();
        expect(l.productivity[f.id], `${l.id} productivity ${f.id}`).toBeGreaterThan(0);
      }
    }
    for (const c of ['employee_onshore', 'contractor_onshore', 'si_offshore', 'captive'] as const) {
      expect(LOCATIONS.some((l) => l.channel === c), c).toBe(true);
      expect(LOCATION_FAMILIES.reduce((a, f) => a + (f.split[c] ?? 0), 0), c).toBeCloseTo(1, 9);
      expect(LOCATION_TODAY[c], c).toBeTruthy();
    }
    expect(LOCATION_DEFAULTS.horizon).toBeLessThanOrEqual(5);
  });
  it('every rate link names a labor or offshore benchmark of the snapshot, and the fallback is the benchmark times the multiplier', () => {
    expect(links.length).toBeGreaterThan(0);
    for (const x of links) {
      const l = x as { benchmark: string; multiplier: number; fallback: number };
      const b = byId.get(l.benchmark);
      expect(b, l.benchmark).toBeDefined();
      expect(['labor', 'offshore']).toContain(b!.category);
      expect(l.fallback).toBeCloseTo(b!.value * l.multiplier, 2);
    }
    const gcc = LOCATIONS.find((l) => l.channel === 'captive')!;
    expect((gcc.wageInflation as { benchmark: string }).benchmark).toBe('offshore-india-gcc-projected-salary-hike-2025');
    expect((LOCATIONS[0]!.rate['dev'] as { benchmark: string }).benchmark).toBe('bls-oews-15-1252-software-developers-median-annual');
  });
  it('resolves links with the tenant\'s effective benchmark, so two tenants with different overrides get different rates, and falls back when the snapshot lacks one', () => {
    const cat = locationCatalog();
    const a = resolveLocationCatalog(cat, (id) => byId.get(id)?.value);
    const b = resolveLocationCatalog(cat, (id) => (byId.get(id)?.value ?? 0) * (id === 'offshore-india-software-developer-i-median-salary' ? 2 : 1));
    const gccA = a.locations.find((l) => l.channel === 'captive')!;
    const gccB = b.locations.find((l) => l.channel === 'captive')!;
    expect(gccB.rate['dev']).toBeCloseTo(gccA.rate['dev']! * 2, 6);
    expect(gccA.links.rate['dev']).toBe('offshore-india-software-developer-i-median-salary');
    expect(gccA.wageInflation).toBeCloseTo(0.099, 9);
    expect(a.locations.find((l) => l.id === 'pl')!.links.rate).toEqual({});
    const none = resolveLocationCatalog(cat, () => undefined);
    expect(none.locations[0]!.rate['dev']).toBeCloseTo(176774, 0);
    expect(none.locations[0]!.links.rate).toEqual({});
  });
  it('prices knowledge transfer from the sourcing simulator\'s captive transition-cost mode, and maps the three levers by channel pair', () => {
    expect(knowledgeTransferShare()).toBeCloseTo(0.15, 9);
    expect(LOCATION_HANDOFF.map((p) => [p.from, p.to, p.lever, p.var, p.target])).toEqual([
      ['contractor_onshore', 'captive', 'L03', 'lev.L03.pct', 'lev.L03.h'],
      ['si_offshore', 'captive', 'L04', 'lev.L04.pct', 'lev.L04.h'],
      ['employee_onshore', 'captive', 'L05', 'lev.L05.rel', 'lev.L05.r'],
    ]);
    expect(locationCatalog().handoffYear).toBe(2);
    const loc = studyOf('loc')!;
    expect(loc.savings).toBe(true);
    expect(loc.handoff.savings.map((e) => e.lever)).toEqual(['L03', 'L04', 'L05']);
    expect(JSON.stringify(locationCatalog())).not.toMatch(/\b(AA|American|Delta|United Airlines)\b/);
  });
});
