-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0012 as the owner role.
--
-- TCO-01: the market benchmark snapshot follows the new cost taxonomy (TCO design v0.1).
--
--   category    compute and storage split into data centre and cloud; labour split into fully loaded employees
--               (labor_fte) and contingent hourly rate cards (labor_contingent). "offshore" is no longer a category:
--               the location is a facet. New: dc_facilities, euc, ai, managed_services, depreciation.
--   facets      jsonb object with optional country (ISO 3166 alpha-2), role (role family id), level (junior, mid,
--               senior, lead), delivery (onsite, offshore) and component (base, bonus, employer_cost, loaded), so a
--               table of ~1,200 rows can be filtered.
--   method      published (read from the source as is) or derived (computed from published inputs).
--   derivation  how a derived value was computed; null for published values.
--
-- Rows already loaded are moved to the new categories here; the seed loader then rewrites every row from
-- market.json. Ids do not change, so tenant overrides (bmk_override members) keep pointing at the same rows.

ALTER TABLE market_benchmark DROP CONSTRAINT market_benchmark_category_check;

ALTER TABLE market_benchmark
  ADD COLUMN facets jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN method text NOT NULL DEFAULT 'published',
  ADD COLUMN derivation text;

UPDATE market_benchmark SET category = CASE
    WHEN category = 'compute' THEN 'compute_cloud'
    WHEN category = 'storage' THEN 'storage_cloud'
    WHEN category = 'labor' AND id LIKE 'gsa-%' THEN 'labor_contingent'
    WHEN category = 'labor' THEN 'labor_fte'
    WHEN category = 'offshore' AND (id LIKE '%salary%' OR id LIKE '%gcc%') THEN 'labor_fte'
    WHEN category = 'offshore' THEN 'labor_contingent'
    ELSE category
  END
WHERE category IN ('compute', 'storage', 'labor', 'offshore');

ALTER TABLE market_benchmark
  -- contract MarketBenchmarkCategory
  ADD CONSTRAINT market_benchmark_category_check CHECK (category IN (
    'compute_dc', 'compute_cloud', 'storage_dc', 'storage_cloud', 'dc_facilities', 'network', 'euc', 'software', 'ai',
    'labor_fte', 'labor_contingent', 'managed_services', 'depreciation', 'spend_ratio', 'other')),
  ADD CONSTRAINT market_benchmark_facets_check CHECK (jsonb_typeof(facets) = 'object'),
  -- contract BenchmarkMethod
  ADD CONSTRAINT market_benchmark_method_check CHECK (method IN ('published', 'derived')),
  ADD CONSTRAINT market_benchmark_derivation_check CHECK (derivation IS NULL OR length(btrim(derivation)) BETWEEN 1 AND 600);
