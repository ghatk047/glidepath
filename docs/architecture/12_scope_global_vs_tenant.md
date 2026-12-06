# 12 · Scope: global product rules vs tenant data

UAT batch 3, item 1 (5 Dec 2026). The rule: **product logic is global**. Formulas, the registry (variables, bounds,
labels), the lever framework and groups, screens and the onboarding catalog change once and the change reaches every
tenant. **Tenant data and industry nuances stay per tenant**: the tenant's lines, domains, VPs, vendors, values,
overrides, presets it saves and segments such as upstream/downstream for an energy client. The TCO design (docs/backlog
TCO.md) takes the same position.

## Audit (where each thing lives today and where the running server reads it)

| Thing | Stored today | Read at request time from | New generated tenants | Correct scope | Verdict |
|---|---|---|---|---|---|
| Model definitions (`dimension_def`, `variable_def`, `node_def`) | Global per `model_version`; tenants pin one (`tenant.model_version_id`, `scenario.model_version_id`) | DB through the tenant's pin | Pinned when created | Global per version, tenants follow the current version | **Fixed** (0014): new tenants pin the latest published version; explicit upgrade step |
| Formulas (`formula_graph.json`) | Spec files (`SPEC_DIR` / `docs/spec`), mirrored in `node_def` | Spec bundle on disk, one version per server (`specBundleFromDir`); `node_def` only for percent scale | Same bundle | Global | Global already. A tenant pinned to another semver than the bundle gets a 500, hence the upgrade step |
| Registry bounds and labels (`variables.json`) | `variable_def` per version + spec files | UI labels/bounds from `variable_def`; VR04 validation and AI clamping from the spec bundle | Not copied | Global per version | Global already (two readers of one source, see decision D3) |
| Registry values (tenant defaults) | `variable_value` per tenant | DB | Drafted by AI; lever inputs copied from AA then tuned | Tenant | Correct |
| Lever framework: members (label, category, order, alloc key) | `dimension_member` dim `lever`, per tenant | DB per tenant (`v_dimension_members`) | Copied from AA at create, frozen | Global with tenant overrides | **Decision D1** |
| Lever library text (hypothesis, mechanism, risks) | `lever_template.library`, global per version | Nothing reads it (the web reads a `hypothesis` attr no tier-2 path fills) | n/a | Global | **Decision D1** (gap noted) |
| Lever groups (broad categories) | `domain/src/views/lever-groups.json` (code data) | Code | Same | Global | Correct |
| Presets (scenarios `rates`, A-D) | `scenario` kind `preset` per tenant | DB | Copied from AA, locked, frozen | Global definition, tenant overlay | **Decision D2** |
| Sourcing parameters (`sourcing_param`, `vendor_bucket`, `consolidation_scope`) | `dimension_member` per tenant, with their own min/max/value | DB | Copied from AA at create, frozen | Global definition, tenant overrides | **Decision D2** |
| Market benchmarks | `market_benchmark` global (no RLS); tenant overrides as `bmk_override` members | DB | Shared | Global + tenant override | Correct |
| Pools, addressability tags | `canonical_pool`, `addr_tag` global (insert-only) | DB view | Shared | Global per version | Correct (insert-only: label edits do not update existing rows, D4) |
| `akey`, `year`, `iyear` dims | SQL literals in `v_dimension_members` (generated) | DB view | Shared | Global, year labels from the tenant years | D4 |
| Domains, VPs, lines, vendors, labor groups, segments | Per tenant | DB | AI-drafted | Tenant | Correct |
| Screens / module list | Contract enum `AppModule`, web code | Code | Same | Global | Correct. Airline-only panels gate on `tenant.client_type` in tier 1 and again in `generate.json` (D5) |
| Onboarding catalog (client types, industry keywords, checklist) | Contract constant, `tier3-data/seed/onboarding`, `@glidepath/ai` JSON | Code / global files | Same | Global | Correct |

## Fixed in this batch

- **Manual migration 0014** (`tier3-data/migrations/manual/0014_tenant_model_version.sql`):
  - `create_tenant` pins the **latest published** model version. It used to copy the pin of the earliest ready tenant
    (AA), so a new version never reached new tenants. Currency, years and fiscal calendar are still copied from it.
  - `upgrade_tenants_model_version(semver)`: owner-only (no grant to the app role) re-pin of every tenant and all its
    scenarios to a published version; refuses drafts and unknown versions; idempotent; reports what moved.
- **Migrate step** `UPGRADE_TENANTS=1` (worker `seed/upgrade.ts`, compose `migrate` env, default 0): after the
  definitions of a new `spec_version` load, every tenant follows it. Without it, a spec bump leaves AA and every
  generated tenant on the old pin, and the server (which serves one bundle) answers 500 for all of them.
- AA golden parity is unaffected: one published version today, the same pin as before.

## Needs the owner's decision (not changed)

- **D1 Lever framework source.** Lever labels, categories and order are copied into each tenant; the library text
  sits unused in `lever_template`. Proposal: the members view merges `lever_template` (global per version) under the
  tenant's lever rows, which keep only overrides; the generate pipeline stops copying lever members. Touches the
  members hash and Excel export, so it wants its own item and a parity run.
- **D2 Presets and sourcing parameters.** Copied from AA and frozen per tenant. Options: global preset definitions per
  model version with a tenant overlay, or a "re-apply product presets" job. Decide whether a tenant's presets may
  diverge at all.
- **D3 One registry reader.** UI bounds come from `variable_def`, validation from the spec bundle. Same content today
  (seed enforces frozen versions), but a single reader would remove the risk.
- **D4 Versioned system dims.** `akey`/`year`/`iyear` are view literals (FY labels fixed for every tenant whatever its
  base year); `canonical_pool`/`addr_tag` are unversioned and insert-only.
- **D5 Capabilities.** The airline-only rule lives in tier 1 (`client_type === 'airline'`) and in `generate.json`;
  a server-side capability list in the tenant payload would make it one rule.
- **New variables for existing tenants.** After an upgrade, a new registry input that a tenant has no value for is
  missing: the engine fails any node that reads it (S20). The same migrate run fills AA's missing defaults from its
  seed, but generated tenants get nothing. Decide whether a bump writes the registry default for every tenant
  (a changeset per tenant, origin `seed`) or drafts tenant values (an AI step). Until then, a `spec_version` that adds
  inputs should not be shipped with `UPGRADE_TENANTS=1` for generated tenants.
- **Stale results after an upgrade.** Stored `calc_run` rows of the old version are served as `stale` (the calc route
  compares the pin) and solver results are keyed by an input hash that includes the model digest, so nothing wrong is
  served as current; the next edit or warm recomputes.
- **Auto-follow.** `UPGRADE_TENANTS` is explicit on purpose (a silent re-pin would move AA on any bump). Switch it on
  in compose for the deploy that ships a new `spec_version`.
