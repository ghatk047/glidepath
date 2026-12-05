# SCN · Custom scenario builder and saved scenarios

Feature 3. Scenarios, forks and `user` scenarios already exist. The gap is a builder: start from any scenario, set a recipe of lever intensities, assumption overrides and timing shifts with a live preview, name it, save it, then list, duplicate, archive and compare saved scenarios side by side.

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| SCN-01 | domain: scenario recipe → changeset, validation and compare | M6 | opus/xhigh | M | DOM-05, NXT-02 |
| SCN-02 | server: builder preview, save, list, compare routes | M6 | sonnet/high | S | SCN-01 |
| SCN-03 | UI: Scenario builder module | M6 | opus/high | M | SCN-02, POP-01 |

## SCN-01 · domain: scenario recipe → changeset, validation and compare

```yaml
id: SCN-01
title: "domain: scenario recipe → changeset, validation and compare"
epic: SCN
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: xhigh
depends_on: [DOM-05, NXT-02]
tier: 2
package: "tier2-logic/domain/src/builder"
contract: "buildScenarioChangeset(recipe), compareScenarios"
inputs:
  - "tier2-logic/domain/src/scenario.ts"
  - "tier2-logic/domain/src/changeset.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "a recipe (base scenario, lever intensities, input overrides, phasing shift) becomes one changeset that creates a user scenario (test)"
  - "registry bounds and VR rules reject bad recipes with field errors (test)"
  - "compare returns per-node deltas for 2–4 scenarios (res.net, one-time, risk, per VP) (test)"
gates: [G2]
size: M
notes: "Pure."
```

## SCN-02 · server: builder preview, save, list, compare routes

```yaml
id: SCN-02
title: "server: builder preview, save, list, compare routes"
epic: SCN
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: high
depends_on: [SCN-01]
tier: 2
package: "tier2-logic/server/src/routes/builder"
contract: "POST /api/t/:tenant/builder/preview, POST /api/t/:tenant/builder/save, GET /api/t/:tenant/builder/compare"
inputs:
  - "tier2-logic/server/src/routes/write"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "preview evaluates the recipe without writing (test)"
  - "save applies through applyChangeset and the scenario appears in GET /scenarios (pg test)"
  - "compare returns deltas (pg test)"
gates: [G2, G7]
size: S
notes: ""
```

## SCN-03 · UI: Scenario builder module

```yaml
id: SCN-03
title: "UI: Scenario builder module"
epic: SCN
milestone: M6
priority: must
status: todo
stream: C
model: opus
effort: high
depends_on: [SCN-02, POP-01]
tier: 1
package: "tier1-presentation/web/src/modules/builder"
contract: "module 'builder'"
inputs:
  - "tier1-presentation/web/src/modules/levers (pattern)"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "left: base picker and recipe controls (levers, assumptions, phasing); centre: live preview of net, one-time, risk; right: saved scenarios list with duplicate/archive (component test)"
  - "Save names the scenario and it appears in the scenario bar Custom group (test)"
  - "Compare view: 2–4 scenarios side by side with deltas from tier 2 (test)"
  - "fits 1280×720 and 1920×1080 (audit)"
gates: [G1, G2, G12]
size: M
notes: ""
```
