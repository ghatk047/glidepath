import { describe, expect, it } from 'vitest';
import { SCREEN_RESULTS } from './palette';

describe('STU-01: the studies and the worst-case plan are in the ⌘K list', () => {
  it('lists one screen row per study and the worst-case plan, named for what they do', () => {
    const rows = SCREEN_RESULTS.filter((r) => r.id.startsWith('studies.') || r.id === 'quant.worst');
    expect(rows.map((r) => [r.id, r.label, r.module])).toEqual([
      ['studies.tel', 'Network design', 'studies'],
      ['studies.dev', 'Device refresh', 'studies'],
      ['studies.lic', 'Licence mix', 'studies'],
      ['studies.slb', 'Asset leaseback', 'studies'],
      ['studies.loc', 'Delivery footprint', 'studies'],
      ['quant.worst', 'Worst-case plan', 'quant'],
    ]);
    expect(rows.every((r) => r.kind === 'screen')).toBe(true);
  });
});
