-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0008 as the owner role; it depends on
-- none of 0008's objects.
--
-- BMK-02: market_benchmark, the global snapshot of public market benchmarks (cloud list prices, wage statistics,
-- vendor list prices, IT spend ratios) gathered once with source URL and date (tier3-data/seed/benchmarks/market.json,
-- BMK-01). One row per benchmark id; the columns map onto the contract's MarketBenchmark (contract/api-contract
-- src/benchmarks.ts) minus `override` and `effective`, which tier 2 adds per tenant. `note` is the snapshot's
-- documentation of the row (not in the contract).
--
-- Global table (like the model definitions of 0002_rls.sql): no tenant_id, no row-level security, SELECT only for
-- glidepath_app. Only the owner role writes it: the seed loader (data-access loadMarketBenchmarks, run by the
-- worker's migrate step) upserts market.json by id.
--
-- A tenant's own value for a benchmark is not stored here: it is a member of the tenant dimension `bmk_override`
-- (dimension_member, member_key = the benchmark id, attrs { value, by, at }), written through applyChangeset and
-- isolated by dimension_member's RLS.

CREATE TABLE market_benchmark (
  id text NOT NULL,
  category text NOT NULL,
  name text NOT NULL,
  value numeric NOT NULL,
  unit text NOT NULL,
  region text NOT NULL,
  source_title text NOT NULL,
  source_url text NOT NULL,
  as_of date NOT NULL,
  confidence text NOT NULL,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT market_benchmark_pkey PRIMARY KEY (id),
  -- stable, URL-safe ids (tenant overrides point at them)
  CONSTRAINT market_benchmark_id_check CHECK (id ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
  -- contract MarketBenchmarkCategory
  CONSTRAINT market_benchmark_category_check
    CHECK (category IN ('compute', 'storage', 'network', 'labor', 'offshore', 'software', 'spend_ratio', 'other')),
  CONSTRAINT market_benchmark_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 200 AND name !~ '[\r\n]'),
  CONSTRAINT market_benchmark_value_check CHECK (value <> 'NaN'::numeric),
  CONSTRAINT market_benchmark_unit_check CHECK (length(btrim(unit)) >= 1),
  CONSTRAINT market_benchmark_region_check CHECK (length(btrim(region)) >= 1),
  CONSTRAINT market_benchmark_source_title_check
    CHECK (source_title = btrim(source_title) AND length(source_title) BETWEEN 1 AND 300 AND source_title !~ '[\r\n]'),
  CONSTRAINT market_benchmark_source_url_check CHECK (source_url ~ '^https?://[^[:space:]]+$'),
  -- contract Confidence
  CONSTRAINT market_benchmark_confidence_check CHECK (confidence IN ('H', 'M', 'L'))
);
CREATE INDEX market_benchmark_category_idx ON market_benchmark (category);

GRANT SELECT ON TABLE market_benchmark TO glidepath_app;
