# @glidepath/data-access

Repositories over tier 3: Drizzle schema, queries, RLS session, object store client. The only tier-2 package that opens database connections.

## DATA-13: commit path speed

- **Members cache.** `loadMembers(tx)` (and `ChangesetTx.loadMembers`) answer a snapshot cached per (tenant, members version), process wide. The members version is one small query: the tenant's pinned model version plus, per table `loadMembers` reads (dimension_member, line_item, line_item_lever, source, canonical_pool, addr_tag, dimension_def of the pin), the row count and the sum of row `xmin`s, so any insert, update or delete changes it, and MVCC makes it exact per transaction (a transaction that wrote a member sees its own version). Only a version not seen before reads v_dimension_members and hashes the members. `ChangesetTx.writeMember` also drops the tenant's snapshots (`invalidateMembersCache`), so a structural changeset never reuses one. The snapshot is deeply frozen and shared: never change it. Its `members` object carries its hash for the domain's `membersHashOf`, so the ModelCache key of a commit without structural changes costs no hashing either. The cache is used only when the connection's RLS tenant (`app.tenant_id`) is the scope's tenant; otherwise the view is read uncached. `membersCacheStats()` / `clearMembersCache()` are for tests and diagnostics. `src/repos/members-cache.pg.test.ts` covers it.
- **getLatestCalcRun** orders by `scenario_version` desc, then `created_at` desc, then id: an undo re-stamps an older run with the new version and keeps its `created_at`.
- **ScenarioTx.updateScenario.** `changesetTx` and the stores implement the domain's `ScenarioTx`: `updateScenario(id, patch)` sets the label, locked and archived the patch names (nothing else, never the version) on a scenario of the tenant, and throws when the tenant has no such scenario. The server's PATCH uses it.
- **Bench** (`tier2-logic/server` `bench api.commit`, seeded AA database, warm model, 40 commits): p50 about 45 ms, p95 60-85 ms on a shared dev machine, from p50 125-145 ms and p95 180-300 ms before (members read about 25 ms and two members hashes about 25 ms per commit).

## DATA-10: G7 leak tests (`pnpm test:leak`)

`test/leak/` (also part of `pnpm test`), on a migrated pg-local database with two tenants (`seed.ts`: the DATA-05 minimal seed plus rows of A and B in every tenant table it leaves empty), as `glidepath_app`:

- `rls-catalog.spec.ts`: tenant tables are discovered (schema.json scope other than `global`, plus any table with a `tenant_id` column, so manual tables such as `stored_object` and later ones count). `catalog.ts` `rlsViolations()` requires ENABLE + FORCE RLS, a permissive `key = app.tenant_id` policy for every command the app role is granted, no permissive policy that widens it, no TRUNCATE/REFERENCES/TRIGGER or ownership for the app role, a restrictive same-tenant policy on every FK between tenant tables that does not carry the tenant, `security_invoker` on views over tenant tables, SELECT-only global tables, and `glidepath_app` without SUPERUSER/BYPASSRLS (nor membership of such a role). A self-test adds a careless table, policy, FK, view and BYPASSRLS in rolled-back transactions and expects each violation. Every tenant table is then probed: as tenant A no B row is visible, updatable or deletable, a row with B's id (or an FK to a B row) is refused by RLS, and without a tenant nothing is visible.
- `leak.repos.spec.ts`: every function or class data-access exports is a repository with a leak case, an error class, or listed in `NOT_REPOSITORIES` (checked not to call a scope guard); `ChangesetTx` methods and `PostgresObjectStore` methods are read from the objects. Each repository runs as tenant A (works, no B data), aimed at B's ids (nothing found / refused), and with tenant B's id in data-access's scope over a connection whose `app.tenant_id` is A (writes refused, nothing of B read). "B data" is every value found only in B's rows (catalog-wide), and B's stored rows are compared after every call.

## DATA-06: write repositories (the domain ChangesetStore port)

`src/write` implements `ChangesetStore` / `ChangesetTx` of `@glidepath/domain` (ADR-019) over Postgres, so `applyChangeset` writes through it. Every method runs on the transaction of a live `withTenant` (`tenantScope` check, `TenantScopeError` otherwise), `tenant_id` comes from that scope, and RLS applies.

- `createChangesetStore(tx)`: the store bound to the caller's `withTenant` transaction. `transaction(fn)` runs `fn` in a savepoint, so a throw undoes what `fn` wrote and the caller's transaction stays usable; commit is the caller's.
- `createTenantChangesetStore(db, tenantId, userId)`: for the server; each `transaction(fn)` is its own `withTenant` (commit on return, rollback on a throw).
- `changesetTx(tx)`: the port view alone.

| Port method | Postgres |
|---|---|
| `loadScenarioForUpdate` | `select ... from scenario ... for update` |
| `lockTenantDefaults` | `pg_advisory_xact_lock(hashtextextended('glidepath:tenant-defaults:<tenant>', 0))` (transaction scoped, pooler safe) |
| `loadScenarios`, `loadInputs`, `loadMembers`, `loadMemberRows`, `loadChangeset`, `findChangesetByClientRequest`, `changesSince` | `loadInputs` reads the stored rows (variable_value, scenario_value per level of the chain, node_override), the last level being the scenario itself even without rows; `loadMembers` is `members` of the read repository (active only); `changesSince` is status `applied` or `reverted`; `findChangesetByClientRequest` matches `changeset.summary ->> 'client_request_id'` |
| `createScenario`, `insertChangeset` (+ change rows), `setChangesetStatus`, `appendAudit` | inserts / update; the change note is in `change.messages`, `client_request_id` and `edits_count` in `changeset.summary` |
| `writeValue` | upsert (`on conflict`) or delete of variable_value (`note`, `changeset_id`, `updated_at`), scenario_value, node_override (`reason`); the scenario must be the tenant's |
| `writeMember` | line_item / dimension_member: update the named columns of an existing row, else insert; `row: null` deletes (a line's line_item_lever rows go with it); a column the table lacks is an error |
| `bumpVersion` | `update scenario set version = from + 1 where version = from`; `ScenarioVersionError` if it moved |
| `findCalcRun`, `upsertCalcRun` | `calc_run` keyed `(scenario_id, input_hash)`; `ms` is rounded (integer column) |

Choices the port leaves open: a new `variable_value` row gets confidence `M` (`DEFAULT_NEW_VALUE_CONFIDENCE`, option `newValueConfidence`), an existing row keeps its confidence and source; a value write without a note clears the row's note (as the in-memory store does); JSON `null` in a NOT NULL jsonb column is written as `'null'::jsonb`. `findChangesetByClientRequest` scans the author's changesets (no index on `created_by` or the summary key); add one in a manual migration if history grows large.

`src/jobs` holds the job repositories, all tenant-scoped like the read repositories: `create/get/list/update/delete` for `solver_run` (incl. progress, `cancel_requested`), `export_job`, `import_job` and `ai_reconfig_job`.

`write/changeset-store.pg.test.ts` runs each method on pg-local, the DOM-03 behaviours (replay, fork, conflict, clamp, undo, note, edits count) through the real `applyChangeset`, a cross-tenant WITH CHECK test per written table, and lock tests on two connections; `jobs/jobs.pg.test.ts` covers the job repositories.

## DATA-04: DB client, Drizzle schema, migration runner

- `createDb(DATABASE_URL, options?)` returns `{ db, pool, close() }` (Drizzle over a `pg` pool). It reads only the URL it is given: host, role, database and TLS (`sslmode`, libpq semantics: `require` = encrypted without certificate verification, `verify-ca`/`verify-full` = verified). Pooler safe (ADR-015): no startup options, no session-level SET, named prepared statements dropped unless `preparedStatements: true`, pool size via `poolMax` (default 10). `dbOptionsFromEnv()` reads the optional `DB_POOL_MAX` / `DB_PREPARED_STATEMENTS` for callers that want them. Tenant context belongs in `db.transaction` with `SET LOCAL` / `set_config(..., true)`.
- `migrate(DATABASE_URL_MIGRATE, { dir? })` applies `tier3-data/migrations/*.sql` (generated) then `tier3-data/migrations/manual/*.sql` (ADR-023), each in its own transaction with a row in `schema_migration` (id, sha256 checksum, applied_at). Idempotent; an applied file that changed is an error; concurrent runs are serialised with a transaction-scoped advisory lock. Runs as the non-superuser owner role.
- `src/schema.ts` is generated by `scripts/gen-drizzle.ts` from `docs/spec/schema.json` (same relational model as the DDL, via `tools/gen-schema`) plus the manual overlay (`tools/gen-schema/src/manual-overlay.ts`: columns and tables added by ADR-023 manual migrations, e.g. `scenario.archived`, `solver_run` progress columns, `auth_token`, `auth_session`, `passkey`, `stored_object`). A new manual migration that adds columns or tables needs an overlay entry; `migrate.pg.test.ts` compares `schema.ts` and the model with the fully migrated database. `pnpm --filter @glidepath/data-access gen:drizzle` rewrites it; `check:drizzle` regenerates and fails on diff (also a test).

Tests use `TEST_DATABASE_URL` or a throwaway `tools/pg-local` cluster (ADR-016); the TLS tests always start `pg-local --ssl`.

## DATA-07: ObjectStore port (ADR-025)

`ObjectStore` (`src/objects`): `put / get / stream / list / delete` plus `purgeExpired`, bound to one tenant, buckets `exports`, `export-snapshots`, `imports`, `ai` as a key prefix. `PostgresObjectStore(db, tenantId, userId)` stores in `stored_object` (manual migration `tier3-data/migrations/manual/0003_stored_object.sql`, FORCE RLS) via `withTenant`; `MemoryObjectStore` is the in-memory twin. Both run the shared suite in `objects/contract.ts`. Objects over 50 MB are rejected, sha256 is stored and verified on read, `exports` expire after 30 days, expired objects are invisible. Only bytes/streams leave the port, never a URL.

## DATA-05: tenant-scoped transactions and read repositories

- `withTenant(db, tenantId, userId, fn)` runs `fn` in one transaction whose first statement is `select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)` (= `SET LOCAL`, values bound; gone at COMMIT/ROLLBACK). The contract's `withTenant(tenantId, userId, fn)` is this bound to the app's `Db` (server `bindWithTenant`). Empty ids are refused. `withUser(db, userId, fn)` is the pre-tenant twin: `app.user_id` set, `app.tenant_id` cleared, so RLS shows only the user's own memberships and tenants (`own_memberships`, `own_tenants`).
- Read repositories (`src/repos`) take the transaction handed to `fn` and throw `TenantScopeError` before any SQL for anything else: the plain `Db`, a bare `db.transaction`, or a transaction kept after its `withTenant` returned. Savepoints opened from it (`tx.transaction(...)`) keep the scope.

| Repository | Reads | Returns |
|---|---|---|
| `loadModelDefs(tx)` | model_version, dimension_def, variable_def, node_def, lever_template of the pinned model version | `ModelDefs` (lists by key) |
| `loadMembers(tx)` | v_dimension_members, dims of the pinned model | `{ rows, members: TenantMembers, membersHash }` |
| `listScenarios(tx)`, `getScenario(tx, id)` | scenario | `ScenarioRecord` (domain `ScenarioRow` + archived) |
| `loadEditsCounts(tx, scenarioIds)` | scenario, changeset | `Map<scenarioId, editsCount>`: `summary.edits_count` of the applied changeset with `base_scenario_version = version - 1` (the domain's stored counter, DOM-03), 0 if none; one query for all ids |
| `loadResolvedInputs(tx, scenarioId \| null)` | v_inputs_resolved | `{ scenario_id, values, overrides }` (domain `ResolvedInputs` shape + provenance) |
| `listChangesetHistory(tx, scenarioId \| null, { limit, cursor })`, `getChangeset(tx, id)` | changeset, change, app_user | domain `Changeset` + `created_by_name`, newest first, keyset cursor |
| `getLatestCalcRun(tx, scenarioId)` | calc_run | domain `CalcRunRow` |
| `getTenant`, `listTenantMembers`, `getCurrentUser` | tenant, tenant_membership, app_user | tenant scope (`getCurrentUser`: either) |
| `listMyMemberships(tx)`, `findMyMembership(tx, slug)` | tenant_membership, tenant | `withUser` scope: the user's tenants and roles |

- Member order is the spec's (engine SUM order, parity): `sort`, then `member_key` in code-point order. `members` holds active members only, as `{ id, label, ...attrs }`; `rows` holds every member with `active`.
- Ids that are not uuids answer "not found" without querying (a failed cast would abort the caller's transaction). A malformed history cursor throws `InvalidCursorError`.
- Every query is parameterised: drizzle `sql` tag or query builder only. This package's `eslint.config.js` rejects, in runtime `src` (not tests, `src/testing` or the migration runner), `.execute()` of anything but a `sql` template, `sql.raw()` of anything but a string literal, and node-postgres `.query()`. `src/sql-safety.test.ts` checks the rule; `src/repos/repos.pg.test.ts` checks on the wire that ids, slugs and cursors travel only as bind parameters.
- Tests run as `glidepath_app` (`src/testing/app-db.ts`) on a two-tenant seed (`src/testing/minimal-seed.ts`, the scenario chain of `tier2-logic/domain/fixtures/scenario-chain-3.json`), including a repository-level cross-tenant leak check (G7).

## DATA-09: Neon readiness (`test/neon/neon-readiness.spec.ts`, `docs/ops/neon.md`)

On a `pg-local --ssl` cluster with plain roles (no SUPERUSER, CREATEROLE, BYPASSRLS): migrations and the AA seed as `glidepath_owner` over `sslmode=require` (twice; the rerun writes nothing); the repositories (reads, scenario write through the changeset store, job row, object store) as a real `glidepath_app` login; every statement the app sent is checked for session `SET`, session advisory locks, LISTEN/NOTIFY and `set_config(..., false)`, runtime source is scanned for the same, and `pg_prepared_statements` stays empty. A pgbouncer transaction-mode test (24 concurrent tenant and tenant-less transactions over one server connection) runs when a `pgbouncer` binary is on PATH and is skipped otherwise. The seed is run through the worker's `runMigrate` in a child process (not imported: worker depends on this package).

## TEN-02: tenant creation, lifecycle and invites (`src/tenancy.ts`, manual migration 0008)

Records mirror the contract field for field (`Tenant`, `TenantStatusResponse`, `Invite`, `InviteAcceptResult`); ids are plain strings, the server brands them. The custodian, inviter and accepting user always come from the scope.

- `createTenant(userTx, { slug, name, clientType?, industry? })` (withUser): `create_tenant` (SECURITY DEFINER) inserts the tenant (lifecycle `brewing`, spec status `setup`, currency, years, fiscal calendar and model version copied from the earliest-created `ready` tenant, no ticker) and the owner membership in one statement.
- `getTenantLifecycle(tx)` / `setTenantLifecycle(tx, update)` (withTenant): lifecycle and step progress in `tenant.lifecycle_detail` (`steps`, `error`, `jobId`, `startedAt`, `updatedAt`). A new brew resets the steps and the error; `ready` moves spec status `setup` to `active`. Returns null when RLS shows no tenant.
- `createInvite(tx, { email, role, expiresAt })` (withTenant): 32 random bytes as base64url, returned once; only the sha256 hex is stored (a CHECK refuses anything else). `listInvites(tx)` derives `pending | accepted | expired` from the database clock.
- `acceptInvite(userTx, token)` (withUser): `accept_invite` (SECURITY DEFINER) looks the hash up across tenants, then accepts it once (conditional UPDATE), before it expires, and only for the invited address (`app_user.email`, case-insensitive). It adds the membership with the invite's role, or keeps the role already held (`alreadyMember`).
- Refusals throw `TenancyError` with a `reason` (`slug_taken`, `invalid`, `unknown_user`, `no_template`, `invite_not_found`, `invite_wrong_user`, `invite_used`, `invite_expired`) and the Postgres error as `cause`.

Both definer functions run as the owner, which is NOBYPASSRLS on FORCE-RLS tables. Each sets `app.tenant_id` to the one tenant it writes and puts the caller's value back. Its single cross-tenant lookup goes through an owner-only SELECT policy (`*_definer_read`) that is on only while `glidepath.definer` names the function.
