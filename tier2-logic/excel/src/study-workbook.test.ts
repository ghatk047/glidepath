import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { COLUMN_CATALOG, LOCATIONS, MAX_MEMBERS, aggregate, fieldsOf, inventoryHash, mapColumns, rowsOf } from '@glidepath/domain';
import type { InvMember, InventoryKind } from '@glidepath/domain';
import { writeWorkbook } from './build';
import { parseFootprintChannels } from './study-parse';
import { buildStudyWorkbook, studyDataRows } from './study-workbook';
import { readTabular } from './summary';
import type { TabularContent, TabularSheet } from './summary';
import type { StudyViewLike } from './study-workbook';

const PLAN_YEAR = 2026;

/** Members as the importer makes them, from rows keyed by field id (a field the catalog lacks is dropped). */
function members(kind: InventoryKind, rows: readonly Record<string, string>[]): readonly InvMember[] {
  const fields = fieldsOf(kind).filter((f) => rows.some((r) => r[f.id] !== undefined));
  const headers = fields.map((f) => f.label);
  const table = rows.map((r) => fields.map((f) => r[f.id] ?? ''));
  const out = aggregate(kind, rowsOf(mapColumns(kind, headers), headers, table), { planYear: PLAN_YEAR });
  expect(out.rejected).toEqual([]);
  return out.members;
}

const ASSETS = members('asset', [
  { class: 'laptop', make: 'Dell', model: 'Latitude 5440', year: '2024', unit_cost: '1100.456', count: '300.4', ownership: 'own' },
  { class: 'laptop', make: 'Lenovo', model: 'ThinkPad T14', year: '2024', unit_cost: '1200', count: '120', ownership: 'own' },
  { class: 'mobile', year: '2025', unit_cost: '700', count: '0', ownership: 'lease', monthly: '30' },
  { class: 'desktop', year: '2023', unit_cost: '900', count: '40', nbv: '12000.5', tax_wdv: '8000', tickets: '1.5' },
]);

const SITES = members('site', [
  { id: 'S-001', label: 'Main campus', kind: 'hq', region: 'na', users: '1200', carrier: 'Carrier A', tech: 'dia', circuit_mbps: '500', circuit_monthly: '1500.25', term_end: '2027-05' },
  { id: 'S-001', label: 'Main campus', kind: 'hq', region: 'na', users: '1200', carrier: 'Carrier B', tech: 'broadband', circuit_mbps: '100', circuit_monthly: '200' },
  { id: 'S-002', label: 'North depot', kind: 'warehouse', region: 'eu', users: '85' },
]);

const LICENCES = members('licence', [
  { publisher: 'Publisher A', product: 'Suite', edition: 'S3', metric: 'user', owned: '5000', unit_price: '300', renewal: '2027-03' },
  { publisher: 'Publisher B', product: 'Voice', edition: 'std', metric: 'user', owned: '900', unit_price: '120' },
]);

const OFFERS = members('offer', [{ carrier: 'Carrier A', tech: 'dia', region: 'na', mbps: '100', monthly: '900', backup_only: 'yes' }]);
const USAGE = members('usage', [{ publisher: 'Publisher A', product: 'Suite', edition: 'S5', user: 'u1', last_active: '2026-11-20' }]);

const view = (study: string, over: Partial<StudyViewLike> = {}): StudyViewLike => ({
  study,
  source: 'sample',
  asOf: PLAN_YEAR,
  columns: [
    { id: 'units', label: 'Units', unit: 'count', total: true },
    { id: 'age', label: 'Avg age', unit: 'years', total: false },
    { id: 'annual', label: 'Annual cost $M', unit: 'usd_m', total: true },
  ],
  groups: [
    {
      id: 'g1',
      label: 'Laptop',
      values: { units: 30, age: 2, annual: 3 },
      lines: [
        { label: 'Dell Latitude 5440', values: { units: 20, age: 2, annual: 2 } },
        { label: 'Lenovo ThinkPad T14', sub: 'user', values: { units: 10, age: 2, annual: 1 } },
      ],
    },
    { id: 'g2', label: 'Server', values: { units: 5, age: 3, annual: null }, lines: [{ label: 'Unspecified model', values: { units: 5, age: 3, annual: null } }] },
  ],
  totals: { units: 35, age: 2.1, annual: 3 },
  tiles: [{ id: 'units', label: 'Units', value: 35, unit: 'count' }],
  reconcile: { measure: { id: 'annual', label: 'Annual cost', unit: 'usd_m' }, itemised: 3, model: { ids: ['lv.euc'], label: 'End-user', value: 4 }, remainder: 1, note: null },
  warnings: [],
  ...over,
});

const read = async (wb: ExcelJS.Workbook): Promise<TabularContent> => readTabular('study.xlsx', await writeWorkbook(wb), { maxRows: 100_000 });
const reload = async (wb: ExcelJS.Workbook): Promise<ExcelJS.Workbook> => {
  const out = new ExcelJS.Workbook();
  await out.xlsx.load((await writeWorkbook(wb)) as unknown as ArrayBuffer);
  return out;
};

/** The sheet the inventory job takes for a preset kind (worker/jobs/inventory/run.ts `pickSheet`). */
function pickSheet(sheets: readonly TabularSheet[], kind: InventoryKind): TabularSheet {
  const required = fieldsOf(kind).filter((f) => f.required);
  let best: { sheet: TabularSheet; score: number } | null = null;
  for (const sheet of sheets) {
    if (sheet.rows.length === 0) continue;
    const score = (required.length - mapColumns(kind, sheet.headers).missing.length) / required.length;
    if (best === null || score > best.score) best = { sheet, score };
  }
  return best!.sheet;
}

/** Download, then what the import job does with the file. */
async function roundTrip(study: string, kind: InventoryKind, all: Partial<Record<InventoryKind, readonly InvMember[]>>) {
  // Column labels that read like the kind's required fields must not draw the importer away from Data.
  const columns = fieldsOf(kind).filter((f) => f.required).map((f) => ({ id: f.id, label: f.label, unit: 'count', total: false }));
  const content = await read(buildStudyWorkbook(view(study, { columns }), studyDataRows(study, all)));
  const sheet = pickSheet(content.sheets, kind);
  expect(sheet.name).toBe('Data');
  expect(sheet.headers).toEqual(COLUMN_CATALOG[kind].fields.map((f) => f.label));
  const mapped = mapColumns(kind, sheet.headers);
  expect(mapped.missing).toEqual([]);
  for (const m of mapped.mapping) expect(m.column).toBe(fieldsOf(kind).find((f) => f.id === m.field)!.label);
  expect(mapped.mapping).toHaveLength(fieldsOf(kind).length);
  const out = aggregate(kind, rowsOf(mapped, sheet.headers, sheet.rows), { planYear: PLAN_YEAR });
  expect(out.rejected).toEqual([]);
  return out.members;
}

const keys = (list: readonly InvMember[]): string[] => list.map((m) => m.key).sort();

describe('studyDataRows round trip', () => {
  it.each(['dev', 'slb'])('%s: the whole asset register comes back with the same keys', async (study) => {
    const back = await roundTrip(study, 'asset', { asset: ASSETS });
    expect(keys(back)).toEqual(keys(ASSETS));
    for (const m of back) {
      const was = ASSETS.find((a) => a.key === m.key)!.attrs;
      expect(Math.abs((m.attrs.count as number) - (was.count as number))).toBeLessThanOrEqual(0.5);
      expect(Number.isInteger(m.attrs.count)).toBe(true);
      expect(m.attrs.nbv).toBe(was.nbv);
    }
  });

  it('writes money to the cent', () => {
    const data = studyDataRows('dev', { asset: ASSETS });
    const at = data.headers.indexOf(fieldsOf('asset').find((f) => f.id === 'unit_cost')!.label);
    expect(data.rows.map((r) => r[at])).toContain(1100.46);
  });

  it('tel: one row per circuit and the same sites come back', async () => {
    expect(studyDataRows('tel', { site: SITES }).rows).toHaveLength(3);
    const back = await roundTrip('tel', 'site', { site: SITES, offer: OFFERS });
    expect(back).toEqual(SITES);
  });

  it('lic: the same licences come back', async () => {
    expect(await roundTrip('lic', 'licence', { licence: LICENCES, usage: USAGE })).toEqual(LICENCES);
  });

  it('records the hash of the members in meta', () => {
    expect(studyDataRows('lic', { licence: LICENCES }).meta).toEqual({ study: 'lic', membersHash: inventoryHash(LICENCES) });
  });

  it('writes a weighted sample site once per site it stands for, within the member cap', () => {
    const weighted = (weight: number) => SITES.map((m) => ({ ...m, attrs: { ...m.attrs, weight } }));
    const data = studyDataRows('tel', { site: weighted(2.4) });
    expect(data.rows.map((r) => r[0])).toEqual(['S-001-01', 'S-001-01', 'S-001-02', 'S-001-02', 'S-002-01', 'S-002-02']);
    expect(data.meta.siteWeight).toBeUndefined();
    const big = studyDataRows('tel', { site: weighted(MAX_MEMBERS) });
    expect(big.rows.map((r) => r[0])).toEqual(['S-001', 'S-001', 'S-002']);
    expect(big.meta.siteWeight).toBe(MAX_MEMBERS);
  });
});

describe('buildStudyWorkbook', () => {
  it('has the sheets, a hidden _meta and the read-only extras', async () => {
    const wb = await reload(buildStudyWorkbook(view('tel'), studyDataRows('tel', { site: SITES, offer: OFFERS })));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Data', 'Prices', 'README', '_meta']);
    expect(wb.getWorksheet('_meta')!.state).toBe('hidden');
    expect(wb.getWorksheet('Data')!.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    const lic = buildStudyWorkbook(view('lic'), studyDataRows('lic', { licence: LICENCES, usage: USAGE }));
    expect(lic.getWorksheet('Usage')!.getRow(3).getCell(2).value).toBe('Suite:S5');
  });

  it('sums the lines into groups, the groups into the total, and reconciles by formula', async () => {
    const ws = (await reload(buildStudyWorkbook(view('dev'), studyDataRows('dev', { asset: ASSETS })))).getWorksheet('Summary')!;
    const rowOf = (label: string): ExcelJS.Row => {
      let hit: ExcelJS.Row | undefined;
      ws.eachRow((r) => {
        if (String(r.getCell(1).value).startsWith(label)) hit = r;
      });
      return hit!;
    };
    const laptop = rowOf('Laptop');
    const server = rowOf('Server');
    const total = rowOf('Total');
    expect(laptop.getCell(3).value).toMatchObject({ formula: `SUM(C${laptop.number + 1}:C${laptop.number + 2})`, result: 30 });
    expect(total.getCell(3).value).toMatchObject({ formula: `SUM(C${laptop.number},C${server.number})`, result: 35 });
    expect(server.getCell(5).value).toBe('–');
    const itemised = rowOf('Itemised');
    const model = rowOf('Model value');
    expect(itemised.getCell(2).value).toMatchObject({ formula: `E${total.number}`, result: 3 });
    expect(model.getCell(3).value).toBe('lv.euc');
    expect(rowOf('Not itemised').getCell(2).value).toMatchObject({ formula: `B${model.number}-B${itemised.number}`, result: 1 });
  });

  it('leaves out the model rows and shows the note when the model holds no value', () => {
    const v = view('slb', { reconcile: { measure: { id: 'nbv', label: 'Book value', unit: 'usd_m' }, itemised: 7, model: null, remainder: null, note: 'Not in the model' } });
    const ws = buildStudyWorkbook(v, studyDataRows('slb', { asset: ASSETS })).getWorksheet('Summary')!;
    const firsts: unknown[] = [];
    ws.eachRow((r) => firsts.push(r.getCell(1).value));
    expect(firsts).toContain('Not in the model');
    expect(firsts).not.toContain('Not itemised');
  });

  it('says so in the README when sample sites are written unweighted', () => {
    const sites = SITES.map((m) => ({ ...m, attrs: { ...m.attrs, weight: MAX_MEMBERS } }));
    const ws = buildStudyWorkbook(view('tel'), studyDataRows('tel', { site: sites })).getWorksheet('README')!;
    expect(ws.getRow(ws.rowCount).getCell(1).value).toBe(`Sample sites stand for about ${MAX_MEMBERS}× more.`);
  });
});

const locView = (warnings: string[] = []): StudyViewLike => {
  const group = (channel: string, heads: number) => {
    const l = LOCATIONS.find((x) => x.channel === channel)!;
    return { id: l.id, label: l.label, values: { heads }, lines: [{ label: 'Development', values: { heads } }] };
  };
  return view('loc', {
    source: 'model',
    columns: [{ id: 'heads', label: 'Heads', unit: 'fte', total: true }],
    groups: [group('employee_onshore', 2999.9999999999995), group('captive', 800), group('contractor_onshore', 150), group('si_offshore', 400)],
    totals: { heads: 4350 },
    warnings,
  });
};

describe('Footprint', () => {
  const build = (warnings: string[] = []) => buildStudyWorkbook(locView(warnings), studyDataRows('loc', {}));

  it('has Channels in place of Data, with only the input heads editable', () => {
    const wb = build();
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Channels', 'By family', 'README', '_meta']);
    const ws = wb.getWorksheet('Channels')!;
    const unlocked: unknown[] = [];
    ws.eachRow((r) => {
      if (r.getCell(4).protection?.locked === false) unlocked.push(r.getCell(3).value);
    });
    expect(unlocked.sort()).toEqual(['hc.gcc', 'hc.us']);
  });

  it('parses the downloaded file', async () => {
    expect(parseFootprintChannels(await read(build()))).toEqual({ values: { 'hc.us': 3000, 'hc.gcc': 800 }, errors: [] });
  });

  it('does not take heads for a cell the model lacks', async () => {
    const out = parseFootprintChannels(await read(build(['hc.gcc is not in the model: captive counts as 0 heads'])));
    expect(out).toEqual({ values: { 'hc.us': 3000 }, errors: [] });
  });

  it('never offers a zero for a channel the view has no group for', async () => {
    const full = locView();
    const out = parseFootprintChannels(await read(buildStudyWorkbook({ ...full, groups: full.groups.slice(1) }, studyDataRows('loc', {}))));
    expect(out).toEqual({ values: { 'hc.gcc': 800 }, errors: [] });
  });

  it('rejects text, blank, negative and repeated heads', () => {
    const parse = (...rows: string[][]) => parseFootprintChannels({ sheets: [{ name: 'c', headers: ['Model cell', 'Heads'], rows }], truncated: false });
    expect(parse(['hc.us', 'lots'], ['hc.gcc', '800'])).toEqual({ values: { 'hc.gcc': 800 }, errors: ['hc.us: Heads "lots" is not a number'] });
    expect(parse(['hc.us', '']).errors).toEqual(['hc.us: Heads is blank']);
    expect(parse(['hc.us', '-1']).errors).toEqual(['hc.us: Heads -1 is below 0']);
    expect(parse(['hc.us', '1'], ['hc.us', '2'])).toEqual({ values: {}, errors: ['hc.us appears more than once'] });
    expect(parse(['lev.L01.on1', '5']).errors).toEqual(['No editable row for hc.us or hc.gcc']);
  });

  it('refuses a file without the Channels columns', () => {
    expect(parseFootprintChannels({ sheets: [{ name: 'x', headers: ['a'], rows: [] }], truncated: false }).errors).toHaveLength(1);
  });
});
