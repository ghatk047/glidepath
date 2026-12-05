import { describe, expect, it } from 'vitest';
import { tenantMonogram } from './monogram';

describe('tenantMonogram (rule 9: IATA-style codes, never a logo)', () => {
  it('keeps a 2–3 character slug as it is (the seed tenant keeps its code), BP is BP', () => {
    expect(tenantMonogram({ slug: 'xa', name: 'Example Air Lines' })).toBe('XA');
    expect(tenantMonogram({ slug: 'bp', name: 'BP' })).toBe('BP');
    expect(tenantMonogram({ slug: 'ee', name: 'Example Energy' })).toBe('EE');
  });

  it('takes the initials of the name when the slug is longer: United Airlines is UA, not UNI', () => {
    expect(tenantMonogram({ slug: 'united-airlines', name: 'United Airlines' })).toBe('UA');
    expect(tenantMonogram({ slug: 'bp-2', name: 'BP' })).toBe('BP');
    expect(tenantMonogram({ slug: 'example-warm-co', name: 'Example Warm Co' })).toBe('EWC');
    expect(tenantMonogram({ slug: 'four-word-name', name: 'Société Générale Bank Group' })).toBe('SGB');
  });

  it('one long word: its first two letters; nothing usable: the slug', () => {
    expect(tenantMonogram({ slug: 'lufthansa', name: 'Lufthansa' })).toBe('LU');
    expect(tenantMonogram({ slug: 'acme-co', name: '—' })).toBe('AC');
    for (const m of ['XA', 'UA', 'BP', 'LU', 'AC']) expect(m).toMatch(/^[A-Z0-9]{1,3}$/);
  });
});
