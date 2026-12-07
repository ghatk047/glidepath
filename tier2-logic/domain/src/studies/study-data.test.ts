import { describe, expect, it } from 'vitest';
import { aggregate, fieldsOf, inventoryHash, mapColumns, rowsOf } from '../inventory';
import { ASSET_CLASSES, ASSET_MODELS, assetLinesOf, assetRowsOf } from './index';

const HEADERS = ['Asset class', 'Purchase year', 'Unit cost', 'Count', 'Ownership', 'Monthly fee'];
const ROWS = [
  ['laptop', '2023', '1100', '300', 'own', ''],
  ['laptop', '2023', '1200', '100', 'own', ''],
  ['mobile', '2024', '700', '150', 'lease', '25'],
  ['server_x86', '2021', '9000', '10', '', ''],
];
const read = (headers: string[], rows: string[][]) => aggregate('asset', rowsOf(mapColumns('asset', headers), headers, rows), { planYear: 2026 });

describe('asset make and model (UAT-07)', () => {
  it('the catalog has make and model, and "Model" no longer names ownership', () => {
    expect(fieldsOf('asset').slice(0, 3).map((f) => f.id)).toEqual(['class', 'make', 'model']);
    expect(fieldsOf('asset').find((f) => f.id === 'ownership')!.synonyms).not.toContain('model');
    expect(mapColumns('asset', ['Model', 'Make', 'Acquisition model']).mapping.map((m) => [m.column, m.field])).toEqual([['Make', 'make'], ['Model', 'model'], ['Acquisition model', 'ownership']]);
  });
  it('blank make and model keep keys and the inventory hash byte-identical', () => {
    // Captured from the aggregation before make and model existed.
    const before = 'sha256:8fa65c254b3ee6738b4f7eaa50da00710b9ecef6e5c87b1058e2593cc918aaf3';
    for (const a of [read(HEADERS, ROWS), read([...HEADERS, 'Make', 'Model'], ROWS.map((r) => [...r, '', ' ']))]) {
      expect(a.members.map((m) => m.key)).toEqual(['laptop|2023|own', 'mobile|2024|lease', 'server_x86|2021|own']);
      expect(inventoryHash(a.members)).toBe(before);
    }
  });
  it('make and model join the key and label; | is rejected', () => {
    const a = read([...HEADERS, 'Make', 'Model'], [
      [...ROWS[0]!, ' Dell ', 'Latitude 5440'],
      [...ROWS[1]!, '', ''],
      [...ROWS[2]!, 'Apple', ''],
      [...ROWS[3]!, 'A|B', ''],
    ]);
    expect(a.members.map((m) => [m.key, m.label])).toEqual([
      ['laptop|2023|own', 'Laptop 2023'],
      ['laptop|2023|own|Dell|Latitude 5440', 'Dell Latitude 5440 2023'],
      ['mobile|2024|lease|Apple|', 'Apple 2024'],
    ]);
    expect(a.rejected).toEqual([{ row: 5, reason: 'Make and model cannot contain |' }]);
    const lines = assetLinesOf(a.members);
    expect(lines.map((l) => [l.key, l.make, l.model])).toEqual([
      ['laptop|2023|own', undefined, undefined],
      ['laptop|2023|own|Dell|Latitude 5440', 'Dell', 'Latitude 5440'],
      ['mobile|2024|lease|Apple|', 'Apple', undefined],
    ]);
    expect(assetRowsOf(a.members).some((r) => 'make' in r || 'model' in r)).toBe(false);
  });
  it('models.json covers every class and each class adds up to 1', () => {
    expect(ASSET_CLASSES).toHaveLength(18);
    expect(Object.keys(ASSET_MODELS).sort()).toEqual(ASSET_CLASSES.map((c) => c.id).sort());
    for (const [id, models] of Object.entries(ASSET_MODELS)) {
      expect(Math.abs(models.reduce((n, m) => n + m.share, 0) - 1), id).toBeLessThan(1e-9);
      for (const m of models) expect(m.make.includes('|') || m.model.includes('|')).toBe(false);
    }
  });
});
