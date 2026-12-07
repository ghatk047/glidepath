import {
  BenchmarkOverrideRequest,
  BenchmarkParams,
  BenchmarksQuery,
  BenchmarksResponse,
  MarketBenchmark,
  MarketBenchmarkCategory,
  TenantParams,
  benchmarkRoutes,
} from '@glidepath/api-contract';
import { BenchmarkNotFoundError, listBenchmarks, setBenchmarkOverride } from '@glidepath/data-access';
import type { MarketBenchmarkRecord } from '@glidepath/data-access';
import type { UserId } from '@glidepath/domain';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { BundleError } from '../read/bundle';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { guarded } from '../write/errors';
import { pinnedModel } from '../write/support';

export interface BenchmarkRoutesDeps {
  /** The spec bundle of the pinned model version: what an override's changeset is checked against. */
  specBundle: SpecBundleSource;
}

const NO_BENCHMARK = 'No such market benchmark. Check the benchmark id.';

/** Categories in display order (the contract enum's), each with its rank. */
const CATEGORY_ORDER: readonly string[] = MarketBenchmarkCategory.options;
const rank = (category: string): number => {
  const i = CATEGORY_ORDER.indexOf(category);
  return i < 0 ? CATEGORY_ORDER.length : i;
};

function json(c: Context<AppEnv>, body: unknown): Response {
  return c.json(body as never, 200, { 'cache-control': 'private, no-cache', vary: 'Cookie' });
}

/** A data-access record in contract shape (the row's documentation `note` is not part of the contract). */
const toMarketBenchmark = (r: MarketBenchmarkRecord): unknown => ({
  id: r.id,
  category: r.category,
  name: r.name,
  value: r.value,
  unit: r.unit,
  region: r.region,
  source: r.source,
  asOf: r.asOf,
  confidence: r.confidence,
  facets: r.facets,
  method: r.method,
  derivation: r.derivation,
  override: r.override,
  effective: r.effective,
});

/** Does `q` (case-insensitive) occur in the row's id, name, unit, region or source title? */
function matches(r: MarketBenchmarkRecord, q: string): boolean {
  const needle = q.toLowerCase();
  return [r.id, r.name, r.unit, r.region, r.source.title].some((s) => s.toLowerCase().includes(needle));
}

/**
 * `/api/t/:tenant/benchmarks` (BMK-03, contract `benchmarkRoutes`), behind the auth, tenant, role and brewing
 * middleware like every tenant route (so a viewer's POST is a 403):
 *
 * - `GET benchmarks?category&q&region&country&role&level`: the global market benchmark snapshot (market_benchmark) merged with this
 *   tenant's overrides (`bmk_override` members; RLS shows no other tenant's), each with the value in use
 *   (`effective`). `asOf` (newest row) and `categories` (the chips, in display order) describe the whole snapshot;
 *   the filters narrow `benchmarks` only.
 * - `POST benchmarks/:id/override`: `{ value }` sets the tenant's value, `{ value: null }` goes back to the published
 *   one: one structural change through applyChangeset (origin `ui`, audited), on the request's transaction. Setting
 *   the value it already has, or resetting without an override, writes nothing. Answers the benchmark as it is now.
 *   An id the snapshot does not hold is a 404.
 */
export function registerBenchmarkRoutes(app: Hono<AppEnv>, deps: BenchmarkRoutesDeps): void {
  app.get(benchmarkRoutes.benchmarksList.path, async (c) => {
    TenantParams.parse(c.req.param());
    const query = BenchmarksQuery.parse(c.req.query());
    const rows = [...(await listBenchmarks(c.get('tenant').tx))].sort(
      (a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
    const categories = CATEGORY_ORDER.filter((cat) => rows.some((r) => r.category === cat));
    const asOf = rows.reduce<string | null>((max, r) => (max === null || r.asOf > max ? r.asOf : max), null);
    const benchmarks = rows.filter(
      (r) =>
        (query.category === undefined || r.category === query.category) &&
        (query.region === undefined || r.region.toLowerCase() === query.region.toLowerCase()) &&
        (query.country === undefined || r.facets.country === query.country.toUpperCase()) &&
        (query.role === undefined || r.facets.role === query.role) &&
        (query.level === undefined || r.facets.level === query.level) &&
        (query.q === undefined || matches(r, query.q)),
    );
    return json(c, checked('benchmarks', BenchmarksResponse, { asOf, categories, benchmarks: benchmarks.map(toMarketBenchmark) }));
  });

  app.post(benchmarkRoutes.benchmarkOverride.path, (c) =>
    guarded(c, async () => {
      const { id } = BenchmarkParams.parse(c.req.param());
      const req = BenchmarkOverrideRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const pin = await pinnedModel(t.tx, t.tenantId);
      const bundle = await deps.specBundle(pin.semver);
      if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
      try {
        const out = await setBenchmarkOverride(t.tx, {
          id,
          value: req.value,
          actor: t.userId as string as UserId,
          bundle,
          ...(req.clientRequestId === undefined ? {} : { clientRequestId: req.clientRequestId }),
        });
        return json(c, checked('benchmark', MarketBenchmark, toMarketBenchmark(out.benchmark)));
      } catch (err) {
        if (err instanceof BenchmarkNotFoundError) throw ApiError.notFound(NO_BENCHMARK);
        throw err;
      }
    }),
  );
}
