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

  it('covers compute, storage, network, labor, offshore, software and spend_ratio', () => {
    const present = new Set(snapshot.benchmarks.map((b) => b.category));
    for (const c of ['compute', 'storage', 'network', 'labor', 'offshore', 'software', 'spend_ratio'] as const) {
      expect(present.has(c), c).toBe(true);
    }
    for (const c of present) expect(MarketBenchmarkCategory.safeParse(c).success).toBe(true);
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
