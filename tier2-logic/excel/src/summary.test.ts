import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SUMMARY_LIMITS, TabularFormatError, checkTabular, parseCsv, readTabular, summarizeTabular, tabularFormatOf } from './summary';

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

async function workbook(sheets: Record<string, unknown[][]>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    for (const r of rows) ws.addRow(r);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe('UAT-03 summarizeTabular', () => {
  it('xlsx: per sheet the header, the data row count, the widest row and a capped sample; empty rows are skipped', async () => {
    const rows = [['Application', 'Owner', 'Annual cost ($k)'], ...Array.from({ length: 8 }, (_, i) => [`App ${i}`, 'IT', 100 + i])];
    const bytes = await workbook({ Apps: rows, Devices: [['Type', 'Count'], [], ['Laptop', 1200]] });
    const s = await summarizeTabular('inventory.xlsx', bytes);
    expect(s).toMatchObject({ name: 'inventory.xlsx', format: 'xlsx', bytes: bytes.length, truncated: true });
    expect(s.sheets[0]).toEqual({
      name: 'Apps',
      rows: 8,
      columns: 3,
      headers: ['Application', 'Owner', 'Annual cost ($k)'],
      sample: Array.from({ length: DEFAULT_SUMMARY_LIMITS.sampleRows }, (_, i) => [`App ${i}`, 'IT', String(100 + i)]),
    });
    expect(s.sheets[1]).toEqual({ name: 'Devices', rows: 1, columns: 2, headers: ['Type', 'Count'], sample: [['Laptop', '1200']] });
  });

  it('csv: quotes, doubled quotes, CRLF, a BOM and a semicolon delimiter', async () => {
    const s = await summarizeTabular('hardware.csv', utf8('﻿Asset;Site;Note\r\n"Server, rack 1";DC1;"said ""old"""\r\nSwitch;DC2;\r\n'));
    expect(s).toMatchObject({ format: 'csv', truncated: false });
    expect(s.sheets).toEqual([{ name: 'hardware', rows: 2, columns: 3, headers: ['Asset', 'Site', 'Note'], sample: [['Server, rack 1', 'DC1', 'said "old"'], ['Switch', 'DC2', '']] }]);
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('caps columns, sheets and cell text, and says so', async () => {
    const wide = [Array.from({ length: 50 }, (_, i) => `c${i}`), ['x'.repeat(200)]];
    const s = await summarizeTabular('wide.xlsx', await workbook({ W: wide }), { ...DEFAULT_SUMMARY_LIMITS, maxColumns: 4, maxCellChars: 10 });
    expect(s.truncated).toBe(true);
    expect(s.sheets[0]!.columns).toBe(50);
    expect(s.sheets[0]!.headers).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(s.sheets[0]!.sample[0]![0]).toHaveLength(10);
  });

  it('refuses other types, empty files, a fake .xlsx, a binary .csv and non-UTF-8 text', async () => {
    expect(tabularFormatOf('a.XLSX')).toBe('xlsx');
    expect(tabularFormatOf('a.xls')).toBeNull();
    await expect(summarizeTabular('a.pdf', utf8('x'))).rejects.toBeInstanceOf(TabularFormatError);
    await expect(summarizeTabular('a.csv', new Uint8Array())).rejects.toThrow(/empty/);
    await expect(summarizeTabular('a.xlsx', utf8('not a zip'))).rejects.toThrow(/not a valid .xlsx/);
    await expect(summarizeTabular('a.xlsx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toThrow(/could not be read/);
    await expect(summarizeTabular('a.csv', new Uint8Array([0x61, 0, 0x62]))).rejects.toThrow(/not a text/);
    await expect(summarizeTabular('a.csv', new Uint8Array([0xff, 0xfe, 0x41]))).rejects.toThrow(/not UTF-8/);
    // the cheap check (request path) refuses the same without reading a workbook; a damaged zip passes it
    expect(checkTabular('a.csv', utf8('a,b'))).toBe('csv');
    expect(() => checkTabular('a.xlsx', utf8('not a zip'))).toThrow(/not a valid .xlsx/);
    expect(() => checkTabular('a.pdf', utf8('x'))).toThrow(/Only .xlsx and .csv/);
    expect(() => checkTabular('a.csv', new Uint8Array([0xff, 0xfe, 0x41]))).toThrow(/not UTF-8/);
    expect(checkTabular('a.xlsx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1]))).toBe('xlsx');
  });
});

describe('readTabular (INV-01)', () => {
  const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
  it('reads a csv header and every row as text, drops empty rows and pads short ones', async () => {
    const r = await readTabular('sites.csv', bytes('Site ID,Users\nA1,10\n\nB2\n'), { maxRows: 10 });
    expect(r.truncated).toBe(false);
    expect(r.sheets).toEqual([{ name: 'sites', headers: ['Site ID', 'Users'], rows: [['A1', '10'], ['B2', '']] }]);
  });
  it('keeps at most maxRows and says so', async () => {
    const r = await readTabular('a.csv', bytes('x\n1\n2\n3\n'), { maxRows: 2 });
    expect(r.sheets[0]?.rows).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });
  it('refuses a file that is not a table', async () => {
    await expect(readTabular('a.txt', bytes('x'), { maxRows: 2 })).rejects.toThrow(/\.xlsx and \.csv/);
  });
});
