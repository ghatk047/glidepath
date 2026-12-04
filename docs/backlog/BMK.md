# BMK · Market benchmarks tab (shared across tenants)

Feature 6. A one-time gathered snapshot of public market benchmarks (cloud compute and storage list prices, IT salary bands, typical IT spend ratios, outsourcing rate cards) stored once in a global table and shown to every tenant, each with source URL, as-of date and confidence. Tenants can override a value for their own analysis (stored as tenant data through applyChangeset); the global row stays.

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| BMK-01 | Gather the benchmark snapshot with sources | M6 | sonnet/high | S | NXT-02 |
| BMK-02 | Tier 3 + data-access: global market_benchmark table and loader | M6 | opus/high | S | BMK-01 |
| BMK-03 | server: benchmarks routes (global + tenant override) | M6 | sonnet/high | S | BMK-02 |
| BMK-04 | UI: Benchmarks tab | M6 | sonnet/high | S | BMK-03, POP-01 |

## BMK-01 · Gather the benchmark snapshot with sources

```yaml
id: BMK-01
title: "Gather the benchmark snapshot with sources"
epic: BMK
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: high
depends_on: [NXT-02]
tier: 3
package: "tier3-data/seed/benchmarks"
contract: "market.json"
inputs:
  - "docs/backlog/BMK.md"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "≥ 40 benchmarks across compute (AWS/Azure/GCP on-demand vCPU-hour, storage GB-month, egress), labor (BLS OES median wages for IT occupations; offshore rate cards from public reports), and spend ratios, each with value, unit, region, source URL, as-of date and confidence (schema test)"
  - "no invented numbers: each value traceable to its URL; uncertain ones marked low confidence"
gates: [G2]
size: S
notes: "Research with web search; no scraping behind logins."
```

## BMK-02 · Tier 3 + data-access: global market_benchmark table and loader

```yaml
id: BMK-02
title: "Tier 3 + data-access: global market_benchmark table and loader"
epic: BMK
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [BMK-01]
tier: 3
package: "tier3-data/migrations/manual, tier2-logic/data-access"
contract: "manual migration 0009_market_benchmark.sql, listBenchmarks"
inputs:
  - "tier3-data/migrations/manual"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "global table (no tenant_id) with SELECT-only grant to glidepath_app (catalog test)"
  - "seed loader upserts market.json idempotently (pg test)"
  - "tenant overrides are dimension members bmk_override applied via applyChangeset, isolated by RLS (pg test)"
gates: [G2, G7]
size: S
notes: ""
```

## BMK-03 · server: benchmarks routes (global + tenant override)

```yaml
id: BMK-03
title: "server: benchmarks routes (global + tenant override)"
epic: BMK
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: high
depends_on: [BMK-02]
tier: 2
package: "tier2-logic/server/src/routes/benchmarks"
contract: "GET /api/t/:tenant/benchmarks, POST /api/t/:tenant/benchmarks/:id/override"
inputs:
  - "tier2-logic/server/src/routes/read"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "list returns global rows merged with the tenant's overrides, flagged (pg test)"
  - "override writes through applyChangeset; another tenant never sees it (pg test)"
gates: [G2, G7]
size: S
notes: ""
```

## BMK-04 · UI: Benchmarks tab

```yaml
id: BMK-04
title: "UI: Benchmarks tab"
epic: BMK
milestone: M6
priority: must
status: todo
stream: C
model: sonnet
effort: high
depends_on: [BMK-03, POP-01]
tier: 1
package: "tier1-presentation/web/src/modules/benchmarks"
contract: "module 'benchmarks'"
inputs:
  - "tier1-presentation/web/src/modules/market (pattern)"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "category chips, searchable dense table with value, unit, region, as-of, source link, confidence dot; override inline edit with reset (component test)"
  - "fits 1280×720 and 1920×1080 (audit)"
gates: [G1, G2, G12]
size: S
notes: ""
```
