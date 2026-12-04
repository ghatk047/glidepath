# TEN · Strict tenant isolation and per-tenant import/export

Feature 4. Row-level security already isolates every spec table (0002_rls.sql, `pnpm test:leak`). The delta: tenant lifecycle columns and invites for onboarding, RLS on every new table, an audit of the paths that can cross tenants (Access auto-join, solver cache, object store), and a portable per-tenant bundle (export one tenant's data as a signed JSON/zip, import it into a new or the same tenant through `applyChangeset`).

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| TEN-01 | Tier 3: tenant status, client type, industry; tenant_invite; create-tenant function | M6 | opus/xhigh | M | DATA-02 |
| TEN-02 | data-access: tenant create, status updates, invites repo | M6 | opus/xhigh | M | TEN-01, NXT-02 |
| TEN-03 | Tenant bundle: export and import (domain + data-access + routes) | M6 | opus/high | M | TEN-02 |
| TEN-04 | Isolation audit: leak test over new tables and routes, Access auto-join, caches | M6 | opus/xhigh | M | TEN-03, ONB-03 |
| TEN-05 | UI: Data panel with export and import | M6 | sonnet/high | S | TEN-03, NXT-02 |

## TEN-01 · Tier 3: tenant status, client type, industry; tenant_invite; create-tenant function

```yaml
id: TEN-01
title: "Tier 3: tenant status, client type, industry; tenant_invite; create-tenant function"
epic: TEN
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: xhigh
depends_on: [DATA-02]
tier: 3
package: "tier3-data/migrations/manual"
contract: "manual migration 0008_tenant_lifecycle.sql"
inputs:
  - "tier3-data/migrations/0002_rls.sql"
  - "tier3-data/migrations/manual/0006_access_provision_user.sql"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "tenant gains lifecycle (brewing|ready|failed, default ready; `status` is the spec enum setup|active|archived), lifecycle_detail jsonb, client_type, industry, created_by; existing rows read ready (pg test)"
  - "tenant_invite(tenant_id, email, role, token_hash, invited_by, expires_at, accepted_at) with ENABLE+FORCE RLS and tenant_isolation policy (catalog test)"
  - "SECURITY DEFINER create_tenant(slug, name, client_type, industry, custodian_user) inserts tenant + owner membership atomically, callable by glidepath_app, rejects duplicate slugs (pg test)"
  - "glidepath_app still cannot read another tenant's invites (leak pg test)"
gates: [G2, G7]
size: M
notes: "Function owned by the owner role with a fixed search_path."
```

## TEN-02 · data-access: tenant create, status updates, invites repo

```yaml
id: TEN-02
title: "data-access: tenant create, status updates, invites repo"
epic: TEN
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: xhigh
depends_on: [TEN-01, NXT-02]
tier: 2
package: "tier2-logic/data-access"
contract: "createTenant, setTenantStatus, invites repo"
inputs:
  - "tier2-logic/data-access/src/tenant.ts"
  - "tier2-logic/data-access/src/repos"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "createTenant calls create_tenant and returns the summary (pg test)"
  - "setTenantStatus records step progress for brewing (pg test)"
  - "createInvite stores only a token hash; acceptInvite is single-use and expiring and creates the membership (pg test)"
  - "every function runs inside withTenant/withUser (RLS applies) (pg test)"
gates: [G2, G7]
size: M
notes: ""
```

## TEN-03 · Tenant bundle: export and import (domain + data-access + routes)

```yaml
id: TEN-03
title: "Tenant bundle: export and import (domain + data-access + routes)"
epic: TEN
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [TEN-02]
tier: 2
package: "tier2-logic/domain (bundle), tier2-logic/server/src/routes/tenancy"
contract: "GET /api/t/:tenant/data/bundle, POST /api/t/:tenant/data/bundle (/bundle is the model-definitions route)"
inputs:
  - "tier2-logic/domain/src/changeset.ts"
  - "tier2-logic/domain/src/apply.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "export returns a versioned bundle (tenant record, members, values, scenarios, changesets) with a sha256 digest and no other tenant's rows (pg test with two tenants)"
  - "import validates schema + digest, maps ids to the target tenant and applies one changeset (origin import) through applyChangeset (pg test)"
  - "round trip export → import into an empty tenant reproduces identical engine results (test)"
  - "only owner role may export or import (guard test)"
gates: [G2, G7]
size: M
notes: "Bundle is JSON; the UI downloads it as a file."
```

## TEN-04 · Isolation audit: leak test over new tables and routes, Access auto-join, caches

```yaml
id: TEN-04
title: "Isolation audit: leak test over new tables and routes, Access auto-join, caches"
epic: TEN
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: xhigh
depends_on: [TEN-03, ONB-03]
tier: 2
package: "tier2-logic/server (tests), tools/leak"
contract: "pnpm test:leak"
inputs:
  - "tier2-logic/server/src/auth/access.ts"
  - "tier2-logic/server/src/jobs/cache.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "leak test runs with three tenants over every route including onboarding, invites, bundle, builder, quant and benchmarks (test)"
  - "catalog test: every table with tenant_id has RLS enabled and forced (test)"
  - "ACCESS_AUTO_TENANTS never joins a brewing tenant or a tenant created through onboarding (test)"
  - "solver result cache keys include tenant id (test)"
gates: [G7]
size: M
notes: ""
```

## TEN-05 · UI: Data panel with export and import

```yaml
id: TEN-05
title: "UI: Data panel with export and import"
epic: TEN
milestone: M6
priority: must
status: todo
stream: C
model: sonnet
effort: high
depends_on: [TEN-03, NXT-02]
tier: 1
package: "tier1-presentation/web/src/modules/data"
contract: "module 'data'"
inputs:
  - "tier1-presentation/web/src/modules/excel (pattern)"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "Data module shows tenant identity, isolation status and member list; Export downloads the bundle; Import uploads, shows a diff summary and applies on confirm (component test)"
  - "owner-only actions hidden for other roles (test)"
  - "fits 1280×720 and 1920×1080 (audit)"
gates: [G1, G2, G12]
size: S
notes: ""
```
