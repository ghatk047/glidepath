import { rem } from '@glidepath/ui/shell';
import { DESKTOP_QUERY, SHORT_DESKTOP_QUERY } from '@glidepath/ui/glass';
import { media } from '@glidepath/ui/tokens';

/**
 * Layout CSS of the Baseline screen (prototype `.kpis`, `.tmwrap`, `.tbl`), token vars and rem
 * only: no hex, no raw px. Panels, chips, buttons and the treemap bring their own CSS.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;

export const baselineCss = [
  '/* web modules/baseline: generated from tokens in src/modules/baseline/styles.ts */',
  `.gp-baseline { display: flex; flex-direction: column; gap: var(--space-gap); }`,
  `.gp-bl-strip { display: flex; align-items: flex-end; flex-wrap: wrap; gap: ${rem(28)}; }`,
  `.gp-bl-kpi { display: flex; flex-direction: column; gap: ${rem(4)}; }`,
  `.gp-bl-kpi strong { font-size: var(--type-xl-size); font-weight: var(--type-xl-weight); color: var(--ink); font-variant-numeric: tabular-nums; }`,
  `.gp-bl-kpi[data-hero] strong { font-size: var(--type-hero-size, var(--type-xl-size)); }`,
  `.gp-bl-kpi small { font-size: var(--type-s-size); font-weight: 400; color: var(--ink-3); }`,
  `.gp-bl-groupby { margin-left: auto; }`,
  `.gp-bl-main { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-gap); }`,
  `.gp-bl-legend { display: inline-flex; gap: ${rem(14)}; font-size: var(--type-s-size); color: var(--ink-2); }`,
  `.gp-bl-legend span { display: inline-flex; align-items: center; gap: ${rem(6)}; }`,
  `.gp-bl-legend i { width: ${rem(10)}; height: ${rem(10)}; border-radius: var(--radius-small); background: var(--track); }`,
  `.gp-bl-legend i[data-slot="0"] { background: var(--sequential-1); }`,
  `.gp-bl-legend i[data-slot="1"] { background: var(--sequential-2); }`,
  `.gp-bl-legend i[data-slot="2"] { background: var(--sequential-3); }`,
  `.gp-bl-hint { display: inline-flex; align-items: center; gap: ${rem(14)}; font-size: var(--type-s-size); color: var(--ink-3); }`,
  // UAT-8: tools row in the body (so "Edit in Excel" is in the full-screen view too), rename in place, delete
  `.gp-bl-tools { display: flex; align-items: center; flex-wrap: wrap; gap: ${rem(10)}; margin-bottom: ${rem(8)}; }`,
  `.gp-bl-tools > .gp-btn[data-excel] { margin-left: auto; }`,
  `.gp-bl-undo { display: inline-flex; align-items: center; gap: ${rem(8)}; font-size: var(--type-s-size); color: var(--ink-2); }`,
  `.gp-bl-name { display: block; max-width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: text; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-bottom: ${rem(1)} dashed transparent; }`,
  `.gp-bl-name:hover { border-bottom-color: var(--ink-3); }`,
  `.gp-bl-name:focus-visible, .gp-bl-del:focus-visible { outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)}; }`,
  `.gp-bl-name-input { box-sizing: border-box; width: 100%; padding: ${rem(2)} ${rem(6)}; border-radius: var(--radius-small); border: ${rem(1)} solid var(--accent); background: var(--glass-2); color: var(--ink); font: inherit; }`,
  `.gp-bl-table td[data-actions] { position: relative; text-align: right; overflow: visible; }`,
  `.gp-bl-del { display: inline-grid; place-items: center; width: ${rem(26)}; height: ${rem(26)}; padding: 0; border-radius: var(--radius-small); border: ${rem(1)} solid transparent; background: transparent; color: var(--ink-3); cursor: pointer; }`,
  `.gp-bl-del:hover { color: var(--neg); border-color: var(--glass-line); background: var(--glass); }`,
  `.gp-bl-del svg { width: ${rem(15)}; height: ${rem(15)}; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-bl-confirm { position: absolute; z-index: 2; right: ${rem(4)}; top: 50%; transform: translateY(-50%); display: inline-flex; gap: ${rem(4)}; padding: ${rem(4)}; border-radius: var(--radius-small); border: ${rem(1)} solid var(--glass-line); background: var(--glass-3); box-shadow: var(--shadow); }`,
  `.gp-bl-lines .gp-btn[data-size="s"] { min-height: ${rem(26)}; padding: 0 ${rem(10)}; font-size: var(--type-xs-size); }`,
  `.gp-bl-confirm .gp-btn[data-danger] { background: var(--neg); color: var(--ground); border-color: transparent; }`,
  `.gp-bl-table-wrap { overflow-x: auto; }`,
  `.gp-bl-table { width: 100%; border-collapse: collapse; font-size: var(--type-m-size); }`,
  `.gp-bl-table th, .gp-bl-table td { text-align: left; padding: ${rem(12)} ${rem(10)}; border-bottom: ${line}; font-weight: 400; color: var(--ink); }`,
  `.gp-bl-table thead th { font: 500 var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-bl-table [data-num] { text-align: right; font-variant-numeric: tabular-nums; }`,
  `.gp-bl-addr::before { content: ""; display: inline-block; width: ${rem(10)}; height: ${rem(10)}; margin-right: ${rem(8)}; border-radius: var(--radius-small); background: var(--track); }`,
  `.gp-bl-addr[data-addr="partly"]::before { background: var(--sequential-2); }`,
  `.gp-bl-addr[data-addr="addressable"]::before { background: var(--sequential-3); }`,
  `.gp-bl-addr[data-addr="locked"]::before { background: var(--sequential-1); }`,
  // UAT-02: addressability and confidence as in-place selects
  `.gp-bl-select { max-width: 100%; height: ${rem(26)}; padding: 0 ${rem(6)}; border-radius: var(--radius-small); border: ${rem(1)} solid transparent; background: transparent; color: var(--ink); font: inherit; cursor: pointer; text-overflow: ellipsis; }`,
  `.gp-bl-select:hover { border-color: var(--glass-line); background: var(--glass); }`,
  `.gp-bl-select:focus-visible { ${focus} }`,
  `.gp-bl-select option { background: var(--ground); color: var(--ink); }`,
  `.gp-bl-select[data-addr] { padding-left: ${rem(20)}; background-repeat: no-repeat; background-position: ${rem(6)} 50%; background-size: ${rem(10)} ${rem(10)}; }`,
  `.gp-bl-select[data-addr="locked"] { background-image: linear-gradient(var(--sequential-1), var(--sequential-1)); }`,
  `.gp-bl-select[data-addr="partly"] { background-image: linear-gradient(var(--sequential-2), var(--sequential-2)); }`,
  `.gp-bl-select[data-addr="addressable"] { background-image: linear-gradient(var(--sequential-3), var(--sequential-3)); }`,
  `.gp-bl-table td[data-num] .gp-value-wrap, .gp-bl-table td[data-num] [data-cell] { display: inline-flex; justify-content: flex-end; }`,
  `.gp-baseline button:focus-visible { ${focus} }`,
  `@media ${media.tablet} { .gp-bl-main { grid-template-columns: minmax(0, 1fr); } }`,
  // desktop (UIX-01): the screen fits the viewport with no page scroll. The KPI strip on top; the
  // treemap takes the next row (UAT-04: no group detail beside it); the line items take the bottom row and their
  // 70-odd rows scroll inside the panel under a sticky header, one line per row (long names end in
  // an ellipsis; the cell's title has the full text). The treemap re-tiles to its panel's shape.
  `@media ${DESKTOP_QUERY} {`,
  `  .gp-module.gp-baseline { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) minmax(0, 1.15fr); }`,
  `  .gp-bl-strip { grid-column: 1 / -1; gap: ${rem(22)}; }`,
  `  .gp-bl-main { display: contents; }`,
  `  .gp-bl-lines { grid-column: 1 / -1; }`,
  `  .gp-baseline > .gp-panel, .gp-bl-main > .gp-panel { min-height: 0; display: flex; flex-direction: column; }`,
  `  .gp-baseline .gp-panel > .gp-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }`,
  `  .gp-bl-map .gp-treemap { flex: 1 1 0; }`,
  `  .gp-bl-table-wrap { flex: 1 1 0; min-height: 0; overflow: auto; overscroll-behavior: contain; }`,
  `  .gp-bl-table { font-size: var(--type-s-size); table-layout: fixed; }`,
  `  .gp-bl-table th, .gp-bl-table td { padding: ${rem(7)} ${rem(8)}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`,
  `  .gp-bl-table thead th { position: sticky; top: 0; z-index: 1; background: color-mix(in srgb, var(--ground) 88%, transparent); }`,
  `  .gp-bl-table thead th:nth-child(1) { width: 24%; }`,
  `  .gp-bl-table thead th:nth-child(2) { width: 11%; }`,
  `  .gp-bl-table thead th:nth-child(3) { width: 11%; }`,
  `  .gp-bl-table thead th:nth-child(4) { width: 14%; }`,
  `  .gp-bl-table thead th:nth-child(5) { width: 14%; }`,
  `  .gp-bl-table thead th:nth-child(6) { width: 6%; }`,
  `  .gp-bl-table thead th:nth-child(7) { width: 6%; }`,
  `  .gp-bl-table thead th:nth-child(8) { width: 10%; }`,
  `  .gp-bl-table thead th:nth-child(9) { width: 4%; }`,
  `}`,
  // short desktop: tighter rows and a smaller headline so the table keeps several rows in view
  `@media ${SHORT_DESKTOP_QUERY} {`,
  `  .gp-module.gp-baseline { grid-template-rows: auto minmax(0, 1fr) minmax(0, 1fr); }`,
  `  .gp-bl-strip { gap: ${rem(18)}; }`,
  `  .gp-bl-kpi[data-hero] strong { font-size: clamp(${rem(32)}, 2.8vw, ${rem(40)}); }`,
  `  .gp-bl-table th, .gp-bl-table td { padding: ${rem(5)} ${rem(8)}; }`,
  `}`,
  // full-screen view (POP-01/02): the overlay carries the panel's class, not the module ancestor
  `.gp-expand.gp-bl-map > .gp-body, .gp-expand.gp-bl-lines > .gp-body { display: flex; flex-direction: column; }`,
  `.gp-expand.gp-bl-map .gp-treemap { flex: 1 1 0; }`,
  `.gp-expand .gp-bl-table-wrap { flex: 1 1 0; min-height: 0; overflow: auto; overscroll-behavior: contain; }`,
].join('\n');
