# modules/baseline

Baseline, "Where the money is" (MOD-03; docs/ux/03_screens.md). Default export `Baseline` renders
inside `GlobalLayout` (BindProvider + CommitProvider); nothing is computed here.

- Header: `base.total`, `base.opex_total`, `base.capex_total`, `base.locked_share` (`Value`),
  line counts from the `baseline.summary` view, group-by segmented = the `by` of `baseline.groups`.
- Treemap: `baseline.groups {by}` view; click sets `?group=<by>&key=<member>` (no `?key` = first group).
- UAT-04: no group detail card (its top lines repeated the line table); the treemap takes the row.
- Line table: category (`l2`), vendor (tier 2's `vendor_name`: line_item.vendor_text or the vendor member's label;
  empty when unknown), domain; UAT-02: addressability and confidence are in-place selects (merged structural changes
  `{ addr_tag }` / `{ confidence }`, tenant-wide, checked by tier 2's `lineRowEntries`), capex share an in-place
  number (`line.capex_share`, this scenario, registry bounds); editable
  `line.amount` (`LineAmount`: `line.amount` has no max/step in the registry, so the popover range is a
  display affordance); "Edit in Excel" (in the body, so also in the full-screen view) navigates to the Excel module.
  UAT-8: a line's name is edited in place and a line can be deleted (confirm in place, then an Undo note): both are
  structural changes with `merge: true` (`{ name }`, `{ active: false }`) committed through the commit queue, so tier 2
  merges them onto the stored `line_item` row and `applyChangeset` validates and recomputes; undo is the queue's revert.
  A line is the tenant's: a rename or delete applies to every scenario.
- Mount `<Tooltip />` from `@glidepath/ui/overlays/drawer` once at the app root (treemap tips).
- Tests: `baseline.test.tsx` (msw, the contract's mock session and generated spec fixtures, axe).
