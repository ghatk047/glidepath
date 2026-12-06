import { describe, expect, it } from 'vitest';
import { summarizeUploads } from './uploads';

const enc = (s: string) => new TextEncoder().encode(s);

describe('UAT-03 summarizeUploads', () => {
  it('summarises stored files, keeps ready summaries, lists unreadable or missing files with an error, drops junk', async () => {
    const store = new Map([
      ['onboarding/1-apps.csv', enc('App,Cost\nCRM,340\n')],
      ['onboarding/2-hw.xlsx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])],
    ]);
    const ready = { name: 'old.csv', kind: 'other', format: 'csv', bytes: 3, truncated: false, sheets: [] };
    const out = await summarizeUploads(
      [
        { name: 'apps.csv', kind: 'application_inventory', format: 'csv', bytes: 17, key: 'onboarding/1-apps.csv' },
        { name: 'hw.xlsx', kind: 'hardware', format: 'xlsx', bytes: 6, key: 'onboarding/2-hw.xlsx' },
        { name: 'gone.csv', kind: 'other', format: 'csv', bytes: 1, key: 'onboarding/3-gone.csv' },
        ready,
        { junk: true },
      ],
      async (key) => store.get(key) ?? null,
    );
    expect(out.map((u) => [u.name, u.kind, u.sheets.length, u.error ?? null])).toEqual([
      ['apps.csv', 'application_inventory', 1, null],
      ['hw.xlsx', 'hardware', 0, 'The workbook could not be read. Save it again as .xlsx and retry.'],
      ['gone.csv', 'other', 0, 'The uploaded file is no longer stored.'],
      ['old.csv', 'other', 0, null],
    ]);
    expect(out[0]!.sheets[0]).toMatchObject({ headers: ['App', 'Cost'], rows: 1, sample: [['CRM', '340']] });
    expect(await summarizeUploads(undefined, async () => null)).toEqual([]);
  });

  it('takes another summarizer (the TCO importer seam)', async () => {
    const out = await summarizeUploads(
      [{ name: 'a.csv', kind: 'other', format: 'csv', bytes: 1, key: 'k' }],
      async () => enc('x'),
      async ({ name, kind }) => ({ name, kind, format: 'csv', bytes: 1, sheets: [], truncated: false, error: 'custom' }),
    );
    expect(out[0]!.error).toBe('custom');
  });
});
