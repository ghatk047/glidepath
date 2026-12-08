# 13 · Study data, Excel round trip and the participation toggle

Status: design for build (Dec 2026). Owner of the request: the product owner (UAT feedback after the 4 Dec demo).
Audience of the screens: CIO, VP Infra, procurement. They need icons, one number per tile and very little text.
Builders: four parallel Sonnet work packages (section 9). This file is the only spec. Where it names existing code, reuse that code. Do not copy it.

## 0 · The request and the design in one page

The product owner asked for six things:

1. Every study card (Network, Devices, Licences, Leaseback, Footprint) shows its data **summarised by model or group**. For example: "Dell Latitude 5440 · 2,013 units". A 15,000-row list is not acceptable.
2. **Totals tiles** with dollar values. For assets these are net book value, residual value and depreciation.
3. The **Excel file is always available**. People can download it, edit it, upload it, see the delta and apply it.
4. The figures **tally**:
   - The groups add up to the totals.
   - The totals tie to the model's own number, and any gap is shown as a gap.
5. A **toggle on each card** decides whether that study takes part in the plan maths.
6. Every tenant gets this, including new tenants. "Studies" is renamed **"Infra modeling studies"**.

The design reuses what already exists and adds no table:

| Concern | Design | Reuses |
|---|---|---|
| What data a card shows | The **effective dataset**: the tenant's inventory rows when it has some, otherwise the same sample the solver generates at run time, materialised as rows. It is pure tier 2. Nothing is stored and nothing is backfilled. It works for wizard-created tenants. | `domain/studies/data.ts` row readers, solver sample functions (exported, unchanged) |
| Grouping, totals, reconciliation | One pure function per study, `studyDataView()` in `solvers/src/studies/data/`. It uses the solver's own maths (EAC, bill, entitlement cost), so the tie is exact. | `devices.ts` `fleetsFrom`/`todayOf`/`residualAt`, `network.ts` `sampleNetwork`, `licences.ts` `sampleEstate` |
| Download | An xlsx file built in memory by the excel package. It has Summary, Data (editable), any read-only sheets, a README and a hidden `_meta` sheet. | `exceljs` through `tier2-logic/excel` (`writeWorkbook`) |
| Upload → delta → apply | The **existing inventory import job**, unchanged, with the kind preset. A new study route computes the delta against the effective dataset. Apply goes through the existing `replaceInventory` → `applyChangeset`. Footprint is the exception: the file is parsed in the route and the result is written with `applyIntoDraft`. | `worker/jobs/inventory`, `routes/inventory`, `data-access replaceInventory`, `applyIntoDraft` |
| Make / model | Two optional asset columns. They join the member key only when present. The sample takes illustrative names from a new JSON file. Solver numbers do not change. | `columns.json`, `aggregate.ts` |
| Toggle | Derived state, with no new table. **ON** re-runs the study on the current scenario version and applies it as `study:<id>:<run>`. **OFF** restores the pre-study values as `study-off:<id>:<run>`. Both write through `applyIntoDraft` → `applyChangeset()`. | solver quick-run, `applyIntoDraft`, `listStudyChangesets`, `buildStudiesView` |
| Rename | Rail label **"Infra"**, with a tooltip and an aria name of "Infra modeling studies". The top bar and panel title read "Infra modeling studies". | `MODULE_COPY`, `ui/shell` Rail |

**No migration.** Make and model live in the member `attrs` JSON. Toggle state is derived from changesets. Uploads use the existing `inventory_import` rows and the tenant `imports` bucket. Number 0022 stays free, and there are no new RLS or leak-spec table entries. New *routes* do need leak cases (section 6.4).

**No business numbers in code.** Model names, shares, lives and residual curves all live in JSON (`assets/models.json`, `assets/classes.json`). Spec ids are used verbatim.

---

## 1 · The effective dataset

```
effective(study, tenant, scenario) =
  tenant inventory members of the study's editable kind, if rows > 0   → source 'tenant'
  else the study's sample, materialised (section 1.2)                  → source 'sample'
  Footprint: the scenario's own cells (today-map.json)                 → source 'model'
```

### 1.1 Editable kind per study

| Study | Editable kind (upload replaces it) | Read-only extras in the workbook | Shared with |
|---|---|---|---|
| Network `tel` | `site` (one Data row per circuit) | `offer` → sheet "Prices" (read-only; use Add data to replace quotes) | – |
| Devices `dev` | `asset` | – | `slb` |
| Licences `lic` | `licence` | `usage` → sheet "Usage" (segments, read-only) | – |
| Leaseback `slb` | `asset` | – | `dev` |
| Footprint `loc` | none: the inputs `hc.us`, `hc.gcc` | sheet "By family" (read-only) | – |

The `usage` kind is download-only. Only segment counts are stored, and the importer needs `user` and `last_active` per person, so it cannot round-trip. People keep using **Add data** with their raw usage file.

**Devices and Leaseback share the asset register.** When the tenant has asset rows, both cards show the same rows, and an upload from either card replaces the register for both. The Data step shows a chip "Shared with Leaseback" (or "Shared with Devices"). On the sample, each card shows its own sample, because the two samples differ:

- **End-user kit:** both scale it to `lv.euc` at default settings. The results are identical, and a test asserts this.
- **Data-centre estate:** Devices takes it from the devices sample using the end-user factor. Leaseback takes it from `leaseback/sample.json` using `dcMultiple × lv.dc_capex`.

If someone downloads and then uploads from one card, the register becomes that card's sample for both cards. The delta preview says so (section 3.3).

### 1.2 Materialising the sample (pure, tier 2)

The solvers keep their sample code paths **byte-for-byte in behaviour**. Builders refactor only so that the sample functions are exported and callable without a run. They change no arithmetic. The materialiser turns the solver's sample rows into importer-shaped members:

| Sample field today | Materialised member attr |
|---|---|
| `year: -age` | `year = asOf - age`, where `asOf` = the plan's calendar year (server: `now().getUTCFullYear()`, the same value the import job uses) |
| `unit_cost: 0` (meaning catalog price) | `unit_cost = classes.json price` |
| fractional `count` (scaled) | `count` kept exact in the view; rounded with plain `Math.round` per member only in the Excel file (section 3.1) |
| no make/model | split by `assets/models.json` shares into one member per (class, age, make, model) |
| no `nbv` | `nbv = count × unit_cost × max(0, 1 − age / book_life)` (row total, the same as `leaseback.ts` `straight`) |
| no `tax_wdv` | the same, with `tax_life` |
| network sample sites | See "Network sample weight" below |
| licence sample | `sampleEstate()` output: licences and usage segments |

**Network sample weight.** `sampleNetwork()` returns about 60 sites whose circuits are priced at list price × premium. These prices are **not** scaled. Each site carries one global `weight` (= `lv.net` / raw annual bill), which stands for "how many sites this one represents". The solver multiplies money by `weight` (`network.ts` line 555). Consequences:

- **The view** shows the sample *weighted*: Sites = Σ weight, Users = Σ weight × users, Circuits = Σ weight × circuits, Annual bill = Σ weight × monthly × 12. Counts are shown rounded, and the bill is exact, so the remainder is 0.
- **The Data sheet** cannot carry a weight, because the importer has no weight column. When `round(weight) × sites ≤ 5,000` (MAX_MEMBERS), each sample site is written `round(weight)` times with ids `S-001-01`, `S-001-02`, and so on. Otherwise the unweighted sites are written and the README says "Sample sites stand for about N× more". In both cases the upload delta shows the after-tie honestly. If the sheet is adopted unedited, the remainder is either the rounding of the weight or the whole unweighted gap.

**Adoption is not number-neutral for Licences.** The usage segments are not in the Data sheet, so adopting the licence sample leaves the tenant with licences but no usage. The study then reads the profile usage (`sampleUsage: true`), and its result moves. The delta preview says "Usage stays sample".

**Settings used for the sample.** The Devices sample size depends on Settings (cycles, discount rate, energy price, loaded hourly rate), because they enter the scaling EAC. The viewed and downloaded sample always uses the **catalog defaults** (`devices/defaults.json`, `classes.json current_cycle`). A run with other Settings may scale its own sample slightly differently. In that case the Data step's tie still holds at defaults, and the run's own `basis.covered` stays in Result as it does today.

**Ages relative to asOf.** The solvers compute age as `newest year in the register − year` (`fleetsFrom`, `cohortsFrom`), and the view uses **the same convention**. The view's `asOf` = the newest `year` among the effective asset members. That way the Leaseback Market value tile matches the cohorts in Result. Every sample class has an age-0 cohort, so on the sample newest = plan year. Adopting the Devices or Leaseback sample as tenant data reproduces the run's numbers, apart from integer rounding of counts. That remainder is shown, never hidden (section 2.6).

### 1.3 Make and model

`tier2-logic/domain/src/inventory/columns.json`, kind `asset`, gets two optional fields inserted after `class`:

```json
{ "id": "make",  "label": "Make",  "type": "text", "required": false, "synonyms": ["make", "manufacturer", "brand", "oem"], "example": ["Dell", "Apple"] },
{ "id": "model", "label": "Model", "type": "text", "required": false, "synonyms": ["model", "model name", "product model"], "example": ["Latitude 5440", "iPhone 14"] }
```

In the same file, the `ownership` synonym `"model"` becomes `"acquisition model"`. Otherwise a "Model" header would map to ownership.

`aggregate.ts` `assets()` changes as follows:

- `make` and `model` are trimmed text, and `|` is rejected ("Make and model cannot contain |").
- **Key:** `${cls}|${year}|${own}` when both are blank. This is byte-identical to today, so existing members, hashes and runs do not go stale. Otherwise the key is `${cls}|${year}|${own}|${make}|${model}`.
- **Label:** `${make} ${model} ${year}` when either is present, else the current `${cls.label} ${year}`.
- `attrs.make` and `attrs.model` are set only when non-empty.
- `assetRowsOf()` (solver input) ignores make and model, so solver numbers do not change.
- A new reader `assetLinesOf(members)` in `domain/src/studies/data.ts` returns rows **with** make and model for the view.

New `tier2-logic/domain/src/studies/assets/models.json` (data, not code):

```json
{
  "$comment": "Illustrative make/model names per asset class for the labelled Sample only. Shares split a sample cohort; per class they add up to 1. Not a tenant's figures; never used by a solver. Replace or blank the names here only.",
  "models": {
    "laptop":   [{ "make": "Dell", "model": "Latitude 5440", "share": 0.5 }, { "make": "Lenovo", "model": "ThinkPad T14", "share": 0.3 }, { "make": "HP", "model": "EliteBook 840", "share": 0.2 }],
    "desktop":  [{ "make": "Dell", "model": "OptiPlex 7010", "share": 0.6 }, { "make": "HP", "model": "ProDesk 600", "share": 0.4 }],
    "mobile":   [{ "make": "Apple", "model": "iPhone 14", "share": 0.6 }, { "make": "Samsung", "model": "Galaxy S23", "share": 0.4 }],
    "...":      "one entry for every class id in classes.json (18 classes)"
  }
}
```

Every class id in `classes.json` must have an entry. A domain test checks this, and checks that the shares add up to 1 within 1e-9. Builders pick plausible enterprise models for each class. This is judgment call J1: `classes.json` says "no maker names", and this new file deliberately departs from that because the product owner asked for it.

---

## 2 · Per-study summary, tiles and reconciliation

Common rules:

- **Two levels only:** group → line. A group shows at most **12 lines**. Further lines fold into "Other models" or "Other", and `moreLines` counts how many were folded. All money is $M at 1 decimal in the UI, while totals are exact.
- **Internal tie:** for every column with `total: true`, Σ lines = group value and Σ groups = totals. The view asserts this, and the workbook writes it as `SUM` formulas.
- **Model tie:** `remainder = model.value − itemised`. It is shown as **"Not itemised"**, signed. It is never forced to 0, never clamped and never spread over the lines.
- **Missing basis node:** if a tenant's model lacks the node a study ties to (a wizard-built model without `lv.euc`, for example), `model: null` with the note "This model has no <id>". The internal tie still shows.
- **Formulas for asset rows** (age = `asOf − year`, where `asOf` = the newest year in the register, cost = `count × unit_cost`, using the catalog price when `unit_cost` is 0):
  - Net book value = `attrs.nbv` if present, else `cost × max(0, 1 − age / book_life)`
  - Residual value (market) = `cost × residualAt(class, age)` (the `classes.json residual` curve, the same function Leaseback uses for fair value before the haircut)
  - Depreciation (annual, straight line) = `cost / book_life` if `age < book_life`, else 0
  - Avg age = Σ(count × age) / Σ count

### 2.1 Network `tel`

| | |
|---|---|
| Group | Site type (`site-kinds.json` label and icon): HQ, Data centre, Office, Airport, Plant, Warehouse… |
| Line | Region (`na`, `eu`, …, with the label from the catalog) |
| Columns | Sites · Users · Circuits · Mbps · Annual bill ($M) |
| Tiles | Sites · Users · Circuits · **Annual bill** (`ties: true`) |
| Measure | Annual bill = Σ circuits `monthly × 12` / 1e6 |
| Ties to | **`lv.net`** (Network & telecom) |
| Sample | Weighted as described in section 1.2. Σ weight × bill = `lv.net`, which gives remainder 0. With tenant sites (weight 1), the remainder is the spend not on the site list. |

### 2.2 Devices `dev`

| | |
|---|---|
| Group | Asset class (icon and label from `classes.json`), all families, ordered end-user first |
| Line | Make · Model (blank shows as "Unspecified model") |
| Columns | Units · Avg age · Purchase cost $M · Net book value $M · Residual value $M · Depreciation $M/yr · Annual cost $M |
| Tiles | Units · **Net book value** · **Residual value** · **Depreciation / yr** · **Annual cost** (`ties: true`) |
| Measure | Annual cost (today's policy) = Σ over **end-user family** fleets `count × todayOf(fleet).eac` at catalog defaults. This is the same quantity `devices.ts` scales the sample with and reports as `basis.covered`. A line's share is allocated by units within its class, so Σ is exact. Non-end-user classes show "–" in this column and are excluded from the tie. |
| Ties to | **`lv.euc`** (End-user) |
| Book tiles | Net book value, residual value and depreciation are tiles, not the model tie. The model holds no book value. The strip says "Book value is not in the model". Leaseback reads the same register, so its end-user book value equals this card's figure when on tenant data. |
| Sample | Remainder 0 at defaults. |

### 2.3 Licences `lic`

| | |
|---|---|
| Group | Publisher |
| Line | Product · Edition (metric shown as a sub-label) |
| Columns | Owned · Active users · Unused · Unit price $/yr · Annual cost $M |
| Tiles | Licences owned · Unused · **Annual cost** (`ties: true`) |
| Measure | Annual cost = Σ `owned × unit_price` / 1e6 |
| Active users | Σ `active` of usage segments whose `needs` include (product, edition) of the publisher. Shown as `null` ("–") when the study reads no usage. Unused = max(0, owned − active). |
| Ties to | **`lev.L09.sw9`**, the registry's basis node, labelled "Software spend after app retirement (L09)". This is a post-L09 node, not a baseline node, and the strip names it as it is. |
| Sample | By design the sample is `basisShare` = 40% of `lev.L09.sw9`, so the strip shows "Not itemised 60%" honestly. A tenant's own licences replace it. |

### 2.4 Leaseback `slb`

| | |
|---|---|
| Rows | Owned assets only (`ownership = own`). Leased and DaaS kit cannot be sold. |
| Group | Family: Data centre, Network, Facility, End-user (from `classes.json family`) |
| Line | Class · Make · Model |
| Columns | Units · Avg age · Net book value $M · Residual value $M · Tax value $M · Depreciation $M/yr |
| Tiles | Owned units · **Book value** · **Market value** (residual) · Depreciation / yr |
| Measure | Book value (Σ NBV, owned) |
| Ties to | `model: null`. The model's baseline holds no book value. The strip says: "Not in the model. When on, only the cash enters the plan (`corp.slb`, FY27)." The internal tie still applies. On tenant data, a second strip line reads "End-user book value $X = Devices card" (`sharedTie`, section 5). |

### 2.5 Footprint `loc`

| | |
|---|---|
| Rows | `todayHeads()` (the existing solver function) at the split the request carries, else the catalog split |
| Group | Location (country flag-free monogram, channel chip) |
| Line | Role family (icon from `families.json`) |
| Columns | Heads · Rate $/yr · Annual cost $M |
| Tiles | **Heads** (`ties: true`) · Locations · Annual cost |
| Measure | Heads = Σ heads |
| Ties to | **`hc.us + hc.gcc + lev.L01.on1 + lev.L01.off1`** (the four cells of `today-map.json`, ids verbatim, `ids` array). This holds by construction. A cell the tenant model lacks gives a warning and counts as 0, as `todayHeads` does today. |
| Annual cost | Benchmark rates × heads. It is not tied, and the strip notes "Rates are benchmarks". |
| Editable | Only `hc.us` (employee_onshore) and `hc.gcc` (captive) are inputs. `lev.L01.on1` and `lev.L01.off1` are derived and read-only. Contractor heads change through `hc.ctr` and `hc.ctr_on_share` on the Model screen. The family split stays a run setting held client-side (`useFootprintSettings`), and the Excel file does not edit it. |

### 2.6 Reconciliation strip semantics

```
itemised ($M or heads) + Not itemised (signed) = model value   [ids]
```

| Condition | Display |
|---|---|
| `abs(remainder) ≤ 0.0005 × model.value` | green tick, "Ties to <label>" |
| remainder > 0 | amber, "Not itemised <value> (<pct>)" |
| remainder < 0 | red, "Over the model by <value>". The data says more than the model. Fix the data or the baseline. |
| `model === null` (Leaseback) | grey info line with the note |

`internal.ok === false` should never happen. If it does, show a red "Totals do not add up" and log it. That points to a bug, not to the data.

---

## 3 · Excel round trip

### 3.1 Download (`GET …/studies/:study/data/workbook`)

The workbook is built by `tier2-logic/excel/src/study-workbook.ts` (new, pure; `writeWorkbook` turns it into bytes). It is synchronous in the server route, because it holds at most 5,000 members. The file name is `<tenant>-<study>-<YYYY-MM-DD>.xlsx`.

| Sheet | Content | Editable |
|---|---|---|
| `Summary` | Tiles row, then group rows (bold) and line rows, using the view's columns. The total row uses `=SUM()` over the group rows. Then the reconciliation block: Itemised (a formula reading the total) · Model value (number, with ids in the next cell) · Not itemised (`=model − itemised`). | no (protected, no password) |
| `Data` | One row per member (Network: one per circuit; a site with none gets one row with blank circuit columns; Network sample sites are weighted as in section 1.2). The headers are **exactly the `columns.json` labels** of the editable kind, so the import maps them automatically. Counts are written as integers with plain `Math.round` per member, so each count moves by at most 0.5 and the delta tolerance holds. Money is written to the cent. Header row frozen, editable cells light yellow (the existing `cell_rules` styling). | yes |
| `Prices` (tel) / `Usage` (lic) / `By family` (loc) | Read-only extras (section 1.1) | no |
| `Channels` (loc only, replaces `Data`) | Channel · Location · Model cell · Heads · Editable (Yes/No). Heads are yellow only on the `hc.us` and `hc.gcc` rows that exist in the tenant model. | Heads only |
| `README` | Five lines: what this is, edit Data, keep headers, deleted rows are removed, upload on the card | no |
| `_meta` (hidden) | `study`, `source`, `asOf`, `scenarioId`, `membersHash` (`inventoryHash` of the effective members), `exportedAt` | no |

**Sheet-pick safety.** The import job picks the sheet that scores best for the preset kind, so the headers of Summary and the extras must not match **required** synonyms of that kind. For example, do not use "Class", "Type", "Category", "Year", "Cost" or "Price" as Summary headers. Use "Group", "Line", "Units", "Book value". A test asserts that `pickSheet` picks `Data` for each study's downloaded file.

### 3.2 Upload (`POST …/studies/:study/data/imports`)

- **Inventory studies (`tel`, `dev`, `lic`, `slb`):** the route calls the **same** code as `POST /inventory/imports`, with `kind` preset to the editable kind. That code is extracted into `startInventoryImport(c, deps, {name, bytes, kind})` inside `routes/inventory/routes.ts`. It creates the `inventory_import` row and queues `excel.inventory`. The worker job is **unchanged**. The study import id *is* the inventory import id.
- **Footprint (`loc`):** the route parses the file synchronously with `readTabular` and `parseFootprintChannels()` (new, excel package, pure). It stores `{fileName, values: {"hc.us": n, "hc.gcc": n}, status}` at `imports` bucket key `study/loc/<id>.json` (tenant-scoped bucket) and answers `ready` straight away.

### 3.3 Delta preview (`GET …/studies/:study/data/imports/:id`)

The route works in this order:

1. If the inventory import is not `ready`, it maps the status (`queued`/`reading` → `checking`; `failed` → `failed` with its error). If required columns are missing, it answers `failed` with `missing` listed and the error "Use the downloaded sheet: columns missing".
2. If it is `ready`, it reads `inventory/<id>/members.json` (already written by the job). It computes `studyDataDelta(before = effective members, after = uploaded members)`. Both sides go through `studyDataView()` against the **same** scenario values.

`studyDataDelta` (pure, solvers):

- Members are matched by **key**, which is how the importer will replace them.
- A member is unchanged when every attr is equal within tolerance: counts `|a − b| < 0.5`, money `|a − b| ≤ max(0.005, 1e-6 × |a|)`, and text equal. Integer-rounded sample counts therefore read as unchanged.
- Counts give `added`, `changed`, `removed` and `unchanged`.
- `lines` hold up to 50 line-level changes (group label, line label, units before → after), largest change in units (or $ for licences) first.
- `tiles` hold before → after for each view tile, and `reconcile` holds before → after.
- `from` = the source being replaced (`sample` or `tenant`).
- `rejected` comes from the import preview (count plus the first 20).

For Footprint, the delta is one line per editable channel (heads before → after) plus the Heads tile and reconcile.

### 3.4 Apply (`POST …/imports/:id/apply`)

- **Inventory:** the route calls the same code as `POST /inventory/imports/:id/apply` (extracted as `applyInventoryImport(c, deps, row, clientRequestId)`). That is `replaceInventory` → **`applyChangeset()`**: tenant data, no scenario, note `inventory:<kind> <file>`. The answer is `{changesetIds: [id], scenarioId: <request scenario>}`. The scenario does not change: inventory is tenant data.
- **Footprint:** the route builds variable changes `hc.us`/`hc.gcc` `set` from the stored values. It writes them with **`applyIntoDraft`** (base = the current scenario version, note `study-data:loc <file>`). The engine validates the ranges (`hc.us` 2000–4000, `hc.gcc` 300–2500), and an out-of-range value is a 422 with the variable's message. The write forks to the caller's draft as any write does. A moved scenario gives a 409 `SolverApplyConflict`. The answer carries `scenarioId` and `forkedFrom`.
- **Discard** reuses the inventory discard code (or deletes the footprint object).
- **After apply,** if the study is ON, the card becomes `out_of_date` (section 5.3). It does not re-run by itself.

---

## 4 · API contract

New file **`contract/api-contract/src/study-data.ts`**, exported from `index.ts`. Its routes are added to `studiesRoutes` in `routes.ts`. `StudyTile` in `studies.ts` gets two fields.

**In `studies.ts`** (defined here, because `StudyTile` needs them; `study-data.ts` imports them and does **not** re-export them, which avoids a duplicate export in `index.ts`):

```ts
/** Where a card's data comes from: the tenant's rows, the labelled sample, or the model's own cells (Footprint). */
export const StudyDataSource = z.enum(['tenant', 'sample', 'model']);
export type StudyDataSource = z.infer<typeof StudyDataSource>;

/** The toggle as tier 2 derives it (section 5). */
export const StudyParticipation = z.object({
  on: z.boolean(),
  state: z.enum(['off', 'on', 'out_of_date', 'running', 'moved']),
  /** Run whose write is in place (state on / out_of_date / moved). */
  appliedRunId: JobId.nullable(),
  /** Queued or running run of this study on the scenario, newer than the applied one. */
  runId: JobId.nullable(),
});
export type StudyParticipation = z.infer<typeof StudyParticipation>;

// StudyTile gains (optional so web fixtures keep type-checking until WP-D lands; the server always fills them,
// tier 1 reads a missing value as source 'sample', participation off):
//   source: StudyDataSource.optional(),
//   participation: StudyParticipation.optional(),
```

**New `study-data.ts`:**

```ts
import { z } from 'zod';
import { InventoryFailure, InventoryKind, InventoryRejected } from './inventory';
import { LocationPlanParams, SolverApplyConflict, StudyDataSource, StudyId } from './studies';
import { ChangesetId, ClientRequestId, JobId, ScenarioId, TenantSlug, Timestamp } from './ids';

/** How a value is shown; tier 1 formats, never computes. `usd_m` is $M, `usd` is dollars. */
export const StudyDataUnit = z.enum(['count', 'fte', 'usd_m', 'usd', 'years', 'mbps', 'pct', 'text']);
export type StudyDataUnit = z.infer<typeof StudyDataUnit>;

export const StudyDataParams = z.object({ tenant: TenantSlug, study: StudyId });
export const StudyImportParams = z.object({ tenant: TenantSlug, study: StudyId, id: JobId });
export const StudyScenarioQuery = z.object({ scenarioId: ScenarioId });

export const StudyDataColumn = z.object({
  id: z.string(),
  label: z.string(),
  unit: StudyDataUnit,
  /** Summed into group and total rows. */
  total: z.boolean(),
});
export type StudyDataColumn = z.infer<typeof StudyDataColumn>;

export const StudyDataCell = z.union([z.number(), z.string(), z.null()]);
export type StudyDataCell = z.infer<typeof StudyDataCell>;

export const StudyDataLine = z.object({
  id: z.string(),
  label: z.string(),
  sub: z.string().optional(),
  values: z.record(z.string(), StudyDataCell),
});
export type StudyDataLine = z.infer<typeof StudyDataLine>;

export const StudyDataGroup = z.object({
  id: z.string(),
  label: z.string(),
  /** 24-unit stroke paths from the catalog (classes.json, site-kinds.json, families.json). */
  icon: z.string().optional(),
  values: z.record(z.string(), StudyDataCell),
  /** At most 12; the rest are folded into an "Other" line and counted here. */
  lines: z.array(StudyDataLine).max(13),
  moreLines: z.number().int().min(0),
});
export type StudyDataGroup = z.infer<typeof StudyDataGroup>;

export const StudyDataTile = z.object({
  id: z.string(),
  label: z.string(),
  value: z.number(),
  unit: StudyDataUnit,
  /** This tile is the measure the reconciliation ties to the model. */
  ties: z.boolean(),
});
export type StudyDataTile = z.infer<typeof StudyDataTile>;

export const StudyReconcile = z.object({
  measure: z.object({ id: z.string(), label: z.string(), unit: StudyDataUnit }),
  itemised: z.number(),
  /** The model node(s) the measure ties to, spec ids verbatim (summed); null when the model holds none (Leaseback). */
  model: z.object({ ids: z.array(z.string()).min(1), label: z.string(), value: z.number() }).nullable(),
  /** model.value - itemised; null when model is null. Never forced to 0. */
  remainder: z.number().nullable(),
  /** itemised / model.value; null when model is null or model.value <= 0. */
  covered: z.number().nullable(),
  /** Σ groups against the total of the measure column; `ok` false is a bug. */
  internal: z.object({ groups: z.number(), total: z.number(), ok: z.boolean() }),
  /** Devices/Leaseback on tenant data: the other card's figure for the shared register (end-user book value). */
  sharedTie: z.object({ study: StudyId, label: z.string(), value: z.number(), same: z.boolean() }).nullable(),
  note: z.string().nullable(),
});
export type StudyReconcile = z.infer<typeof StudyReconcile>;

export const StudyDataViewRequest = z.object({
  scenarioId: ScenarioId,
  /** Footprint only: the run's family split (as `FootprintTodayRequest`). */
  split: LocationPlanParams.shape.split,
});
export type StudyDataViewRequest = z.infer<typeof StudyDataViewRequest>;

export const StudyDataView = z.object({
  study: StudyId,
  source: StudyDataSource,
  kinds: z.array(z.object({ kind: InventoryKind, rows: z.number().int().min(0), at: Timestamp.nullable(), editable: z.boolean() })),
  /** Other studies that read the same editable kind (an upload here changes them too). */
  shared: z.array(StudyId),
  columns: z.array(StudyDataColumn),
  groups: z.array(StudyDataGroup),
  totals: z.record(z.string(), StudyDataCell),
  tiles: z.array(StudyDataTile).min(1).max(5),
  reconcile: StudyReconcile,
  /** Calendar year ages are measured from. */
  asOf: z.number().int(),
  /** Members behind the view (what the Data sheet holds). */
  members: z.number().int().min(0),
  warnings: z.array(z.string()),
});
export type StudyDataView = z.infer<typeof StudyDataView>;

export const StudyWorkbook = z.object({ fileName: z.string(), contentBase64: z.string().min(1) });
export type StudyWorkbook = z.infer<typeof StudyWorkbook>;

export const StudyImportRequest = z.object({
  scenarioId: ScenarioId,
  name: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(1),
});
export type StudyImportRequest = z.infer<typeof StudyImportRequest>;

export const StudyDeltaLine = z.object({
  group: z.string(),
  label: z.string(),
  status: z.enum(['added', 'changed', 'removed']),
  /** Units (heads for Footprint, owned for Licences) before and after; null when absent on that side. */
  before: z.number().nullable(),
  after: z.number().nullable(),
});
export type StudyDeltaLine = z.infer<typeof StudyDeltaLine>;

export const StudyDelta = z.object({
  /** What the apply replaces. */
  from: StudyDataSource,
  added: z.number().int().min(0),
  changed: z.number().int().min(0),
  removed: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  lines: z.array(StudyDeltaLine).max(50),
  moreLines: z.number().int().min(0),
  tiles: z.array(z.object({ id: z.string(), label: z.string(), unit: StudyDataUnit, before: z.number(), after: z.number() })),
  reconcile: z.object({ before: StudyReconcile, after: StudyReconcile }),
  rejected: z.object({ count: z.number().int().min(0), first: z.array(InventoryRejected).max(20) }),
  /** Studies whose numbers this apply also changes (shared register). */
  alsoChanges: z.array(StudyId),
});
export type StudyDelta = z.infer<typeof StudyDelta>;

export const StudyImport = z.object({
  id: JobId,
  study: StudyId,
  status: z.enum(['checking', 'ready', 'failed', 'applied', 'discarded']),
  fileName: z.string(),
  delta: StudyDelta.nullable(),
  /** Required columns the file lacks (status failed). */
  missing: z.array(z.string()),
  error: InventoryFailure.nullable(),
});
export type StudyImport = z.infer<typeof StudyImport>;

export const StudyImportApplyRequest = z.object({ scenarioId: ScenarioId, clientRequestId: ClientRequestId });
export type StudyImportApplyRequest = z.infer<typeof StudyImportApplyRequest>;

export const StudyImportApplyResponse = z.object({
  changesetIds: z.array(ChangesetId).min(1),
  /** The scenario to show next: unchanged for inventory; the caller's draft for Footprint. */
  scenarioId: ScenarioId,
  forkedFrom: ScenarioId.optional(),
});
export type StudyImportApplyResponse = z.infer<typeof StudyImportApplyResponse>;

export const StudyParticipationRequest = z.object({ scenarioId: ScenarioId, on: z.boolean(), clientRequestId: ClientRequestId });
export type StudyParticipationRequest = z.infer<typeof StudyParticipationRequest>;

export const StudyParticipationResponse = z.object({
  /** `running`: a worker run was queued (202); call again with on: true when the tile's run is done. */
  state: z.enum(['on', 'off', 'running']),
  scenarioId: ScenarioId,
  forkedFrom: ScenarioId.optional(),
  runId: JobId.nullable(),
  changesetId: ChangesetId.nullable(),
  net: z.object({ from: z.number().nullable(), to: z.number().nullable() }),
});
export type StudyParticipationResponse = z.infer<typeof StudyParticipationResponse>;

export const StudyParticipationConflict = SolverApplyConflict;
```

`inPlan` stays on `StudyTile`. `StudyParticipationConflict` is only an alias. If the route table needs a distinct name, use `SolverApplyConflict` directly.

### 4.1 Routes (add to `studiesRoutes`)

| Name | Method | Path | Body / query | 2xx | Errors | Role |
|---|---|---|---|---|---|---|
| `studyDataView` | POST | `/api/t/:tenant/studies/:study/data/view` | `StudyDataViewRequest` | 200 `StudyDataView` | 404 | any member (a read; POST only to carry the split, as `footprintToday`) |
| `studyWorkbook` | GET | `/api/t/:tenant/studies/:study/data/workbook` | `StudyScenarioQuery` | 200 `StudyWorkbook` | 404 | any member |
| `studyImportCreate` | POST | `/api/t/:tenant/studies/:study/data/imports` | `StudyImportRequest` | 202 `StudyImport` | 413, 415, 422 | owner, editor |
| `studyImportGet` | GET | `/api/t/:tenant/studies/:study/data/imports/:id` | `StudyScenarioQuery` | 200 `StudyImport` | 404 (also when the import's kind is not this study's editable kind) | any member |
| `studyImportApply` | POST | `/api/t/:tenant/studies/:study/data/imports/:id/apply` | `StudyImportApplyRequest` | 200 `StudyImportApplyResponse` | 409 `SolverApplyConflict` (loc), 422 | owner, editor |
| `studyImportDiscard` | POST | `/api/t/:tenant/studies/:study/data/imports/:id/discard` | – | 200 `StudyImport` | 422 | owner, editor |
| `studyParticipation` | POST | `/api/t/:tenant/studies/:study/participation` | `StudyParticipationRequest` | 200 / 202 `StudyParticipationResponse` | 409 `StudyParticipationConflict`, 422 | owner, editor |

All of them answer `cache-control: private, no-cache`. `GET /studies` also returns the new tile fields.

---

## 5 · The participation toggle

### 5.1 State (derived; `domain/src/studies/participation.ts`, pure)

The inputs are the ones `buildStudiesView` already gets, plus the latest run per problem (already loaded), the current inventory hashes and the current basis value.

| state | on | Rule |
|---|---|---|
| `off` | false | No `study:<id>:` write holds. This is the default for every tenant today: nothing is applied, so numbers stay identical. |
| `on` | true | The newest `study:<id>:<run>` write still holds (`writeHolds`), and that run's data is current (see `out_of_date`). |
| `out_of_date` | true | The write holds, but the data moved since the applied run. That is any of: (a) the applied run was **tenant** data and an inventory hash of a kind it reads differs. Sample runs are exempt from the hash check, as in `buildStudiesView` today. (b) The applied run was **sample** data and the study's editable kind now has tenant rows (the source changed). (c) Devices, Network, Licences: the run detail's `basis.value` differs from today's basis node by more than 1e-6 relative. (d) Footprint: today's heads total differs from the run's `today` total. |
| `running` | (as before) | A queued or running run of the study exists on this scenario, newer than the applied run, and the client asked for ON (the client keeps this intent; the server reports `runId`). |
| `moved` | false | The newest study write exists but no longer holds, because someone changed a lever input by hand. The chip reads "Changed by hand". |

A scenario-version move caused by *another* card or edit does **not** make a card out of date. That is why `out_of_date` is driven by data and basis, not by `scenarioVersion`. The existing `run.stale` stays as it is for Result.

**The applied run** is loaded by the run id in the newest study note, using `getSolverRun` (tenant-scoped, any scenario). It is never looked up through `latestRunsByProblem`, which filters by scenario. A run stays on the scenario it was started from, while its write may have forked into a draft, so on a draft the applied run's `scenario_id` is the parent. That is expected.

`parseStudyNote` matches only `^study:`, so the OFF note `study-off:<id>:<run>` is not read as a study write. `listStudyChangesets` filters `like 'study:%'`, so OFF changesets are not returned there. The new loader in section 5.4 reads both.

### 5.2 ON (`POST …/participation {on: true}`)

1. Load the scenario. If it is a locked preset, the write forks to the caller's draft as `applyIntoDraft` already does. The response `scenarioId` is the scenario the client must show from then on (`useAddToPlan` does the same).
2. Find the newest **done** run of the study whose `scenarioVersion` equals the current version and whose hashes equal the current hashes. If there is one, go to step 4.
3. Otherwise **re-run** on the current version. Params are built with `settingsOf(newest run params)`: only person-chosen settings carry over. Every key of the study's params schema **except** `data`, `catalog`, `basis` and `planYear` (and `sampleUsage`, which is recomputed). Then `data.source` is **recomputed** from the current effective source: `tenant` when the editable kind has rows, else `sample`. Licences with licences but no usage use `{ data: { source: 'tenant' }, sampleUsage: true }`. `withTenantDefaults` refills catalog, basis and hashes as it does for every run. With no run at all, use the defaults plus the recomputed source. This prevents a Refresh after an upload from re-running on the sample. **The Settings "Run" button follows the same rule:** its `source` comes from `tile.source`, never from a sticky local "Use sample" choice once tenant data exists (WP-D changes `setDeviceSource` and the other per-study source setters to follow `tile.source`). Use the extracted quick-run helper `runStudyQuick(c, scenarioId, spec)` from `routes/solver/routes.ts`. If it finishes within `QUICK_LIMIT_MS`, continue. If not, it becomes a worker job: answer **202** `{state: 'running', runId}`. The client watches the tile (existing studies refetch or WS), and when `run.status === 'done'` it POSTs `on: true` again. The call is idempotent.
4. Apply the run as `POST /solver-runs/:id/apply` does, using the extracted helper `applyRun(c, run, clientRequestId, { pin: true })`. That is `applyIntoDraft` → `applyChangeset()`, note `study:<id>:<run>`, with a journal entry. Answer 200 `{state: 'on', changesetId, net}`.
5. **Pin the unchanged inputs.** State is derived from changesets, so ON must always leave a holding `study:<id>:<run>` write. Otherwise a run that confirms the plan, or a Refresh that lands on the same capped figure, would read as off or as out of date forever. With `pin: true`, `applyRun` adds a `set` with `new_value = current value` for every hand-off input of the study (registry `handoff.savings[].var`/`ot`, or `handoff.cash[]`) that the run does not already change and that the model has. Such a changeset always has at least one row, and its note names the new run, so `appliedRunId` moves to the newest run. **To verify (WP-C, first pg test):** `applyChangeset` accepts a `set` whose value equals the current one. If it rejects it, the fallback is 422 "This study confirms the plan" and the card stays off with the hint "Confirms plan". Report which path was taken in the PR.

### 5.3 Out of date while ON

The card keeps its ON state and the plan keeps the last applied figures. An amber chip "Out of date" and a ↻ **Refresh** button appear. Refresh = `on: true` again (steps 2–4). It does not need to OFF first, because the OFF restore target (section 5.4) skips over stacked study writes. Nothing re-runs by itself after a data upload. That is judgment call J3.

### 5.4 OFF (`POST …/participation {on: false}`)

OFF restores the inputs to what they were **before the study first wrote them**. The previous study figure is the wrong target.

1. Load the change rows: `listStudyChangeRows(tx, scenarioId, studyId)` (new, `data-access/src/studies.ts`). It returns every applied changeset of the scenario whose seq-0 note starts `study:<id>:` or `study-off:<id>:`, oldest first, each with its variable changes `{key, member, old_value, new_value}`.
2. Pure domain, `restoreChanges(rows, current)`, per input (key, member) the study wrote:
   - Start at the input's **newest** `study:<id>:` change. If the current value differs from that change's `new_value` (beyond 1e-9 relative), someone changed the input by hand since. Leave it alone and add it to `warnings`.
   - Otherwise walk **backwards** through the earlier `study:<id>:` changes of the same input. Continue only while the earlier change's `new_value` equals the later change's `old_value`, meaning the chain is unbroken with no hand edit in between. Stop at a `study-off:<id>:` changeset, or at the first break.
   - The restore value is the `old_value` of the earliest change reached. `null` means the input was inherited, which gives op `unset`. Example: study write → hand edit → ON (Refresh) → OFF restores the **hand-edited** value, not the original one.
   - Emit a change only where the restore value differs from the current value.
3. If the list is empty, answer 200 `{state: 'off', changesetId: null}`.
4. Otherwise `applyIntoDraft({ changes, note: 'study-off:<id>:<runId of newest chain write>', baseVersion: current })` → `applyChangeset()`. Answer 200 with `net`.

**In `moved` state** (some inputs changed by hand, others still holding study values), the switch shows off with "Changed by hand":

- **Switching on** re-applies the study (steps 2–5) and overwrites the hand changes. The switch tooltip says "Turning on replaces hand changes".
- A `⋯` menu item **"Remove study values"** calls OFF. OFF restores only the inputs that still hold study values and leaves the hand-edited ones, as the walk above does.

Leaseback restores `corp.slb[fy27]`, and Footprint restores `lev.L03.pct`, `lev.L04.pct` and `lev.L05.rel`. The same code covers both.

The existing `POST /changesets/:id/revert` is not used. It reverses one changeset, and that fails on a stacked chain.

### 5.5 Home strip

"Study-backed $X of $Y run-rate" stays (`backed`). Cards that are ON count there through `writeHolds`, unchanged. Leaseback never counts, because it is a cash study.

---

## 6 · Server, data access, tests at tier 2

### 6.1 New pure functions (signatures are fixed so packages can build in parallel)

```ts
// tier2-logic/domain/src/studies/data.ts (add)
export interface StudyAssetLine extends StudyAssetRow { readonly key: string; readonly make?: string; readonly model?: string }
export function assetLinesOf(members: readonly InvMember[]): StudyAssetLine[];

// tier2-logic/domain/src/studies/participation.ts (new)
export interface StudyChangeRow { readonly changesetId: string; readonly at: string; readonly note: string; readonly changes: readonly { key: string; member: string; old_value: number | null; new_value: number | null }[] }
export function participationOf(input: { study: StudyKind; writes: readonly StudyWrite[]; valueOf: StudiesViewInput['valueOf']; latestRun: RunFact | undefined; appliedRun: RunFact | undefined; hashes: Readonly<Record<string, string>>; basisNow: number | null; basisAtRun: number | null; headsNow?: number; headsAtRun?: number }): { on: boolean; state: 'off' | 'on' | 'out_of_date' | 'running' | 'moved'; appliedRunId: string | null; runId: string | null };
export function restoreChanges(rows: readonly StudyChangeRow[], studyId: StudyId, current: (key: string, member: string) => number | undefined): { changes: Change[]; warnings: string[]; runId: string | null };
export const offNote = (study: StudyId, runId: string): string => `study-off:${study}:${runId}`;

// tier2-logic/solvers/src/studies/data/index.ts (new)
export interface StudyDataInput {
  readonly study: StudyId;
  readonly asOf: number;
  readonly members: Readonly<Partial<Record<InventoryKind, readonly InvMember[]>>>;   // tenant rows (may be empty)
  readonly catalog: unknown;                                    // the same catalog object withTenantDefaults puts in params
  readonly cell: (id: string) => number | null;                  // engine value of the scenario, by spec id
  readonly split?: LocationPlanParams['split'];
}
export function effectiveMembers(input: StudyDataInput): { source: StudyDataSource; members: Readonly<Partial<Record<InventoryKind, readonly InvMember[]>>> };
export function studyDataView(input: StudyDataInput): StudyDataView;           // contract type
export function studyDataDelta(input: StudyDataInput, after: readonly InvMember[], rejected: { count: number; first: InventoryRejected[] }): StudyDelta;
export function footprintDelta(input: StudyDataInput, values: Readonly<Record<'hc.us' | 'hc.gcc', number>>): StudyDelta;

// solvers: export (no arithmetic change)
export function deviceSampleRows(catalog: DeviceCatalog, basisValue: number | null, econ: Econ, cycles?: Record<string, number>): AssetRow[];  // lifted from deviceLifecycleProblem
export function leasebackSampleRows(cat: LeasebackCatalog, cell: (id: string) => number | null): AssetRow[];                               // was private sampleRows
// sampleNetwork, sampleEstate, todayHeads, residualAt, fleetsFrom, todayOf: already exported

// tier2-logic/excel/src/study-workbook.ts (new). The excel package depends on domain, spec and exceljs only, so it does NOT
// import the contract. `StudyViewLike` is a local structural type in excel/src/types.ts that mirrors the fields of
// `StudyDataView` it reads (columns, groups, totals, tiles, reconcile, study as string), so the server passes the
// contract value straight in.
export function buildStudyWorkbook(view: StudyViewLike, data: StudyWorkbookData): ExcelJS.Workbook;
export interface StudyWorkbookData { readonly kind: InventoryKind | null; readonly headers: readonly string[]; readonly rows: readonly (readonly (string | number | null)[])[]; readonly extras: readonly { name: string; headers: string[]; rows: (string | number | null)[][] }[]; readonly meta: Record<string, string | number> }
export function studyDataRows(study: string, members: Readonly<Partial<Record<InventoryKind, readonly InvMember[]>>>): StudyWorkbookData; // members -> Data sheet rows with columns.json labels, integer counts
export function parseFootprintChannels(content: TabularContent): { values: Partial<Record<'hc.us' | 'hc.gcc', number>>; errors: string[] };
```

`studyDataView` must not load anything. The server passes `catalog` from the same resolution `withTenantDefaults` uses for each problem, so the view and a run read identical catalogs. `cell` is the scenario engine evaluation the studies route already builds (`engine()`).

### 6.2 Server (`tier2-logic/server/src/routes/studies/`)

- `data.ts` (new): the six data routes. It loads members (`loadMembers` filtered to the study's kinds), catalog and engine, then calls the pure functions.
- `participation.ts` (new): the participation route (section 5).
- `routes.ts`: registers both and adds `source` and `participation` to the tiles. `participationOf` is called per tile, with `basisNow` taken from the engine.
- `routes/inventory/routes.ts`: extract `startInventoryImport` and `applyInventoryImport`. The existing routes call them, so their behaviour does not change.
- `routes/solver/routes.ts`: extract `runStudyQuick` and `applyRun`. The existing quick and apply routes call them, so their behaviour does not change.

### 6.3 Data access (`tier2-logic/data-access/src/studies.ts`)

`listStudyChangeRows(tx, scenarioId, study)` follows the `listStudyChangesets` SQL but also returns `old_value`. Its filter is `note like 'study:<id>:%' or note like 'study-off:<id>:%'`, ordered oldest first, with `tenantScope` and RLS as usual. There are no new tables, and the leak repo spec gets no table entry. Add one repo test proving another tenant's rows are invisible, as `listStudyChangesets` already has.

### 6.4 Leak spec

`tier2-logic/server/test/leak/leak.routes.spec.ts` enforces "every route has a leak case". Add one case for each of the 7 new `METHOD path` keys:

- an `own` call as `ana`;
- a `foreign` call on another tenant's slug (expect 404);
- for the `:id` routes, an `aimed` call using another tenant's `invImportId` through `/studies/dev/data/imports/:id` (expect 404).

---

## 7 · UI

### 7.1 Rename

- `MODULE_COPY.studies` → `label: 'Infra'`, `title: 'Infra modeling studies'`, `hint: 'Infra modeling studies'`.
- `ui/shell` `RailItem` gets optional `hint?: string`, rendered as `title` and `aria-label` on the rail link. The rail is 60 px wide with 10 px labels, and "Benchmarks" already clips, so the visible label is one short word.
- `COPY.screen` = 'Infra modeling studies'. This is the `<main aria-label>` and the panel header.
- Update e2e: `e2e/tests/storyline.spec.ts` (4 places) and `e2e/shots/t3.spec.ts` (2), where `getByRole('main', { name: 'Studies' })` becomes `'Infra modeling studies'`. Also update `studies.test.tsx`.

### 7.2 Card with toggle (home, 1280×720 and 1920×1080)

The tiles grid stays at 5 across on 1920 and 3 + 2 on 1280. The toggle sits on its own row at the bottom of the card. It is a real `<button role="switch" aria-checked>` and is **not** inside the open button: today `gp-st-open` wraps the whole tile, so it is split into the open area plus a footer.

```
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ [≡] Devices          Sample  │   │ [≡] Devices     Out of date  │
│     Refresh & lifecycle      │   │     Refresh & lifecycle      │
│                              │   │                              │
│   $4.2M / yr                 │   │   $4.2M / yr                 │
│   ▣ 24,230 units  ✓ ties     │   │   ▣ 24,360 units  ✓ ties     │
├──────────────────────────────┤   ├──────────────────────────────┤
│ In plan            ( ○   )   │   │ In plan  ↻     (   ● )       │
└──────────────────────────────┘   └──────────────────────────────┘
   off (default)                       on, data changed since
```

- The footer is the switch "In plan" (off / on) plus a state glyph:
  - spinner when `running`
  - ↻ when `out_of_date` (click = Refresh)
  - ✋ "Changed by hand" when `moved`
- A switch click calls `studyParticipation`, disables the switch until it answers, and on 202 shows the spinner and re-POSTs when the tile's run is done.
- The second headline line is `units` from the view's first tile, plus the tie glyph from `reconcile`: ✓ ties, ◐ partial, ⚠ over, i (Leaseback). The home asks for the view only when a card is visible and caches it per (study, scenario).
- `canWrite === false` → the switch is disabled, with the tooltip "Editors can change this".

### 7.3 Data step (grouped)

This replaces today's row-count list. Footprint keeps its existing `FootprintTodayStep` *below* the grouped table, for the split editor.

```
1280×720 (content ≈ 1150 px wide)
┌ [<] [≡] Devices                      Sample ──────────────── Data · Settings · Result · Plan ┐
│ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐                                   │
│ │ Units   │ │Book val.│ │Residual │ │Deprec.  │ │Annual ✓ │   [⇩ Excel] [⇧ Upload]            │
│ │ 24,230  │ │ $9.8M   │ │ $6.1M   │ │ $3.4M/yr│ │ $21.6M  │   ⟲ Shared with Leaseback          │
│ └─────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘                                   │
│ ── reconciliation strip ───────────────────────────────────────────────────────────────────── │
│ Annual cost $21.6M + Not itemised $0.0M = End-user (lv.euc) $21.6M  ✓ Ties    Book value: not in model │
│ ────────────────────────────────────────────────────────────────────────────────────────────── │
│ Group / model             Units   Age  Cost $M  Book $M  Resid. $M  Depr. $M  Annual $M        │
│ ▾ [▭] Laptop              9,188   1.9   12.9     6.6      4.4        3.2      14.1             │
│     Dell Latitude 5440    4,594   1.9    6.4     3.3      2.2        1.6       7.0             │
│     Lenovo ThinkPad T14   2,756   1.9    3.9     2.0      1.3        1.0       4.2             │
│     HP EliteBook 840      1,838   1.9    2.6     1.3      0.9        0.6       2.8             │
│ ▸ [▯] Mobile             10,374   1.0    …                                                    │
│ ▸ [▭] Desktop             2,668   2.0    …                                                    │
│ ▸ [▭] 9 more classes      2,000   …     (each a group row; "Other" only folds lines, never groups) │
│ Total                    24,230   …              9.8      6.1        3.4      21.6             │
└──────────────────────────────────────────────────────────────── [Back]            [Next ▸] ─┘
```

- Groups start collapsed except the largest. The table scrolls inside the step and the header row is sticky. At 1280 the "Cost $M" column hides, keeping the six most important columns. At 1920 all columns show.
- Tiles come from `view.tiles` (max 5) and the tie tile carries ✓. All figures are formatted, never computed.
- **⇩ Excel** calls `studyWorkbook` and saves the base64 as a file (the same pattern as the inventory template download). It is always enabled, for readers too.
- **⇧ Upload** opens the upload sheet (section 7.4). It is disabled without `canWrite`. Footprint: "⇧ Upload heads".
- The source chip in the header shows "Sample", "Your data · 12 Nov" or "From the model".
- The old "Add data" and "Use sample" buttons stay in a small `⋯` menu (Add data opens the existing DataSheet for other kinds, such as prices and usage).

### 7.4 Upload → delta → apply (a three-step wizard in a side sheet; it reuses the `DataSheet` shell and styles)

```
① Drop                    ② Check                                        ③ Done
┌────────────────────┐    ┌───────────────────────────────────────────┐  ┌──────────────────┐
│  ⇧                 │    │ devices-2026-12-07.xlsx      replaces Sample│  │  ✓ Saved         │
│  Drop the Excel    │    │  + 3 added   ~ 12 changed   − 1 removed    │  │  24,360 units    │
│  or choose a file  │    │                                            │  │  ⚠ In plan: out  │
│  .xlsx · .csv      │    │  Units      24,230 → 24,360   ▲ 130        │  │  of date ↻       │
│                    │    │  Book value  $9.8M → $10.1M   ▲ $0.3M      │  │       [Close]    │
│  [Choose file]     │    │  Annual ✓   $21.6M → $21.9M   ▲ $0.3M      │  └──────────────────┘
└────────────────────┘    │  Tie: Not itemised $0.0M → −$0.3M ⚠ over   │
                          │  ───────────────────────────────────────── │
                          │  ~ Dell Latitude 5440   4,594 → 4,700      │
                          │  + Apple MacBook Air        – → 24         │
                          │  − HP EliteBook 830     12 → –             │
                          │  +9 more                                   │
                          │  ⚠ 2 rows skipped (row 14: class "pad"…)   │
                          │  ⟲ Also changes Leaseback                  │
                          │          [Discard]          [Apply ▸]      │
                          └───────────────────────────────────────────┘
```

- While `checking`, a spinner with the stage label (Reading → Checking).
- `failed` shows the error title, its detail and the missing columns, plus "Download the sheet again" (⇩).
- **Apply** calls `studyImportApply`, then invalidates `studies`, `studyData` and `inventory`. For Footprint, navigate to the returned `scenarioId` (draft) the same way `useAddToPlan` does.
- Before apply, the colour cues are: + green, ~ amber, − red. The tie line uses the strip semantics from section 2.6.

### 7.5 Reconciliation strip (one shared component `TieStrip`)

```
[✓] Annual bill $38.4M  +  Not itemised $0.0M  =  Network & telecom  $38.4M        lv.net
[◐] Annual cost $12.0M  +  Not itemised $18.0M (60%)  =  Software spend after L09  $30.0M   lev.L09.sw9
[⚠] Annual cost $22.0M  −  Over the model $0.4M  =  End-user $21.6M                  lv.euc
[i] Book value $41.2M · Not in the model; when on, only the cash enters the plan (corp.slb FY27)
    End-user book value $9.8M = Devices ✓
```

The spec ids are shown in small mono at the right. Hovering a value shows the full number.

### 7.6 Files (tier 1)

- `modules/studies/data/`: `DataStep.tsx`, `GroupTable.tsx`, `TieStrip.tsx`, `UploadSheet.tsx`, `useStudyData.ts`, `useStudyImport.ts`, `useParticipation.ts`, `copy.ts`, `styles.ts`
- `Tile.tsx` gets the footer and switch.
- `StudyScreen.tsx`: the data step body becomes `DataStep`. The Plan step's primary button becomes "Include in plan" / "Remove from plan" through the same participation hook, and its from → to rows stay.
- `state.ts`: `tileState` gives priority to `participation.state`.
- `copy.ts`
- `data/` hooks in `web/src/data` follow the existing `useStudies` pattern (keys `dataKeys.studyData(tenant, scenario, study)`).

Tokens only, and no airline marks. Icons come from the catalogs, via the view.

---

## 8 · Tests (per package; affected packages only)

| Package | Must hold |
|---|---|
| contract | `schemas.spec.ts`: round-trip fixtures for every new schema. `studies.spec.ts`: `StudyTile` with the new fields. Route table entries present. |
| domain | `columns.json` has make/model and the ownership synonym fix. `aggregate`: a blank make/model key is **byte-identical** to before (snapshot of existing fixture keys and `inventoryHash`); the key includes make/model when given; `|` is rejected. `models.json` covers all 18 classes and shares add up to 1. `assetLinesOf` keeps make/model. `participationOf`: every state in the table in section 5.1. `restoreChanges`: single write; stacked writes (restores the earliest old value of the unbroken chain); study → hand edit → ON → OFF restores the hand-edited value; OFF then ON then OFF; inherited (null → unset); a value changed by hand since the newest write is skipped and warned. `participationOf`: a sample run is exempt from the hash check, and a sample run with tenant rows now present is `out_of_date`. `parseStudyNote('study-off:…')` is null. |
| solvers | `pnpm parity:golden` unchanged. Every existing study spec unchanged (the sample refactor changes no number). `studyDataView` for each study on the sample: Σ lines = group = total for every `total` column; Network and Devices remainder within 1e-9 of 0 at defaults; Licences `covered` = `basisShare`; Footprint heads = Σ of the four cells. Devices and Leaseback end-user sample rows are identical. On tenant fixtures: the remainder equals node − itemised exactly, with no clamping. `studyDataDelta`: the integer-rounded sample reads unchanged; added/changed/removed counts; `alsoChanges` = `['slb']` for dev. NBV, residual and depreciation formulas match hand-computed values for one cohort. |
| excel | `pnpm test:excel`. `buildStudyWorkbook`: sheets present; `Summary` has SUM formulas; the `Data` headers equal the `columns.json` labels; `_meta` is hidden. **Round trip:** read back with `readTabular`, then `pickSheet` with the preset kind picks `Data`, then `mapColumns` has no missing columns, then `aggregate` → the keys equal the effective member keys (for each inventory study, on the sample). `parseFootprintChannels` accepts the downloaded file and rejects text in Heads. |
| server | `routes/studies/data.pg.test.ts`: view for a sample tenant and a tenant with assets; workbook downloads; import → ready → delta → apply → the inventory row count changes; apply on `loc` writes `hc.us` into the draft and a range error is 422. `participation.pg.test.ts`: ON with no run (quick) → `study:` changeset and `inPlan`; ON again is a no-op; a run that changes nothing still leaves the card on (pin) and a Refresh landing on the same figure clears `out_of_date`; Refresh after an upload re-runs on **tenant** data (params rebuilt by `settingsOf`); ON on card B after card A → no 409 (re-run); OFF restores the exact pre-study values after a refresh; OFF when moved by hand leaves that input and warns; 202 path with an over-limit stub. The inventory and solver route suites pass unchanged. The leak routes spec has the 7 new keys. |
| web | `studies.test.tsx` updated for the rename. `DataStep` renders groups and tiles from a fixture view without arithmetic (no `reduce` over money in tier 1; `pnpm tier-check`). The switch calls participation and handles 200, 202 and 409. The upload wizard shows the delta and applies. e2e smoke: `Infra modeling studies` main; Devices → Data shows grouped rows; the toggle on, then off, returns `res.net` to its starting value. |

---

## 9 · Work breakdown

**Branches:** one backlog item per branch (`bl/<id>-<slug>`). Commits are conventional and end with the item id. The ids continue the UAT series: UAT-06 is the contract, UAT-07 to UAT-10 are the four work packages.

### 9.0 Must land first: UAT-06 · contract (half a day, one builder, before the packages start)

- `contract/api-contract/src/study-data.ts` (section 4, verbatim)
- `studies.ts`: `StudyDataSource`, `StudyParticipation`, and the **optional** `StudyTile` fields
- `routes.ts` entries and `index.ts` export
- schema tests

Because the new tile fields are optional, the existing server, web fixtures and tests keep type-checking without edits. The leak "every route has a case" check reads the server router, not the contract, so declaring the routes in the contract alone does not break it.

### 9.1 The four parallel packages (disjoint file ownership)

| WP | Item | Owns (only these files) | Builds | Depends on |
|---|---|---|---|---|
| **A · Pure logic** | UAT-07 | `tier2-logic/domain/src/inventory/columns.json`, `aggregate.ts`, `domain/src/studies/data.ts`, `domain/src/studies/participation.ts` (new), `domain/src/studies/assets/models.json` (new), `domain/src/studies/index.ts` / `domain/src/index.ts` exports; `tier2-logic/solvers/src/studies/devices.ts` and `leaseback.ts` (export the sample functions only), `solvers/src/studies/data/**` (new), solvers index export; their tests | Sections 1, 2, 5.1, 5.4 (pure), 6.1 domain and solvers signatures | UAT-06 |
| **B · Excel** | UAT-08 | `tier2-logic/excel/src/study-workbook.ts`, `study-parse.ts` (new), `excel/src/index.ts` export; tests | Section 3.1, `parseFootprintChannels`, `studyDataRows` | UAT-06. Reads `columns.json` labels through `@glidepath/domain` `COLUMN_CATALOG` (existing). The make/model labels arrive with A; until then, write the test fixtures against the catalog so they pick up A's change. |
| **C · Server and data access** | UAT-09 | `tier2-logic/server/src/routes/studies/**`, `routes/inventory/routes.ts` (helper extraction), `routes/solver/routes.ts` (helper extraction), `tier2-logic/data-access/src/studies.ts` (+ export), `server/test/leak/leak.routes.spec.ts`; pg tests | Sections 3.2–3.4, 4.1, 5.2–5.4 orchestration, 6.2–6.4 | UAT-06. Codes against the A and B signatures in section 6.1. Merge after A and B, or stub them behind those exact signatures until they land. |
| **D · UI** | UAT-10 | `tier1-presentation/web/src/modules/studies/**`, `web/src/global/shell/modules.tsx`, `tier1-presentation/ui/src/shell/Rail.tsx` (+ its test), `web/src/data/**` (new study-data hooks and keys only), `e2e/tests/storyline.spec.ts`, `e2e/shots/t3.spec.ts` | Section 7 | UAT-06 only. Builds against contract fixtures and mocked fetch. Integration e2e runs after C merges. |

**Merge order:** UAT-06 → (A, B, D in any order) → C → e2e smoke (`pnpm e2e -- --trace off`) with the stack up.

**Rules for every builder:**

- Do not edit files owned by another package. If you need a change there, note it in the PR for its owner.
- Run affected packages only: `pnpm turbo run typecheck lint test --filter=<pkg>...`.
- Never weaken a test.
- A and C also run `pnpm parity:golden`, `pnpm tier-check` and `pnpm test:leak`.

---

## 9.2 · Overrides after review (these win over sections above)

1. **Re-run after upload (replaces J3 and the last bullet of 3.4).** The product owner was told the result re-runs on edits. After a successful apply the UI does it, with no second click: a card that is ON calls `studyParticipation {on: true}` (re-runs and re-applies); a card that is OFF runs the study on the new data through the existing run hook, plan unchanged. The upload button reads "Apply and re-run". The "Out of date" chip and refresh stay for changes made elsewhere (Add data, the other card on the shared register).
2. **Rail label (replaces J11 and the label in 7.1).** The product owner asked for the name on the left icon. The rail label reads "Infra modeling studies" wrapped on up to three centred lines (a `wrap` flag on the rail item); no abbreviation. The rail must still show or scroll to every item at 1280x720.
3. **Branch.** All work is on `claude/project-thread-rzb0kp`; no `bl/` branches. Commits end with their UAT id.

## 10 · Judgment calls for the product owner

- **J1 · Maker names.** The sample shows real make and model names ("Dell Latitude 5440") because you asked for that. They live in one JSON file (`assets/models.json`) labelled illustrative. They can be swapped for generic names ("Maker A Pro 14") in that file alone. The asset catalog itself stays maker-free.
- **J2 · The Devices and Leaseback register is shared.** An upload from either card replaces it for both, and the delta says "Also changes Leaseback". On the sample, each card shows its own sample, because the data-centre estates differ.
- **J3 · No auto re-run.** When data changes on a card that is in the plan, the plan keeps the last figures and the card shows "Out of date ↻". One click refreshes it. Automatic re-runs would make plan numbers move without anyone choosing that.
- **J4 · Turning a card on runs the study.** If its result is older than the plan, it runs again first (with the last settings, or the defaults), so cards never block each other with "the plan moved" errors. Long runs show a spinner and finish by themselves while the page is open.
- **J5 · Turning a card off restores the plan.** The levers go back to exactly what they were before that study first touched them. A lever someone changed by hand afterwards is left alone, and the card says so.
- **J6 · On/off is per scenario,** like any plan change. On a locked preset it lands in your own draft copy.
- **J7 · "Not itemised" is shown, never hidden.** Examples: Licences on the sample covers 40% of software spend by design, so it shows a 60% gap. Leaseback has no model number to tie to (book value is not in the model), so it shows its internal totals instead.
- **J8 · The sample shown uses default settings.** Its annual cost ties exactly at defaults. A run with other settings may scale its sample slightly differently, and Result shows that run's own coverage.
- **J9 · Edits happen in Excel.** There is no in-app cell editing in this cut: download, edit, upload, check the delta, apply. Deleted rows are removed. Usage files and price quotes still go through **Add data**, because usage cannot round-trip (only counts are kept).
- **J10 · Footprint edits two numbers.** Only US employees (`hc.us`) and GCC employees (`hc.gcc`) can be edited from the Excel file. Contractor heads are derived in the model. The family split stays a study setting.
- **J11 · Rail label.** The rail is too narrow for "Infra modeling studies", so the icon reads **"Infra"** and the full name shows on hover, in the screen title and for screen readers.
- **J12 · No migration and no new tables.** Make and model ride in the existing JSON attributes, and on/off is read from the plan's change history.
- **J13 · A study that confirms the plan still counts as on.** If a study's figures equal what the plan already holds, turning it on records them as study-backed anyway. A write that changes no value keeps the switch on.
- **J14 · Adopting a sample is not always neutral.** Adopting the Licences sample keeps sample usage, so the result moves. Adopting the Network sample keeps the bill only up to the rounding of how many sites each sample site stands for. The delta preview shows both before you apply.

## Typing over a figure (UAT-11)

- A row of the view names the columns that may be typed over (`edit`). Tier 1 only shows them as inputs.
- `POST /api/t/:tenant/studies/:study/data/edit` `{ scenarioId, group, line?, column, value }` answers like an upload's apply. `solvers/studies/data/edit.ts` turns the figure back into rows: counts and sums are shared out in proportion, a unit price or an age is set on each row. Inventory studies save through `replaceInventory` → `applyChangeset`; Footprint writes `hc.us` / `hc.gcc` into the caller's draft.
- The first edit of a study on the sample saves the sample as the tenant's own data. Devices and Leaseback share one register.
- `GET .../data/lines?scenarioId&q&page` is the flat list of every line, searched and paged in tier 2 (the licence estate has hundreds).
- Licences without a usage upload show the same illustrative usage picture the study runs on, and say so.
