import { z } from 'zod';
import { BenchmarkId, ClientRequestId, IsoDate, OneLine, TenantSlug, Timestamp } from './ids';
import { Confidence } from './core';

/**
 * Market benchmarks (NXT-02 for the BMK epic): a global snapshot gathered once from public sources (cloud price
 * lists, wage statistics, vendor list prices), each with its source URL and date, plus per-tenant overrides.
 *
 * - `GET  /api/t/:tenant/benchmarks`                   `BenchmarksQuery` → `BenchmarksResponse`
 * - `POST /api/t/:tenant/benchmarks/:id/override`      `BenchmarkOverrideRequest` → `MarketBenchmark`
 *
 * Distinct from the sourcing module's `BenchmarkGap` (vendor rate vs benchmark percentiles).
 */

export const MarketBenchmarkCategory = z.enum([
  'compute',
  'storage',
  'network',
  'labor',
  'offshore',
  'software',
  'spend_ratio',
  'other',
]);
export type MarketBenchmarkCategory = z.infer<typeof MarketBenchmarkCategory>;

export const BenchmarkSource = z.object({ title: OneLine, url: z.url() });
export type BenchmarkSource = z.infer<typeof BenchmarkSource>;

/** The tenant's own value for a benchmark; `by` is who set it, as a display name. */
export const BenchmarkOverride = z.object({
  value: z.number(),
  by: OneLine,
  at: Timestamp,
});
export type BenchmarkOverride = z.infer<typeof BenchmarkOverride>;

export const MarketBenchmark = z.object({
  id: BenchmarkId,
  category: MarketBenchmarkCategory,
  name: OneLine,
  /** The published value, in `unit`. */
  value: z.number(),
  unit: z.string().min(1),
  region: z.string().min(1),
  source: BenchmarkSource,
  asOf: IsoDate,
  confidence: Confidence,
  /** This tenant's override, if any (other tenants never see it). */
  override: BenchmarkOverride.nullable(),
  /** The value in use: the override when set, else `value` (tier 2 picks; tier 1 shows). */
  effective: z.number(),
});
export type MarketBenchmark = z.infer<typeof MarketBenchmark>;

export const BenchmarksQuery = z.object({
  category: MarketBenchmarkCategory.optional(),
  q: z.string().trim().min(1).optional(),
  region: z.string().min(1).optional(),
});
export type BenchmarksQuery = z.infer<typeof BenchmarksQuery>;

export const BenchmarksResponse = z.object({
  /** Date of the newest row in the snapshot; null when the table is empty. */
  asOf: IsoDate.nullable(),
  /** Categories that have rows, in display order (the chips). */
  categories: z.array(MarketBenchmarkCategory),
  benchmarks: z.array(MarketBenchmark),
});
export type BenchmarksResponse = z.infer<typeof BenchmarksResponse>;

export const BenchmarkParams = z.object({ tenant: TenantSlug, id: BenchmarkId });

/** Set the tenant's value (`value` a number) or reset it to the published one (`value: null`). */
export const BenchmarkOverrideRequest = z.object({
  value: z.number().nullable(),
  clientRequestId: ClientRequestId.optional(),
});
export type BenchmarkOverrideRequest = z.infer<typeof BenchmarkOverrideRequest>;
