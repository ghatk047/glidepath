import { describe, expect, it } from 'vitest';
import { parseArgs } from './args';
import { parseMarketBenchmarks, readMarketBenchmarks } from './benchmarks';
import { findTier3Data } from './files';

/** BMK-02: the market benchmark snapshot as the migrate step reads it. */

const row = {
  id: 'b1', category: 'compute_cloud', name: 'B one', value: 0.5, unit: 'USD/hour', region: 'us-east-1',
  source: { title: 'Price list', url: 'https://example.test/p' }, asOf: '2026-12-01', confidence: 'H', note: 'doc',
};

describe('market benchmark snapshot', () => {
  it('reads tier3-data/seed/benchmarks/market.json: every row with a finite value, unique ids, the note kept', () => {
    const rows = readMarketBenchmarks(findTier3Data())!;
    expect(rows.length).toBeGreaterThanOrEqual(40);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const r of rows) expect(Number.isFinite(r.value), r.id).toBe(true);
    expect(rows.some((r) => typeof r.note === 'string')).toBe(true);
  });

  it('a tier3-data without the file loads nothing', () => {
    expect(readMarketBenchmarks('/nonexistent-tier3-data')).toBeNull();
  });

  it('parses a row and refuses a malformed one with its index and id', () => {
    expect(parseMarketBenchmarks({ benchmarks: [row] })).toEqual([{ ...row, facets: {}, method: 'published', derivation: null }]);
    const derived = { ...row, facets: { country: 'IN', role: 'app_dev', level: 'mid' }, method: 'derived', derivation: 'salary x 1.6' };
    expect(parseMarketBenchmarks({ benchmarks: [derived] })).toEqual([derived]);
    expect(() => parseMarketBenchmarks({ benchmarks: [{ ...row, method: 'derived' }] })).toThrow(/derived value needs a derivation/);
    expect(() => parseMarketBenchmarks({ benchmarks: [{ ...row, method: 'guessed' }] })).toThrow(/method must be published or derived/);
    expect(() => parseMarketBenchmarks({ benchmarks: [{ ...row, facets: { country: 1 } }] })).toThrow(/facets must be an object/);
    expect(parseMarketBenchmarks({ benchmarks: [{ ...row, note: undefined }] })[0]!.note).toBeNull();
    expect(() => parseMarketBenchmarks([])).toThrow(/"benchmarks" array/);
    expect(() => parseMarketBenchmarks({ benchmarks: [{ ...row, value: 'cheap' }] })).toThrow(/benchmarks\[0\] \(b1\)\.value must be a finite number/);
    expect(() => parseMarketBenchmarks({ benchmarks: [{ ...row, source: { title: 'x' } }] })).toThrow(/source needs a title and a url/);
    expect(() => parseMarketBenchmarks({ benchmarks: [{ ...row, name: ' ' }] })).toThrow(/name must be a non-empty string/);
  });

  it('migrate.js --benchmarks loads the snapshot without a tenant seed', () => {
    expect(parseArgs(['--benchmarks'])).toEqual({ seed: undefined, benchmarks: true });
    expect(parseArgs(['--seed', 'aa', '--benchmarks'])).toEqual({ seed: 'aa', benchmarks: true });
  });
});
