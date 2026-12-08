/** UAT-07: the effective dataset, the grouped view with its two ties, and the upload delta, on the seed tenant and on fixtures. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { CellKey } from '@glidepath/engine';
import { readRepoJson, seedModel } from '../../../test/helpers';
import type { SolverModel } from '../../model';
import { effectiveMembers, footprintDelta, studyDataDelta, studyDataView } from './index';
import { apportion, editStudyData } from './edit';
import { studyDataLines } from './view';
import type { StudyDataInput, StudyDataView } from './index';
import type { InvMember, Json, Members, StudyId } from './types';

const dir = 'tier2-logic/domain/src/studies';
const json = <T = Record<string, unknown>>(path: string): T => readRepoJson<T>(`${dir}/${path}`);
const bare = (path: string): Record<string, unknown> => Object.fromEntries(Object.entries(json(path)).filter(([k]) => k !== '$comment'));
const classes = json<{ classes: Record<string, unknown>[] }>('assets/classes.json').classes;
const models = json<{ models: Record<string, unknown> }>('assets/models.json').models;
const kinds = json<{ kinds: { id: string }[] }>('network/site-kinds.json').kinds;
const profiles = json<{ profiles: Record<string, object> }>('network/profiles.json').profiles;
const licenceSample = json<{ basisShare: number }>('licences/sample.json');
const locations = json<{ locations: { rate: Record<string, unknown>; wageInflation: unknown }[] }>('location/locations.json').locations;
const flat = (l: unknown): number => (typeof l === 'number' ? l : (l as { fallback: number }).fallback);

const CATALOGS: Record<StudyId, object> = {
  tel: {
    kinds: kinds.filter((k) => profiles[k.id] !== undefined).map((k) => ({ ...k, ...profiles[k.id] })),
    book: json('network/offers.json'),
    defaults: json('network/defaults.json'),
    handoff: json('network/handoff.json'),
    sample: json('network/sample.json'),
  },
  dev: { classes, defaults: json('devices/defaults.json'), handoff: json('devices/handoff.json'), sample: json('devices/sample.json'), models },
  lic: { products: json('licences/catalog.json').products, defaults: json('licences/defaults.json'), handoff: json('licences/handoff.json'), sample: licenceSample },
  slb: {
    classes,
    defaults: json('leaseback/defaults.json'),
    finance: json('leaseback/finance-map.json'),
    service: bare('leaseback/service.json'),
    handoff: json('leaseback/handoff.json'),
    sample: json('leaseback/sample.json'),
    deviceSample: json('devices/sample.json'),
    models,
  },
  loc: {
    locations: locations.map((l) => ({ ...l, rate: Object.fromEntries(Object.entries(l.rate).map(([f, v]) => [f, flat(v)])), wageInflation: flat(l.wageInflation) })),
    families: json('location/families.json').families,
    today: bare('location/today-map.json'),
    defaults: json('location/defaults.json'),
    handoff: json('location/handoff.json').pairs,
    handoffYear: json('location/handoff.json').year,
    kt: 0,
  },
};

const PLAN_YEAR = 2026;
let model: SolverModel;
beforeAll(async () => {
  model = await seedModel('C');
});
const cell = (id: string): number | null => (model.base.has(id as CellKey) ? model.base.get(id as CellKey) : null);
const input = (study: StudyId, members: Members = {}, over: Partial<StudyDataInput> = {}): StudyDataInput => ({ study, asOf: PLAN_YEAR, members, catalog: CATALOGS[study], cell, ...over });
const STUDIES: StudyId[] = ['tel', 'dev', 'lic', 'slb', 'loc'];

const asset = (key: string, attrs: Record<string, Json>): InvMember => ({ key, label: key, attrs: { class: 'laptop', year: PLAN_YEAR, count: 1, unit_cost: 1000, ownership: 'own', ...attrs } });

function tallies(v: StudyDataView): void {
  for (const c of v.columns.filter((x) => x.total)) {
    let grand = 0;
    for (const g of v.groups) {
      const lines = g.lines.reduce((s, l) => s + ((l.values[c.id] as number | null) ?? 0), 0);
      expect(lines, `${v.study} ${g.id} ${c.id}`).toBeCloseTo((g.values[c.id] as number | null) ?? 0, 6);
      grand += lines;
    }
    expect(grand, `${v.study} ${c.id}`).toBeCloseTo((v.totals[c.id] as number | null) ?? 0, 6);
  }
  expect(v.reconcile.internal.ok).toBe(true);
}

describe('studyDataView on the sample', () => {
  it('every study adds up: lines, groups, totals', () => {
    for (const study of STUDIES) {
      const v = studyDataView(input(study));
      expect(v.source).toBe(study === 'loc' ? 'model' : 'sample');
      expect(v.groups.length, study).toBeGreaterThan(0);
      tallies(v);
    }
  });

  it('Network and Devices tie to their node at default settings', () => {
    for (const [study, node] of [['tel', 'lv.net'], ['dev', 'lv.euc']] as const) {
      const r = studyDataView(input(study)).reconcile;
      expect(r.model).toMatchObject({ ids: [node], value: cell(node) });
      expect(Math.abs(r.remainder!)).toBeLessThan(1e-9);
    }
  });

  it('Devices shows make and model, an annual cost for end-user kit only, and its five tiles', () => {
    const v = studyDataView(input('dev'));
    expect(v.tiles.map((t) => t.id)).toEqual(['units', 'book', 'residual', 'depreciation', 'annual']);
    expect(v.tiles.filter((t) => t.ties).map((t) => t.id)).toEqual(['annual']);
    expect(v.groups[0]!.lines.map((l) => l.label)).toContain('Dell Latitude 5440');
    expect(v.groups.find((g) => g.id === 'server_x86')!.values.annual).toBeNull();
    expect(v.reconcile.note).toBe('Book value is not in the model');
    expect(v.reconcile.sharedTie).toBeNull();
    expect(v.shared).toEqual(['slb']);
    expect(v.asOf).toBe(PLAN_YEAR);
  });

  it('Devices and Leaseback materialise the same end-user rows', () => {
    const endUser = new Set(classes.filter((c) => c.family === 'end_user').map((c) => c.id));
    const rows = (study: StudyId) => effectiveMembers(input(study)).members.asset!.filter((m) => endUser.has(m.attrs.class as string));
    const dev = rows('dev');
    const slb = rows('slb');
    expect(slb).toEqual(dev);
  });

  it('Licences covers the share of software spend the sample is built to', () => {
    const r = studyDataView(input('lic')).reconcile;
    expect(r.model!.ids).toEqual(['lev.L09.sw9']);
    // Seats round up, so the cover is a little over the share, never under.
    expect(r.covered!).toBeGreaterThanOrEqual(licenceSample.basisShare - 1e-9);
    expect(r.covered!).toBeCloseTo(licenceSample.basisShare, 3);
    expect(r.remainder).toBeCloseTo(r.model!.value - r.itemised, 9);
  });

  it('Leaseback has no model number and says what enters the plan', () => {
    const v = studyDataView(input('slb'));
    expect(v.reconcile).toMatchObject({ model: null, remainder: null, covered: null });
    expect(v.reconcile.note).toContain('corp.slb, FY27');
    expect(v.groups.map((g) => g.id)).toContain('dc');
  });

  it('Footprint heads are the four cells', () => {
    const v = studyDataView(input('loc'));
    const ids = ['hc.us', 'hc.gcc', 'lev.L01.on1', 'lev.L01.off1'];
    expect([...v.reconcile.model!.ids].sort()).toEqual([...ids].sort());
    expect(v.reconcile.itemised).toBeCloseTo(ids.reduce((s, id) => s + cell(id)!, 0), 6);
    expect(v.reconcile.remainder).toBeCloseTo(0, 6);
    expect(v.reconcile.note).toBe('Rates are benchmarks');
    expect(v.members).toBe(0);
  });

  it('a missing node leaves no model tie and says which', () => {
    const v = studyDataView(input('dev', {}, { cell: () => null }));
    expect(v.reconcile).toMatchObject({ model: null, remainder: null, note: 'This model has no lv.euc' });
    expect(studyDataView(input('loc', {}, { cell: () => null })).warnings.length).toBeGreaterThan(0);
  });
});

describe('studyDataView on tenant rows', () => {
  it('computes net book value, residual value and depreciation of a cohort', () => {
    // 10 laptops bought two years before the newest cohort, at 1,000 each.
    const members = [asset('a', { year: PLAN_YEAR - 2, count: 10 }), asset('b', { count: 1, nbv: 900 })];
    const v = studyDataView(input('dev', { asset: members }));
    const cls = classes.find((c) => c.id === 'laptop') as unknown as { book_life: number; residual: number[] };
    const t = v.totals;
    expect(t.cost).toBeCloseTo(0.011, 12);
    expect(t.book).toBeCloseTo((10_000 * (1 - 2 / cls.book_life) + 900) / 1e6, 12);
    expect(t.residual).toBeCloseTo((10_000 * cls.residual[2]! + 1000 * cls.residual[0]!) / 1e6, 12);
    expect(t.depreciation).toBeCloseTo(11_000 / cls.book_life / 1e6, 12);
    expect(t.age).toBeCloseTo(20 / 11, 12);
    expect(v.groups[0]!.lines[0]!.label).toBe('Unspecified model');
  });

  it('the remainder is the node less what is itemised, and goes negative when the data says more', () => {
    for (const count of [5, 5_000_000]) {
      const r = studyDataView(input('dev', { asset: [asset('a', { count })] })).reconcile;
      expect(r.remainder).toBe(cell('lv.euc')! - r.itemised);
      expect(r.remainder! < 0).toBe(count > 5);
    }
  });

  it('folds the 13th model into Other models', () => {
    const many = Array.from({ length: 15 }, (_, i) => asset(`m${i}`, { model: `M${String(i).padStart(2, '0')}`, count: 100 - i }));
    const v = studyDataView(input('dev', { asset: many }));
    expect(v.groups[0]!.lines).toHaveLength(13);
    expect(v.groups[0]!.moreLines).toBe(3);
    expect(v.groups[0]!.lines[12]).toMatchObject({ label: 'Other models', values: { units: 88 + 87 + 86 } });
    tallies(v);
  });

  it('the shared register ties end-user book value across the two cards until kit is leased', () => {
    const owned = [asset('a', { count: 10 })];
    expect(studyDataView(input('dev', { asset: owned })).reconcile.sharedTie).toMatchObject({ study: 'slb', same: true });
    expect(studyDataView(input('slb', { asset: owned })).reconcile.sharedTie).toMatchObject({ study: 'dev', same: true });
    const mixed = [...owned, asset('l', { ownership: 'lease', count: 5 })];
    expect(studyDataView(input('slb', { asset: mixed })).reconcile.sharedTie!.same).toBe(false);
    expect(studyDataView(input('slb', { asset: mixed })).totals.units).toBe(10);
  });

  it('licences without usage show the illustrative usage picture and say so', () => {
    const licence: InvMember[] = [{ key: 'P|x|e|user', label: 'x e', attrs: { publisher: 'P', product: 'x', edition: 'e', metric: 'user', owned: 10, unit_price: 100 } }];
    const v = studyDataView(input('lic', { licence }));
    // one seat in eight or so reads as unused, as the study itself assumes without a usage upload
    expect(v.totals).toMatchObject({ owned: 10, active: 9, unused: 1, price: 100 });
    expect(v.tiles.map((t) => t.id)).toEqual(['owned', 'unused', 'annual']);
    expect(v.reconcile.note).toBe('Usage is estimated until you upload it');
    const usage: InvMember[] = [{ key: 'P|x:e', label: 'x:e', attrs: { publisher: 'p', needs: [{ product: 'x', edition: 'e' }], active: 7, inactive: 1 } }];
    const used = studyDataView(input('lic', { licence, usage }));
    expect(used.totals).toMatchObject({ active: 7, unused: 3 });
    expect(used.kinds).toEqual([{ kind: 'licence', rows: 1, at: null, editable: true }, { kind: 'usage', rows: 1, at: null, editable: false }]);
  });

  it('tenant sites count once each', () => {
    const site: InvMember[] = [{ key: 'S1', label: 'S1', attrs: { label: 'S1', kind: 'office', region: 'eu', users: 10, circuits: [{ carrier: 'c', tech: 'dia', mbps: 100, monthly: 1000 }] } }];
    const v = studyDataView(input('tel', { site }));
    expect(v.totals).toMatchObject({ sites: 1, users: 10, circuits: 1, mbps: 100, bill: 0.012 });
    expect(v.reconcile.remainder).toBe(cell('lv.net')! - 0.012);
  });
});

const none = { count: 0, first: [] };
const cents = (x: Json): Json => (typeof x === 'number' ? Math.round(x * 100) / 100 : x);
/** What the file round trip does to a sample member: whole units, money to the cent, no sample weight. */
const filed = (m: InvMember): InvMember => ({
  ...m,
  attrs: Object.fromEntries(
    Object.entries(m.attrs)
      .filter(([k]) => k !== 'weight')
      .map(([k, v]) => [k, k === 'count' ? Math.round(v as number) : cents(v)]),
  ),
});

describe('studyDataDelta', () => {
  it('the integer-rounded sample reads as unchanged', () => {
    for (const study of ['dev', 'slb', 'lic'] as const) {
      const kind = study === 'lic' ? 'licence' : 'asset';
      const sample = effectiveMembers(input(study)).members[kind]!;
      const d = studyDataDelta(input(study), sample.map(filed), none);
      expect(d, study).toMatchObject({ from: 'sample', added: 0, changed: 0, removed: 0, unchanged: sample.length, lines: [] });
    }
  });

  it('reads the unedited network sheet, one row per site stood for, as unchanged', () => {
    const sites = effectiveMembers(input('tel')).members.site!;
    const copies = sites.flatMap((s) => {
      const n = Math.max(1, Math.round(s.attrs.weight as number));
      return Array.from({ length: n }, (_, i) => filed(n === 1 ? s : { ...s, key: `${s.key}-${String(i + 1).padStart(2, '0')}` }));
    });
    const d = studyDataDelta(input('tel'), copies, none);
    expect(d).toMatchObject({ added: 0, changed: 0, removed: 0, unchanged: copies.length });
    expect(d.reconcile.before.remainder).toBeCloseTo(0, 6);
    expect(d.reconcile.after.remainder).toBe(d.reconcile.after.model!.value - d.reconcile.after.itemised);
  });

  it('counts added, changed and removed members and lists the lines, largest first', () => {
    const before = [asset('a', { model: 'A', count: 10 }), asset('b', { model: 'B', count: 20 }), asset('c', { model: 'C', count: 30 })];
    const after = [before[0]!, asset('b', { model: 'B', count: 25 }), asset('d', { model: 'D', count: 100 })];
    const d = studyDataDelta(input('dev', { asset: before }), after, { count: 1, first: [{ row: 4, reason: 'x' }] });
    expect(d).toMatchObject({ from: 'tenant', added: 1, changed: 1, removed: 1, unchanged: 1, moreLines: 0, alsoChanges: ['slb'], rejected: { count: 1 } });
    expect(d.lines).toEqual([
      { group: 'Laptop', label: 'D', status: 'added', before: null, after: 100 },
      { group: 'Laptop', label: 'C', status: 'removed', before: 30, after: null },
      { group: 'Laptop', label: 'B', status: 'changed', before: 20, after: 25 },
    ]);
    expect(d.tiles.find((t) => t.id === 'units')).toMatchObject({ before: 60, after: 135 });
  });

  it('keeps 50 lines and counts the rest', () => {
    const after = Array.from({ length: 60 }, (_, i) => asset(`m${i}`, { model: `M${i}`, count: 1 }));
    const d = studyDataDelta(input('dev', { asset: [asset('z', {})] }), after, none);
    expect(d.lines).toHaveLength(50);
    expect(d.moreLines).toBe(11);
  });
});

describe('footprintDelta', () => {
  it('lists the editable channels that move and ties the new heads', () => {
    const us = cell('hc.us')!;
    const d = footprintDelta(input('loc'), { 'hc.us': us - 100, 'hc.gcc': cell('hc.gcc')! });
    expect(d).toMatchObject({ from: 'model', changed: 1, unchanged: 1, added: 0, removed: 0, alsoChanges: [] });
    expect(d.lines).toEqual([{ group: 'United States', label: 'Employee onshore', status: 'changed', before: us, after: us - 100 }]);
    const heads = d.tiles.find((t) => t.id === 'heads')!;
    expect(heads.after).toBeCloseTo(heads.before - 100, 6);
    expect(d.reconcile.after.remainder).toBeCloseTo(0, 6);
  });
});

describe('UAT-11 typing over a figure', () => {
  it('shares a total out in whole units and never loses one', () => {
    expect(apportion(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(apportion(7, [0, 0])).toEqual([4, 3]);
    expect(apportion(0, [5, 5])).toEqual([0, 0]);
  });
  it('refuses a figure that is derived, a missing row and a book value above cost', () => {
    const asset: InvMember[] = [{ key: 'laptop|2024|own', label: 'l', attrs: { class: 'laptop', year: 2024, count: 10, unit_cost: 1000, ownership: 'own' } }];
    const dev = input('dev', { asset });
    expect(() => editStudyData(dev, { group: 'laptop', column: 'annual', value: 1 })).toThrow(/cannot be edited/);
    expect(() => editStudyData(dev, { group: 'nothing', column: 'units', value: 1 })).toThrow(/No rows/);
    expect(() => editStudyData(dev, { group: 'laptop', column: 'book', value: 5 })).toThrow(/above what these cost/);
    expect(() => editStudyData(dev, { group: 'laptop', column: 'units', value: -1 })).toThrow(/0 or more/);
    const none = editStudyData(dev, { group: 'laptop', column: 'units', value: 0 });
    expect(none).toMatchObject({ target: 'inventory', kind: 'asset', members: [] });
    expect(() => editStudyData(input('loc'), { group: 'nowhere', column: 'heads', value: 1 })).toThrow(/levers/);
  });
  it('searches every line and pages them', () => {
    const all = studyDataLines(input('lic'));
    expect(all.total).toBeGreaterThan(400);
    expect(all.lines).toHaveLength(20);
    expect(studyDataLines(input('lic'), { page: 999 }).page).toBe(all.pages);
    const none = studyDataLines(input('lic'), { q: 'zzzz' });
    expect(none).toMatchObject({ matched: 0, pages: 1, lines: [] });
  });
});
