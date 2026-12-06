import { withTestDatabase } from '@glidepath/testkit';
import type { TestDatabase } from '@glidepath/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * TCO-01, manual migration 0013_market_benchmark_taxonomy.sql: market_benchmark follows the new cost taxonomy and gains
 * facets (jsonb object), method (published | derived) and derivation. Queries run as the owner.
 */

let db: TestDatabase;

beforeAll(async () => {
  db = await withTestDatabase();
}, 180_000);

afterAll(async () => {
  await db?.close();
});

const ROW = {
  id: 'rate-in-app-dev-mid',
  category: 'labor_contingent',
  name: 'India contractor application developer, mid',
  value: '35',
  unit: 'USD/hour',
  region: 'IN',
  source_title: 'Rate guide',
  source_url: 'https://example.test/rates',
  as_of: '2026-11-09',
  confidence: 'L',
  facets: '{"country":"IN","role":"app_dev","level":"mid"}' as string,
  method: 'derived',
  derivation: 'loaded cost / 1880 h x markup' as string | null,
};
type Row = typeof ROW;
const COLS = Object.keys(ROW) as (keyof Row)[];

/** Inserts `row` as the owner in a transaction that is rolled back; the Postgres error code, or null when accepted. */
async function insertCode(row: Row): Promise<string | null> {
  return db.withClient(async (c) => {
    await c.query('begin');
    try {
      const params = COLS.map((_, i) => '$' + String(i + 1)).join(', ');
      await c.query('insert into market_benchmark (' + COLS.join(', ') + ') values (' + params + ')', COLS.map((k) => row[k]));
      return null;
    } catch (e) {
      return (e as { code?: string }).code ?? 'error';
    } finally {
      await c.query('rollback');
    }
  });
}

const CATEGORIES = [
  'compute_dc', 'compute_cloud', 'storage_dc', 'storage_cloud', 'dc_facilities', 'network', 'euc', 'software', 'ai',
  'labor_fte', 'labor_contingent', 'managed_services', 'depreciation', 'spend_ratio', 'other',
];

describe('0013_market_benchmark_taxonomy (TCO-01)', () => {
  it('accepts every category of the new taxonomy and refuses the retired ones', async () => {
    for (const category of CATEGORIES) expect(await insertCode({ ...ROW, category }), category).toBeNull();
    for (const category of ['compute', 'storage', 'labor', 'offshore']) expect(await insertCode({ ...ROW, category }), category).toBe('23514');
  });

  it('defaults: facets {} and method published when left out', async () => {
    const r = await db.withClient(async (c) => {
      await c.query('begin');
      try {
        await c.query(
          "insert into market_benchmark (id, category, name, value, unit, region, source_title, source_url, as_of, confidence) " +
            "values ('x-default', 'other', 'x', 1, 'u', 'r', 't', 'https://example.test', '2026-01-01', 'L')",
        );
        const res = await c.query<{ facets: unknown; method: string; derivation: string | null }>(
          "select facets, method, derivation from market_benchmark where id = 'x-default'",
        );
        return res.rows[0];
      } finally {
        await c.query('rollback');
      }
    });
    expect(r).toEqual({ facets: {}, method: 'published', derivation: null });
  });

  it('checks: facets is an object, method published or derived, derivation one to 600 characters', async () => {
    expect(await insertCode(ROW)).toBeNull();
    const bad: Partial<Row>[] = [{ facets: '[]' }, { facets: '"IN"' }, { method: 'guessed' }, { derivation: ' ' }, { derivation: 'x'.repeat(601) }];
    for (const b of bad) expect(await insertCode({ ...ROW, ...b }), JSON.stringify(b).slice(0, 60)).toBe('23514');
  });
});
