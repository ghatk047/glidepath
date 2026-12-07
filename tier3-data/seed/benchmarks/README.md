# Market benchmark snapshot (BMK-01, TCO-01)

`market.json` is the global snapshot of public market benchmarks (snapshot date 2026-12-05, 1,324 rows). It is
**generated**: edit the inputs in `sources/` and run `python3 build_market.py`, never edit `market.json` by hand. It feeds
the global `market_benchmark` table (BMK-02, manual migrations 0009 and 0013). Each row maps 1:1 onto the contract's
`MarketBenchmark` (`contract/api-contract/src/benchmarks.ts`) minus `override` and `effective`, which tier 2 adds per
tenant. `note` is documentation only and is not part of the contract.

The library is product-level: one snapshot for every tenant. A tenant's own number for a row is an override (tenant data,
RLS), never a change to the snapshot.

## Categories (cost taxonomy, TCO design v0.1)

`compute_dc`, `compute_cloud`, `storage_dc`, `storage_cloud`, `dc_facilities`, `network`, `euc`, `software`, `ai`,
`labor_fte`, `labor_contingent`, `managed_services`, `depreciation`, `spend_ratio`, `other`. Offshore is not a category:
the location is the `country` facet (US, CA, MX, IN) and the `delivery` facet (onsite, offshore). Rows carry `facets`
(country, role, level, delivery, component), `method` (published or derived) and, for derived rows, `derivation`.

## Labour benchmarks (built by build_market.py)

| Block | Rows | How |
|---|---|---|
| FTE base salary | 25 role families x 4 levels x 4 countries = 400 | US: BLS OEWS May 2025 percentiles (junior p25, mid median, senior p75, lead p90). Canada: Job Bank 2026 national wages (Q1, median, Q3, high) x 1,950 h / H.10 FX. India: Randstad India Salary Trends 2024-25 (Hyderabad unless noted), INR lakh / H.10 FX. Mexico: DevsData (Glassdoor-based) monthly USD x 12; roles without a Mexican figure use the US role-to-developer ratio. |
| FTE fully loaded | 400 | base x (1 + bonus %) x (1 + employer cost %). US bonus and employer cost from BLS ECEC June 2026 (management, professional); Canada statutory 5.8% plus US non-health insurance and retirement; Mexico 35% (30-40% burden incl. aguinaldo); India 15% above CTC (13-22% range). |
| Pay components | 7 | Bonus %, employer cost % per country; productive hours (1,880). |
| Contingent rate card | 400 | loaded cost / 1,880 h x a vendor markup per country and level, calibrated so the application developer equals the midpoint of the published junior, mid and senior ranges (Trio, Nov 2026); Canada uses the US markups. |

Official statistics were pulled through the BLS Public Data API and the Job Bank open-data CSV
(`sources/official-2026-12-05.json`); the other anchors and their pages are in `sources/anchors.json` and
`sources/extra.json`. Derived rows are confidence M at best, L where a proxy is used.

## Method (BMK-01 base rows, `sources/market-base-2026-12-04.json`)

Every value was read from the cited public page or public API; nothing is invented. Derived values (per-vCPU-hour rates,
midpoints of stated ranges, medians computed from an API) say so in the name or `note`.

| Area | Source read |
|---|---|
| AWS EC2, EBS, S3, data transfer | AWS Price List bulk files (`pricing.us-east-1.amazonaws.com/offers/v1.0/aws/...`), us-east-1, Linux shared on-demand |
| AWS discounts, support plans | `aws.amazon.com/ec2/pricing/`, `aws.amazon.com/premiumsupport/pricing/` |
| Azure | Azure Retail Prices API (`prices.azure.com/api/retail/prices`), eastus, Linux, list prices |
| GCP | Compute from gcloud-compute.com (third-party, confidence M); Cloud Storage from `cloud.google.com/storage/pricing` (Iowa table) |
| US wages | BLS OEWS May 2025 national annual medians, cited as the BLS Public Data API series URL (`OEUN` + 13 zeros + SOC + `13`, plain GET returns the 2025 value) |
| US contractor bill rates | GSA CALC+ ceiling-rate API, median of labor-category rows containing the phrase |
| Offshore | Public vendor rate card, salary aggregator and GCC press reports; all confidence L or M |
| SaaS and licences | Vendor public pricing pages (list price, not negotiated) |
| IT spend ratios | SITA, Avasant, Deloitte, Definitive Healthcare; vendor blogs only where nothing better was public (confidence L) |

Confidence: **H** official price list or statistics agency; **M** reputable publisher, secondary report of a primary
source, or an aggregator of an official price; **L** vendor blog, salary aggregator, dated survey or midpoint of a range.

`asOf` is the date of the price list or page. Where a page showed no date it is the retrieval date (2026-12-04), and
where a report gave only a month or year it is approximated to the first of that period (said in `note`).

Left out because it could not be verified: Microsoft 365 E3/E5 prices (Microsoft's pages could not be read directly),
GCP network egress price, Gartner and McKinsey banking IT-spend ratios (paywalled or the page could not be read),
non-public vendors (for example ServiceNow), and managed-service or outsourcing rate cards (no public source found).
Spend ratios for banking, healthcare, manufacturing, retail and energy come only from vendor blogs (confidence L) or a
dated 2017 survey; treat them as indicative.

## Refresh

1. Re-run the reads above (the AWS and Azure files and APIs, the BLS API series, GSA CALC+) and update `value`, `asOf`
   and the source title/version.
2. Update `snapshotDate`; keep ids stable so tenant overrides keep pointing at the same row.
3. Run `python3 build_market.py`, then `pnpm turbo run test --filter=@glidepath/api-contract --concurrency=1 --env-mode=loose` (the
   `benchmarks-seed.spec.ts` schema test).
