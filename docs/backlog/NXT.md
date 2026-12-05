# NXT · Product wave: build rules, local review stack, contract and integration

Product-owner request (Fri 4 Dec 2026, demo day): six features that turn Glidepath from a one-airline demo into a multi-tenant product. Epics: **ONB** landing page and tenant onboarding wizard with LLM-generated data, **POP** pop-out / full screen on every card, **SCN** custom scenario builder with saved scenarios, **TEN** strict tenant isolation with per-tenant import/export, **QNT** quant-style transparent solvers, **BMK** shared market benchmarks tab. This file holds the build rules every builder follows, the separate local stack, the one contract item and integration.

Milestone **M6** = this wave (post demo). Built on one branch `claude/project-thread-qbcnzo` (one push branch for this thread, instead of rule 11's `bl/<id>` branches); each commit ends with its item id. Orchestrator: Opus; builders run **one at a time** (the Mac mini has 16 GB and crashed with three parallel builders).

## Build rules

- **The live demo is untouchable.** https://glidepath.wafflebot.us is compose project `glidepath` started from this checkout. Keep `docker-compose.yml`, `.env`, `ops/docker/**`, the Caddy config and `tier3-data/postgres/init/**` byte-identical. Never run `docker compose` here without `-p glidepath-next`; never rebuild `glidepath/*:dev`; never start the `tunnel` profile in the new stack; ports 80, 443, 8025 are taken.
- **Shared checkout, one builder at a time.** Do not commit, stash, reset, switch branches or create worktrees: the orchestrator commits. Edit only the files your brief lists plus new files in the folders it names.
- **Never change** `docs/spec/**`, existing files in `tier3-data/seed/aa/`, golden results or any existing test expectation. Add data, don't change it. Never skip or weaken a test. Run `pnpm parity:golden` if you touch anything the engine or seed reads.
- **Tiers.** Business logic only in tier 2; tier 1 imports only `@glidepath/api-contract` and `@glidepath/ui`, renders tier-2 values, no arithmetic on business numbers. Only `data-access` touches the database. `engine`, `solvers`, `domain`, `excel` stay pure.
- **New tables** go in `tier3-data/migrations/manual/` (0001–0003 are generated from the read-only spec). Every tenant table: `ENABLE` + `FORCE ROW LEVEL SECURITY` and the `tenant_isolation` policy of 0002. Global tables: SELECT-only grant to `glidepath_app`.
- **No business numbers in code.** Defaults in seed JSON or the registry; every number editable in the app.
- **Every write** goes through `applyChangeset()`; tenant creation and invites are auth-level writes done in `data-access` like manual migration 0006 does provisioning.
- **LLM:** OpenRouter only, key `OPENROUTER_API_KEY` supplied at runtime. Nothing needs a key to build or test (recorded fixtures / fake transport). Never the Anthropic key.
- **Email:** pluggable provider; dev and tests use Mailpit or an in-memory outbox. No real send without the owner's say.
- **Tests:** affected packages only, `pnpm turbo run typecheck lint test --filter=<pkg> --concurrency=1 --env-mode=loose`, pg tests with `LC_ALL=en_US.UTF-8 PG_BIN=/opt/homebrew/opt/postgresql@16/bin`. E2E only against `glidepath-next`.
- **UI:** tokens only, glass panels from `@glidepath/ui`, dense desktop layout, minimal text, fits 1280×720 and 1920×1080 with no page scroll.
- **Contract decisions (NXT-02):** tenant lifecycle is `lifecycle` (brewing|ready|failed), not `status` (spec enum). Tenant bundle at `/api/t/:tenant/data/bundle`. Quant problems run through `/solver-runs`. `ChangesetOrigin` is the spec enum: LLM generation applies with origin `ai_reconfig`, bundle import with `api`.
- **Report:** files changed, tests run with pass counts, anything left undone.

## Assumptions (owner can overrule)

1. **Any industry, one model.** A non-airline client uses the same IT-cost model (pools, levers, VPs, vendors). Industry steers the LLM prompts and which benchmarks show; airline-only corporate drivers (fuel, ASMs) are filled with neutral values and flagged in review.
2. **Brewing takes as long as the model takes** (the owner expects ~30 min). The job runs in the worker, the tenant shows `brewing` with step progress, and the custodian is emailed when it is ready.
3. **Invited users** sign in with the existing magic link; an invite creates the membership on first sign-in.
4. **Benchmarks are gathered once** from official public sources (AWS public price list, US BLS OES wages, vendor list prices) with URL and date; Glassdoor is cited only where its public pages state a figure, never scraped.
5. **Quant solvers** add a CVaR efficient frontier and Sobol sensitivity to the existing solvers; the existing G5 numbers stay unchanged.

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| NXT-01 | Separate local review stack glidepath-next (own ports, volumes, no tunnel) | M6 | sonnet/high | S | OPS-01 |
| NXT-02 | Contract: onboarding, invites, tenant status, bundle, scenario builder, quant solvers, benchmarks | M6 | opus/high | M | CON-03 |
| NXT-03 | Integration, regression and review hand-off on glidepath-next | M6 | opus/high | M | ONB-07, POP-02, SCN-03, TEN-05, QNT-05, BMK-04, NXT-01 |

## NXT-01 · Separate local review stack glidepath-next (own ports, volumes, no tunnel)

```yaml
id: NXT-01
title: "Separate local review stack glidepath-next (own ports, volumes, no tunnel)"
epic: NXT
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: high
depends_on: [OPS-01]
tier: ops
package: "ops (new docker-compose.next.yml, .env.next.example, ops/next.sh)"
contract: "Compose project glidepath-next"
inputs:
  - "docs/architecture/11_docker_deployment.md"
  - "docker-compose.yml (read only)"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "`ops/next.sh up` starts db, migrate, logic, worker, web and mailpit as project glidepath-next with its own volumes; web on 127.0.0.1:8443/8081, mailpit on 127.0.0.1:8026"
  - "no tunnel service and no reference to the tunnel token in the new files (grep test)"
  - "docker-compose.yml, .env and ops/docker are byte-identical to before (git diff test)"
  - "ops/next.sh down removes only glidepath-next containers"
gates: [G14]
size: S
notes: "Images tagged glidepath/*:next so glidepath/*:dev is never rebuilt. Builds one image at a time (memory)."
```

## NXT-02 · Contract: onboarding, invites, tenant status, bundle, scenario builder, quant solvers, benchmarks

```yaml
id: NXT-02
title: "Contract: onboarding, invites, tenant status, bundle, scenario builder, quant solvers, benchmarks"
epic: NXT
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [CON-03]
tier: contract
package: "contract/api-contract"
contract: "routes.ts, core.ts (AppModule), new onboarding.ts, tenancy.ts, builder.ts, quant.ts, benchmarks.ts"
inputs:
  - "contract/api-contract/src/routes.ts"
  - "contract/api-contract/src/core.ts"
  - "contract/api-contract/src/solvers.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "zod schemas and route entries for every route the ONB, TEN, SCN, QNT and BMK items list, each with a fixture that parses (test)"
  - "AppModule gains 'builder', 'quant', 'benchmarks', 'data' ; every old module still parses (test)"
  - "TenantStatus enum brewing | ready | failed on the tenant summary (test)"
  - "tier 1 and tier 2 typecheck after the contract change (stubs where routes are not built yet)"
gates: [G1, G2, G13]
size: M
notes: "One contract item for the wave so later items never churn the contract."
```

## NXT-03 · Integration, regression and review hand-off on glidepath-next

```yaml
id: NXT-03
title: "Integration, regression and review hand-off on glidepath-next"
epic: NXT
milestone: M6
priority: must
status: todo
stream: D
model: opus
effort: high
depends_on: [ONB-07, POP-02, SCN-03, TEN-05, QNT-05, BMK-04, NXT-01]
tier: ops
package: "integration (no package of its own)"
contract: "whole wave"
inputs:
  - "docs/backlog/NXT.md#Build rules"
  - "docs/backlog/*.md (this wave)"
acceptance:
  - "all affected packages typecheck, lint and test green; pnpm parity:golden 760/760 and replay 245/245; pnpm test:leak green with three tenants"
  - "glidepath-next stack up and healthy; smoke: landing → onboarding → brewing → ready tenant (mocked LLM) → pop-out a card → save a scenario → run a frontier → open Benchmarks"
  - "live glidepath project untouched (container ids and image ids unchanged before/after)"
gates: [G1, G2, G3, G7, G9, G14]
size: M
notes: "Owner reviews before anything merges into the branch the live stack runs from."
```
