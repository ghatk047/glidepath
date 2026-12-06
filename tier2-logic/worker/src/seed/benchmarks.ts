/**
 * BMK-02: the global market benchmark snapshot, `tier3-data/seed/benchmarks/market.json` (BMK-01), loaded into
 * `market_benchmark` (manual migration 0009) by the owner role with data-access `loadMarketBenchmarks`: an upsert by
 * id that writes only rows whose content differs, so a rerun changes nothing. Runs with every tenant seed
 * (`migrate.js --seed aa`) and alone (`migrate.js --benchmarks`, `pnpm seed --benchmarks`). Not part of the model
 * definitions' content hash: the engine never reads benchmarks.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, loadMarketBenchmarks } from '@glidepath/data-access';
import type { MarketBenchmarkLoadReport, MarketBenchmarkSeedRow } from '@glidepath/data-access';

/** The snapshot file, relative to `<tier3Data>/seed`. Optional: without it nothing is loaded. */
export const MARKET_BENCHMARKS_FILE = join('benchmarks', 'market.json');

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * Checks the shape of a parsed market.json (`{ benchmarks: [...] }`, each row with id, category, name, a finite value,
 * unit, region, source { title, url }, asOf, confidence and an optional note) and returns its rows. The database's
 * CHECK constraints hold the finer rules (categories, confidence letters, URL scheme); the contract's
 * `benchmarks-seed.spec.ts` parses every row against MarketBenchmark.
 */
export function parseMarketBenchmarks(raw: unknown, where = MARKET_BENCHMARKS_FILE): MarketBenchmarkSeedRow[] {
  const fail = (msg: string): never => {
    throw new Error(`seed: ${where}: ${msg}`);
  };
  if (!isObject(raw) || !Array.isArray(raw.benchmarks)) return fail('must be an object with a "benchmarks" array');
  return raw.benchmarks.map((r: unknown, i: number): MarketBenchmarkSeedRow => {
    if (!isObject(r)) return fail(`benchmarks[${i}] must be an object`);
    const at = `benchmarks[${i}]${text(r.id) ? ` (${r.id})` : ''}`;
    for (const k of ['id', 'category', 'name', 'unit', 'region', 'asOf', 'confidence'] as const) {
      if (!text(r[k])) fail(`${at}.${k} must be a non-empty string`);
    }
    if (typeof r.value !== 'number' || !Number.isFinite(r.value)) fail(`${at}.value must be a finite number`);
    const source = r.source;
    if (!isObject(source) || !text(source.title) || !text(source.url)) fail(`${at}.source needs a title and a url`);
    if (r.note !== undefined && r.note !== null && typeof r.note !== 'string') fail(`${at}.note must be a string`);
    if (r.facets !== undefined && (!isObject(r.facets) || !Object.values(r.facets).every(text))) {
      fail(`${at}.facets must be an object of non-empty strings`);
    }
    if (r.method !== undefined && r.method !== 'published' && r.method !== 'derived') fail(`${at}.method must be published or derived`);
    if (r.derivation !== undefined && r.derivation !== null && !text(r.derivation)) fail(`${at}.derivation must be a non-empty string`);
    if (r.method === 'derived' && !text(r.derivation)) fail(`${at}: a derived value needs a derivation`);
    const s = source as { title: string; url: string };
    return {
      id: r.id as string,
      category: r.category as string,
      name: r.name as string,
      value: r.value as number,
      unit: r.unit as string,
      region: r.region as string,
      source: { title: s.title, url: s.url },
      asOf: r.asOf as string,
      confidence: r.confidence as string,
      note: typeof r.note === 'string' ? r.note : null,
      facets: isObject(r.facets) ? (r.facets as Record<string, string>) : {},
      method: typeof r.method === 'string' ? r.method : 'published',
      derivation: typeof r.derivation === 'string' ? r.derivation : null,
    };
  });
}

/** The snapshot of `<tier3Data>/seed`, or null when the folder has none. */
export function readMarketBenchmarks(tier3Data: string): MarketBenchmarkSeedRow[] | null {
  const path = join(tier3Data, 'seed', MARKET_BENCHMARKS_FILE);
  if (!existsSync(path)) return null;
  return parseMarketBenchmarks(JSON.parse(readFileSync(path, 'utf8')) as unknown);
}

/** Loads the snapshot with the owner role at `databaseUrl`; null when tier3-data holds none. */
export async function seedMarketBenchmarks(
  databaseUrl: string,
  tier3Data: string,
  log: (message: string) => void = () => undefined,
): Promise<MarketBenchmarkLoadReport | null> {
  const rows = readMarketBenchmarks(tier3Data);
  if (rows === null) {
    log(`migrate: market benchmarks: no ${MARKET_BENCHMARKS_FILE}, skipped`);
    return null;
  }
  const handle = createDb(databaseUrl, { poolMax: 1 });
  try {
    const report = await loadMarketBenchmarks(handle.db, rows);
    log(`migrate: market benchmarks: ${report.inserted} inserted, ${report.updated} updated, ${report.total} in the snapshot`);
    return report;
  } finally {
    await handle.close();
  }
}
