# Market benchmark snapshot (BMK-01)

`market.json` is a one-time snapshot of public market benchmarks (snapshot date 2026-12-04). It feeds the global
`market_benchmark` table (BMK-02). Each row maps 1:1 onto the contract's `MarketBenchmark`
(`contract/api-contract/src/benchmarks.ts`) minus `override` and `effective`, which tier 2 adds per tenant.
`note` is documentation only and is not part of the contract.

## Method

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
3. Run `pnpm turbo run test --filter=@glidepath/api-contract --concurrency=1 --env-mode=loose` (the
   `benchmarks-seed.spec.ts` schema test).
