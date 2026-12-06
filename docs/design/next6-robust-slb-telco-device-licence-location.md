# Next 6 · Worst-case plan, leaseback, network, devices, licences, footprint (RMO-11 · SLB-15 · TEL-16 · DEV-17 · LIC-20 · LOC-24)

Design for Sonnet builders. Opus wrote it after reading CLAUDE.md, `docs/architecture/README.md`, `docs/ux/` (IA, screens, tokens), `docs/design/next3-sss-cap-ask.md`, and the CNF-01, SQW-01, LIX-01, CRT-01, SSS-01, CAP-01, ASK-01, BMK-02 and UAT-03 commits. Every decision is made here. A builder who hits a real gap stops and asks. Do not invent a rule.

**Rules for all six (from CLAUDE.md and next3, restated where they bite):**
- Published model versions are frozen. No new registry variables, engine nodes or formula changes. Everything new is a tier-2 view, a pure solver, a data-only tenant dimension, or data files beside the domain code.
- Every feature is generic. Nothing names AA, an airline, a real carrier, a real publisher or a real device maker. Site kinds, asset classes, locations and role families are data. A tenant without data gets an **illustrative sample** scaled to its own model (labelled `Sample`), never another tenant's rows.
- Business numbers live in `*.json` files with a `$comment` saying they are illustrative, in tenant rows, or in `market_benchmark` (BMK-02, with the tenant's `bmk_override`). Code holds only method constants (tolerances, caps on list lengths, unit conversions).
- Every write goes through `applyChangeset()`. A study's result reaches the plan only through lever inputs (or `corp.slb`) written into the caller's draft.
- `engine`, `solvers`, `domain`, `excel` stay pure. Slow work runs as a solver run (quick path first, worker job with progress and trace when it overruns, as today).
- Commits end with the item id: `feat(solvers,domain): ... DEV-17`. Work on the current branch. Do not create branches.
- UI uses tokens and the existing glass parts. Copy is short nouns and verbs; numbers are always tier 2's. Sentences only in footnotes and hints.

---

## 0 · Where it lives (navigation, the owner's UX bar)

**The CIO question each feature answers, and where a CIO looks for it:**

| Feature | CIO / procurement question | Lives in | Why there |
|---|---|---|---|
| RMO-11 | "Which plan still lands if everything goes against us?" | **Quant lab**, the existing Bad-year panel, as a second mode `Worst case` | It is the same question as the bad-year plan with a different definition of "bad". One panel, one switch: no duplicate solver, no new screen. |
| TEL-16 | "What would our network cost if we designed it today?" | **Studies** (new) · tile `Network` | Asset- and inventory-based studies share data upload, a wizard and a hand-off. Grouping them is what keeps the rail short. |
| DEV-17 | "When should we refresh, and buy, lease or DaaS?" | Studies · `Devices` | same |
| LIC-20 | "Are we paying for licences nobody uses?" | Studies · `Licences` | same |
| SLB-15 | "How much cash can our IT assets raise, at what cost?" | Studies · `Leaseback` | same |
| LOC-24 | "Where should each kind of work be done over 5 years?" | Studies · `Footprint` | It is a multi-year study with a hand-off to the location levers, like the others. Sourcing stays about vendors and contracts. |

**Entry points: one new.**
1. **`Studies`**, one new rail item (contract `AppModule` gains `'studies'`). A tile launcher of the five studies, plus one `Add data` action. Nothing else.
2. No new entry point for RMO-11: a segmented switch in an existing panel.

**Keeping navigation uncluttered.**
- The rail keeps its packed mode. It gets three bands with the existing `RailItem.group` divider: **Decide** (Cockpit, Baseline, Build, Levers, VPs, Path) · **Analyse** (Sourcing, Plan, Studies, Quant, Market) · **Workspace** (Builder, Benchmarks, Excel, Data, Journal). The rail order becomes a presentation list `RAIL_ORDER` in `web/src/global/shell/modules.tsx`. `AppModule` stays append-only, as its contract test requires. In packed mode (`RAIL_SHORT_QUERY`) the divider margin drops to `rem(4)`. Test: at 1280×720 all 16 items and the tenant button are visible without scrolling the rail.
- ⌘K gets one `screen` row per study (`Network design`, `Device refresh`, `Licence mix`, `Asset leaseback`, `Delivery footprint`, `Worst-case plan`) in `web/src/app/search.ts`. Enter opens the study at its best step.
- The Cockpit gets **no new panel**. One chip in the Net savings panel header (see STU-01) tells the CIO how much of the plan is backed by a study.
- The Levers list gets one small evidence glyph per study-backed lever. Clicking it opens that study's result.

**One wizard for every study** (learn it once). Four steps, the same icons and the same footer:

| # | Step | Icon (24-unit path, `currentColor`) | Primary action |
|---|---|---|---|
| 1 | `Data` | the Data rail icon (cylinder) | `Next`, or `Use sample` when data is missing |
| 2 | `Rules` | the Levers rail icon (sliders) | `Run` |
| 3 | `Result` | `<path d="M5 20V10M10 20V5M15 20v-7M20 20V8"/>` | `Next` |
| 4 | `Plan` | `<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>` | `Add to plan` |

Each step fits 1280×720 with no page scroll. Step 2 shows **at most four controls**. Everything else sits behind one `More` disclosure, closed by default. Step 3 shows **one hero number, one chart and three KPI tiles**. Any step can be clicked: the order guides and does not gate, like the Build wizard. A study that already has a result opens at step 3.

---

## Build order and work items

| # | Item | Step | Tiers / packages | Model |
|---|---|---|---|---|
| 1 | **RMO-11** | 1 set builder, Frontier scenario seam, `robust_plan` mode `worst_case`, unit + seed tests | `solvers/src/quant`, `contract/quant.ts` | Sonnet (Opus review of the seam) |
| 2 | RMO-11 | 2 Bad-year panel mode switch, set chips, compare, why-not pass-through | `web/modules/quant` | Sonnet |
| 3 | **INV-01** | 1 migration 0018, inventory dims and validators, column catalog, pure parse/detect/aggregate | `tier3-data`, `domain/src/inventory`, `data-access` | Sonnet |
| 4 | INV-01 | 2 worker job `inventory.import`, routes, leak cases | `worker/jobs/inventory`, `server/routes/inventory`, `contract` | Sonnet |
| 5 | INV-01 | 3 `Add data` sheet (drop · check · confirm) | `ui/flow`, `web/global/overlays/inventory` | Sonnet |
| 6 | **STU-01** | 1 hand-off helper, generic `solver-runs/:id/apply`, into-draft refactor, migration 0019 index, studies view + evidence | `solvers/src/studies`, `server/routes/{solver,studies,write}`, `contract` | Sonnet (Opus review of apply) |
| 7 | STU-01 | 2 `Studies` module shell, `StepFlow`, rail bands, ⌘K rows, Cockpit chip, Levers glyph | `web`, `ui` | Sonnet |
| 8 | **DEV-17** | 1 solver + catalog + sample + tests · 2 wizard screens | `solvers/src/studies/devices`, `domain/src/studies`, `web/modules/studies` | Sonnet |
| 9 | **LIC-20** | 1 solver + catalog + sample + tests · 2 wizard screens | same pattern | Sonnet |
| 10 | **TEL-16** | 1 solver + offers + sample + tests · 2 wizard screens + `ui/charts/sitemap` | same pattern | Sonnet |
| 11 | **SLB-15** | 1 solver (LP + repair) + finance map + tests · 2 wizard screens | same pattern | Sonnet (Opus review of the cash-flow model) |
| 12 | **LOC-24** | 1 LP model + locations + tests · 2 wizard screens + CAP-01 hand-off | same pattern | Sonnet (Opus review of the LP) |

**Why this order.** RMO-11 needs no new data and extends a proven solver, so it ships first and alone. INV-01 and STU-01 are the shared rails every study runs on: build them once, before any study. DEV-17 is closed-form and uses the asset register, so it proves the whole chain (upload → run → hand-off → Cockpit) with the least maths risk. LIC-20 is separable and fast. TEL-16 adds a new chart and an enumeration search. SLB-15 reuses DEV-17's asset register and catalog. LOC-24 is the largest LP and needs no inventory, so it goes last. Each step ends green on `pnpm turbo run typecheck lint test --filter=<pkg>...` and `pnpm tier-check`. Run `pnpm test:leak` after every step that adds a route or a repo. Run `pnpm parity:golden` after RMO-11 step 1 (it touches `frontier.ts`).

**Migrations:** `0018_inventory_import.sql` (INV-01) and `0019_solver_run_problem_idx.sql` (STU-01). No other table: every study keeps its inputs in data-only dimensions or run params, and its results in `solver_run`.

---

## INV-01 · One inventory importer for every study

**Story.** As an IT procurement lead I drop the spreadsheet I already have: a site list, an asset register, a licence entitlement report or a usage export. The app recognises what it is, asks only about the columns it could not match, shows what it will keep, and stores it for every study that needs it.

**Decision: one importer, five kinds, three studies' worth of reuse.** One asset register feeds both DEV-17 (devices) and SLB-15 (all IT assets). One site list feeds TEL-16. Licences and usage feed LIC-20. Price quotes (`offer`) optionally replace TEL-16's illustrative price book. One sheet, one flow and one job type means one thing to learn and one thing to build. It also fills the TCO-04 seam named in `server/routes/onboarding/uploads.ts` and `excel/src/summary.ts`.

**Reuse.**
- `checkTabular`, `tabularFormatOf`, `parseCsv` and the ExcelJS reading of `summarizeTabular` (`tier2-logic/excel/src/summary.ts`). Add a pure `readTabular(name, bytes, {maxRows}) → {sheets: [{name, headers, rows: string[][]}]}` beside it.
- Upload checks and size caps: `checkUploads` (`server/routes/onboarding/uploads.ts`) and `IMPORT_MAX_BYTES`. `safeFileName` (`server/routes/excel/routes.ts`).
- Object store `imports` bucket (`stored_object`, ADR-025), under prefix `inventory/`.
- Job pattern: `ask_job` (0017) table and repo shape, `worker/src/jobs/ask/{register,run,deps}.ts`, WS `job` stage messages.
- Data-dim write pattern: `setLeverQuality` (`data-access/src/lever-quality.ts`), validators in `domain/src/validation/data-dimensions.ts`.

**Data.**
- **Migration `tier3-data/migrations/manual/0018_inventory_import.sql`**, modelled on 0017:
  - `inventory_import(tenant_id uuid, id uuid pk default gen_random_uuid(), created_by uuid, kind text NULL CHECK IN ('site','asset','licence','usage','offer'), file_name text CHECK length 1..200, object_key text, status text CHECK IN ('queued','reading','ready','failed','applied','discarded'), mapping jsonb '{}' CHECK object, preview jsonb '{}' CHECK object, error jsonb NULL, changeset_id uuid NULL, created_at, updated_at)`.
  - Same-tenant FKs to `changeset` and `app_user`. Index `(tenant_id, created_at)`. ENABLE + FORCE RLS, `tenant_isolation`, grants to `glidepath_app`. Gen-schema overlay and a `manual-migrations.pg.test.ts` case.
  - Imports are tenant-wide data, so any editor of the tenant may read them (not author-only like asks).
- **Five data-only dimensions**, added to `DATA_DIMENSIONS` with row validators (VR04 errors, as `leverQualityRowEntries`). Members are aggregates: **no person-level row is ever stored.** Usage files are aggregated to counts in the job, and the raw file is deleted from the bucket on apply or discard.

  | dim | member_key | attrs (required **bold**) |
  |---|---|---|
  | `inv_site` | site id (`/^[A-Za-z0-9._-]{1,40}$/`) | **label**, **kind** (site-kind id from `studies/network/site-kinds.json`), **region** (`na`,`latam`,`eu`,`mea`,`in`,`apac`), lat, lon (degrees), utc_offset, **users**, mbps (need; else derived), tier (`gold`,`silver`,`bronze`; else the kind's default), circuits: `[{carrier, tech, mbps, monthly, term_end?}]` ≤ 10 |
  | `inv_asset` | `${class}\|${year}\|${ownership}` | **class** (id from `studies/assets/classes.json`), **year** (purchase), **count**, **unit_cost**, **ownership** (`own`,`lease`,`daas`), monthly (lease/DaaS), nbv, tax_wdv, tickets (per device-year) |
  | `inv_licence` | `${publisher}\|${product}\|${edition}\|${metric}` | **publisher**, **product**, **edition**, **metric** (`user`,`device`,`core`,`subscription`), **owned**, **unit_price** (per unit-year), renewal (`YYYY-MM`), cores (deployed, for `core`) |
  | `inv_usage` | `${publisher}\|${segment}` (segment = sorted `product:edition` needs joined by `+`) | **publisher**, **needs**: `[{product, edition}]`, **active**, **inactive** |
  | `inv_offer` | `${carrier}\|${tech}\|${region}\|${mbps}` | **carrier**, **tech** (`mpls`,`dia`,`broadband`,`lte`,`wave`), **region**, **mbps**, **monthly**, install, latency_ms, backup_only (bool) |

- **Column catalog** `domain/src/inventory/columns.json` (product data, not business numbers): per kind, its fields `{id, label, type: 'text'|'number'|'date'|'enum', required, synonyms: string[], enum?}`. Examples: `users` ← `users, headcount, staff, seats, employees`; `class` ← `asset class, device type, category, model type`; `edition` ← `edition, sku, plan, licence type`. Class and site-kind synonyms (`notebook` → `laptop`, `store` → `store`, `factory` → `plant`) live in their catalogs.
- **Caps** (method constants in `inventory/limits.ts`): 200,000 source rows per file; at most 5,000 members per dim after aggregation. Over the cap → 422 `Aggregate the file first (5,000 rows max after grouping).`

**Tier-2 logic** (pure, `domain/src/inventory/`).
1. `detectKind(headers) → {kind, score, matched}`. Normalise each header (lower case, strip non-alphanumerics). Score = required fields matched ÷ required fields of the kind. The highest score wins if ≥ 0.6. Ties break in the order site, asset, licence, usage, offer. Below 0.6 → `kind: null` and the user picks.
2. `mapColumns(kind, headers, override?) → {mapping: [{column, field, auto}], missing: field[]}`. Exact synonym match first, then prefix match. The user's override wins.
3. `aggregate(kind, rows, mapping, catalogs) → {members: [{key, label, attrs}], rejected: [{row, reason}], totals}`. Rules:
   - `asset`: a row is one device or one cohort (`count` absent = 1). Group by class|year|ownership and sum count. `unit_cost` = count-weighted mean. `nbv` and `tax_wdv` are summed; when absent they are derived straight-line from the class's `book_life` / `tax_life` at the plan year. A date gives its year.
   - `usage`: a row is one user × product with `edition` (assigned), `last_active` and an optional `needed_edition` (else = edition). The user column is read only to group a person's needs across products of the same publisher. It is then dropped. A user with no activity in the 90 days before the file date (a method constant, `INACTIVE_DAYS`) counts as `inactive` on the segment of their assigned editions; everyone else is `active`.
   - `site`: `mbps` absent → derived later by the study. Circuits come from repeated rows with the same site id.
   - Unknown class, kind or enum values are rejected with the value in the reason. Never guess.
4. `toChangeset(dim, current, members)`: delete every current member not in the new set, insert or set the rest. One draft with `scenario_id: null` (tenant data), origin `api`, note `inventory:<kind> <file_name>`.

**API** (`inventoryRoutes`, zod in `contract/api-contract/src/inventory.ts`).
- `GET /api/t/:tenant/inventory` → `{kinds: [{kind, rows, at, by, file}]}` (`rows: 0` when empty).
- `GET /api/t/:tenant/inventory/:kind/template` → a `.csv` with the catalog's headers and two illustrative rows.
- `POST /api/t/:tenant/inventory/imports` `{name, contentBase64, kind?}` → 202 `InventoryImport` (queue `inventory.import`). WS stages `read | detect | check`. 413/415/422 as in `checkUploads`.
- `GET /api/t/:tenant/inventory/imports/:id` → `InventoryImport {id, status, kind, fileName, mapping, missing, preview?: {rows, kept, members, rejected: [{row, reason}] (first 20), totals: Record<string, number>, replaces: number}, error?}`.
- `POST .../imports/:id/mapping` `{kind?, mapping: Record<field, column>}` → re-runs check (same job, stage `check`) → `InventoryImport`.
- `POST .../imports/:id/apply` `{clientRequestId}` → `{changesetId, kind, rows}`. 422 if not `ready` or `missing` is not empty. Editor role or higher.
- `POST .../imports/:id/discard` → `InventoryImport`.

**UI · the `Add data` sheet** (`web/global/overlays/inventory/`, a right side sheet like Ask; opened from Studies and from any study's step 1).
- **First 10 seconds:** an empty drop zone with the upload icon `<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>`, the words `Drop a file` and `.xlsx · .csv`, and five small kind chips (Sites, Assets, Licences, Usage, Prices) that each link to their template.
- **Three steps** (`StepFlow`, see STU-01): `File` → `Columns` → `Confirm`.
  1. `File`: drop or pick. While reading: the progress line with the stage. Then: `Looks like: Sites · 412 rows` with the kind chip pre-selected (the user can switch).
  2. `Columns`: only shown when `missing` is not empty or the detection score < 1. Each missing field is one row: field label → a select of the file's headers. Matched fields are collapsed under `12 matched`.
  3. `Confirm`: three tiles `Kept 405` · `Rejected 7` (warn tint; opens the reasons) · `Replaces 380`. Primary `Save`. Secondary `Discard`.
- After saving: toast `Sites saved · 405`. The sheet closes. The calling study's step 1 refreshes.
- **States:** error → tier 2's `title` and `detail` with `Try another file`; read-only role → the drop zone is disabled with `Read-only role`.

**Tests.**
- **Unit** (`inventory.test.ts`): `detectKind(['Site ID','Site name','Type','Region','Users'])` → `site`, score 1. `aggregate('asset')` over 3 laptop rows from 2023 (unit costs 1000, 1000, 1300) → one member `laptop|2023|own`, count 3, unit_cost 1100. `aggregate('usage')`: user u1 with Suite S3 + Voice, active → segment `Suite:S3+Voice:std` active 1, and no member or attr holds `u1`. An unknown class → rejected with the value. Template headers equal the catalog's required fields.
- **Validators:** `inv_site` without `users` → VR04; `inv_asset` with `count: -1` → VR04.
- **Worker** (`inventory.pg.test.ts`): queued → ready with the preview; apply writes one changeset with N structural changes; the object is deleted after apply; discard deletes the object too.
- **Route + leak:** cross-tenant `GET/POST imports/:id` → 404. Tenant B's dims are invisible to A. The `leak.repos.spec.ts` case for the new repo. Migration: RLS FORCEd, policy present.
- **Bench:** applying 5,000 members takes < 5 s on the seed DB (`inventory.bench.ts`). If it does not, batch the structural inserts in `data-access` the way the seed loader does, and keep one changeset.
- **UI** (msw): drop → `Looks like` row; a missing field shows one select; Save posts apply; axe passes.

**Acceptance.** Any of the five kinds can be loaded from a normal spreadsheet in three steps, without reading instructions. Only aggregates are stored. One changeset per import, isolated by tenant.

**Risks and assumptions.** Header synonyms cover common exports. Odd files go through the `Columns` step. Location data (lat/lon) is optional: TEL-16 draws sites without coordinates in a region ring. A site list with > 5,000 sites needs grouping first (a later item could add site clusters).

---

## STU-01 · Studies shell: one wizard, one hand-off, one story on the Cockpit

**Story.** As a CIO I open Studies and see five evidence studies, each with one number. I open one, confirm its data, keep the default rules, read the answer, and press `Add to plan`. The lever it backs moves in my draft, the Cockpit moves with it, and the Cockpit tells me how much of my plan is now backed by evidence.

**Reuse.**
- Solver runs (`server/routes/solver/routes.ts`): quick path with fallback to a job (202), lookup, progress, trace, cancel, result cache. Every study is a solver problem added to `extensionProblems` (`contract/api-contract/src/solvers.ts`, both `spec(...)` lists) and mapped to kind `optimize` in `server/routes/solver/kinds.ts`.
- `withTenantDefaults` (`server/routes/solver/wave-plan.ts`) to fill study data, as CAP-01 fills the capacity calendar.
- `seek()` (`solvers/src/problems/seek.ts`), the lockstep 1-D search behind breakeven.
- Ask's draft write (`server/routes/ask/routes.ts`, `POST ask/:id/apply`): `applyChangeset` with origin `api`, MUS-02 fork into the caller's draft, 409 on conflict, journal entry.
- Builder preview (`POST builder/preview`) for before/after on step 4.
- `ComputeFlow` (`ui/compute`), `GlassPanel`, `ui/charts/*`, `useSolverRun` (`web/modules/path/useSolverRun.ts`).

**Data.**
- **Migration `0019_solver_run_problem_idx.sql`:** `CREATE INDEX solver_run_problem_idx ON solver_run (tenant_id, scenario_id, (spec->>'problem'), created_at DESC);` No new table.
- **Study data in params.** A study's run params carry `data: {source: 'tenant'|'sample', hashes?: Record<dim, string>}` and `catalog?: object`.
  - `withTenantDefaults` fills `hashes` (sha256 of the canonical member rows of each dim the study reads) and `catalog` (the study's resolved data files, with benchmark-linked values replaced by the tenant's effective benchmark). The stored spec and its cache key then pin the exact data. A changed inventory changes the hash, so the cache never returns a stale answer.
  - The run loader (`server/routes/solver/model.ts` for quick runs, `worker/src/jobs/solver/load.ts` for jobs) loads the inventory rows into a new optional `SolverModel.studyData` and re-checks the hashes. A mismatch → `SolverError('STALE_DATA', 'The data changed. Run again.')`.
  - `source: 'sample'` → `studyData` is generated by the pure `sampleOf(study, model)` from `domain/src/studies/<study>/sample.json`, scaled to the tenant's own basis node (given per study). Nothing is written. The result carries `sample: true`.
- **Study → problem map** (code enum, `contract/api-contract/src/studies.ts`): `tel → network_design`, `dev → device_lifecycle`, `lic → licence_mix`, `slb → leaseback`, `loc → location_plan`.
- **Hand-off maps** (data, `domain/src/studies/<study>/handoff.json`): entries `{id, lever, var, target, ot?: var, member?}`, where `target` is an engine cell the study's figure is matched to (for example `lev.rr[L13]`). Entries whose var or target is missing from the tenant's pinned model are skipped and reported in `unmapped`. The same rule SSS-01 uses keeps the maps safe for any tenant.

**Tier-2 logic.**
- **Hand-off** (`solvers/src/studies/handoff.ts`, pure over the engine batch): `handoff(run, asks: [{entry, value, oneTime?}]) → {changes: Change[], rows: [{lever, var, label, unit, from, to}], unmapped, warnings}`.
  - For each ask, search the entry's `var` over its registry `[min, max]` so that `target` equals `value`, with `seek()` in lockstep (one engine batch per round, as breakeven does). The lever is switched on (`lev.on[lever] = 1`) in the same evaluation.
  - Out of range → take the nearest bound and add the warning `<lever label>: study finds more than the lever allows`.
  - Asks that share inputs: after the lockstep pass, one confirm evaluation. If any target misses by more than 1e-6 relative, repeat sequentially (Gauss–Seidel), at most 3 rounds. Then report what was reached.
  - `ot`: set `<lever>.ot_pct`-style vars to `oneTime ÷ value`, clamped to range, with a warning when clamped.
  - Integer vars are rounded as the builder saves them.
  - `cash` asks (SLB-15) add to a var member directly: `to = from + value`, clamped.
- **Apply** (generic, all solver runs): `POST /api/t/:tenant/solver-runs/:id/apply` `{clientRequestId}`.
  - The run must be `done` with status `optimal|feasible` and ≥ 1 change, else 422 `Nothing to add`.
  - It writes the run's `changes` as one changeset into the caller's draft. Factor ask's code into `server/routes/write/into-draft.ts` (`applyIntoDraft(c, {scenarioId, baseVersion, changes, note})`) and use it in both ask and solver-runs. Origin `api`, note `study:<study>:<runId>` (or `solver:<problem>:<runId>` for non-study runs).
  - The base version is the run's `scenarioVersion` (already in `RunMeta`). A 409 returns `{conflict: true}` and the UI offers `Run again`.
  - It records a journal run (`scenario_run`, kind `solver`, note `<Study title>`) through the existing journal port.
  - Answer: `{changesetId, scenarioId, forkedFrom?, net: {from, to}}`, with `net` read from the engine after the write.
- **Studies view** (`domain/src/studies/view.ts`, pure; repo in `data-access/src/studies.ts`):
  - `tiles`: for each study, its data kinds `[{kind, rows, at}]`, `ready` (every required kind present), the latest run on the scenario (by the 0019 index) `{runId, at, status, sample, headline: {value, unit, label}, stale}` (stale = scenario version or data hash moved), and `inPlan`.
  - `inPlan`: the latest changeset on the scenario's lineage whose note starts `study:<study>:`, if every var it wrote still holds the written value.
  - `backed: {amount, of, levers: [{lever, study, runId}]}`: `amount` = Σ `lev.rr[lever]` over levers whose study write is still in place; `of` = `res.tot_rr`. Both are engine values on the scenario. SLB-15 never adds to `backed`, because it writes cash, not savings.

**API** (`studiesRoutes`, `contract/api-contract/src/studies.ts`).
- `GET /api/t/:tenant/studies?scenarioId` → `StudiesView {tiles: StudyTile[5], backed}`. Sync.
- Runs: the existing `POST /solver-runs/quick` (falls back to 202 job), `GET /solver-runs/:id`, `DELETE` (cancel), plus the new `POST /solver-runs/:id/apply`.
- Every study detail shares a base: `{problem, sample: boolean, headline: {value, unit, label}, kpis: [{id, label, value, unit, tone?: 'pos'|'warn'}] (3), handoff: {rows, unmapped, warnings}, basis: {node, label, value, covered: number}}`. `covered` = the study's current cost ÷ the basis node value. It is shown as `Covers 84% of Network spend`.

**UI.**
- **Module `studies`** (`web/src/modules/studies/`). Rail icon `<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4z"/><circle cx="16.5" cy="16.5" r="3"/><path d="M19 19l2 2"/>`, label `Studies`, title `Studies`.
- **Home, first 10 seconds:**
  - Header strip: hero `Study-backed $41M` and muted `of $143M`, and on the right one button, `Add data` (upload icon).
  - Below it, five equal tiles in one row (3 + 2 under 1280 px). Each tile has its icon (32 px), name, one mono headline (`$4.2M/yr`, or `—`) and one state chip: `Add data` · `Sample` · `Your data` · `In plan` (check icon, pos tint) · `Stale` (warn).
  - The whole tile is the action: it opens the study at step 1 with no data, else at step 3.
  - Tile icons:
    - Network: `<circle cx="5" cy="12" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 11l10-4M7 13l10 4M19 8v8"/>`
    - Devices: `<path d="M5 6h14v9H5z"/><path d="M3 18h18"/>`
    - Licences: `<circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H21M17 12v3M20 12v2"/>`
    - Leaseback: `<path d="M4 8h12l-3-3M20 16H8l3 3"/>`
    - Footprint: `<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>`
- **Study screen** (`?study=<id>&step=<1..4>` in the URL):
  - Top row: back chevron `Studies`, the study icon and title, `StepFlow`.
  - Body: the step.
  - Footer: `Back` and the step's primary action (right).
  - **`StepFlow`** is a new presentational component in `ui/src/flow/` (numbered dots, labels, `aria-current="step"`, clickable, the Build wizard's look in tokens). The Build wizard keeps its own stepper; no refactor.
- **Common step 1 (Data):**
  - One card per data kind the study reads: icon, `412 sites`, source chip, `Replace` (opens Add data with the kind pre-set). Missing kind: `Upload` · `Use sample`.
  - Under the cards, the basis chip `Covers 84% of Network spend`, in warn tint below 50 %.
- **Common step 3 (Result) while running:** `ComputeFlow` with tier 2's stage label, progress and `Cancel`. Other steps stay usable. Error: tier 2's `title` and `detail` under the hero, with `Run again`. A cached answer shows instantly.
- **Common step 4 (Plan):**
  - Rows `Lever · input · from → to unit` (tier 2's labels and formats).
  - Then `Net` before → after from `builder/preview`.
  - Then `unmapped` and warnings as muted footnotes.
  - Primary `Add to plan`; secondary text button `Save as scenario` (the builder save dialog, pre-filled).
  - After apply: toast `Added to your plan · Net +$3.1M` with the action `Cockpit`. The tile's chip becomes `In plan`.
  - Read-only role: buttons off, hint `Read-only role`. Conflict: `Plan changed · Run again`.
- **Cockpit:** Net savings panel header status slot: chip `◆ $41M study-backed` (evidence glyph `<path d="M12 3l8 9-8 9-8-9z"/>`). Click → Studies. No chip when `amount` is 0. No new row: the Cockpit must still fit the viewport (SQW-01 rule).
- **Levers:** the evidence glyph after the lever name when that lever is in `backed.levers`. Tooltip: `<Study title> · <date>`. Click → that study at step 3.
- **Copy** (`web/modules/studies/copy.ts`): `Studies`, `Study-backed`, `of`, `Add data`, `Use sample`, `Upload`, `Replace`, `Sample`, `Your data`, `In plan`, `Stale`, `Data`, `Rules`, `Result`, `Plan`, `Next`, `Back`, `Run`, `Run again`, `Add to plan`, `Save as scenario`, `More`, `Covers {pct} of {pool}`, `Added to your plan`, `Plan changed`, `Read-only role`.

**Tests.**
- **Hand-off unit** (`handoff.spec.ts`, toy model `target = 50 × var`, var range [0, 0.3]):
  - value 10 → var 0.2, no warning;
  - value 20 → var 0.3 with the cap warning;
  - an unknown var → `unmapped`;
  - an ot of 4 on value 10 → ot var 0.4.
- **Apply route** (`solver.pg.test.ts`):
  - a done study run on preset C writes one changeset into the caller's draft (a fork), with note `study:dev:<id>`, and a journal row of kind `solver`;
  - a version moved since the run → 409;
  - a failed run → 422.
- **Leak:** apply on tenant B's run id → 404. `GET studies` lists only own-tenant runs. Sample generation reads only the caller's model.
- **Studies view unit:** `inPlan` clears when a later changeset moves the var; `backed.amount` = the Σ of those levers' `lev.rr`.
- **UI:**
  - the home renders five tiles from a fixture;
  - a tile with no data opens step 1;
  - `Add to plan` posts apply and shows the toast;
  - the Cockpit chip appears with `amount > 0`;
  - the rail at 1280×720 shows 16 items without scroll;
  - axe passes.
- **e2e storyline** (one step): Studies → Devices → `Use sample` → `Run` → `Add to plan` → Cockpit chip visible.

**Acceptance.**
- Every study reaches the plan through one action, as one audited changeset in the caller's draft.
- The Cockpit shows the study-backed amount.
- A changed inventory never returns a cached result.

**Risks and assumptions.**
- The hand-off sets a lever's run-rate to the study's run-rate. It does not add to it: the study replaces the assumption.
- Timing (`lev.start`, ramp) is left to the user and the wave planner.

---

## RMO-11 · Worst-case plan (robust min-max)

**Story.** As a CIO I pick how far things can go wrong: rates ±15 %, adoption ±20 %, delays up to 3 months. I ask for the plan whose **worst** outcome is best. I compare it with today's plan and with the bad-year plan, and see what that safety costs in the expected case.

**How it differs from what exists, and why it is a mode and not a new solver.**
- `robust_plan` (CNF-01) maximises the expected net subject to the average of the worst 5 % of **sampled** futures (CVaR) clearing the bar. That protects against *likely* bad years, under the Monte Carlo distributions.
- Worst case protects against **every** point of a user-drawn set, with no probabilities. That is what a CIO means by "even if rates go +15 % and adoption −20 %".
- Over a finite set of S points, min-max is exactly CVaR at α = 1 − 1/S (the worst point is the whole tail). So the existing machinery (`Frontier`, the Rockafellar–Uryasev cutting-plane LP in `cvar.ts`, trust region, engine confirmation) solves it unchanged, once it is fed the set's points instead of Monte Carlo draws.
- `why_not` already supports `robust_plan`, so it works in both modes for free.

**Reuse.**
- `robustPlanProblem` (`solvers/src/quant/robust-plan.ts`), `Frontier` (`frontier.ts`), `tailRisk`, `budgetTol` (`cvar.ts`).
- The shock semantics of `confidence.ts` (`scale` / `add` per target variable, composition in list order, rounding of integer inputs, clamping to the registry range).
- `stress-priors.json` format.
- `BadYearPanel.tsx`, `WhyNot.tsx`, the builder save.

**Data.** New `solvers/src/quant/robust-sets.json` (illustrative, with a `$comment`), in the `stress-priors.json` format plus a `symmetric` flag:

| id | label | targets (effect) | lo | hi | unit | symmetric | editor bounds |
|---|---|---|---|---|---|---|---|
| `rates` | Rates | `rate.ctr_on_hourly`, `rate.ctr_off_hourly` (scale) | 0.85 | 1.15 | ×, shown as `±15%` | yes | 0..0.5 |
| `adoption` | Adoption | `lev.realize` (scale) | 0.80 | 1.20 | `±20%` | yes | 0..0.5 |
| `delays` | Delays | `lev.start` (add) | 0 | 3 | months, `+3 mo` | no | 0..9 |
| `growth` | Cost growth | `pool.growth` (add) | −0.01 | 0.02 | pts | no | −0.05..0.08 |
| `one_time` | One-time cost | pattern `lev.*.ot_pct` (scale) | 1.0 | 1.25 | `+25%` | no | 1..2 |

- A `pattern` matches registry ids with one `*` segment. A family whose targets are all missing from the tenant's model is dropped, as in `resolvePriors`.
- Defaults: `atOnce` (Γ) = 2, `giveShare` = 0.02. At most 6 families (method cap).

**Tier-2 logic.**
- **Set** (`quant/robust-set.ts`, pure): `setPoints(families, atOnce) → Point[]`. Every combination where each family is at `lo`, centre or `hi`, with at most Γ families off centre. An extreme equal to the centre (`delays` lo 0, `one_time` lo 1) is not a separate point.
  - Count ≤ Σ_{j≤Γ} C(F, j)·2^j: F = 5, Γ = 2 → at most 51 points (34 with the defaults); Γ = 3 → at most 131. Γ is capped at 3.
  - The centre of every family is the no-shock point (scale 1, add 0); `lo` and `hi` are its extremes. Points are ordered (centre, then by family order, lo before hi) so results are deterministic.
- **Frontier seam** (`frontier.ts`): the constructor takes an optional `lanes?: {size, cells: Map<CellKey, Float64Array>}`. When given, these replace `drawMonteCarlo`; when absent, behaviour is byte-identical (the parity and existing spec tests must stay green unchanged).
  - For worst case, each set point is a lane: start value of every uncertain cell, then the point's shocks applied with `confidence.ts`'s rules. Monte Carlo inputs not in any family stay at their start value.
- **Mode `worst_case`** in `robustPlanProblem`. `settings()` gains `mode`:
  1. Build the lanes. α = 1 − 1/S. Loss `absolute`. CVaR is then minus the worst output.
  2. Anchor: `f.improve({kind:'min_risk'})` from the start (every k = 1). Its worst output is W*, the best worst case.
  3. Bar = W* − `giveShare`·max(1, |W*|). Run the existing constrained max-E steps from the anchor and from the line-search point. This keeps W within the give and picks the best average over the set, so the plan is not needlessly timid.
  4. **Adversarial check.** On the chosen mix, take the 3 worst points. For each, try 3 interior moves per off-centre family (¼, ½ and ¾ of the way back to centre), in one engine batch. If any point is worse than the set's worst by more than `budgetTol`, add it as a lane and re-solve from the current mix, at most 2 rounds. Report `checked` = lanes evaluated in this check.
  5. Report on engine values at the saved inputs, as today: plan worst, plan average over the set, plan nominal (the centre lane), the same three for the current scenario, and the worst point's description.
  6. **Contrast:** if a `bad_year` run of `robust_plan` exists for the same scenario and version (lookup by the 0019 index), evaluate its mix on the same lanes and report `badYear: {runId, worst, nominal}`. Else `null`.
  7. `priceOfSafety` = nominal(current) − nominal(plan). It may be negative: the plan may also be better in the expected case.
- `status`: `feasible` when the plan's worst ≥ the current worst − tol. `clears` = plan worst ≥ `bar` when the caller gave a bar.
- **Complexity:** S ≤ 131 lanes × (levers + 1) per gradient batch: 17 levers → ~2,400 lanes per outer iteration, about 12 outer iterations per phase. Same order as a 1,000-scenario bad-year run (faster). It runs as a worker job via the quick-path fallback. Deterministic: no random numbers in this mode.

**API** (`contract/api-contract/src/quant.ts`).
- `RobustPlanParams` adds `mode?: 'bad_year'|'worst_case'` (default `bad_year`), `set?: {families?: Record<id, {lo?, hi?}>, atOnce?: 1..3}`.
- `RobustPlanDetail` adds `mode` (absent = `bad_year`) and `worstCase?: {families: [{id, label, unit, lo, hi, symmetric, bounds}], atOnce, points, checked, plan: {worst, average, nominal}, current: {worst, average, nominal}, badYear: {runId, worst, nominal} | null, worstPoint: [{id, label, at: number}], priceOfSafety}`.
- New `GET /api/t/:tenant/quant/robust-set` → `{families: [...], atOnce}`: the defaults resolved for this tenant's model, so the chips render before any run.
- `sentence` for worst case (tier 2, `sentenceOf` sibling): `Worst case $X M (today $Y M).`

**UI** (Quant lab, `BadYearPanel.tsx`).
- The panel header label becomes `Robust plan`, with a segmented switch `Bad year | Worst case`. `Bad year` is unchanged.
- **Worst case, first 10 seconds:**
  - One row of family chips: icon + label + value (`Rates ±15%`, `Adoption ±20%`, `Delays +3 mo`, `Growth +2 pts`, `One-time +25%`). A tap opens a tiny popover with one stepper.
  - A stepper `At once 2`.
  - The run button `Find plan`.
- **Result:**
  - Hero `Worst case $112M` with the muted delta `+$18M vs today`.
  - A three-column mini-table `Today · Bad-year plan · Worst-case plan`, rows `WORST`, `EXPECTED` (nominal). The bad-year column shows `—` and a `Run` link when there is no run.
  - Chip `Cost of safety $6M` (or `No cost` when ≤ 0).
  - Worst point chips (`Rates +15% · Adoption −20%`).
  - The lever mix bars as today.
  - Actions: `Add to plan` (STU-01 apply), `Save as scenario` (existing), `Why not…` (existing, with `mode` passed through).
- **States:** as the bad-year mode (ComputeFlow while running; tier 2's detail on error).
- **Copy:** `Robust plan`, `Bad year`, `Worst case`, `At once`, `Find plan`, `Worst`, `Expected`, `Today`, `Bad-year plan`, `Worst-case plan`, `Cost of safety`, `No cost`, `vs today`.

**Tests.**
- **Set unit:** F = 2 two-sided, Γ = 2 → 9 points; ordering stable. The 5 default families (off-centre values 2, 2, 1, 2, 1) at Γ = 2 → 1 + 8 + 25 = **34** points.
- **Linear min-max unit** (`robust-set.spec.ts`). Toy linear model, k ∈ [0,1]²: net(k,u) = k₁·(2 + 50·u_r) + k₂·(1.5 + 3·u_a), with u_r ∈ [−0.15, 0.15] and u_a ∈ [−0.2, 0.2]. Solve with `minRiskLp` at α = 1 − 1/S:
  - Γ = 2 → k = (0, 1), worst **0.9**;
  - Γ = 1 → k = (0.08, 1), worst **1.06**;
  - the nominal plan k = (1, 1) has worst **−4.6** at Γ = 2;
  - priceOfSafety(Γ = 2) = 3.5 − 1.5 = **2.0** (tolerance 1e-6).
- **Mode default:** a `robust_plan` run without `mode` deep-equals today's output on the solver toy model. `pnpm parity:golden` passes.
- **Seed smoke** (`robust-plan.seed.test.ts`, Γ = 1, 2 families): plan worst ≥ current worst − tol; `checked > 0`; same input twice gives an identical detail.
- **why_not:** a worst-case run with one lever forced to 0 returns a why-not answer.
- **Route:** `quant/robust-set` returns the families present in the tenant's model. Leak: tenant B's runs are not used for the `badYear` contrast.
- **UI:** the switch shows chips; the stepper edits `set`; the table renders `—` without a bad-year run; `Add to plan` calls apply; axe passes.

**Acceptance.**
- One panel answers both "likely bad year" and "worst case". Set sizes and Γ are editable.
- The worst-case plan's worst outcome is reported against today's and the bad-year plan's on the same set.
- The plan can be added to the draft, saved, or questioned with why-not.
- The default mode is unchanged.

**Risks and assumptions.**
- The model is not convex. The search is local, with an adversarial check, so the result is labelled `worst found` in the trace note, and `checked` is reported.
- Box uncertainty with Γ is a Bertsimas–Sim style budget: "at most Γ things go wrong at once". Γ = 2 is the default because the full box is usually too pessimistic for a board conversation.

---

## DEV-17 · Device lifecycle: refresh cycle, buy / lease / DaaS, spares

**Story.** As a workplace lead I see, per device class, when replacing is cheaper than repairing, whether to buy, lease or use device-as-a-service, how many spares to hold, and what it saves per year against our current cycle.

**Reuse.** INV-01 `inv_asset` (end-user and DC classes). STU-01 hand-off. `Stream` and `percentile` (`solvers/src/problems/monte-carlo/{rng,stats}.ts`). `annuityFactor` (`solvers/src/sourcing/consolidation.ts`). Benchmarks for list prices where the catalog links one.

**Data.**
- **Asset class catalog** `domain/src/studies/assets/classes.json` (illustrative; shared with SLB-15). Each class has:
  - `{id, label, family: 'end_user'|'dc'|'network'|'facility', icon, synonyms, price, book_life, tax_life, current_cycle,`
  - `weibull: {k, lambda} (years), repair_cost (per failure), tickets: {base, growth} (per device-year, growth per year of age), ticket_cost, energy: {kwh, growth}, downtime_hours (per failure),`
  - `residual: number[] (share of price by age 0..10, also the FMV curve), lease: {lrf: {"24":..,"36":..,"48":..}, return_cost}, daas: {monthly_share (of price), ticket_reduction}, tat_days (repair turnaround)}`.
  - Classes: `laptop, desktop, thin_client, mobile, tablet, rugged_handheld, printer, kiosk` (end_user); `server_x86, server_hci, storage_array, backup_appliance, mainframe` (dc); `switch_router, wan_appliance, wifi_ap` (network); `ups_power, cooling` (facility).
- **Study params defaults** `domain/src/studies/devices/defaults.json`: `{horizon: 5, options: ['buy','lease','daas'], fill: 0.95, maxRefreshShare: 0.4, discountRate: 0.08, energyPrice: 0.15 ($/kWh), loadedHourly: 60 ($ per hour of downtime), draws: 500, seed: 1, spread: 0.2 (± on k, λ and ticket cost)}`.
- **Hand-off** `devices/handoff.json`: `end_user` family → `{lever: 'L14', var: 'lev.L14.pct', target: 'lev.rr[L14]', ot: 'lev.L14.ot_pct'}`; `dc` family → `{lever: 'L12', var: 'lev.L12.life', target: 'lev.L12.capex_saving'}`. Basis node `lv.euc` (label from the pool).
- **Sample:** `devices/sample.json` gives a class mix per 1,000 users. It is scaled so that the sample fleet's current annual cost equals `lv.euc`.

**Tier-2 logic** (`solvers/src/studies/devices.ts`, problem `device_lifecycle`). For each class c, with r the discount rate and H(t) = (t/λ)^k the Weibull cumulative hazard (minimal repair: expected failures in age year a = H(a+1) − H(a)):
- Operating cost at age a: `O(a) = repair·ΔH(a) + ticket_cost·base·(1+growth)^a + energyPrice·kwh·(1+e)^a + loadedHourly·downtime_hours·ΔH(a)`. A tenant `tickets` value on the cohort replaces `base`.
- **Buy, cycle T** (2..8): `EAC_buy(T) = [price − price·residual[T]/(1+r)^T + Σ_{a<T} O(a)/(1+r)^(a+½)] / AF(T, r)`, where AF is the annuity factor (AF = T when r = 0).
- **Lease, term τ** ∈ {24, 36, 48} months: `EAC_lease(τ) = 12·price·lrf[τ] + [Σ_{a<τ/12} O(a)/(1+r)^(a+½) + return_cost/(1+r)^(τ/12)] / AF(τ/12, r)`.
- **DaaS** (term 36): `EAC_daas = 12·monthly_share·price + [Σ_{a<3} O_daas(a)/(1+r)^(a+½)] / AF(3, r)`, with `O_daas(a) = (1 − ticket_reduction)·ticket_cost·tickets(a) + energyPrice·kwh(a)`. Repair and downtime are inside the service fee.
- **Best policy** per class = the minimum over the allowed options and T. Ties go to buy, then the shorter T.
- **Today's policy** = buy at `current_cycle` (catalog or step-2 override) for owned cohorts; the actual lease or DaaS monthly for others.
- **Saving per year** (steady state) = Σ_c N_c·(EAC_today − EAC_best).
- **Spares** (buy and lease only): steady failure rate `ρ = H(T)/T` per device-year, `μ = N·ρ·tat_days/365`, `s` = smallest integer with PoissonCDF(s; μ) ≥ fill. Spares cost = s·price·r (holding).
- **Fleet simulation** over the horizon (cohorts age 1 year a year). Today's policy vs best: cohorts reaching their cycle are replaced, under the best policy at most `maxRefreshShare` of the fleet per year, oldest first. Per year: capex, opex, cost. Year 1's extra capex over today is the hand-off `oneTime`.
- **Uncertainty:** `draws` seeded draws, each scaling k, λ and ticket_cost by triangles (1−spread, 1, 1+spread) from `Stream(seed, '<class>|<param>')`. The best policy stays fixed (decided at the point values). Report P10/P50/P90 of the horizon saving.
- **Hand-off asks:** `end_user` saving → `lev.rr[L14]`, oneTime = year-1 extra capex. `dc` saving from a longer cycle → `lev.L12.capex_saving` = the annual capex reduction.
- **Complexity:** classes ≤ 20 × options ≤ 10 × T ≤ 8, plus the simulation of 500 draws × horizon 5 × classes 20: < 50 ms. Quick path. Deterministic.

**API.** Problem `device_lifecycle`. Params `{data, catalog?, horizon?: 3|5, options?: ('buy'|'lease'|'daas')[], fill?: 0.9|0.95|0.99, maxRefreshShare?: 0.1..1, cycles?: Record<class, 2..8> (today's override), discountRate?, energyPrice?, loadedHourly?, draws?, seed?}`. Detail: base + `{classes: [{class, label, icon, family, count, today: {option, cycle, eac}, best: {option, cycle, eac}, saving, spares, sparesCost}], years: [{year, today, best}], range: {p10, p50, p90}}`.

**UI.**
- **First 10 seconds (step 3):**
  - Hero `Save $2.4M/yr` with a P10–P90 whisker (`ui/charts/distribution`).
  - Chart: one dumbbell row per class (top 8 by saving, then `Other`): class icon, `5y → 4y`, an option chip `Buy`, `Lease` or `DaaS`, and the saving.
  - KPIs: `Refresh capex Y1`, `Spares` (units), `Tickets` (−% vs today).
- **Step 1:** the `Assets` card (end-user and DC counts) and the basis chip on End-user spend.
- **Step 2:** `Horizon 3 | 5` (segmented), `Options` chips Buy · Lease · DaaS (multi-select), `Spares 90 | 95 | 99%`, `Max refresh/yr` stepper. `More`: discount rate, energy price, downtime cost, today's cycle per class.
- **Copy:** `Devices`, `Device lifecycle`, `Save {v}/yr`, `Buy`, `Lease`, `DaaS`, `Horizon`, `Options`, `Spares`, `Max refresh/yr`, `Refresh capex Y1`, `Tickets`, `Today`, `Best`.
- **Empty:** without assets, step 1 offers `Upload` and `Use sample`.

**Tests.**
- **Unit** (`devices.spec.ts`). One class: price 1,000; k = 3, λ = 4; repair 300; tickets base 1.5, growth 0.25, ticket cost 25; energy and downtime 0; r = 0; residual `[1, .45, .30, .20, .12, .07, .04, .02, .01]`.
  - EAC_buy: T = 3 **356.5104**, T = 4 **349.0527**, T = 5 **364.7402**. Best T = 4.
  - 1,000 devices on today's T = 5 → saving **15,687.5**/yr.
  - Lease 36 at lrf 0.031 → EAC **461.8438**. DaaS monthly_share 0.035, ticket_reduction 0.3 → EAC **453.3594**. Buy wins.
  - Spares at T = 4, tat 10 days, fill 0.95: μ = **6.8493**, s = **11**.
- Draws with spread 0 → P10 = P50 = P90 = the point value. Same seed → identical output.
- **Seed smoke** (sample, AA): runs < 1 s. The hand-off sets `lev.L14.pct` within [min, max]. `covered` ≈ 1 (sample scaled to the basis).
- **Route / leak:** as STU-01 (tenant B's `inv_asset` never loads under A; hash mismatch → STALE_DATA).
- **UI:** dumbbell rows render from a fixture; option chips toggle params; axe passes.

**Acceptance.** Per class: best cycle and acquisition option, spares and saving, with a P10–P90 range. The end-user saving lands on the end-user lever in one action.

**Risks and assumptions.** Minimal-repair Weibull per class. Cohorts of the same class and year share a curve. Spares are pooled centrally. The DaaS price includes repair. Defaults are illustrative and every one is editable under `More`.

---

## LIC-20 · Licence entitlement optimiser

**Story.** As a software asset manager I see owned versus used by edition and metric, and the cheapest compliant mix: harvest unused seats, downgrade over-licensed users, rebundle add-ons, change metric where it pays. I see what is under-licensed too, and when each saving lands (renewal dates).

**Reuse.** INV-01 `inv_licence`, `inv_usage`. STU-01 hand-off. Software benchmarks (`market_benchmark` category `software`) as list-price references where the catalog links one.

**Data.**
- **Licence catalog** `domain/src/studies/licences/catalog.json` (illustrative, generic names; tenant rows override by product key):
  - `products: [{publisher, product, metric, editions: [{id, rank, price}], includes?: [{product, edition}] (what an edition bundles), bundles?: [{id, covers: [{product, edition}], price}], metrics?: {alt: 'user', userPrice, basePrice} (for core-licensed products)}]`.
  - Tenant `inv_licence.unit_price` wins over catalog prices. The catalog supplies only ranks, bundles and metric alternatives.
- **Defaults** `licences/defaults.json`: `{buffer: 0.03, moves: ['harvest','downgrade','rebundle','metric'], respectRenewals: true}`. The 90-day inactivity rule is fixed in the importer (INV-01).
- **Hand-off** `licences/handoff.json`: `{lever: 'L10', var: 'lev.L10.shelf', target: 'lev.rr[L10]', ot: 'lev.L10.ot_pct'}`. Basis node `lev.L09.sw9`, labelled with the software pool's label.
- **Sample:** `licences/sample.json` gives a 3-publisher estate per 1,000 users, scaled so that its entitlement cost = 40 % of the basis.

**Tier-2 logic** (`solvers/src/studies/licences.ts`, problem `licence_mix`). Steady state, annual, after renewal.
- **Today** = Σ owned × unit_price over `inv_licence`.
- **Demand:** usage segments g with `active` users and their needs. `inactive` users need nothing (harvest).
- **Offers** that cover a segment: every combination of one edition per needed product (rank ≥ the need) and every bundle whose `covers` dominates the needs, priced per user. Edition `includes` count as covering. This is a per-segment set cover over ≤ 3 products, enumerated exactly.
- **Best per segment** = the cheapest offer × ⌈active·(1+buffer)⌉. Ties go to the fewest products, then the lowest rank.
- **Metric change** (core products with `metrics.alt`): min(cores × core price, users × userPrice + basePrice), where users = the product's active users.
- **Compliance:** where active needs exceed owned at the needed rank or above, the gap seats are costed at the best offer and reported as `complianceGap` (warn). They are already inside "best".
- **Moves** (attribution, in this order on the same estate, each on what the previous left): harvest (inactive seats × price) → downgrade (rank down to the need) → rebundle (offer change) → metric. A move not allowed by params is skipped: those users keep today's edition.
- **Timing:** each product's saving starts at its `renewal` month (renewal in the plan year → months remaining/12; none → from month 1). This gives `inYear`. Compliance gaps start at month 1.
- **Hand-off:** `lev.rr[L10]` = the steady-state saving net of the compliance cost. Software asset management tooling one-time = `defaults.samOneTime` (absent in the defaults → no `ot`).
- **Complexity:** segments ≤ 5,000 × offers ≤ 64: < 50 ms. Quick path. Deterministic (no draws).

**API.** Problem `licence_mix`. Params `{data, catalog?, buffer?: 0..0.2, moves?: (...)[], respectRenewals?: boolean}`. Detail: base + `{today, best, steps: [{move, saving}], complianceGap: {seats, cost}, inYear, products: [{publisher, product, owned: [{edition, n}], best: [{edition|bundle, n}], saving, renewal}]}`.


**UI.**
- **First 10 seconds (step 3):**
  - Hero `Save $1.9M/yr` with the muted `in-year $0.9M`.
  - Chart: a waterfall (`ui/charts/bridge`) `Today → Harvest → Downgrade → Rebundle → Metric → Compliance → Best`.
  - KPIs: `Unused seats`, `Compliance gap` (warn tint when > 0), `Next renewal` (month label).
  - Below the chart: the top 6 products as rows `product · owned → best · saving`.
- **Step 1:** two cards: `Licences` and `Usage`. Usage missing → `Use sample usage` (owned seats stay the tenant's).
- **Step 2:** `Moves` chips Harvest · Downgrade · Rebundle · Metric; `Buffer` stepper (%); `Renewals` toggle `Wait for renewal`. No `More`: three controls are all this study needs.
- **Copy:** `Licences`, `Licence mix`, `Harvest`, `Downgrade`, `Rebundle`, `Metric`, `Compliance`, `Unused seats`, `Compliance gap`, `Next renewal`, `Buffer`, `Wait for renewal`, `In-year`.

**Tests.**
- **Unit** (`licences.spec.ts`), buffer 0. Product Suite: editions S1 $100, S3 $250, S5 $400 (S5 includes Voice); add-on Voice $60; bundle S3+Voice $290. Owned 1,000 S5. Segments: S1 300, S3 150, S3+Voice 50, S5 100, inactive 400. DB: 64 cores at $2,000, alt user $500 × 40 users + base $10,000. CAD: owned 10, active 12 at $1,000.
  - Today **538,000**. Best **164,000**. Saving **374,000**.
  - Steps: harvest **160,000**, downgrade **112,500**, rebundle **5,500**, metric **98,000**, compliance **−2,000**.
  - Suite renewal month 7 and DB month 1 → in-year **235,000**.
  - Moves `[harvest]` only → saving 160,000 − 2,000.
- No member stores a user id (asserted over the job output too).
- **Seed smoke** (sample): < 1 s; `lev.L10.shelf` stays within its range.
- **Route / leak:** as STU-01.
- **UI:** the waterfall renders steps from a fixture; toggling a move re-runs; axe passes.

**Acceptance.** Owned vs used by edition and metric; the cheapest compliant mix with each move's share; compliance exposure; in-year timing. The saving lands on the software lever.

**Risks and assumptions.** Needs are classified upstream (`needed_edition`, or the assigned edition). Bundles cover at most 3 products per segment. Prices are the tenant's where uploaded, else illustrative and labelled `Sample`.

---

## TEL-16 · Network design from scratch

**Story.** As a CIO I see what my WAN would cost if designed today for my sites' real needs (bandwidth, latency, redundancy), which carriers and links it would use, which sites are at risk today, and the gap to my current bill as a lever value.

**Reuse.** INV-01 `inv_site` (its current circuits are the bill), optional `inv_offer`. STU-01 hand-off. Network benchmarks (`market_benchmark` category `network`) for cloud egress references.

**Data.**
- **Site kinds** `domain/src/studies/network/site-kinds.json`: `office, airport, plant, store, warehouse, dc, hub, cloud_region`, each `{mbpsPerUser, minMbps, tier, latencyMs, hub: boolean}`. Examples: office 2.0/50/silver/60; store 1.0/20/bronze/80; plant 1.5/50/silver/60; dc –/1,000/gold/20, hub.
- **Price book** `network/offers.json` (illustrative): carriers `Carrier A`…`Carrier E` plus a `Mobile` backup network. Offers by region and tech with `{mbps tiers, monthly, install, latency_ms, backup_only}`, and `tiers: [{minMonthly, discount}]` per carrier. Tenant `inv_offer` rows replace the book for their carrier and region. The study then shows `Your prices`, else `Sample prices`.
- **Defaults** `network/defaults.json`: `{maxCarriers: 3, backupShare: 0.25, coreShare: 0.3, carrierCap: 0.7}`.
- **Hand-off** `network/handoff.json`: `{lever: 'L13', var: 'lev.L13.pct', target: 'lev.rr[L13]', ot: 'lev.L13.ot_pct'}`. Basis node `lv.net`.
- **Sample:** `network/sample.json` gives a site mix per 1,000 users. Its current circuits are priced at the book list price × 1.25, scaled so that the bill = `lv.net`.

**Tier-2 logic** (`solvers/src/studies/network.ts`, problem `network_design`).
- **Need per site:** bw = max(minMbps, users × mbpsPerUser) unless uploaded. Tier from the site or its kind. Latency target from its kind.
- **Feasible designs per site:**
  - `bronze`: one link ≥ bw;
  - `silver`: primary ≥ bw, plus a backup ≥ backupShare·bw of a different tech (any carrier, `backup_only` allowed);
  - `gold`: two links ≥ bw on two different carriers (not `backup_only`).
  - Every non-backup link must have latency ≤ the target.
- **Hubs:** sites with `hub: true` get their own access by tier. The core links every hub pair, sized at coreShare × Σ bw of the sites nearest to each hub (by region), priced from `wave`/`mpls` offers.
- **Search:**
  - Enumerate the carrier sets C with 1 ≤ |C| ≤ maxCarriers, in lexicographic order (5 carriers → 25 sets; 8 → 92). Mobile never counts toward |C|.
  - For each set, a fixed point: discounts d = 0; repeat ≤ 10 times: per site, the cheapest feasible design using carriers in C at discounted prices (per site, precompute the cheapest primary and backup per carrier: O(carriers²) per site), then recompute carrier volumes and discounts; stop when no site changes.
  - Cost the final design exactly. A set is infeasible if any site has no design, or if any carrier exceeds carrierCap of spend when |C| ≥ 2. The minimum-cost feasible set wins; ties go to the lexicographically first set.
  - If no set is feasible, return the set with the fewest unserved sites (ties: cheapest, then lexicographic), with `unserved` listed (`status: 'infeasible'`).
- **Results:** designed run cost per year; one-time = install of every link not identical (carrier, tech, mbps) to a current circuit at that site; current bill = Σ circuits × 12; gap = bill − designed; `atRisk` = sites whose current circuits fail their tier; carrier shares; per-site design.
- **Hand-off:** `lev.rr[L13]` = max(0, gap), oneTime = install.
- **Complexity:** sets ≤ 92 × iterations ≤ 10 × sites ≤ 5,000 × 64 ≈ 300M simple operations. Quick path up to ~500 sites (< 1 s), else the worker job with progress per carrier set and trace `{iter: set index, objective, bestSoFar}`. Deterministic.

**API.** Problem `network_design`. Params `{data, catalog?, tiers?: Record<siteKind, 'gold'|'silver'|'bronze'>, maxCarriers?: 1..5, latencyMs?: Record<siteKind, number>, mbpsPerUser?: Record<siteKind, number>, carrierCap?}`. Detail: base + `{bill, designed, oneTime, gap, atRisk: [{site, label, reason}], unserved, carriers: [{carrier, share, monthly}], sites: [{site, label, kind, lat?, lon?, region, tier, links: [{carrier, tech, mbps, monthly, role: 'primary'|'backup'|'second'}]}], prices: 'tenant'|'sample'}`.

**UI.**
- **First 10 seconds (step 3):**
  - Hero `$7.9M/yr` with the label `Designed` and the muted `vs $10.4M today`; delta chip `−$2.5M`.
  - Chart: **`ui/charts/sitemap`** (new, presentational). An equirectangular dot plot with no base map and no external tiles. Dots are coloured by tier (gold `accent`, silver `ink2`, bronze `ink3`); at-risk sites get a warn ring; hubs are larger; core links are hairlines. Sites without coordinates sit on a ring around their region's centroid. Hover shows the site's label and links.
  - KPIs: `Sites at risk` (warn icon), `Carriers` (n, with a share bar), `One-time`.
- **Step 1:** `Sites` card (with the count of circuits) and an optional `Prices` card (`Sample prices` chip until uploaded).
- **Step 2:**
  - a compact matrix `Redundancy`: one row per site kind present, each with a segmented `Gold | Silver | Bronze`;
  - `Max carriers` stepper;
  - `Latency` segmented `Tight | Normal | Relaxed` (× 0.75 | × 1 | × 1.5 of the kind targets).
  - `More`: Mbps per user per kind, carrier cap.
- **Copy:** `Network`, `Network design`, `Designed`, `today`, `Sites at risk`, `Carriers`, `One-time`, `Redundancy`, `Gold`, `Silver`, `Bronze`, `Max carriers`, `Latency`, `Tight`, `Normal`, `Relaxed`, `Sample prices`, `Your prices`.

**Tests.**
- **Unit** (`network.spec.ts`). Sites A gold 100 Mbps, B silver 50 (backup 25 %), C bronze 20. Carrier X MPLS 100/50/20 = $1,000/$600/$350; carrier Y DIA 100/50/20 = $700/$400/$250; Mobile LTE 25 Mbps $80 (backup only). Tier: ≥ $1,200/month → 10 %. Install $500 per new link. maxCarriers 2, carrierCap 1. Today: A = 2 × X100 (same carrier: gold at risk), B = X50, C = X20.
  - Design: A = X100 + Y100, B = Y50 + LTE, C = Y20.
  - Y = 1,350 → discounted **1,215**. Designed **2,295**/month = **27,540**/yr.
  - Bill **35,400**/yr. Gap **7,860**. One-time **2,000** (4 new links). `atRisk = [A]`.
  - maxCarriers 1 → `infeasible`, unserved [A].
  - Reordering sites gives the identical design.
- **Seed smoke** (sample, AA): designed ≤ bill; the hand-off moves `lev.L13.pct` within range; < 1 s for the sample size.
- **Job:** 2,000 generated sites run as a worker job with progress events and finish < 10 s.
- **Chart:** `sitemap.test.tsx` renders dots and rings and contains no external URL.
- **Route / leak:** as STU-01. Tenant B's `inv_offer` is never used under A.
- **UI:** the tier matrix edits params; the risk KPI shows the warn tint; axe passes.

**Acceptance.** A from-scratch design meeting each site's bandwidth, latency and redundancy, with carriers, cost, one-time, sites at risk today, and the gap as the network lever's value.

**Risks and assumptions.** Access plus a hub mesh only (no traffic matrix). Prices are illustrative until a price book is uploaded, and labelled as such. Latency comes from tech and region typicals, not measurement.

---

## SLB-15 · Sale-and-leaseback optimiser (bold variant: infrastructure-as-a-service carve-out)

**Story.** As a CFO-facing CIO I see how much cash our owned IT assets could raise now, the NPV cost of raising it, the tax effect, the first-year P&L hit, and the covenant headroom before and after. I can set a cash target. The bold variant prices selling a whole asset family to a provider and buying it back as a service.

**Reuse.** INV-01 `inv_asset` with DEV-17's class catalog (`residual` as the FMV curve, `lease.lrf`, `book_life`, `tax_life`). `solveLp` (`solvers/src/quant/lp.ts`). `annuityFactor`. Engine nodes for the finance defaults.

**Data.**
- **Defaults** `domain/src/studies/leaseback/defaults.json`: `{terms: [24, 36, 48], ends: ['buyback', 'refresh'], haircut: 0.05, discountRate: 0.06, taxRate: 0.25, covenant: {cap: 3.0, leaseIsDebt: true, leaseInEbitda: false}, cashTarget: 'max', maxBookLoss: null, carveOut: {families: ['dc', 'facility'], haircut: 0.15, servicePremium: 0.10}}`.
- **Finance map** `leaseback/finance-map.json`: `{ebitda: 'pl.ebitda[fy27]', netDebt: 'pl.net_debt[fy27]', taxRate: 'corp.cash_tax[fy27]' (÷100)}`. A missing cell → the default, and step 2 shows the field for the user to fill. Nothing is AA-specific in code: the map is data.
- **Carve-out service prices**: `leaseback/service.json` maps class → `{unit: 'server-month'|'TB-month'|'device-month', unitsPerAsset, benchmark?: id, price?}`. Example: `server_x86 → benchmark aws-ec2-m7i-xlarge-ri-3yr-standard-noupfront × 730 h`. The tenant's effective benchmark is used.
- **Hand-off** `leaseback/handoff.json`: `cash: [{var: 'corp.slb', member: 'fy27'}]` (proceeds, $M). The IT run-cost change has no model input, so it is shown and listed in `unmapped` (`IT run-cost change is shown, not written`).
- **Sample:** `leaseback/sample.json` = DEV-17's sample fleet plus a DC estate per 1,000 users, scaled so that the DC estate's replacement value = 3 × `lv.dc_capex`.

**Tier-2 logic** (`solvers/src/studies/leaseback.ts`, problem `leaseback`). Cohorts i (class × year, owned only), horizon = the longest chosen term in years, flows at year ends, proceeds at t₀. For option o of cohort i, the cash flows **relative to Hold**:
- **Hold** = 0 by definition. Hold's own flows are maintenance (identical under a net lease, so it cancels), the tax depreciation shield `t·tax_wdv/remaining_tax_life` per year, and the residual. These enter the other options as lost or regained items.
- **SLB(τ, end):**
  - t₀: proceeds `P = count·price·residual[age]·(1 − haircut)`; tax on the gain `t·(P − tax_wdv)`; net cash `P − t·(P − tax_wdv)`;
  - years 1..τ/12: lease `L = 12·P·lrf[τ]`, after tax `−(1−t)·L`, and the lost shield `−t·tax_wdv/remaining_tax_life` (capped at the remaining life);
  - end `buyback`: `−FMV_end + t·FMV_end` (the buyback price becomes a new tax basis, credited at once: a simplification);
  - end `refresh`: the asset is returned, and new kit is leased at `price·lrf[τ]` for the rest of the horizon. Hold's replacement capex that falls inside the horizon is avoided (+).
  - Book gain or loss = `P − nbv` (year-1 P&L).
- **Carve-out** (family level, when enabled): sell every owned cohort of the family at `residual·(1 − carveOut.haircut)`. Then pay `service units × unit price × (1 + servicePremium)` per year, and avoid the family's maintenance, energy and replacement capex (from the DEV-17 cost model), with taxes as above. Reported as a column, not mixed into the cohort choice.
- **Covenant:**
  - headroom = cap·EBITDA′ − netDebt′;
  - netDebt′ = netDebt − Σ net cash + (leaseIsDebt ? Σ PV(lease at r) : 0);
  - EBITDA′ = EBITDA − (leaseInEbitda ? Σ L₁ : 0).
- **Choice:** a multiple-choice knapsack. x_{i,o} ∈ [0,1], Σ_o x_{i,o} = 1 per cohort.
  - `cashTarget: 'max'` (default: the question a CIO opens this study with): maximise Σ cash·x, then, with cash fixed at its optimum − 1e-9 relative, maximise NPV (a second LP);
  - `cashTarget: number` ($M): maximise Σ NPV_{i,o}·x subject to Σ cash·x ≥ the target;
  - both subject to:
  - headroom′ ≥ 0;
  - Σ max(0, −book)·x ≤ maxBookLoss (if set).
  
  Solve the LP relaxation with `solveLp`. At most 3 cohorts end fractional (one per side constraint). Enumerate their options (≤ 7³ = 343 combinations) with the rest fixed, and keep the best feasible. Report `gap` = LP bound − chosen objective. A target that cannot be met → `status: 'infeasible'` with `maxCash` reported.
- **Outputs:** three plans side by side: `Hold`, `Leaseback` (the optimiser's), `Carve-out` (if enabled). Each with `cashNow`, `npv`, `pnlY1`, `headroom` (before → after), `itRunDelta` (Y1 lease + service − avoided maintenance and capex) and `implicitRate` (the IRR of the differential flows, by bisection on [−0.5, 1]).
- **Hand-off ask:** `cash` = the chosen plan's net cash now in $M, added to `corp.slb[fy27]`.
- **Complexity:** cohorts ≤ 500 × 7 options → an LP of 3,500 columns × ~500 rows. That is too big for a dense tableau, so **aggregate first**: cohorts of the same class are merged into ≤ 4 age bands (0–1, 2–3, 4–5, 6+). That gives ≤ 80 cohorts × 7 = 560 columns × 83 rows: < 200 ms. Quick path. Deterministic (Bland's rule).

**API.** Problem `leaseback`. Params `{data, catalog?, terms?, ends?, cashTarget?: 'max' | number ($M), maxBookLoss?: number|null, covenant?: {cap?, leaseIsDebt?, leaseInEbitda?, ebitda?, netDebt?}, taxRate?, discountRate?, carveOut?: {enabled, families?, haircut?, servicePremium?}}`. Detail: base + `{plans: {hold, leaseback, carveOut?}: PlanFigures, cohorts: [{class, band, count, nbv, fmv, choice: {option, term?, end?}, cash, npv}], covenant: {cap, ebitda, netDebt, before, after}, gap, maxCash}`.

**UI.**
- **First 10 seconds (step 3):**
  - Hero `Cash now $38M`, with the muted `NPV −$4.1M · 7.9% implied`.
  - Chart: a covenant headroom gauge (`ui/charts/gauge`), before → after, with the cap marker.
  - KPIs: `P&L year 1`, `IT run-cost`, `Headroom`.
  - Under them, a three-column compare `Hold · Leaseback · Carve-out` with rows `Cash`, `NPV`, `P&L Y1`, `Headroom`, `IT run`. The carve-out column has a `Bold` chip.
- **Step 1:** the `Assets` card (owned count, NBV) and `Finance` facts (EBITDA, net debt, tax rate: each shows the source chip `Model` or `Set`, editable inline).
- **Step 2:** `Cash target` as `Max | Amount` (Amount reveals a $M stepper); `Terms` chips 24 · 36 · 48; `End` chips Buyback · Refresh; `Carve-out` toggle. `More`: covenant cap, lease counts as debt, lease in EBITDA, haircuts, discount rate, max book loss.
- **Step 4:** the row `Sale-leaseback proceeds · FY2027 · $300M → $338M`. Instead of `Net` (unchanged by design), the before → after line shows `Net debt` from the finance map's cell. A muted note says that IT run-cost is shown, not written.
- **Copy:** `Leaseback`, `Asset leaseback`, `Cash now`, `NPV`, `implied`, `P&L year 1`, `IT run-cost`, `Headroom`, `Hold`, `Carve-out`, `Bold`, `Cash target`, `Terms`, `End`, `Buyback`, `Refresh`, `Model`, `Set`.

**Tests.**
- **Unit** (`leaseback.spec.ts`; r = 0.06, t = 0.25, haircut 0.05, lrf 0.03 per month, term 36, end buyback, tax shield over 3 years, AF₃ = 2.673012).
  - Cohort 1: servers, 100 × $10,000, FMV share 0.50, NBV 600,000, tax WDV 400,000, FMV share at buyback 0.15:
    - P **475,000**, tax **18,750**, cash **456,250**;
    - lease **171,000**/yr; book **−125,000**;
    - NPV **−70,121.35**; lease liability **457,085.04**.
  - Cohort 2: storage, 50 × $4,000, FMV 0.60, NBV 160,000, WDV 120,000, FMV at buyback 0.25:
    - cash **115,500** (tax credit 1,500);
    - NPV **−24,991.15**; liability **109,700.41**.
  - Covenant (EBITDA 4,000,000, net debt 10,000,000, cap 3, lease is debt): headroom before **2,000,000**; cohort 1 only → **1,999,164.96**.
  - Cash target 400,000 → leaseback cohort 1 only (NPV −70,121.35). Target 500,000 → both (cash **571,750**, NPV **−95,112.50**). `max` → both. Target 600,000 → `infeasible`, `maxCash` 571,750.
  - LP and repair give an integral choice; same input → identical output.
- **Carve-out unit:** one class, a service price chosen so that the service equals the avoided run cost → `itRunDelta` = 0 and NPV = proceeds-driven only.
- **Seed smoke** (sample): finance defaults read from `pl.ebitda[fy27]` and `pl.net_debt[fy27]` when present; the hand-off adds to `corp.slb[fy27]` within [0, 1500]; < 1 s.
- **Route / leak:** as STU-01.
- **UI:** the compare renders three columns; the carve-out toggle adds the column; the gauge shows before and after; axe passes.

**Acceptance.** Sell, hold or leaseback per asset band, with term and end option. Cash now, tax, P&L, NPV, implied rate and covenant headroom, under an optional cash target. A priced carve-out variant. Cash reaches the shareholder view through `corp.slb`.

**Risks and assumptions.**
- FMV curves and lease rate factors are illustrative.
- Tax treatment is simplified (immediate basis credit on buyback; straight-line tax life).
- The lessee keeps maintenance (net lease).
- Covenant definitions differ by agreement, hence the two toggles.
- SLB is financing, not savings: it never counts as study-backed savings, and the CIO test net is unchanged by design.

---

## LOC-24 · Location strategy optimiser

**Story.** As a CIO I see the best delivery footprint per role family over 3–5 years: where to grow, where to shrink, when to grow or hold the GCC. It weighs rates, wage inflation, attrition, time-zone overlap, language, talent depth, tax and transfer-pricing uplift, and concentration. Year 1 lands on the location levers.

**Reuse.**
- Market benchmarks (`market_benchmark` 0009, categories `labor` and `offshore`, with the tenant's `bmk_override`) for rates and GCC wage inflation.
- SSS-01's captive parameters (`strategy-defaults.json` `captive.transition_cost_pct`, `transition_months`) for knowledge-transfer cost.
- CAP-01: `Check staffing` starts a capacity-aware `wave_plan` run on the draft after the apply (wiring only, as CAP-01 does for `min_risk_mix`).
- `solveLp`, STU-01 hand-off.

**Data.**
- **Locations** `domain/src/studies/location/locations.json` (illustrative, generic, editable per run):
  - `[{id, label, country, channel: 'employee_onshore'|'contractor_onshore'|'si_offshore'|'captive'|'vendor_nearshore'|'vendor_offshore', utcOffset, language: 1..5, talentShare (max hires per year ÷ today's total heads), attrition, wageInflation | {benchmark}, uplift (tax, transfer-pricing markup and non-recoverable taxes, as a share of cost), hireCost, severance, rate: Record<family, number | {benchmark, multiplier}>, productivity: Record<family, number>, home?: true}]`.
  - Defaults: US employee (home), US contractor, India SI, India GCC, Poland nearshore vendor, Mexico nearshore vendor, Philippines captive.
  - The India GCC rate uses `offshore-india-software-developer-i-median-salary` × multiplier, and its wage inflation uses `offshore-india-gcc-projected-salary-hike-2025`. US dev uses `bls-oews-15-1252-software-developers-median-annual` × load.
- **Role families** `location/families.json`: `dev, run, service_desk, data, security, pm_arch`, each `{label, icon, split: share of today's heads per channel, overlap?: {hours, share}, onshoreMin?: share, language?: min}`. Examples: pm_arch `onshoreMin 0.6`; service_desk `language 4`; dev `overlap {3h, 0.5}`.
- **Today** from engine cells on the scenario (data map `location/today-map.json`): `employee_onshore ← hc.us`, `captive ← hc.gcc`, `contractor_onshore ← lev.L01.on1`, `si_offshore ← lev.L01.off1`. Split across families by `split`. A missing cell → 0 with a warning.
- **Defaults** `location/defaults.json`: `{horizon: 5, concentrationCap: 0.5 (per non-home location), discountRate: 0.08, demandGrowth: 0, allowSeverance: true}`.
- **Hand-off** `location/handoff.json` (year-1 moves by channel pair):
  - `contractor_onshore→captive` → `{lever: 'L03', var: 'lev.L03.pct', target: 'lev.L03.h'}`;
  - `si_offshore→captive` → `{lever: 'L04', var: 'lev.L04.pct', target: 'lev.L04.h'}`;
  - `employee_onshore→captive` (beyond attrition) → `{lever: 'L05', var: 'lev.L05.rel', target: 'lev.L05.r'}`.
  - Every other pair → `unmapped` (`Moves to <location> stay in the study`).

**Tier-2 logic** (`solvers/src/studies/location.ts`, problem `location_plan`). Families f ≤ 6, locations ℓ ≤ 8 (method caps), years y = 1..Y (Y ≤ 5).
- **Variables** (all ≥ 0): `up[f,ℓ,y]` hires (replacement hires included) and `sev[f,ℓ,y]` reductions with severance.
- **Attrition is forced**, not chosen: every year a location loses `attrition[ℓ]` of last year's heads. So `h[f,ℓ,y] = (1−a_ℓ)·h[f,ℓ,y−1] + up − sev`. Substitute `h[f,ℓ,y] = (1−a_ℓ)^y·h0 + Σ_{t≤y} (1−a_ℓ)^{y−t}·(up_t − sev_t)` everywhere, so there are no balance rows. High-attrition locations pay for replacement hires; that is how attrition enters the cost.
- **Constraints:**
  - demand: Σ_ℓ prod[ℓ,f]·h[f,ℓ,y] ≥ D[f]·(1+g)^y, where D[f] = Σ_ℓ prod·h0;
  - h ≥ 0;
  - sev[f,ℓ,y] ≤ (1−a_ℓ)·h[f,ℓ,y−1] (cannot sever more than are there), and sev = 0 when `allowSeverance` is false;
  - talent: Σ_f up[f,ℓ,y] ≤ talentShare[ℓ]·H0 (bound when there is one family, else a row);
  - concentration: Σ_f h[f,ℓ,y] ≤ cap·Σ_{f,ℓ'} h[f,ℓ',y] for non-home ℓ;
  - time zone: Σ_{ℓ: overlap(ℓ) ≥ hours} h[f,ℓ,y] ≥ share·Σ_ℓ h[f,ℓ,y], with overlap(ℓ) = max(0, 8 − |utcOffset_ℓ − utcOffset_home|);
  - onshore minimum: the same form over `employee_onshore` and `contractor_onshore` locations;
  - language: the upper bound of h is 0 where language < the family's minimum (applied to `up`, and h0 there is flagged in warnings);
  - disallowed locations: up = 0.
- **Objective** (minimise): Σ_y δ^y [ Σ h·rate[f,ℓ]·(1+w_ℓ)^y·(1+uplift_ℓ) + up·(hireCost_ℓ + kt[f]) + sev·severance_ℓ ], where δ = 1/(1+r) and kt[f] = the SSS-01 captive `transition_cost_pct` mode × the family's home rate: the ramp-up and knowledge-transfer cost of any new hire. `solveLp` maximises the negative.
- **Status quo** = h0 held in place: attrition replaced every year at hireCost, at the inflated rates. Saving per year = status quo − plan. NPV at r.
- **Binding:** rows with slack < 1e-7·(1+|b|) → chips (`Talent · India GCC`, `Cap 50% · Poland`, `Time zone · dev`).
- **GCC path:** per year, Δ heads in `captive` locations.
- **Hand-off:** year-1 moves per channel pair = min(source reduction, target growth), shared in proportion to their totals. A source reduction is attrition not replaced plus `sev`. Each mapped pair's heads → its target node. `employee_onshore` counts only `sev` (moves beyond attrition).
- **Complexity:** 6·8·5·2 = 480 columns; rows ≈ 240 (h ≥ 0) + 240 (sev ≤ heads) + 40 (concentration) + 30 (demand) + ≤ 60 (zone and onshore) + 40 (talent) ≈ 650. Dense tableau ≈ 0.9M cells, about 1–2k Bland pivots: 2–5 s. **Worker job** with progress (phase 1 / phase 2 pivots ÷ an estimate) and trace. `MAX_PIVOTS` reached → `status: 'limit'` with tier 2's message `Too many locations: deselect some`. Deterministic.

**API.** Problem `location_plan`. Params `{catalog?, horizon?: 3|4|5, locations?: string[] (included; home always), concentrationCap?: 0.2..1, allowSeverance?: boolean, demandGrowth?: −0.1..0.2, overrides?: Record<locationId, {rate?: Record<family, number>, wageInflation?, attrition?, talentShare?}>, split?: Record<family, Record<channel, number>>}`. Detail: base + `{years: [{year, cost, statusQuo, saving, heads: Record<locationId, number>}], families: [{family, label, today: Record<loc, n>, end: Record<loc, n>}], gccPath: number[], npv, cumulative, binding: [{kind, ref, label}], moves: [{from, to, year, heads}]}`.

**UI.**
- **First 10 seconds (step 3):**
  - Hero `Save $46M over 5 years` with the muted `NPV $33M`.
  - Chart: stacked bars of heads per location per year (Today, Y1..Y5), using `ui/charts/monthly` in its stacked mode with year labels from tier 2. Location colours come from the categorical token ramp; the home location is always the bottom band.
  - KPIs: `GCC` as a path of chips `+120 · +80 · 0 · 0 · −10`, `Year-1 saving`, `Binding` (the first chip, then `+2`).
- **Step 1 (`Today`):** a single stacked bar of today's heads by family and location, read from the model, labelled `From your model`; `Edit split` opens a family × channel share grid (steppers). No upload.
- **Step 2:** `Horizon 3 | 4 | 5`; `Locations` chips with flag-free monograms (the country code text; home pinned and not removable); `Max per location` stepper (%); `Severance` toggle. `More`: per-location rate, inflation, attrition and talent, each showing its benchmark chip when linked; demand growth.
- **Step 4:** the hand-off rows for L03, L04 and L05 for year 1; muted `Moves to Poland stay in the study`; secondary button `Check staffing` (CAP-01).
- **Copy:** `Footprint`, `Delivery footprint`, `Save {v} over {n} years`, `GCC`, `Year-1 saving`, `Binding`, `Today`, `From your model`, `Edit split`, `Locations`, `Max per location`, `Severance`, `Check staffing`, `Talent`, `Cap`, `Time zone`.

**Tests.**
- **Unit** (`location.spec.ts`). One family `dev`, demand 100 onshore-equivalent, growth 0, r = 0, kt 0, uplift 0. US home: rate 150k, w 3 %, prod 1, attrition 10 %, hire 20k, severance 50k. IN captive: rate 50k, w 10 %, prod 0.8, attrition 15 %, hire 5k, talent 40/yr. Today US 100, IN 0. Cap 0.6 on IN.
  - Status quo: US held at 100, 10 replacement hires a year at 20k: **15,650k** (Y1), **16,113.5k** (Y2).
  - Y1: US **68** (10 attrition, 22 severed), IN **40** (talent binds); cost **14,006k** → saving **1,644k**.
  - Y2: IN keeps 34 after attrition and hires **34.1818**; US **45.4545** (61.2 after attrition, **15.7455** severed), IN **68.1818** (the cap binds); cost **12,316.59k** → saving **3,796.91k**.
  - Binding: Y1 `Talent · IN`, Y2 `Cap · IN`.
  - Hand-off: Y1 `employee_onshore→captive` beyond attrition = **22** heads → target `lev.L05.r`.
  - `allowSeverance: false` → Y1 US **90**, IN **12.5**.
- Same input → identical output. P(LP) status `optimal`.
- **Seed smoke** (AA model; today from the model cells): the job finishes < 10 s; heads meet demand every year; the hand-off keeps L03, L04 and L05 within range.
- **Route / leak:** as STU-01. Benchmark-linked rates use the caller's `bmk_override` only (two-tenant fixture with different overrides gives different rates).
- **UI:** the stacked bars render; location chips toggle params; `Check staffing` starts a `wave_plan` run with `useCapacity`; axe passes.

**Acceptance.** A 3–5 year footprint per role family under all listed factors, with the GCC grow/hold/shrink path, binding constraints, cost and NPV. Year 1 lands on the location levers. Every rate traces to a benchmark or a visible default.

**Risks and assumptions.**
- Heads are continuous (rounded for display).
- Overlap uses a fixed 8-hour day.
- Productivity factors are per location and family, and illustrative.
- Only GCC-bound moves map to levers in this model version. Nearshore vendor moves are shown and not written.
- One family split per channel is a simplification until tenants upload a role inventory (later item).

---

## Assumptions (owner can overrule)

1. **One new rail item (`Studies`)** groups the five data-driven studies. The worst-case plan is a mode of the Quant lab's bad-year panel. The rail gets three bands instead of losing items.
2. **One importer** for sites, assets, licences, usage and price quotes. It stores aggregates only: no names, e-mails or user ids, and the raw file is deleted after apply.
3. **Studies replace a lever's assumption**, they do not add to it: the lever's run-rate is set to the study's evidence-based figure. Timing stays with the user and the wave planner.
4. **Sample data** for a tenant without uploads is generated from illustrative per-1,000-user mixes, scaled to that tenant's own pool spend, and always labelled `Sample`.
5. **Leaseback is financing, not savings.** It moves `corp.slb` (cash, shareholder view) and never counts as study-backed savings.
6. **Prices, curves and location factors are illustrative** until a tenant uploads its own or overrides a benchmark. No real carrier, publisher or maker is named in defaults.
7. **Worst-case Γ defaults to 2** families at once, editable from 1 to 3.
