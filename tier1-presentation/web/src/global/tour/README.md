# global/tour

The walkthrough engine (WIZ-07). Generic parts (placement, spotlight, card) are `@glidepath/ui/overlays/tour`; this folder owns the steps, the store and the anchors. Steps and copy: `docs/ux/07_wizard_tour_plan.md` §4.2, narrative keyed by step id: `docs/ux/06_walkthrough_narrative.md`.

- `steps.ts`: `QUICK_STEPS` (8, UIX-04: the "Start here" first run, Cockpit then the Build tape; first and last cards offer the full tour), `stepsOf(track)`, `TOUR_STEPS` (24; SRC-20 added Sourcing, Plan, frontier and solve), `TOUR_VERSION`, `TOUR_CHAPTERS`. Copy has numbers only as placeholders. Each step has `about` (UIX-02): one plain line on what the screen is for, shown above the body so a first-time viewer can follow the tour alone.
- `body.tsx`: `{res.net}` is a bound `<Value>`, `{base.locked_share|pct}` an explicit format, `{vp.net[vp_x]}` a member, `{tenant}` the tenant name from `useTenants()`.
- `store.ts`: `tourStore { open, track, index, seen, start, startQuick, startAt, jumpTo, next, back, close }`. `start()` is step 1 of the full tour, `startQuick()` step 1 of Start here; `startAt` finds full-tour ids first, then quick ids (`?tour=q-bar`).
- `seen.ts`: `localStorage['glidepath.tour.seen']`, try/catch; only sets the Tour button's dot.
- `useAnchor.ts`: rect tracking and a wait of `ANCHOR_WAIT_MS`; `missing` after that.
- `TourHost({ module })`: mount inside `BindProvider` (WIZ-10). Calls `toModule` only; never commit, preview or scenario switch. Missing anchor: centred card, `data-tour-missing`.
- `TourButton()`: top-bar "Start here", `data-tour-button`, opens the quick track; dot and accent border until seen.
- `useAnchor`: a selector that matches several elements (the four VP rings) spotlights the box around all of them.

## Jump API (presenter)

`tourStore.getState().startAt('wizard')` opens at a step id or a chapter (`main`, `levers`, `sourcing`, `plan`, `wizard`, `close`); `jumpTo(id)` moves an open tour. Nothing in the UI calls them: the Start here button always opens the quick track at step 1. Use from the console during a rehearsal or wire a control later.
