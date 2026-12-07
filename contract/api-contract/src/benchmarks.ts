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

/**
 * Benchmark categories in display order. They mirror the cost taxonomy (TCO design v0.1): compute and storage split
 * into data centre and cloud; labour split into fully loaded employees (FTE) and contingent hourly rate cards, with
 * the location (onshore, nearshore, offshore, GCC) a facet rather than a category.
 */
export const MarketBenchmarkCategory = z.enum([
  'compute_dc',
  'compute_cloud',
  'storage_dc',
  'storage_cloud',
  'dc_facilities',
  'network',
  'euc',
  'software',
  'ai',
  'labor_fte',
  'labor_contingent',
  'managed_services',
  'depreciation',
  'spend_ratio',
  'other',
]);
export type MarketBenchmarkCategory = z.infer<typeof MarketBenchmarkCategory>;

export const BenchmarkSource = z.object({ title: OneLine, url: z.url() });
export type BenchmarkSource = z.infer<typeof BenchmarkSource>;

/** Labour levels used by the FTE benchmark and the contingent rate card. */
export const BenchmarkLevel = z.enum(['junior', 'mid', 'senior', 'lead']);
export type BenchmarkLevel = z.infer<typeof BenchmarkLevel>;

/**
 * Optional facets that let a long table be filtered: ISO country (US, CA, MX, IN), a role family id
 * (e.g. `app_dev`), a level, the delivery model (`onsite`, `offshore`) and, for FTE rows, the pay component
 * (`base`, `bonus`, `employer_cost`, `loaded`).
 */
export const BenchmarkFacets = z.object({
  country: z.string().min(2).max(2).optional(),
  role: z.string().min(1).max(64).optional(),
  level: BenchmarkLevel.optional(),
  delivery: z.enum(['onsite', 'offshore']).optional(),
  component: z.enum(['base', 'bonus', 'employer_cost', 'loaded']).optional(),
});
export type BenchmarkFacets = z.infer<typeof BenchmarkFacets>;

/** `published`: read from the source as is. `derived`: computed from published inputs; `derivation` says how. */
export const BenchmarkMethod = z.enum(['published', 'derived']);
export type BenchmarkMethod = z.infer<typeof BenchmarkMethod>;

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
  facets: BenchmarkFacets,
  method: BenchmarkMethod,
  /** How a derived value was computed from its inputs (null for published values). */
  derivation: z.string().max(600).nullable(),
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
  country: z.string().min(2).max(2).optional(),
  role: z.string().min(1).max(64).optional(),
  level: BenchmarkLevel.optional(),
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
