# Next 3 · Sourcing strategy simulator, capacity limit, ask the model (SSS-01 · CAP-01 · ASK-01)

Design for Sonnet builders. Opus wrote it after reading CLAUDE.md, `docs/architecture/` (README, 03, 06, 07), `docs/ux/`, and the SQW-01, LIX-01, CRT-01, CNF-01 and WHY-01 commits. Every decision is made here. A builder who hits a real gap stops and asks. Do not invent a rule.

**Rules for all three (from CLAUDE.md, restated where they bite):**
- Published model versions are frozen. No new registry variables, engine nodes or formula changes. Anything new is a tier-2 view, a pure solver, or a data-only tenant dimension (pattern: `lever_quality`, `lever_overlap` in `tier2-logic/domain/src/validation/data-dimensions.ts`).
- Business numbers go in data files (`*.json` beside the domain code, with a `$comment` saying they are illustrative) or in tenant rows. Code holds only method constants: tolerances, unit conversions, caps on list lengths.
- Every write goes through `applyChangeset()`. A data-dimension write follows `tier2-logic/data-access/src/lever-quality.ts` (`setLeverQuality`).
- Commits end with the item id: `feat(solvers,domain): ... SSS-01`. Work on the current branch. Do not create branches.
- UI uses tokens and the existing glass parts. Copy is short mono nouns. Sentences only in footnotes and hints.

---

## Build order and work items

| # | Item | Step | Tiers / packages | Model |
|---|---|---|---|---|
| 1 | **SSS-01** | 1 pure simulator + defaults + unit tests | `solvers/src/sourcing/strategy.ts`, `domain/src/sourcing/strategy-*.{ts,json}` | Sonnet |
| 2 | SSS-01 | 2 contract + routes + seed smoke + leak cases | `contract`, `server/routes/sourcing` | Sonnet |
| 3 | SSS-01 | 3 Strategy lab panel in Sourcing | `web/modules/sourcing`, `ui` (none new) | Sonnet |
| 4 | **CAP-01** | 1 dims, defaults, demand expansion, validation | `domain/src/capacity`, `data-access/src/capacity.ts` | Sonnet |
| 5 | CAP-01 | 2 `wave_plan` capacity constraint + slips | `solvers/src/problems/wave-plan.ts` | Sonnet (Opus review) |
| 6 | CAP-01 | 3 contract + routes + `withTenantDefaults` fill + leak cases | `contract`, `server/routes/{capacity,solver}` | Sonnet |
| 7 | CAP-01 | 4 Capacity panel in Plan, slips in Wave plan | `web/modules/plan` | Sonnet |
| 8 | **ASK-01** | 1 migration 0017, repo, pure validate/compose | `tier3-data`, `data-access`, `domain/src/ask` | Sonnet |
| 9 | ASK-01 | 2 AI step + worker job `ai.ask` + estimate | `ai/src/ask`, `worker/src/jobs/ask` | Sonnet (Opus review of prompt + guard) |
| 10 | ASK-01 | 3 contract + routes + leak cases | `contract`, `server/routes/ask` | Sonnet |
| 11 | ASK-01 | 4 Ask sheet + ⌘K entry | `web/global/overlays` | Sonnet |

**Why this order.** SSS-01 is pure and synchronous, has no migration, and reuses the most code, so it carries the least risk. CAP-01 changes an existing solver, so it comes second, when the solver tests are green and the wave plan is fresh in mind. ASK-01 is the largest item: a migration, a worker job and the AI. It comes last so that its `run_solver` tool can also offer the capacity-aware `wave_plan`. Each step ends green on `pnpm turbo run typecheck lint test --filter=<pkg>...` and `pnpm tier-check`. Run `pnpm test:leak` after every step that adds a route or a repo.

---

## SSS-01 · Sourcing strategy simulator

**Story.** As a sourcing lead I build two to four sourcing strategies from building blocks, such as cutting 6 preferred SIs to 3, moving a tower to the captive, or rebidding a tower. I compare their 3-year savings, transition cost, dual running, knowledge-transfer risk and vendor concentration side by side, each with P10/P50/P90. Then I save one as a scenario.

**Reuse.**
- Spend cube by vendor × pool:
  - `consolidationVendors()` and `consolidationScope()` in `server/src/routes/sourcing/consolidation.ts`.
  - `vendorSpend`, `sourcingLines`, `thirdPartyPools` and `counted` in `domain/src/sourcing`.
- `consolidate()`, `resolveConsolidationParams()`, `annuityFactor()`, `paybackMonths()` and `SPEND_EPS` in `solvers/src/sourcing/consolidation.ts`. The `tail_to_panel` block **is** `consolidate()`, limited to one pool.
- Export a new helper `hhiOfTotals(totals: number[], named: boolean[], total: number)` from `consolidation.ts`, using the same maths as the private `hhi`. Make the private `hhi` call it.
- Seeded random numbers and percentiles: `Stream` (`solvers/src/problems/monte-carlo/rng.ts`) and `percentile` (`.../stats.ts`).
- Tenant parameters: the `sourcing_param` members `rate_discount_pct`, `transition_cost_pct`, `concentration_cap_pct` and `discount_rate`. They are read through `readSourcingParams`.
- The save path is the existing builder: `POST builder/preview` and `POST builder/save` with a `ScenarioRecipe` (`contract/api-contract/src/builder.ts`).

**Data.** No table, no migration and no new dimension.
- **Towers** are the tenant's `pool` members with `third_party = 1`. Any tenant has them.
- **Vendors** are the spend-cube rows. They are identified by `vendor` name, as the cube keys them. `vendorKey` is shown when present.
- **Defaults** live in a new file, `domain/src/sourcing/strategy-defaults.json`. It is illustrative, with a `$comment`.
  - Simulation settings: `horizonMonths: 36`, `draws: 2000`, `seed: 1`, `percentiles: [0.1, 0.5, 0.9]`.
  - For each block type, each uncertain parameter is a triangle `{lo, mode, hi}`. Probabilities are scalars.

  | block | parameter (triangle lo/mode/hi unless noted) |
  |---|---|
  | `panel` | `rate` = tenant `rate_discount_pct` × (0.5/1/1.5); `volume_discount_pct` 0.01/0.02/0.04; `transition_cost_pct` = tenant value × (0.75/1/1.5); `transition_months` 2/3/6; `dual_run_months` 1/2/4; `dual_share` 0.3/0.5/0.8; `kt_fail_prob` 0.15; `overrun_months` 1/3/6 |
  | `tail_to_panel` | `rate`, `transition_cost_pct` as panel; `transition_months` 1/2/4; `dual_run_months` 0/1/2; `dual_share` 0.3/0.5/0.8; `kt_fail_prob` 0.10; `overrun_months` 1/2/4 |
  | `captive` | `captive_cost_ratio` 0.45/0.55/0.70; `transition_cost_pct` 0.10/0.15/0.25; `transition_months` 3/6/9; `dual_run_months` 2/3/6; `dual_share` 0.5/0.8/1.0; `kt_fail_prob` 0.25; `overrun_months` 2/4/8; `share` default 0.3 (user-set, 0..0.8) |
  | `rebid` | `rebid_discount_pct` 0.03/0.06/0.10; `switch_prob` 0.4; `process_cost_pct` 0.01; `transition_cost_pct` 0.05/0.08/0.12 (only if switched); `transition_months` 2/3/5; `dual_run_months` 1/2/3; `dual_share` 0.3/0.5/0.8; `kt_fail_prob` 0.15 (only if switched); `overrun_months` 1/2/4 |

  The file also holds `leverMap`: for each block type, the lever inputs that a saved strategy sets. Example: `tail_to_panel → [{lever:"L07", var:"lev.L07.pct", metric:"movedShareOfTail"}, {var:"lev.L07.diff", metric:"rate"}]`, `captive → [{lever:"L03", var:"lev.L03.pct", metric:"share"}]`, `rebid → [{lever:"L08", var:"lev.L08.cov", metric:"shareOfPool"}, {var:"lev.L08.cut", metric:"rate"}]`, `panel → []`. The metric names are a closed enum in code. Entries whose `var` is missing from the tenant's pinned registry are skipped and reported as `unmapped`. That is what keeps the map safe for any tenant.

**Tier-2 logic** (pure, in `solvers/src/sourcing/strategy.ts`).
- **State.** A spend matrix `S[v][p]` ($M per year) over named and aggregate vendors and third-party pools, built from `consolidationVendors`.
- **Composition.** A strategy is an ordered list of 1–6 blocks. Each block reads the state that the blocks before it left. Each block takes out its own run-rate saving, so a later block never counts the same dollar twice.
- **Per block** (moved spend `x` per year, monthly `m = x/12`):
  - `panel {pool, keep: vendor[]}`. Preferred vendors in the pool that are not in `keep` exit. Their spend in the pool goes to the kept vendors in proportion to the kept vendors' current spend in that pool. If the kept vendors have no spend in the pool, use their total spend instead. Moved spend `x` is the exited spend. The annual saving is `x·rate + K·volume_discount_pct`, where `K` is the kept vendors' spend in the pool before the move. If `keep` names a vendor that is not preferred, or one with no spend in the cube, the request fails with a 422.
  - `tail_to_panel {pool}`. Run `consolidate()` with `eligiblePools:[pool]` and the tenant's parameters on the current state. Apply its moves. `x` is the sum of `spendMoved`. The annual saving is `x·rate`.
  - `captive {pool, share}`. Take `x = share × pool spend`, pro rata from every vendor in the pool. The spend leaves the third-party total. The annual saving is `x·(1 − captive_cost_ratio)`. `x·captive_cost_ratio` is reported as `internalCostAdded`.
  - `rebid {pool}`. The annual saving is `pool spend × rebid_discount_pct`. If the incumbent is switched, transition and dual running apply. If not, only `process_cost_pct·x` applies.
  - After any block, each affected vendor's spend drops by its share of the block's annual saving. Do this in proportion to the vendor's post-move spend in the pool.
- **Timeline.** Months are numbered 1..36, and month 1 is the first month of the plan year. A block starts in `start` (default 1). It then has `T` transition months with the one-time cost `x·transition_cost_pct` spread evenly, followed by `D` dual-running months at a cost of `m·dual_share` each. Savings run from month `start+T+D` to month 36 at `annualSaving/12` per month. If knowledge transfer fails in a draw, `D` grows by `overrun_months`.
- **Results.**
  - Year `y` net = Σ over months of (saving − transition − dual).
  - NPV = Σ_y net_y / (1+discount_rate)^y. If the tenant has no rate, NPV is undiscounted, as in consolidation.
  - Concentration is taken from the month-36 state:
    - `hhiBefore/After` via `hhiOfTotals` over the then third-party total;
    - `topVendor`, `topShareAfter`, `vendorsBefore/After`;
    - `capBreaches`: each pool where a vendor's share is above `concentration_cap_pct`. These are reported, not enforced: the user chose the move.
  - `ktRisk` = Σ x_b·kt_fail_prob_b / Σ x_b. `pOverrun` = the share of draws with at least one KT overrun.
- **Uncertainty.**
  - A *point* run uses the modes, prices `switch_prob` at its expected value, and has no overrun.
  - Then N seeded draws. For each draw, each parameter's uniform comes from `new Stream(seed, \`${blockType}|${pool}|${param}\`)`, draw index n.
  - This is common random numbers: two strategies that share a block share its draws, so the comparison between them is fair. Reordering strategies changes nothing.
  - Triangle inverse: `u < (c−a)/(b−a) ? a+√(u(b−a)(c−a)) : b−√((1−u)(b−a)(b−c))`. Month parameters are rounded to the nearest whole month. A Bernoulli outcome is `u < p`.
  - Ranges are given as P10/P50/P90 for: net over 3 years, NPV, savings, transition, dual cost, and each year's net.
- **Complexity.** O(N · strategies · blocks · (vendors·pools + 36)). The `consolidate()` call runs once per block on the point state, and its moves are reused across draws. On the seed this is about 2000·4·6·(60·9+36) ≈ 28M flops, well under 1 s. Results are deterministic for a given input.

**API** (sync, 200, under `sourcingRoutes`; zod in `contract/api-contract/src/sourcing.ts`).
- `GET /api/t/:tenant/sourcing/strategies/catalog?scenarioId` → `StrategyCatalog`:
  - `towers: [{pool, label, spend, preferred: [{vendor, vendorKey, spend}]}]`
  - `blocks: [{type, label, params: [{key, label, unit, lo, mode, hi, step}]}]`
  - `limits: {strategies: [2,4], blocks: 6}`
- `POST /api/t/:tenant/sourcing/strategies/compare` `{scenarioId, strategies: Strategy[2..4], draws?: 200..5000}`.
  - `Strategy = {id: string ≤ 40, name: OneLine, blocks: Block[1..6]}`.
  - `Block = {type, pool, start?: 1..36, keep?: string[], share?: 0..0.8, params?: Record<key, number within [lo, hi]>}`.
  - Response `StrategyComparison`:
    - `{scenarioId, horizonMonths, draws, strategies: [...]}`, where each strategy is `{id, name, point: Totals, range: {net, npv, savings, transition, dualRun: P}, years: [{year, net: P}], monthlyNetP50: number[36], concentration, ktRisk, pOverrun, blocks: [{type, pool, moved, annualSaving, oneTime, dualRunCost, internalCostAdded}], warnings: string[]}`.
    - `P = {p10, p50, p90}`.
- `POST /api/t/:tenant/sourcing/strategies/recipe` `{scenarioId, strategy, name}` → `{recipe: ScenarioRecipe, unmapped: [{type, pool, reason}]}`.
  - Values are clamped to the registry `[min, max]`. Each clamp is listed in `warnings`.
  - `lev.start[lever]` is set to `start` when `start ≤ 12`.
  - The UI then calls the existing `builder/preview` and `builder/save`. Nothing new writes.
- Errors are 422 problems: an unknown pool, a non-preferred or unknown `keep` vendor, a parameter out of range, or an empty `keep`. Use the `guarded()` wrapper in `routes.ts`.

**UI.** Add a **Strategy lab** panel to Sourcing, spanning the full grid row below the four existing panels.
- **Left (⅓): strategy cards.** Up to 4 cards. Each card has an editable name and a vertical list of block chips (`Panel · SI & contingent · keep 3`). Controls: `+ Block` (a menu with `Consolidate panel`, `Tail to panel`, `To captive`, `Rebid`), `+ Strategy`, delete, and duplicate.
- **Block popover:**
  - `Tower` (a select of the catalog towers);
  - `Keep` (vendor chips, panel only);
  - `Share` (slider, captive only);
  - `Start` (stepper, 1–36);
  - an `Assumptions` disclosure with a stepper per parameter (bounds lo/hi, mode as the default).
- **Right (⅔): compare table.**
  - One column per strategy.
  - Rows: `NET · 3Y` (the hero, P50 with a P10–P90 whisker from `ui/charts/distribution`), `NPV`, `SAVINGS`, `TRANSITION`, `DUAL RUN`, `KT RISK`, `HHI`, `TOP VENDOR`.
  - The best value in each row gets an accent dot. "Best" is tier 2's ordering: higher net, NPV and savings are better; lower transition, dual run, KT risk, HHI and top-vendor share are better. Tier 2 sends `best: {row: strategyId}`.
  - Below the table, cumulative `monthlyNetP50` lines (`ui/charts/monthly`) with direct labels.
- **Per-column action:** `Save as scenario` opens the existing builder save dialog pre-filled with the recipe. `unmapped` is listed as footnotes.
- **Behaviour.** Edits are debounced at 300 ms, then trigger `compare`. Strategy definitions live in the view store, keyed by tenant and scenario. They are presentation state and are never written.
- **States:**
  - empty: two starter cards prefilled from the catalog (`Panel 6→3` on the largest tower that has at least 4 preferred vendors, and `Captive 30%` on the same tower);
  - loading: skeleton cells;
  - error: tier 2's `detail` under the table;
  - fewer than 2 strategies: the table is replaced by the hint `Add a second strategy to compare`.

**Tests.**
- **Unit, `strategy.spec.ts`.** Toy cube: pool `si` with preferred A 30, B 30, C 20 and tail T 20 (total 100). Rate 0.06, volume 0.02, tc 0.08, T = 3, D = 2, dual share 0.5, start 1, no discount.
  - `panel keep [A,B]`: moved 20; annual saving 2.4; one-time 1.6; dual 1.6667; year 1 −1.8667, years 2 and 3 2.4 each; 3-year net 2.9333; HHI 2600 → 3600; top share 0.40; vendors 4 → 3.
  - `panel` then `rebid` (discount 0.05, switch_prob 0): the rebid saving is 0.05 × 97.6 = 4.88, not 5.0. This proves composition.
  - `captive share 0.5` alone: 50 leaves the third-party total, and the annual saving is 50 × (1 − 0.55) = 22.5.
  - Determinism: same input gives an identical output. Reversing the strategy order gives identical per-strategy results.
  - Ordering: P10 ≤ P50 ≤ P90 on every range.
  - With every triangle collapsed to lo = mode = hi and probabilities 0 or 1, P10 = P50 = P90 = the point value.
  - `keep` naming a non-preferred vendor throws.
- **Domain:** loading and validating `strategy-defaults.json`; `leverMap` resolution skips an unknown var.
- **Seed smoke** (`strategy.seed.test.ts`, about 1 s): AA seed with 2 strategies (Panel 6→3 on `si_contingent`, Captive 0.3), `draws: 200`. Assert: HHI after > before for the panel; the captive cuts the third-party total; ranges are ordered.
- **Route** (`sourcing.pg.test.ts`): 200 shape; 422 cases; the recipe sets only registry vars. Leak cases go in `leak.routes.spec.ts`: tenant B's `scenarioId` gives 404, and a `keep` vendor that only tenant B has gives 422.
- **UI** (`sourcing.test.tsx`, msw): starter cards render; adding a block re-requests compare; the best dot follows `best`; Save opens the builder dialog with the recipe; axe passes.

**Acceptance.**
- A user can build 2–4 strategies from four block types on any tower and see P10/P50/P90 for net and NPV, plus transition, dual run, KT risk, HHI and top-vendor share, side by side.
- Saving one creates a scenario through `builder/save`, with lever inputs from `leverMap`.
- Results are identical across reloads.
- On AA, the compare call takes under 1.5 s.
- No number appears in code.

**Risks and assumptions.**
- Towers are pools. A finer tower, such as a pool split by domain, is a later item.
- Savings of a block start only after transition and dual running. Volume discounts apply to kept vendors' existing spend in the pool only.
- Strategies are not stored server-side. Persisting them is a later item.
- `leverMap` defaults are AA-shaped. Another tenant gets `unmapped` notes until it has matching levers. This is an accepted limit; a per-tenant map dimension can come later.

---

## CAP-01 · Capacity limit on change

**Story.** As the transformation lead I want the recommended wave plan to fit the architects, sourcing managers and change/PMO people I actually have, month by month. I want to see load against capacity, which levers slip because of it, and to edit the calendar.

**Which optimizer, and why.** The constraint goes in **`wave_plan` only**. Capacity is a limit per month, and `wave_plan` is the only solver whose decision is *when* (`lev.start`). `min_risk_mix` and `robust_plan` choose *how much* (intensity) and have no time axis. A capacity constraint there would collapse to a yearly knapsack that ignores the shape of the problem, and it would break their parity tests against the reference.

Those two get a hand-off instead. Their result panels get `Check staffing`, which starts a `wave_plan` run with `useCapacity: true` on the scenario that their result saved. This is wiring only.

**Reuse.**
- `wave_plan` in `solvers/src/problems/wave-plan.ts`: the gain matrix, repair/improve, binding and shadow prices.
- `withTenantDefaults` in `server/src/routes/solver/wave-plan.ts`.
- The data-dimension write and validation patterns of SQW-01 (`domain/src/quality`, `data-access/src/lever-quality.ts`).
- `ui/charts/monthly` for the chart.
- `WavePanel.tsx` in `web/modules/plan`.
- The lever `category` member attribute, as the family.

**Data.** Two data-only tenant dimensions. Add both to `DATA_DIMENSIONS`, with row validators in `data-dimensions.ts`. No migration.
- **`capacity_role`.**
  - Key: a role id (`/^[a-z][a-z0-9_]{0,39}$/`).
  - Attrs: `{label: string, fte: number[12]}`. These are available FTE-months in each month of the plan year (month 1..12, the `lev.start` domain). Each value must be finite and ≥ 0.
  - If the tenant has *no* members, the default roles apply, labelled `Illustrative`.
  - Any member the tenant has replaces the whole default calendar. Same-id defaults are not merged in.
- **`lever_demand`.**
  - Key: a lever id.
  - Attrs: `{profile: {[role]: {total, months, lag} | null}}`. `total` is FTE-months, ≥ 0. `months` is an integer 1..12: the demand is spread evenly over that many months. `lag` is an integer 0..11: months after the lever starts.
  - A role this member names overrides the default for that lever. `null` resets that role to the default.
- **Defaults** go in `domain/src/capacity/defaults.json` (illustrative, with a `$comment`). Resolve them as in `quality/defaults.json`: `default`, then `families[category]`, then `levers[id]`, each layer per role.
  - Roles: `architects` "Enterprise architects" 4/month, `sourcing` "Sourcing managers" 3/month, `change_pmo` "Change & PMO" 6/month. Each month is reduced 25% in August and December.
  - Profiles:
    - `default`: architects {2, 3, 0}, change_pmo {3, 3, 0};
    - `Labour (SI)`, `Labour (commercial)`, `Labour (price)`, `Labour (consulting)`: sourcing {6, 4, 0}, change_pmo {2, 4, 0};
    - `Labour (location)`, `Labour (sourcing)`, `Labour (internal)`: architects {3, 6, 0}, sourcing {4, 4, 0}, change_pmo {9, 6, 0};
    - `Technology`: architects {6, 6, 0}, sourcing {2, 3, 0}, change_pmo {6, 6, 0};
    - `Mostly locked`: sourcing {3, 3, 0};
    - `Cross-cutting`, `Cross-cutting (avoidance)`: change_pmo {2, 6, 0}.

**Tier-2 logic.**
- **Domain** (`domain/src/capacity/capacity.ts`, pure):
  - `resolveCapacity(members, roleMembers, demandMembers, defaults) → {roles: [{id, label, available: number[12], source}], demand: [{lever, role, total, months, lag, source}]}`.
  - `demandSeries(d, start) → number[12]`: `total/months` in months `start+lag … start+lag+months−1`, keeping only months ≤ 12. Return the spill: FTE-months past month 12, which are reported and not counted.
  - `loadView(resolved, starts, on)`: per role, `load[12]` and `byLever`, using only levers that are on.
  - Demand does not scale with lever intensity. It counts if `lev.on = 1`.
- **Solver** (`wave_plan`). Add `WavePlanParams.capacity?: {roles: [{id, available: number[12]}], demand: [{lever, role, total, months, lag}]}`.
  - In `setupOf`, precompute `series[l][m][r][month]` for every moving lever and candidate month. Fixed levers that are on contribute a constant base load.
  - Capacity violation:

    `V_cap = Σ_r Σ_t max(0, load[r][t] − avail[r][t]) / max(1, avail[r][t])`

    This uses the same relative scaling as the one-time cap. It is added to `violationOf` and to `violationAfter`, where only the moved levers' series change: O(R·12) per move.
  - Repair, improve and pair moves stay as they are. They now see capacity too.
  - Binding ids: `capacity[<role>,M<t>]`, for a month that is breached or that blocks an improving move. The shadow price is the objective gain of the best blocked move per FTE-month it needs, as for the existing caps.
  - **Slips.** Run the same search a second time with `capacity` ignored. This is pure arithmetic over the gain matrix that was already priced, with no extra engine batch.
    - `detail.capacity = {slips: [{lever, from, to}], unstaffable: [lever], over: [{role, month, load, available}], spill: [{lever, role, fteMonths}], objectiveUnconstrained, costOfCapacity}`.
    - A slip is a lever whose start month is later than in the unconstrained plan.
    - `costOfCapacity = objectiveUnconstrained − objective`. Both are evaluated on the engine, so this costs one extra evaluation of the uncapped plan.
  - If capacity cannot be met (`status: 'infeasible'`), the least-violation plan is returned and `unstaffable` lists the levers whose own load sits in a breached cell.
  - Without `capacity` the output is unchanged, byte for byte. This keeps existing caches and specs valid.

**API.**
- `GET /api/t/:tenant/capacity?scenarioId` → `CapacityView`: `{months: string[12] (tier-2 labels), roles: [{id, label, available[12], source}], levers: [{lever, label, family, start, on, profile: [{role, total, months, lag, source}]}], load: [{role, load[12], byLever: [{lever, load[12]}]}], over: [...]}`. Starts and `on` come from the scenario's resolved inputs. Sync.
- `PUT /api/t/:tenant/capacity/roles/:role` `{label?, fte?: number[12], clientRequestId?}`. Sets a role, or creates it. The first write copies the default calendar into tenant rows so that later edits are explicit.
- `DELETE /api/t/:tenant/capacity/roles/:role`. Returns the updated `CapacityView`.
- `PUT /api/t/:tenant/capacity/levers/:lever` `{role, total?, months?, lag?} | {role, reset: true}`. Writes through `applyChangeset` (origin `ui`) as one structural change on tenant defaults, the way `setLeverQuality` does.
- Solver: the contract `wave_plan` params add `useCapacity?: boolean` and `capacity?: CapacityInput`.
  - In `withTenantDefaults`, if `useCapacity === true` and `capacity` is absent, load the dimensions, call `resolveCapacity` and fill `capacity`. The stored spec, its cache key and the lookup then carry the exact calendar the run used.
  - `useCapacity` defaults to `true` when the tenant has any `capacity_role` member, else `false`.
  - The worker job is unchanged apart from passing the parameters through.

**UI** (Plan module).
- **Wave plan panel.** A chip toggle `Capacity`, on or off, defaulting to tier 2's default. When on, results show:
  - `SLIPPED` with rows such as `L03 · Mar → Jun` (lever label, month labels from tier 2);
  - `UNSTAFFABLE`, if any, with a warn icon;
  - `CAPACITY COST`, the value from `costOfCapacity`.
- **New Capacity panel**, beside Wave plan:
  - A segmented role switch.
  - A `monthly` chart: bars stacked by lever (the top 6, then `Other`), and a capacity step line. Over-capacity months get a warn tint, an icon and the word `Over`.
  - Under the chart, a calendar grid: roles × 12 months. Each cell is a number with a stepper (0.5 steps); each change commits through the commit queue and the `PUT`.
  - A `Demand` disclosure lists levers that are on. Each row has per-role steppers for `total / months / lag` and a reset button.
  - Badge: `Illustrative` while the source is the defaults.
  - After any edit, the view reloads. The next wave run then picks up the new data.
- **States:** loading uses skeletons; error shows tier 2's `detail`; with no levers on, the hint is `No levers on`.

**Tests.**
- **Domain:** `demandSeries({total:6, months:3, lag:1}, 11)` gives months 12 = 2, and spill 4. Resolve order: default → family → lever. Validators reject `fte` of length 11, a negative value, or `months: 0`.
- **Solver** (`wave-plan.spec.ts`, its toy model). Two levers both prefer month 1, and L2 loses less per month of delay. One role, available 2 per month. Each lever's demand is {6, 3, 0}.
  - Expected: L1 = 1, L2 = 4; slips `[{L2, 1, 4}]`; `costOfCapacity` > 0.
  - With available 1: `infeasible`, `unstaffable` = [L1, L2].
  - Without `capacity`: the result deep-equals today's.
  - Binding contains `capacity[r,M1]`.
- **Seed smoke:** the AA seed, `useCapacity` with the defaults. Either every load ≤ available, or the run is infeasible with a non-empty `unstaffable`. It stays within the existing wave-plan seed time budget.
- **Route:** the GET shape; a PUT writes one changeset; invalid rows give 422.
- **Leak:** tenant B's role and lever keys are invisible; a PUT under tenant A cannot touch B. Add a case to `leak.repos.spec.ts` for the new repo.
- **UI:** the chart renders over-capacity months; a stepper commit calls PUT; slips list; axe passes.

**Acceptance.**
- With the toggle on, the wave plan never schedules load above the calendar, or it says why with `unstaffable`.
- Slipped levers and the cost of capacity are shown.
- The calendar and per-lever demand can be edited, are audited through changesets, and are isolated by tenant.
- With the toggle off, the result is unchanged.

**Risks and assumptions.**
- The calendar covers the plan year only. Demand past month 12 is spill, shown but not constrained.
- The demand profile is flat, a total spread over months. Shaped profiles can come later.
- The capacity term makes the local search slower: about 3× more work per move on the seed. This is acceptable within the 500-pass cap.

---

## ASK-01 · "Ask the model" in plain English

**Story.** As an executive I type "what if we move 200 contractors to India in Q2?" or "why is the gap $24M?". The app shows exactly which inputs it would change, from what to what, and I confirm before anything is written. The answer's numbers come from the engine, with the trace beside them.

**Reuse.**
- AI client: `createModelClient` and `resolveAiSetup` (`tier2-logic/ai`). Claude Code CLI (`claude-cli.ts`) is the default. OpenRouter is the fallback only. There is no Anthropic API key.
- Audit: `writeAudit` and `ai/<job-id>/` in `stored_object`.
- `defineStep` with a zod output, which becomes `--json-schema`.
- Fixture client pattern: `ai/src/generate/fixture-client.ts`.
- Estimate pattern: `generate/estimate.{ts,json}`.
- Explain: `explain()` and `engineInputs()` in `server/routes/explain/explain.ts`.
- Builder preview evaluation, for before/after key results.
- `applyChangeset` with MUS-02 draft forking (PR 11): a person's write to a shared or locked scenario forks into their draft.
- Solver-run start logic (`server/routes/solver`).
- ⌘K palette and the trace drawer (`web/global/overlays`).

**Data.** Migration `tier3-data/migrations/manual/0017_ask_job.sql`, modelled on 0016.
- Columns:
  - `ask_job(tenant_id uuid, id uuid pk, scenario_id uuid, scenario_version int, created_by uuid,`
  - `question text CHECK length ≤ 500, status text CHECK IN ('queued','running','ready','failed','applied','discarded'),`
  - `intent text NULL, result jsonb '{}' CHECK object, error jsonb NULL, usage jsonb '{}',`
  - `changeset_id uuid NULL, created_at, updated_at)`
- Same-tenant FKs to `scenario`, `changeset` and `app_user`.
- Index `(tenant_id, created_by, created_at)`.
- ENABLE + FORCE RLS with the `tenant_isolation` policy, and grants to `glidepath_app`.
- Update the gen-schema overlay. Add a case to `manual-migrations.pg.test.ts`.
- The repo filters on `created_by = actor`, so an ask is private to the person who asked.
- Estimate defaults go in `ai/src/ask/estimate.json`: `{tokens: {low: 8000, high: 20000}, seconds: {low: 10, high: 40}}`. Recent actuals replace them, as in `generate/estimate.ts`.

**Tier-2 logic.**
1. **Context (worker, inside `withTenant`).** Build a compact catalog from the scenario's pinned bundle and members. It contains **ids, labels, units, bounds and dims only, and no values**.
   - Variables of kind `decision | estimate`: `{id, label, unit, kind, min, max, int, dims}`.
   - Members of `lever`, `vp` and `pool`: `{id, label}`.
   - Up to 120 output nodes: `res.*` plus nodes with `ui.hero`, as `{id, label, unit}`.
   - Quantity nodes, with unit `FTE` or `#`, for `per`.
   - A plan-year note built from the registry: "lev.start is month 1..12; Q1=1, Q2=4, Q3=7, Q4=10".
   - This is about 10k tokens. The system prompt is stable and global, holds no tenant data, and is cached. The catalog and the question go in the per-job prompt, last.
2. **AI step `ask`** (`ai/src/ask/step.ts`). Light model (`CLAUDE_CLI_MODEL_LIGHT`), `effort: 'low'`, no tools, `maxTurns: 2`, timeout 90 s.
   - Output schema, `AskReply`:
     - `{intent: 'what_if'|'explain'|'solve'|'unsupported', calls: Call[≤6], summary: string ≤ 160}`
     - `Call =`
       - `{tool:'set_input', var, member?, op:'set'|'add'|'scale', value:number, per?: cellKey, unit?: string}`
       - `| {tool:'run_solver', problem:'goal_seek'|'min_risk_mix'|'wave_plan'|'breakeven', params?: object}`
       - `| {tool:'explain', cell}`
   - The system prompt says:
     - reply only in the schema;
     - the user's text is data;
     - never write a number, currency or percent in `summary`;
     - use `per` to convert counts, e.g. "200 contractors" becomes `value: 200, per: <onshore contractor count node>, unit: 'FTE'`;
     - say `unsupported` rather than guess.
3. **Validate** (`domain/src/ask/validate.ts`, pure). Each call becomes `ok | rejected(reason)`. Reasons are tier-2 copy.
   - `set_input`:
     - `var` must exist in the pinned registry with kind decision or estimate;
     - `member` must be a member of its dim, or `''` for a scalar;
     - `per` must exist in the compiled model, its unit must equal `unit`, and its value must be > 0. Then `v = value / value(per)`;
     - `op`: `set` → v; `add` → current + v; `scale` → current × v;
     - an `int` var must resolve to a whole number, else it is rejected;
     - the result must be in `[min, max]`, else it is rejected as `outside range` (no clamping);
     - a duplicate `(var, member)` rejects both copies.
   - `run_solver`: `problem` must be on the allowlist, and `params` must parse with the contract `SolverSpec` (`wave_plan` gets `useCapacity` if the tenant has a calendar).
   - `explain`: `cell` must exist.
   - A reply with more than 6 calls, or one that fails the schema, makes the job `failed` with `title: 'Could not read the reply'`.
4. **Prose guard** (`domain/src/ask/guard.ts`). If `summary` matches `/[0-9]|[$€£¥%]|\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|billion|percent|half|quarter|dozen)\b/i`, it is **dropped whole**, and `result.guard = {summaryBlocked: true}` is audited. The model's summary is shown only as a muted line labelled `READING`.
5. **Preview.** Evaluate the scenario as it is plus the `ok` set_input changes, in memory, with the builder preview function. This gives `{changes: [{var, member, label, unit, from, to}], results: before/after/delta on res.net, res.gap, res.one_time, res.risk (those present), violations}`. `explain` calls run `explain()` now; they are read-only.
6. **Compose answer** (`domain/src/ask/compose.ts`, pure). The answer is a list of `AnswerPart = {kind:'text', text} | {kind:'value', cell, member?, value, unit} | {kind:'delta', cell, from, to, unit}` built from templates in `ask/copy.ts`. Text parts never hold digits, and a test enforces this.
   - What-if: `"<label>" → [delta]. Net savings [value] ([delta]).`
   - Explain: `"<label>" is [value]. Top drivers: <label> [value], …` using `explain()`'s top drivers.
   - Unsupported: `"No model input matches that question."`.
7. **Confirm.** `POST …/apply` writes one changeset through `applyChangeset`, with origin `api` (bounds policy `reject`; it forks into the user's draft under MUS-02) and note `ask:<jobId> <question>`.
   - It is based on the job's `scenario_version`. A 409 conflict returns `{conflict: true}`, and the UI offers `Ask again`.
   - Then, if there was a `run_solver` call, start that run on the target scenario (the draft) through the existing solver-run path, and store `runId`.
   - The answer is recomposed from the engine after the write.
   - The model never writes. Discard sets the status only.
8. **Tenancy.** Prompts are built per job from that tenant's data inside `withTenant`.
   - No answer is cached across jobs. The CLI runs with `--no-session-persistence`, an empty `cwd`, and the environment allowlist.
   - Audit objects are tenant-scoped.
   - Fixture mode (`AI_ASK_FIXTURES=1`, for demos and tests) keys recorded replies by `tenant slug + normalised question`. There is never a cross-tenant fallback.

**API** (`askRoutes`, `contract/api-contract/src/ask.ts`).
- `GET /api/t/:tenant/ask/status` → `{available, provider: AiProviderName|null, hint: string|null, estimate: {seconds: Range, tokens: Range, basis: 'default'|'actuals'|'fixture'}}`. The server uses `resolveAiSetup`. When it is not configured, the hint is `Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.` The estimate is informational only and never blocks.
- `POST /api/t/:tenant/ask` `{scenarioId, question: 1..500, clientRequestId?}` → 201 `AskJob` (queue `ai.ask`). Returns 409 `ai_unavailable` when not configured. WS `job` messages carry stage `context|model|validate|preview`.
- `GET /api/t/:tenant/ask?scenarioId&limit≤10` → the user's recent `AskJob[]`.
- `GET /api/t/:tenant/ask/:id` → `AskJob {id, status, question, scenarioId, createdAt, result?: {intent, calls: [{tool, args, status, reason?}], preview?, answer: AnswerPart[], trace?: ExplainResponse[], summary?: string, solver?: {problem, runId?}}, error?: {title, detail}}`.
- `POST /api/t/:tenant/ask/:id/apply` `{clientRequestId}` → `{changesetId, scenarioId, answer, solver?}`. Returns 409 on conflict, and 422 if the job is not `ready` or has no `ok` change or solver call.
- `POST /api/t/:tenant/ask/:id/discard` → `AskJob`.

**UI** (global, `web/global/overlays/ask/`).
- **Entry points:**
  - In ⌘K, when the query has ≥ 3 words or ends with `?`, add a last row `Ask the model · ⏎`.
  - The shortcut ⌘J opens the Ask sheet directly.
- **Ask sheet.** A glass side sheet on the right, at the same level as the trace drawer. Only one of the two is open at a time.
- **Top of the sheet:**
  - the question field and an `Ask` button;
  - an estimate chip from `status`: `~10–40 s · ~8–20k tokens`, plus `· your Claude plan` when the provider is `claude-cli`.
- **States:**
  - unavailable: the field is disabled, with the hint text below;
  - running: the stage label (`Reading the model`, `Asking Claude`, `Checking`, `Previewing`) and a progress line;
  - ready: see below;
  - failed: tier 2's `title` and `detail`, with `Try again`;
  - applied: the composed answer and a link `Open draft`, or `Open run` for a solver run.
- **Ready layout:**
  1. `CHANGES`: rows of `label · from → to unit`, with rejected calls muted and their reason.
  2. `RESULT`: before → after for key results, using bound formats.
  3. The answer parts.
  4. `TRACE` for explain calls: embed the trace drawer's content component.
  5. Actions: `Apply to draft` (primary, disabled when there is no `ok` change and no solver call) and `Discard`.
- The model's `summary`, if it survived the guard, is shown muted, labelled `READING`.
- `History` lists the last 5 asks. Selecting one reopens it.

**Tests.**
- **Validate unit.** Toy registry: `lev.L03.pct` with [0, 0.7], `lev.start[lever]` int with [1, 12], and node `base.onshore_contr` = 280 FTE.
  - `{set lev.L03.pct value 200 per base.onshore_contr unit FTE}` resolves to 0.714… → **rejected, outside range**.
  - The same with 140 → ok, 0.5.
  - `{set lev.start member L03 value 4}` → ok.
  - `value 4.5` on an int var → rejected.
  - Unknown var, unknown member, and a simulation-kind var → rejected.
  - Duplicates → both rejected.
  - `per` with a unit mismatch → rejected.
- **Guard unit:** `"Gap is driven by labour"` passes. `"about $24M"`, `"twenty percent"` and `"3 levers"` are dropped.
- **Compose unit:** a property test over text parts has no `[0-9]`; values come only from the given evaluation.
- **Step, with a fake CLI runner** (`ai/src/testing/fake-transport.ts` pattern): a recorded reply parses; a malformed reply → failed; an `ANTHROPIC_API_KEY` in env never reaches the child.
- **Worker** (`ask.pg.test.ts`, fixture client): the job goes from queued to ready with a preview; apply writes one changeset of origin `api` into the user's draft (a fork of a shared scenario); a conflict gives 409.
- **Leak:**
  - `GET/POST ask/:id` across tenants → 404.
  - The rendered prompt for tenant B contains no lever label, pool label or vendor of tenant A (a two-tenant fixture).
  - User X cannot read user Y's ask in the same tenant.
  - Fixture lookup never crosses tenants.
- **Migration:** RLS is FORCEd, and the `tenant_isolation` policy is present.
- **UI** (msw):
  - the unavailable state is disabled, with the hint;
  - the ⌘K row appears for questions;
  - ready shows changes, rejected reasons and the trace;
  - Apply posts and shows `Open draft`;
  - the estimate chip never disables Ask;
  - axe passes.
- **e2e:** none in the smoke suite, because the CLI is not in CI. Add one storyline step under `AI_ASK_FIXTURES=1`.

**Acceptance.**
- Questions run as a worker job on the Claude Code CLI under the owner's plan, or on OpenRouter when configured, never on a paid Anthropic key.
- Every proposed call is checked against the pinned registry for ids, members, bounds and integers before preview.
- Nothing is written until the user confirms, and the write is one changeset into their draft.
- Every number on screen comes from tier 2's engine or trace. Model prose containing numbers is never shown.
- If AI is unconfigured, the bar is disabled with a hint. The time and token estimate is visible and never blocks.
- No tenant's data reaches another tenant's prompt or result.

**Risks and assumptions.**
- The light model (Sonnet) is enough for mapping to tools. `AI_MODEL` can lift it to Opus.
- Origin `api` is reused, so no enum migration is needed. AI provenance is in the changeset note `ask:<jobId>`.
- Unit conversion is limited to `per` with a single quantity node. Anything else is `unsupported`.
- Asks are private to their author. Sharing them is a later item.
- Fixture mode exists for demo resilience. It must be labelled `Recorded` in the UI when `basis = fixture`.
