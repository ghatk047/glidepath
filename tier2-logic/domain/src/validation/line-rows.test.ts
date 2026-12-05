import { describe, expect, it } from 'vitest';
import { LINE_CONFIDENCE_GRADES, lineRowEntries } from './line-rows';

const TAGS = [
  { id: 'locked', label: 'Locked' },
  { id: 'partly', label: 'Partly addressable' },
  { id: 'addressable', label: 'Addressable' },
];
const stored = { name: 'Line', addr_tag: 'partly', confidence: 'M' };

describe('lineRowEntries (UAT-02: inline addressability and confidence of a baseline line)', () => {
  it('accepts a known addressability tag and a known confidence grade', () => {
    for (const addr of TAGS.map((t) => t.id)) {
      expect(lineRowEntries('it_001', { ...stored, addr_tag: addr }, stored, TAGS)).toEqual([]);
    }
    for (const confidence of LINE_CONFIDENCE_GRADES) {
      expect(lineRowEntries('it_001', { ...stored, confidence }, stored, TAGS)).toEqual([]);
    }
  });

  it('refuses an unknown tag and an unknown grade as one VR04 error on the line', () => {
    const [e, ...rest] = lineRowEntries('it_001', { ...stored, addr_tag: 'maybe', confidence: 'X' }, stored, TAGS);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ rule: 'VR04', severity: 'error', cells: ['line[it_001]'] });
    expect(e!.message).toMatch(/addressability 'maybe'/);
    expect(e!.message).toMatch(/confidence 'X'/);
    expect(lineRowEntries('it_001', { ...stored, confidence: 'm' }, stored, TAGS)).toHaveLength(1);
  });

  it('checks only what the change moves (all columns on an insert), and the tag only when the tenant has tags', () => {
    const legacy = { ...stored, confidence: '?' };
    // a rename of a line whose stored confidence predates the check is not refused for it
    expect(lineRowEntries('it_001', { ...legacy, name: 'Renamed' }, legacy, TAGS)).toEqual([]);
    expect(lineRowEntries('it_001', legacy, null, TAGS)).toHaveLength(1);
    expect(lineRowEntries('it_001', { ...stored, addr_tag: 'maybe' }, stored, undefined)).toEqual([]);
    expect(lineRowEntries('it_001', { ...stored, addr_tag: 'maybe' }, stored, [])).toEqual([]);
  });
});
