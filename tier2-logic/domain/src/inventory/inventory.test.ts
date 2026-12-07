import { describe, expect, it } from 'vitest';
import { dataRowEntries, isDataDimension } from '../validation';
import { COLUMN_CATALOG, aggregate, detectKind, importNote, inventoryHash, mapColumns, requiredOf, rowsOf, templateOf, toChangeset } from './index';
import type { InventoryKind } from './index';

const run = (kind: InventoryKind, headers: string[], rows: string[][], asOf?: string) => {
  const m = mapColumns(kind, headers);
  return aggregate(kind, rowsOf(m, headers, rows), { planYear: 2027, ...(asOf === undefined ? {} : { asOf }) });
};

describe('detectKind (INV-01)', () => {
  it('a site list is a site list with score 1', () => {
    const d = detectKind(['Site ID', 'Site name', 'Type', 'Region', 'Users']);
    expect(d.kind).toBe('site');
    expect(d.score).toBe(1);
  });
  it('recognises every kind from a usual export', () => {
    expect(detectKind(['Asset class', 'Purchase year', 'Unit cost', 'Qty']).kind).toBe('asset');
    expect(detectKind(['Vendor', 'Product', 'Edition', 'Metric', 'Entitled', 'Price per unit']).kind).toBe('licence');
    expect(detectKind(['Publisher', 'Product', 'Assigned edition', 'User ID', 'Last login']).kind).toBe('usage');
    expect(detectKind(['Carrier', 'Technology', 'Region', 'Bandwidth', 'Monthly price']).kind).toBe('offer');
  });
  it('a file that looks like nothing has no kind', () => {
    expect(detectKind(['foo', 'bar', 'baz']).kind).toBeNull();
  });
  it('mapColumns lists what is missing and lets the person choose', () => {
    const m = mapColumns('site', ['Site ID', 'Name', 'Kind', 'Zone', 'Staff']);
    expect(m.missing).toEqual(['region']);
    const o = mapColumns('site', ['Site ID', 'Name', 'Kind', 'Zone', 'Staff'], { region: 'Zone' });
    expect(o.missing).toEqual([]);
    expect(o.mapping.find((x) => x.field === 'region')).toEqual({ column: 'Zone', field: 'region', auto: false });
  });
  it('the template headers start with the kind\'s required fields', () => {
    for (const kind of Object.keys(COLUMN_CATALOG) as InventoryKind[]) {
      const req = requiredOf(kind).map((f) => f.label);
      expect(templateOf(kind).headers).toEqual(expect.arrayContaining(req));
      expect(templateOf(kind).rows).toHaveLength(2);
      expect(detectKind(templateOf(kind).headers).kind).toBe(kind);
    }
  });
});

describe('aggregate (INV-01)', () => {
  it('three laptop rows from 2023 become one cohort with a count-weighted unit cost', () => {
    const a = run('asset', ['Asset class', 'Purchase year', 'Unit cost'], [['Notebook', '2023', '1000'], ['laptop', '2023-04-01', '1000'], ['Laptop', '2023', '1300']]);
    expect(a.members).toHaveLength(1);
    expect(a.members[0]).toMatchObject({ key: 'laptop|2023|own', attrs: { count: 3, unit_cost: 1100, ownership: 'own' } });
    expect(a.rejected).toEqual([]);
  });
  it('derives net book value straight-line from the class life when the register has none', () => {
    const a = run('asset', ['Asset class', 'Year', 'Unit cost', 'Count'], [['laptop', '2025', '1000', '10']]);
    // laptop book life is 4 years; two years old at 2027: half is left
    expect(a.members[0]?.attrs.nbv).toBe(5000);
  });
  it('rejects an unknown class with the value in the reason, and a bad number with its row', () => {
    const a = run('asset', ['Asset class', 'Year', 'Unit cost'], [['teleporter', '2023', '1'], ['laptop', '2023', 'abc'], ['laptop', '2023', '5']]);
    expect(a.rejected).toEqual([
      { row: 2, reason: 'Asset class "teleporter" is not a known class' },
      { row: 3, reason: 'Unit cost "abc" is not a number' },
    ]);
    expect(a.kept).toBe(1);
  });
  it('usage: a user with two products is one segment, and no person survives', () => {
    const a = run('usage', ['Publisher', 'Product', 'Assigned edition', 'User', 'Last active'], [
      ['P', 'Suite', 'S3', 'u1', '2026-11-20'],
      ['P', 'Voice', 'std', 'u1', '2026-11-19'],
    ]);
    expect(a.members).toHaveLength(1);
    expect(a.members[0]?.key).toBe('P|Suite:S3+Voice:std');
    expect(a.members[0]?.attrs).toMatchObject({ active: 1, inactive: 0 });
    expect(JSON.stringify(a)).not.toContain('u1');
  });
  it('usage: needed edition decides the segment of an active user, a lapsed user keeps the assigned one', () => {
    const a = run('usage', ['Publisher', 'Product', 'Assigned edition', 'User', 'Last active', 'Needed edition'], [
      ['P', 'Suite', 'S5', 'u1', '2026-11-20', 'S3'],
      ['P', 'Suite', 'S5', 'u2', '2026-03-01', 'S3'],
    ]);
    const by = Object.fromEntries(a.members.map((m) => [m.key, m.attrs]));
    expect(by['P|Suite:S3']).toMatchObject({ active: 1, inactive: 0 });
    expect(by['P|Suite:S5']).toMatchObject({ active: 0, inactive: 1 });
    expect(a.totals).toEqual({ people: 2, active: 1, inactive: 1 });
  });
  it('sites: repeated rows add circuits; a bad type is rejected', () => {
    const a = run(
      'site',
      ['Site ID', 'Site name', 'Type', 'Region', 'Users', 'Carrier', 'Circuit type', 'Bandwidth', 'Monthly cost'],
      [
        ['A1', 'Main', 'HQ', 'na', '1,200', 'C1', 'dia', '500', '2000'],
        ['A1', 'Main', 'HQ', 'na', '1200', 'C2', 'lte', '50', '300'],
        ['B2', 'Shop', 'spaceport', 'na', '3', '', '', '', ''],
      ],
    );
    expect(a.members).toHaveLength(1);
    expect((a.members[0]?.attrs.circuits as unknown[]).length).toBe(2);
    expect(a.members[0]?.attrs.users).toBe(1200);
    expect(a.rejected[0]).toEqual({ row: 4, reason: 'Type "spaceport" is not a known site type' });
  });
  it('licences merge by key with a weighted price; offers keep the lowest quote', () => {
    const l = run('licence', ['Publisher', 'Product', 'Edition', 'Metric', 'Owned', 'Unit price per year'], [['P', 'Suite', 'S3', 'user', '100', '10'], ['P', 'Suite', 'S3', 'user', '300', '20']]);
    expect(l.members[0]?.attrs).toMatchObject({ owned: 400, unit_price: 17.5 });
    const o = run('offer', ['Carrier', 'Circuit type', 'Region', 'Mbps', 'Monthly price'], [['C', 'dia', 'eu', '100', '900'], ['C', 'dia', 'eu', '100', '800']]);
    expect(o.members).toHaveLength(1);
    expect(o.members[0]?.attrs.monthly).toBe(800);
  });
  it('flags a file over the member cap', () => {
    const rows = Array.from({ length: 5001 }, (_, i) => [`S${i}`, 'x', 'office', 'na', '1']);
    expect(run('site', ['Site ID', 'Site name', 'Type', 'Region', 'Users'], rows).overCap).toBe(true);
  });
});

describe('inventory dimensions (INV-01)', () => {
  it('are data-only dimensions, and the validators reject bad rows as VR04', () => {
    for (const d of ['inv_site', 'inv_asset', 'inv_licence', 'inv_usage', 'inv_offer']) expect(isDataDimension(d)).toBe(true);
    const noUsers = dataRowEntries('inv_site', 'A1', { label: 'Main', attrs: { label: 'Main', kind: 'hq', region: 'na' }, sort: 0, active: true });
    expect(noUsers.map((e) => e.rule)).toEqual(['VR04']);
    const neg = dataRowEntries('inv_asset', 'laptop|2023|own', { label: 'x', attrs: { class: 'laptop', year: 2023, count: -1, unit_cost: 1, ownership: 'own' }, sort: 0, active: true });
    expect(neg.map((e) => e.rule)).toEqual(['VR04']);
    const unkeyed = dataRowEntries('inv_asset', 'laptop|2023|own', { label: 'x', attrs: { class: 'laptop', year: 2023, count: 1, unit_cost: 1, ownership: 'own', make: 'Dell' }, sort: 0, active: true });
    expect(unkeyed[0]?.message).toContain('the key must be');
    const person = dataRowEntries('inv_usage', 'P|Suite:S3', { label: 'x', attrs: { publisher: 'P', needs: [{ product: 'Suite', edition: 'S3' }], active: 1, inactive: 0, user: 'u1' }, sort: 0, active: true });
    expect(person[0]?.message).toContain('no person-level');
  });
  it('every row an aggregation produces passes its validator', () => {
    const cases: [InventoryKind, string[], string[][]][] = [
      ['site', ['Site ID', 'Site name', 'Type', 'Region', 'Users'], [['A', 'a', 'hq', 'eu', '5']]],
      ['asset', ['Asset class', 'Year', 'Unit cost'], [['laptop', '2024', '9']]],
      ['asset', ['Asset class', 'Make', 'Model', 'Year', 'Unit cost'], [['laptop', 'Dell', 'Latitude 5440', '2024', '9']]],
      ['asset', ['Asset class', 'Model', 'Year', 'Unit cost'], [['laptop', 'Latitude 5440', '2024', '9']]],
      ['licence', ['Publisher', 'Product', 'Edition', 'Metric', 'Owned', 'Unit price per year'], [['P', 'S', 'E', 'user', '1', '2']]],
      ['usage', ['Publisher', 'Product', 'Assigned edition', 'User', 'Last active'], [['P', 'S', 'E', 'u', '2026-01-01']]],
      ['offer', ['Carrier', 'Circuit type', 'Region', 'Mbps', 'Monthly price'], [['C', 'dia', 'eu', '1', '2']]],
    ];
    for (const [kind, h, r] of cases) {
      const a = run(kind, h, r);
      expect(a.members.length).toBe(1);
      const dim = { site: 'inv_site', asset: 'inv_asset', licence: 'inv_licence', usage: 'inv_usage', offer: 'inv_offer' }[kind];
      for (const m of a.members) expect(dataRowEntries(dim, m.key, { label: m.label, attrs: m.attrs, sort: 0, active: true }), kind).toEqual([]);
    }
  });
});

describe('toChangeset and inventoryHash (INV-01)', () => {
  const m = (key: string, users: number) => ({ key, label: key, attrs: { label: key, kind: 'hq', region: 'na', users } });
  it('deletes what is gone, sets what changed, inserts what is new, skips what is the same', () => {
    const cur = new Map<string, import('../changeset').JsonObject>([
      ['A', { label: 'A', attrs: m('A', 1).attrs, sort: 0, active: true }],
      ['B', { label: 'B', attrs: m('B', 1).attrs, sort: 1, active: true }],
      ['C', { label: 'C', attrs: m('C', 1).attrs, sort: 2, active: true }],
    ]);
    const ch = toChangeset('inv_site', cur, [m('A', 1), m('B', 9), m('D', 1)], importNote('site', 'sites.xlsx'));
    expect(ch.map((c) => `${c.op}:${c.member_key}`)).toEqual(['delete:C', 'set:B', 'insert:D']);
    expect(ch[0]?.note).toBe('inventory:site sites.xlsx');
  });
  it('the hash ignores order and moves with content', () => {
    expect(inventoryHash([m('A', 1), m('B', 2)])).toBe(inventoryHash([m('B', 2), m('A', 1)]));
    expect(inventoryHash([m('A', 1)])).not.toBe(inventoryHash([m('A', 2)]));
  });
});
