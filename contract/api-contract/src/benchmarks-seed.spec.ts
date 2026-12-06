import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MarketBenchmark, MarketBenchmarkCategory } from './benchmarks';

/**
 * BMK-01: the market benchmark snapshot `tier3-data/seed/benchmarks/market.json` maps 1:1 onto the contract's
 * MarketBenchmark (minus the per-tenant `override` and the derived `effective`). `note` is the one extra key the
 * seed carries (documentation only).
 */

const seedPath = join(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../tier3-data/seed/benchmarks/market.json',
);

const SeedBenchmark = MarketBenchmark.omit({ override: true, effective: true })
  .extend({ note: z.string().trim().min(1).optional() })
  .strict();

const Snapshot = z.strictObject({
  snapshotDate: z.iso.date(),
  note: z.string().min(1),
  benchmarks: z.array(SeedBenchmark),
});

const raw = JSON.parse(readFileSync(seedPath, 'utf8')) as unknown;
const snapshot = Snapshot.parse(raw);

describe('tier3-data/seed/benchmarks/market.json (BMK-01)', () => {
  it('validates against MarketBenchmark (minus override and effective), no unknown keys', () => {
    expect(Snapshot.safeParse(raw).success).toBe(true);
  });

  it('holds at least 40 benchmarks with unique ids', () => {
    const ids = snapshot.benchmarks.map((b) => b.id);
    expect(ids.length).toBeGreaterThanOrEqual(40);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('covers the cost taxonomy: DC and cloud compute and storage, facilities, network, end-user, software, AI, FTE, rate card, spend ratios', () => {
    const present = new Set(snapshot.benchmarks.map((b) => b.category));
    for (const c of ['compute_cloud', 'storage_cloud', 'dc_facilities', 'network', 'euc', 'software', 'ai', 'labor_fte', 'labor_contingent', 'spend_ratio'] as const) {
      expect(present.has(c), c).toBe(true);
    }
    for (const c of present) expect(MarketBenchmarkCategory.safeParse(c).success).toBe(true);
  });

  it('contingent rate card: 25 role families x 4 levels x 4 countries (US, CA, MX, IN), hourly USD, each derived with its derivation', () => {
    const card = snapshot.benchmarks.filter((b) => b.id.startsWith('rate-'));
    expect(card).toHaveLength(400);
    const roles = new Set(card.map((b) => b.facets.role));
    expect(roles.size).toBe(25);
    for (const country of ['US', 'CA', 'MX', 'IN']) {
      for (const role of roles) {
        const levels = card.filter((b) => b.facets.country === country && b.facets.role === role).map((b) => b.facets.level).sort();
        expect(levels, `${country} ${role}`).toEqual(['junior', 'lead', 'mid', 'senior']);
      }
    }
    for (const b of card) {
      expect(b.category, b.id).toBe('labor_contingent');
      expect(b.unit, b.id).toBe('USD/hour');
      expect(b.method, b.id).toBe('derived');
    }
  });

  it('FTE benchmark: base and fully loaded annual cost per role and level in every country; loaded is above base', () => {
    const fte = snapshot.benchmarks.filter((b) => b.category === 'labor_fte' && b.facets.role !== undefined);
    for (const country of ['US', 'CA', 'MX', 'IN']) {
      const base = fte.filter((b) => b.facets.country === country && b.facets.component === 'base');
      const loaded = new Map(fte.filter((b) => b.facets.country === country && b.facets.component === 'loaded').map((b) => [`${b.facets.role}/${b.facets.level}`, b.value]));
      expect(base.length, country).toBe(100);
      for (const b of base) expect(loaded.get(`${b.facets.role}/${b.facets.level}`)!, b.id).toBeGreaterThan(b.value);
    }
  });

  it('every derived value says how it was derived; published values carry no derivation', () => {
    for (const b of snapshot.benchmarks) {
      if (b.method === 'derived') expect(b.derivation?.trim().length ?? 0, b.id).toBeGreaterThan(0);
      else expect(b.derivation, b.id).toBeNull();
    }
  });

  it('ids are lowercase kebab-case or dotted instance names', () => {
    for (const b of snapshot.benchmarks) expect(b.id, b.id).toMatch(/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/);
  });

  it('every value is finite and positive and every source is an https URL', () => {
    for (const b of snapshot.benchmarks) {
      expect(Number.isFinite(b.value), b.id).toBe(true);
      expect(b.value, b.id).toBeGreaterThan(0);
      expect(b.source.url, b.id).toMatch(/^https:\/\//);
    }
  });

  it('no as-of date is later than the snapshot date', () => {
    for (const b of snapshot.benchmarks) expect(b.asOf <= snapshot.snapshotDate, b.id).toBe(true);
  });

  it('a snapshot row is accepted by the full MarketBenchmark once override and effective are filled', () => {
    const first = snapshot.benchmarks[0]!;
    const full = { ...first, override: null, effective: first.value };
    expect(MarketBenchmark.safeParse(full).success).toBe(true);
  });
});
