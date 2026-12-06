# Next 6 · Design review of the built studies (RMO-11 · INV-01 · STU-01 · DEV-17 · LIC-20 · TEL-16 · SLB-15 · LOC-24)

Opus design-lead review of `git log origin/main..HEAD` on `claude/project-thread-6ibgwa`, for one Sonnet builder. The review read the code, ran all five studies on the seed tenant (preset C, `seedModel('C')`), and rendered every study step at 1280×720 in Chromium against the contract fixtures. Every decision is made here. A builder who hits a real gap stops and asks. Do not invent a rule.

The bar: a CIO or an MD of IT procurement understands each screen without a tutorial. That means one hero number, one primary action, few words, and the same units on every study.

Commit as usual (`fix(solvers,domain): ... DEV-17`), one item id per commit, on the current branch. Run the affected packages only. Never weaken a test to get green: change a test only where this doc says so.

---

## 0 · What the seed run shows (preset C, sample data)

| Study | Hero today | Hand-off written | Plan net 119.29 → |
|---|---|---|---|
| DEV-17 | `$4.95M/yr Run-rate` | `lev.L14.pct` 0.15 → 0.168 (L14 $4.27M → $4.79M) **and** `lev.L12.life` 0.15 → 0.007 (L12 $6.17M → $2.87M) | **117.58** (−1.7) |
| LIC-20 | `$25.4M/yr Run-rate` | `lev.L10.shelf` 0.10 → 0.038 (L10 $33.5M → $25.4M) | **113.33** (−6.0) |
| TEL-16 | `$19.4M/yr Designed` (a cost, not a saving) | `lev.L13.pct` 0.22 → 0.25 (capped; the gap is 38% of the bill), `ot_pct` 0.40 → 0.078 | 120.96 (+1.7) |
| SLB-15 | `$89.0M Cash now` | `corp.slb[fy27]` 300 → 389 | unchanged (by design) |
| LOC-24 | `$425.6M Saved over 5 years` (Y1 $39.7M) | L03.pct 0.50 → 0.61, **L04.pct 0.15 → 0**, **L05.rel 0.015 → 0** | 120.25 (+1.0) |

Root causes found:
1. **The hand-off matches dollars to the wrong quantity.**
   - LIC-20 matches the whole `lev.rr[L10]` to the study's saving. That run-rate also holds Microsoft-mix and renewal terms (about $20.3M at `shelf = 0`). The study covers 40% of software, so with an honest sample its figure sits below what the other terms already give. That is why the sample was tuned to 33% unused Suite seats (300 of 900).
   - DEV-17 matches the data-centre *EAC* saving ($0.16M) to `lev.L12.capex_saving`, a capex-deferral figure. The study actually recommends *shorter* server cycles (x86 7 → 5 years), the opposite of what L12 means.
2. **LOC-24 zeroes levers for routes it did not pick in year 1.** No SI→GCC or onshore-staff→GCC move in year 1 writes L04 and L05 to 0. Meanwhile the moves it did choose (to SI and nearshore) are "shown, not written". The LP is not small: $39.7M in year 1 on a $620M labour base, $426M over 5 years. The +$1.0M is purely the hand-off.
3. **SLB-15 is not on an IT-only basis.** The builder's note is wrong here: `pl.ebitda[fy27it]` and `pl.net_debt[fy27it]` are the *corporate* figures with the IT programme ($4,242M EBITDA, $32,302M net debt). The nonsense headroom comes from applying the illustrative cap of 3.0× net debt ÷ EBITDA to an airline the model itself puts at 5.83× net debt ÷ EBITDAR (`pl.lev[fy27it]`). No tenant-agnostic default cap is meaningful.
4. **Units and heroes differ on every tile.** The tiles show a saving per year, a designed cost per year, a cash amount and a 5-year cumulative side by side. The Plan step shows raw input shares (`15.0% → 17.0%`) and no dollars, so a CIO cannot predict what `Add to plan` does to Net.

---

## 1 · Decision: what "Add to plan" means

**A study is evidence for a lever's *rate*. It replaces the lever's assumed rate with the rate it measured on the spend it covers.**

- The lever then applies that rate to its whole pool, as it always did.
- The Plan step shows the effect in dollars before anything is written.
- The person chooses between `Update plan` and `Not now`.
- If the evidence is lower than the assumption, the plan goes down, and the screen says so before the click.

Why replace rather than "incremental only":
- An evidence study that can only ever raise the plan is not evidence.
- The board conversation the CIO needs is "the plan assumed $33.5M of software savings, and our own data supports $X".
- The fix for confusion is to show that sentence as numbers *before* the click, not to hide downward evidence.

Two guards keep it honest and generic:
- **Rate, not dollars.** value = study saving ÷ the study's *current cost of what it covered*, clamped to the input's registry `[min, max]`.
  - This removes the coverage bias: 40% coverage no longer means a 60% cut.
  - It removes the mismatch with the lever's other terms (L10's Microsoft and renewal parts stay as they are).
  - No `seek()` is needed for DEV, LIC or TEL.
- **No removal without replacement.** A study never writes a lever input *down to its minimum* only because its chosen path did not use that lever's route (LOC-24). The person sees `Kept` on that row.

No sample may be tuned to fit a lever range. If the evidence is above the input's max, the row shows `Capped at 25%`. If it is below the min, the row shows `Floor 0%`.

---

## P0 · must fix before deploy

### P0-1 · Rate hand-off for DEV-17, LIC-20 and TEL-16; drop the L12 mapping (STU-01, DEV-17, LIC-20, TEL-16)

**Files.**
- `tier2-logic/solvers/src/studies/handoff.ts`
- `devices.ts`, `licences.ts`, `network.ts` in the same folder
- `tier2-logic/domain/src/studies/{devices,licences,network}/handoff.json`
- `tier2-logic/domain/src/studies/registry.ts` (the `HandoffEntry` type)
- the three `*.spec.ts` files

**Data.**
- Add `"mode": "rate"` to the L14, L10 and L13 entries.
- Add a `$comment` line: "value = the study's saving ÷ the current cost of what the study covered, clamped to the input's range".
- Delete the `dc` entry from `devices/handoff.json`. The data-centre kit is shown, not written.
- Keep `target` (it is read for the priced rows in P0-2).

**Logic.**
1. Add a pure `rateFigure(saving: number, covered: number, range: [min, max]) → {value, capped: 'max'|'min'|null}` to `handoff.ts`.
   - When `covered ≤ 0`, return a warning, not a figure.
2. DEV-17:
   - `saving` = the end-user family's saving (already `byFamily.get('end_user').saving`).
   - `covered` = `endUserCost` (already computed).
   - Remove the `seekInput` call from `devices.ts`.
   - The `ot` share stays `oneTime ÷ saving`, as today.
   - A positive saving from a family without an entry → `unmapped`: `Data-centre kit is shown, not written`. Replace today's warning text `"dc kit has no lever to set…"` with this.
3. LIC-20:
   - `saving` = `a.saving` (all moves, net of the compliance cost).
   - `covered` = `a.today`.
   - Write `lev.L10.shelf` directly. Remove `seekInput` from `licences.ts`.
4. TEL-16:
   - `saving` = `max(0, gap)`.
   - `covered` = `bill`.
   - Write `lev.L13.pct` directly. `ot_pct` = `oneTime ÷ gap`, clamped (as today).
   - Remove `seekInput` from `network.ts`.
5. `lev.on[<lever>] = 1` is still written with each entry, as today.

**Tests (change).**
- `devices.spec.ts`, seed smoke:
  - the L14 assertion stays (`covered = 1` on the sample, so `lev.rr[L14]` ≈ the end-user saving);
  - add: no change touches `lev.L12.*`;
  - add: `handoff.unmapped` contains `Data-centre kit is shown, not written`;
  - add: `res.net` after ≥ before.
- `licences.spec.ts`, seed smoke:
  - `lev.L10.shelf` = `min(0.15, saving/today)` to 1e-9;
  - with the P0-3 sample, the row is capped (`capped: 'max'`).
- `network.spec.ts`, seed smoke: `lev.L13.pct` = `min(0.25, gap/bill)`; `capped: 'max'` on the sample.
- New `handoff.spec.ts` cases for `rateFigure`: inside the range, above max, below min, and `covered = 0`.

### P0-2 · Price the hand-off in dollars (STU-01, all studies)

**Contract** (`contract/api-contract/src/studies.ts`, `StudyDetailBase.handoff`):
- Each row gains:
  - `rate: boolean` (the input is a share);
  - `rr: {from: number, to: number} | null`: the lever's run-rate, `lev.rr[<lever>]` in $M, before and after; null for SLB;
  - `capped: 'max'|'min'|null`;
  - `kept: boolean` (LOC-24, P0-5).
- `handoff` gains:
  - `net: {from: number, to: number} | null` (`res.net`, $M, before and after all the run's changes; null for SLB);
  - `assumed: number | null` (Σ `rr.from` over the rows, $M, computed in tier 2; null for SLB).
- Update the fixtures in `contract/api-contract/src/fixtures/jobs.ts` (`solverRunFixtures`) and `studies.spec.ts`.

**Logic.** Add `priceHandoff(run, changes, rows)` to `handoff.ts`.
- It makes one `run.evaluateBatch` with 1 lane (base + all changes).
- It reads `res.net` and `lev.rr[<lever>]` for each row's lever. The before values are `run.model.base`.
- Call it in devices, licences, network and location after `buildHandoff`.

**Test.** One seed-smoke assertion per study: `handoff.net.to` equals `compiled.rerun(base, changes).get('res.net')` to 1e-9.

### P0-3 · Licence sample without tuning (LIC-20)

**File.** `tier2-logic/domain/src/studies/licences/sample.json`. Replace the `usage` array with the rows below. Owned seats are unchanged; Suite 900 and Design 110 are still fully accounted for.

```json
[{"publisher":"Publisher A","needs":[{"product":"Suite","edition":"E1"}],"active":150,"inactive":0},
 {"publisher":"Publisher A","needs":[{"product":"Suite","edition":"E3"}],"active":170,"inactive":25},
 {"publisher":"Publisher A","needs":[{"product":"Suite","edition":"E3"},{"product":"Voice","edition":"std"}],"active":60,"inactive":0},
 {"publisher":"Publisher A","needs":[{"product":"Suite","edition":"E5"}],"active":420,"inactive":75},
 {"publisher":"Publisher B","needs":[{"product":"Database","edition":"core"}],"active":80,"inactive":0},
 {"publisher":"Publisher C","needs":[{"product":"Design","edition":"Basic"}],"active":20,"inactive":0},
 {"publisher":"Publisher C","needs":[{"product":"Design","edition":"Pro"}],"active":85,"inactive":5}]
```

- About 11% inactive seats, in line with the importer's `profile.inactive` of 0.12.
- `$comment` addition: "Illustrative industry-typical shares (about 11% unused seats, about a third of top-edition users needing less). Not fitted to any lever range."
- Verified on the seed:
  - saving **$13.98M/yr** on today's **$60.90M** (23%);
  - steps: harvest 5.53 · downgrade 4.12 · rebundle 1.00 · metric 3.33 · compliance 0;
  - unused seats 15,384.
- With P0-1, `shelf` 0.10 → 0.15 (capped). The plan goes up, and the cap is visible.
- **Test:** pin `headline.value` = 13.98091 (1e-4) and `today` = 60.89817 in the LIC-20 seed smoke.

### P0-4 · One Plan step for every study, with the effect shown before the click (STU-01, all studies)

**Files.**
- New: `tier1-presentation/web/src/modules/studies/PlanStep.tsx`.
- Delete: `devices/Plan.tsx`, `licences/Plan.tsx`, `network/Plan.tsx`.
- `footprint/Plan.tsx` keeps only `Check staffing` (P1-4).
- `leaseback/Plan.tsx` keeps only its extra rows (P0-6).
- Also: `StudyScreen.tsx`, `copy.ts`, `registry.tsx` (`Plan` becomes `PlanExtra?`), `studies.test.tsx`.

**Layout** (1280×720, no scroll):

```
Plan +$5.1M                      ← hero; tier 2's net.to − net.from; tone pos (>0), warn (<0), none (0)
Net $119.3M → $124.4M            ← muted
[L10] Software licences   10% → 15% of spend   $33.5M → $38.6M   [Capped at 15%]
[L03] ...                                                          [Kept]
⚠ <warning lines, at most 2, then "+n">
· <unmapped lines, muted, at most 2, then "+n">
                                   [Not now]  [Update plan]
```

- **Row label.** The lever's short name from the levers catalogue (the Levers list's label), not the input's long registry label.
  - The rate shows as `fmt.pct(from, {digits: 0}) → fmt.pct(to, {digits: 0})` + ` of spend`, only when `row.rate`.
  - Dollars use `fmt.money` with one decimal.
- **Delta sentence.** One muted line under the hero, only when the net change is below 0: `The study supports less than the plan assumed.`
- **Buttons.**
  - Primary `Update plan` calls the existing apply.
  - Secondary `Not now` returns to the Studies home and writes nothing.
  - The stepper's step 4 label becomes `Plan` (it was `Add to plan`).
  - After a write: status line `Plan updated · Net {to} ({signed delta})`. The header chip becomes `In plan`. The primary is disabled and labelled `In plan`.
- **Result step (step 3), every savings study.** One muted line under the hero: `Plan assumes {Σ rr.from}`. Tier 2 supplies the sum as `handoff.assumed` ($M), added to the contract in P0-2; tier 1 does no arithmetic. Hidden for SLB.
- **Copy** (`copy.ts`):
  - `stepPlan: 'Plan'`, `update: 'Update plan'`, `notNow: 'Not now'`, `inPlan: 'In plan'`;
  - `planDelta: (v) => \`Plan ${v}\``, `netFromTo: (a, b) => \`Net ${a} → ${b}\``;
  - `lower: 'The study supports less than the plan assumed.'`;
  - `capped: (v) => \`Capped at ${v}\``, `floor: (v) => \`Floor ${v}\``, `kept: 'Kept'`;
  - `updated: (net, d) => \`Plan updated · Net ${net} (${d})\``, `assumes: (v) => \`Plan assumes ${v}\``.
  - Delete `addToPlan`, `added` and `net`.
- **Tests** (`studies.test.tsx`):
  - the Plan step shows `Plan −$6.0M` with warn tone from a fixture whose net falls, plus the `lower` line;
  - `Capped at 15%` renders;
  - `Not now` returns to the tiles without a POST;
  - `Update plan` posts apply once;
  - axe passes.
- Update the e2e storyline step texts (`e2e/tests/storyline.spec.ts`) from `Add to plan` to `Update plan`.

### P0-5 · Footprint hand-off at the run-rate year, never zeroing an unused route (LOC-24)

**Files.** `tier2-logic/solvers/src/studies/location.ts`, `tier2-logic/domain/src/studies/location/handoff.json`, `location.spec.ts`.

1. `handoff.json` gains `"year": 2` with a `$comment`: "moves cumulated through this plan year (year 2 = the model's run-rate year, CY28); data, so a tenant model can change it".
   - The hand-off sums `moves` with `m.year ≤ year`. Today it reads year 1 only.
   - If `horizon < year`, use `horizon`.
2. A pair whose cumulated heads are below `NOTE_HEADS` is **not written**:
   - no seek, no change, and no `lev.on` write for that lever;
   - it still appears as a row with `kept: true`, `from = to = current` and `rr` unchanged, so the Plan step shows `Kept`.
3. The headline becomes the run-rate:
   - `headline = {value: years[year−1].saving, unit: '$M/yr', label: 'Run-rate'}`;
   - the 5-year total and the NPV move to the Result sub-line: `5-yr total {cumulative} · NPV {npv}` (copy in `footprint/copy.ts`);
   - delete the copy keys `over` and `save`.
4. **No change to the LP or to `locations.json`, `families.json` or `defaults.json`.**
   - Reviewed: rates are benchmark-linked, attrition 8–20%, talent 1–8% of heads a year, concentration 50%.
   - $39.7M year 1 on a $620M base (6.4%) and $114.6M by year 5 are plausible for an illustrative footprint.
5. **Tests.**
   - Seed smoke: no change to `lev.L04.*` or `lev.L05.*` when the study has no move on their pair; those rows carry `kept: true`.
   - `res.net` after ≥ before (exists).
   - `headline.unit === '$M/yr'`.
   - Unit case: a toy run whose year-1 moves are 0 on a pair leaves that lever's input unchanged.

### P0-6 · Leaseback: leverage on the model's own basis, no invented covenant, honest lease cost (SLB-15)

**Files.**
- `tier2-logic/domain/src/studies/leaseback/{finance-map,defaults}.json`
- `tier2-logic/solvers/src/studies/leaseback.ts` and `leaseback.spec.ts`
- the contract `LeasebackParams` and `LeasebackDetail`
- `tier1-presentation/web/src/modules/studies/leaseback/{Result,Headroom,Settings,Data,Plan,copy,params}.tsx|ts`

1. **finance-map.json:**

   ```json
   { "ebitdar": "pl.ebitdar[fy27it]", "netDebt": "pl.net_debt[fy27it]", "taxRate": "corp.cash_tax[fy27]", "debtRate": "corp.fix_rate[fy27]" }
   ```

   - `$comment` (correct it): these are the corporate figures with the IT programme. Leverage is net debt ÷ EBITDAR, the model's own `pl.lev`. Percent cells are ÷100.
   - Drop the `ebitda` key.
2. **defaults.json:**
   - `covenant: {cap: null, leaseIsDebt: true}` (`leaseInEbitda` removed: on an EBITDAR basis rent is added back);
   - `families: ["dc", "network", "facility"]`: end-user kit is opt-in.
   - `$comment`: "no default leverage cap: a covenant is a term of the tenant's own agreements; set it in More".
3. **Solver.**
   - `leverage.before = netDebt / ebitdar`.
   - `leverage.after = (netDebt − cashNow + (leaseIsDebt ? Σ liability : 0)) / ebitdar`.
   - When `cap ≠ null`, the side constraint is `cap·ebitdar − netDebt′ ≥ min(0, cap·ebitdar − netDebt)`. A tenant already above its cap may not get worse, and the run is never infeasible because of where it starts.
   - `cap === null` → no constraint.
   - A missing `ebitdar` or `netDebt` cell (and no param) → `leverage: null`, and the constraint is off.
   - The detail replaces `covenant` with `leverage: {before, after, cap: number|null} | null`.
   - `params.families` filters the cohorts.
4. **KPIs** (exactly 3):
   - `{id:'pnl', label:'P&L year 1', unit:'$M'}`;
   - `{id:'lease', label:'Lease payments', value: Y1 lease + service, unit:'$M/yr'}` (today's `itRunDelta` before avoided costs; keep `itRunDelta` in the compare table as `IT run-cost`);
   - `{id:'leverage', label:'Leverage', value: after, unit:'x'}`, with `tone:'warn'` only when `cap ≠ null && after > cap`.
5. **Hero sub-line:** `NPV {npv} · {implied}% vs debt {debtRate}%`. When implied > debtRate, add the warn chip `Dearer than debt`. Seed: 8.2% vs 5.2%.
6. **Chart:** `Headroom.tsx` becomes a leverage bar.
   - Before → after on a `×` axis, with the cap marker only when `cap ≠ null`.
   - Labels `Today {x}×`, `After {x}×` (`fmt.ratio`, or `toFixed(2)+'×'` through an existing ui formatter).
   - When `leverage === null`: no chart; one muted chip `Leverage not checked`.
7. **Settings, 4 visible controls:**
   - `Cash target` (Max | Amount);
   - `Assets` chips `Data centre · Network · Facilities · End-user` (default the first three);
   - `Terms` chips `24 mo · 36 mo · 48 mo`;
   - `Carve-out` toggle.
   - `End` (Buyback · Refresh) moves under `More`, next to `Leverage cap` (a stepper with an empty state `None`) and `Lease counts as debt`.
   - Remove `Lease in EBITDA`.
8. **Plan extras** (the `PlanExtra` of P0-4):
   - a row `Cash · Sale-leaseback proceeds FY27 · $300M → $389M`;
   - a line `Leverage 5.83× → 5.82×` (when not null);
   - a **warn** row `Lease payments {v}/yr · not in the plan`, replacing the muted `IT run-cost is shown, not written`.
   - The P0-4 hero for SLB reads `Cash +$89.0M` (`copy: cashDelta`). No Net line.
9. **Tests.**
   - Keep the hand-checked unit cases, rewriting the covenant case:
     - EBITDAR 4,000,000, net debt 10,000,000, cap 3 → before 2.5×;
     - cohort 1 only → after = (10,000,000 − 456,250 + 457,085.04)/4,000,000 = **2.50020876×**.
   - New case: cap 2.0 with before 2.5× → feasible, after ≤ before.
   - Seed smoke:
     - `leverage.before` ≈ 5.8343 (= `pl.lev[fy27it]`, 1e-6);
     - no `headroom` field;
     - KPIs as above;
     - cohorts only of dc, network and facility classes.
   - UI: `Leverage not checked` without finance; the cap marker only when set; `Dearer than debt` chip.

### P0-7 · Same unit and the same kind of number on every tile and hero (STU-01, TEL-16)

1. **Network headline.** `network.ts:747` → `{value: max(0, gap), unit: '$M/yr', label: 'Run-rate'}`.
   - Hero sub-line: `Today {bill} → {designed}` (copy `NET.fromTo`).
   - The delta chip is removed (it duplicated the hero).
2. **Labels.** Every savings study's headline label is `Run-rate`, and its unit is `$M/yr`. SLB stays `{unit: '$M', label: 'Cash'}`: rename `Cash now` → `Cash`.
3. **One formatter.** New `tier1-presentation/web/src/modules/studies/format.ts` with `headlineText(h)`:
   - `'$M/yr'` → `` `${fmt.money(v)}/yr` ``;
   - `'$M'` → `fmt.money(v)`.
   - Use it on the tile, the Result heroes of all five studies, and the Cockpit chip.
   - Result heroes read `Save {headlineText}` for savings studies (devices and licences already do; network and footprint must) and `Cash {headlineText}` for SLB.
4. **Test.** The tiles fixture renders `$4.2M/yr` and `$89.0M`. No tile shows `Designed` or `over 5 years`.

---

## P1 · should fix in the same pass

### P1-1 · One primary action per step (STU-01)

- `StudyScreen.tsx`: on `step === 'settings'`, when the study has `Settings`, the footer shows only `Back`. The in-body `Run` (already `data-primary`) is the single primary.
- After a run finishes, the flow moves to `result`, as it does today.
- On `result` with no run, the footer's `Next` is hidden.
- Test: on the Settings step, exactly one `[data-primary]` is in the study screen.

### P1-2 · Studies home that explains itself (STU-01)

**Files.** `index.tsx`, `Tile.tsx`, `copy.ts`, `state.ts`, `styles.ts`.

- **Header.**
  - The `Backed by studies` chip becomes a hero: `Study-backed $41.0M` (large), with the muted `of $193.8M run-rate`.
  - One header action `Add data` (upload icon) opens the data sheet for all kinds.
  - Remove the per-tile `+` buttons.
- **Tile.**
  - Icon, name, a 2–4-word subtitle, then the headline.
  - Subtitles in `registry.tsx` as `sub`: Network `WAN redesign` · Devices `Refresh, buy or lease` · Licences `Unused and over-licensed` · Leaseback `Cash from IT assets` · Footprint `Where work is done`.
  - No run → the headline slot shows muted `Not run` instead of `—`.
- **State chip.** Shown only for `In plan` (pos), `Out of date` (warn) and `Sample` (neutral).
  - Delete the `ready` and `result` chip labels (`Ready`, `Result` mean nothing to a CIO).
  - `soon` stays.
- **Test.** Update the tile-state assertions in `studies.test.tsx`: no `Ready` or `Result` text; `Not run` on tel; the hero text `Study-backed $41.0M`.

### P1-3 · Entry points that lead somewhere (STU-01)

1. **Deep link.** `Studies` reads a search param `study` (a `StudyId`) for its initial `open`, and an optional `step`.
2. **Cockpit chip** (`backing.tsx` `StudyBackedChip`):
   - text `Study-backed {money}` (flask icon kept);
   - it is a link to `modulePath(tenant, scenario, 'studies')`;
   - title `of {of} run-rate`.
3. **Levers mark** (`EvidenceMark`): a button-link to `studies?study=<study>&step=result`, for the backing study in `backed.levers`.
4. **⌘K** (`web/src/app/search.ts`): add the six `screen` rows from the design.
   - `Network design`, `Device refresh`, `Licence mix`, `Asset leaseback`, `Delivery footprint` → the study deep link;
   - `Worst-case plan` → `quant`.
5. **Tests:** the chip is a link; the mark opens the study at Result; the ⌘K rows exist (`search.test`).

### P1-4 · Footprint step 4 clutter (LOC-24)

- `Check staffing` is hidden until the plan is updated.
- After `Update plan` it appears as the step's primary. The footer primary becomes `Check staffing`, with the check icon.
- Delete `LOC.checkHint`.
- Unmapped lines group into one muted line: `Moves to India SI, Poland and Mexico stay in the study` (tier 2 joins the labels in `location.ts`; the copy is in tier 2's string).

### P1-5 · Worst-case mode: apply wording and digits (RMO-11)

- `quant/copy.ts`: `addToPlan` → `Use this plan`; `addedToPlan` → `In plan`.
- `WorstResult`:
  - the hero and the table use the same `fmt.money` digits (one decimal);
  - beside the button, show the muted line `Expected {signed(plan.nominal − current.nominal)}`, read from tier 2's existing `priceOfSafety` as `−priceOfSafety` (no tier-1 arithmetic).
- Same wording in the Bad-year mode.

---

## P2 · later

- **Licences.** Downgrade, rebundle and metric overlap the `lev.L10.ms` "E5/E3 mix" term. Once the model's next version has a generic software-mix input, split the hand-off: harvest → `shelf`, the rest → mix.
- **Devices.** The KPI `Refresh capex Y1` shows `$0` when the best option is DaaS. Rename it to `Y1 capex change` and show the signed delta against today. Also map data-centre cycle extensions to L12 only when a later model version has a cycle-years input.
- **Network.** The sample's redesign gap is 38% against a lever max of 25% (capped and shown). Revisit `network/sample.json`'s 1.25 list-price premium after a real tenant price book exists. Do not tune it to the lever.
- **Leaseback.** An end-user leaseback on phones is legal but rarely financed. Keep it opt-in. Add a vendor-finance option later.
- **Footprint.** Map the onshore attrition not backfilled (`lev.L05.nb` → `lev.L05.h`) when the study reports year-by-year leavers per location (today `movesOf` counts only severance for staff).
- **Rail.** The bands shipped as `plan · evidence · tools` (the design's Decide / Analyse / Workspace). This is acceptable: all 16 items fit at 1280×720 (checked).
- **Dedup.** `seekInput` is still duplicated in `location.ts`. Move it to `handoff.ts` once P0-1 removes the other three copies.

---

## Order for the builder

1. P0-1
2. P0-2 (contract and solver first; run `pnpm turbo run typecheck lint test --filter=@glidepath/solvers... --filter=@glidepath/api-contract...`)
3. P0-3
4. P0-5
5. P0-6 (solver)
6. P0-7 (solver part)
7. Web: P0-4, then P0-6 (UI), P0-7 (UI), P1-1 to P1-5
8. `pnpm test:leak` (no new routes, but the contract changed), `pnpm tier-check`, `pnpm e2e:storyline -- --trace off`
