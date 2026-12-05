# modules/baseline

Baseline, "Where the money is" (MOD-03; docs/ux/03_screens.md). Default export `Baseline` renders
inside `GlobalLayout` (BindProvider + CommitProvider); nothing is computed here.

- Header: `base.total`, `base.opex_total`, `base.capex_total`, `base.locked_share` (`Value`),
  line counts from the `baseline.summary` view, group-by segmented = the `by` of `baseline.groups`.
- Treemap: `baseline.groups {by}` view; click sets `?group=<by>&key=<member>` (no `?key` = first group).
- Group detail: group value from the view, `pool.growth` editable for pools, `base.pool_addressable`
  against `base.pool_outlay` (native `<meter>`), top 7 lines (tier 2's order) with editable `line.amount`.
- Line table: members attrs (vendor, domain, addr, confidence), `line.capex_share`, editable
  `line.amount` (`LineAmount`: `line.amount` has no max/step in the registry, so the popover range is a
  display affordance); "Edit in Excel" (in the body, so also in the full-screen view) navigates to the Excel module.
  UAT-8: a line's name is edited in place and a line can be deleted (confirm in place, then an Undo note): both are
  structural changes with `merge: true` (`{ name }`, `{ active: false }`) committed through the commit queue, so tier 2
  merges them onto the stored `line_item` row and `applyChangeset` validates and recomputes; undo is the queue's revert.
  A line is the tenant's: a rename or delete applies to every scenario.
- Mount `<Tooltip />` from `@glidepath/ui/overlays/drawer` once at the app root (treemap tips).
- Tests: `baseline.test.tsx` (msw, the contract's mock session and generated spec fixtures, axe).
