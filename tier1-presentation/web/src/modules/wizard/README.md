# modules/wizard

Build module ("Build a plan"): Levers, Tune, Policy, Result. Plan: `docs/ux/07_wizard_tour_plan.md` §3.

## WIZ-05 (frame and steps 1-2)

| File | Role |
|---|---|
| `index.tsx` | Screen: `JobsProvider`, `OptimizerProvider`, stepper, tape, keyed step stage. Mounts `wizardCss`. |
| `Stepper.tsx`, `StepNav.tsx` | `[data-wizard-stepper]`, step buttons (`aria-current="step"`), `[data-wizard-back]`, `[data-wizard-next]`. Any step is clickable. |
| `Tape.tsx` | `[data-wizard-tape]`: `res.tot_iy` − `res.tot_ot_it` = `res.net` vs `res.bar`, `res.gap` chip, meter. UAT-03: on the Result step only (the shell shows the scenario chips there too, via the view store's `summary`). UAT-07: no Find a path (Path has the solver). |
| `StepLevers.tsx` | Step 1: `levers.families` rows with `lev.on` toggles; families panel. A name click focuses the lever and opens step 2. |
| `StepTune.tsx` | Step 2 (UAT-07): chosen levers (`lev.on` = 1), the focused lever's KPIs and settings as read-outs (`lev.<Lxx>.*`, `lev.conf`, `lev.start`, `lev.ramp`) and **Tune in Lever studio** (`[data-wizard-studio]`, `levers?lever=`), the one editor; `MonthlyPanel.tsx`: the 2027 month chart moved here from the studio. |
| `StepPolicy.tsx`, `StepResult.tsx` | Step 3: funding, head start, VP ownership (the target moved to Path, each lever's timing to the studio). Step 4: net vs bar, VP split, risk, odds. |
| `copy.ts`, `styles.ts` | Copy and tokens-only CSS. |
| `store.ts` | Frozen (WIZ-02). Step state is module scope, so it survives forks. |

No arithmetic on received values: bars and the meter are CSS `--value / --max`.
`StepPolicy`, `StepResult` belong to WIZ-06; its `optimizer.tsx` and `Moves.tsx` went with Find a path (UAT-07).
