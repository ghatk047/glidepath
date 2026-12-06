import { describe, expect, it } from 'vitest';
import { ASSET_CLASSES, DEVICE_DEFAULTS, DEVICE_SAMPLE, LICENCE_PRODUCTS, LICENCE_SAMPLE, STUDY_KINDS, deviceCatalog, licenceCatalog, licenceRowsOf, usageRowsOf, buildStudiesView, parseStudyNote, runNote, studyOf, studyOfProblem } from './index';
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
    expect(studyOf('dev')?.handoff.savings.map((e) => e.lever)).toEqual(['L14', 'L12']);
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
