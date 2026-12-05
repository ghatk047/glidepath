# modules/levers

Levers · "Lever studio" (MOD-04; UAT-05/06/07). A setup screen and the one place a lever is tuned. Default export
`Levers` renders inside `GlobalLayout` (needs `BindProvider`, `DataProvider`, the router). Nothing is computed here.

- Categories (left, `Categories.tsx`): the broad lever categories of `useView('levers.families')` `groups` (Labour,
  Technology, Core platforms, Cross-cutting), each with tier 2's in-year total and its lever count. A click selects
  the category's first lever; the category on screen is the selected lever's.
- Middle card: the category's levers (`LeverList.tsx`: `lev.on` toggle, name button with `data-lever` for the ⌘K
  palette, sub-family tag, in-year bar scaled by `levers.scale`, `lev.iy`) beside the selected lever's detail
  (`LeverDetail.tsx`): chips (id, family, `lev.conf`), `lev.iy` / `lev.rr` / `lev.ot`, `lev.conf` as a Dial (click
  or drag around it, arrow keys, Home/End; commits through the same bind path as the sliders), one `BoundSlider`
  (C and D ghosts) per registry variable `lev.<Lxx>.*` with `ui.control = slider`, `lev.start` select and
  `lev.ramp`, the lever member's `hypothesis`.
- Savings by category, annualised (right, `SavingsPie.tsx`): `@glidepath/ui/charts/pie` on the groups' `runRate`
  (Σ `lev.rr`) and `runRateShare` with `runRateTotal` (`res.tot_rr`) in the hole; expandable like every panel.
  The "All levers" card and "2027 by month" are gone; the month chart now sits in Build's Tune step.
- Selection: `?lever=` (view store, synced from the URL); a click replaces the URL's `lever`.
  Unknown or absent: the first lever of the view.
- Tests: `levers.test.tsx` (msw, the contract's mock session, generated spec fixtures, axe).
