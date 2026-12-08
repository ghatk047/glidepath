import { rem } from '@glidepath/ui/shell';

/** Study data step, tie strip, upload sheet and the tile footer (UAT-10). Token CSS vars only; other metrics are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const num = 'var(--font-num), ui-monospace, monospace';
/** Below a 1440-wide window (em of the 16 px default) the purchase cost column gives way. */
const NARROW = '(max-width: 89.99em)';

export const studyDataCss = [
  // tile footer: the switch sits outside the open button
  `.gp-st-tile { flex-direction: column; } .gp-st-tile .gp-st-open { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }`,
  `.gp-sd-foot { display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(8)}; padding: ${rem(8)} ${rem(16)}; border: ${line}; border-top: 0; border-radius: 0 0 var(--radius-card) var(--radius-card); background: var(--glass); font-size: var(--type-s-size); }`,
  `.gp-sd-foot > span:first-child { flex: 1; color: var(--ink-2); } .gp-sd-foot .gp-st-problem { font-size: var(--type-xs-size); }`,
  `.gp-sd-switch { position: relative; width: ${rem(36)}; height: ${rem(20)}; padding: 0; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); cursor: pointer; flex: none; }`,
  `.gp-sd-switch::after { content: ""; position: absolute; top: ${rem(2)}; left: ${rem(2)}; width: ${rem(14)}; height: ${rem(14)}; border-radius: var(--radius-pill); background: var(--ink-3); transition: transform var(--motion-value) var(--motion-ease); }`,
  `.gp-sd-switch[aria-checked="true"] { background: var(--pos); border-color: var(--pos); } .gp-sd-switch[aria-checked="true"]::after { transform: translateX(${rem(16)}); background: var(--accent-ink); }`,
  `.gp-sd-switch:disabled { opacity: .45; cursor: default; }`,
  `.gp-sd-switch:focus-visible, .gp-sd-foot button:focus-visible, .gp-sd-table button:focus-visible, .gp-sd-scroll:focus-visible, .gp-sd-more summary:focus-visible { ${focus} }`,
  `.gp-sd-spin { display: inline-block; width: ${rem(12)}; height: ${rem(12)}; border-radius: var(--radius-pill); border: ${rem(2)} solid var(--glass-line); border-top-color: var(--accent); animation: gp-sd-spin 1s linear infinite; flex: none; }`,
  `@keyframes gp-sd-spin { to { transform: rotate(360deg); } } @media (prefers-reduced-motion: reduce) { .gp-sd-spin { animation: none; } }`,
  `.gp-sd-units { display: flex; gap: ${rem(8)}; color: var(--ink-3); font-size: var(--type-s-size); } .gp-sd-units [data-tie="ties"] { color: var(--pos); } .gp-sd-units [data-tie="partial"] { color: var(--warn); } .gp-sd-units [data-tie="over"], .gp-sd-units [data-tie="broken"] { color: var(--neg); }`,
  // the data step
  `.gp-sd { display: flex; flex-direction: column; gap: ${rem(8)}; min-width: 0; }`,
  `.gp-sd-top { display: flex; gap: ${rem(12)}; align-items: flex-start; justify-content: space-between; }`,
  `.gp-sd-tiles { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: ${rem(8)}; min-width: 0; }`,
  `.gp-sd-tiles li { display: flex; flex-direction: column; gap: ${rem(2)}; min-width: ${rem(104)}; padding: ${rem(8)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); }`,
  `.gp-sd-tiles span { color: var(--ink-3); font-size: var(--type-xs-size); } .gp-sd-tiles i { font-style: normal; color: var(--pos); } .gp-sd-tiles strong { font-family: ${num}; font-size: var(--type-l-size); font-variant-numeric: tabular-nums; }`,
  `.gp-sd-actions { display: flex; gap: ${rem(8)}; flex: none; }`,
  `.gp-sd-more { position: relative; } .gp-sd-more summary { list-style: none; } .gp-sd-more summary::-webkit-details-marker { display: none; }`,
  `.gp-sd-more > div { position: absolute; right: 0; top: calc(100% + ${rem(4)}); z-index: 5; display: flex; flex-direction: column; gap: ${rem(4)}; padding: ${rem(6)}; white-space: nowrap; border: ${line}; border-radius: var(--radius-control); background: var(--glass-3, var(--glass-2)); backdrop-filter: blur(${rem(20)}); }`,
  `.gp-sd-chips { margin: 0; display: flex; flex-wrap: wrap; gap: ${rem(6)}; } .gp-sd-chips:empty { display: none; }`,
  `.gp-sd-tie { padding: ${rem(6)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); font-size: var(--type-s-size); }`,
  `.gp-sd-tie p { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: ${rem(10)}; } .gp-sd-tie strong { font-family: ${num}; font-variant-numeric: tabular-nums; }`,
  `.gp-sd-tie code { margin-left: auto; color: var(--ink-3); font-size: var(--type-xs-size); } .gp-sd-note, .gp-sd-tie small, .gp-sd-tie [data-part="shared-tie"] { color: var(--ink-3); }`,
  `.gp-sd-tie[data-tie="ties"] .gp-sd-glyph, .gp-sd-ok { color: var(--pos); } .gp-sd-tie[data-tie="partial"] .gp-sd-glyph, .gp-sd-tie[data-tie="partial"] [data-part="remainder"] { color: var(--warn); } .gp-sd-tie[data-tie="over"] .gp-sd-glyph, .gp-sd-tie[data-tie="over"] [data-part="remainder"], .gp-sd-tie[data-tie="broken"] { color: var(--neg); }`,
  `.gp-sd-scroll { overflow: auto; max-height: max(${rem(160)}, calc(100vh - ${rem(496)})); border: ${line}; border-radius: var(--radius-control); }`,
  `.gp-sd-table { width: 100%; border-collapse: collapse; font-size: var(--type-s-size); }`,
  `.gp-sd-table th, .gp-sd-table td { padding: ${rem(4)} ${rem(10)}; text-align: right; white-space: nowrap; border-bottom: ${line}; } .gp-sd-table th:first-child { text-align: left; font-weight: 400; }`,
  `.gp-sd-table td { font-family: ${num}; font-variant-numeric: tabular-nums; }`,
  `.gp-sd-table thead th { position: sticky; top: 0; z-index: 1; background: var(--glass-3, var(--glass-2)); backdrop-filter: blur(${rem(20)}); color: var(--ink-3); font-size: var(--type-xs-size); }`,
  `.gp-sd-table .gp-sd-group { background: var(--glass); } .gp-sd-table button { display: inline-flex; align-items: center; gap: ${rem(6)}; padding: 0; border: 0; background: none; color: var(--ink); font: inherit; font-weight: 600; cursor: pointer; } .gp-sd-table button small { color: var(--ink-3); font-weight: 400; }`,
  `.gp-sd-icon { display: inline-grid; width: ${rem(16)}; height: ${rem(16)}; color: var(--accent); } .gp-sd-icon svg { width: 100%; height: 100%; }`,
  `.gp-sd-table .gp-sd-line th { padding-left: ${rem(32)}; color: var(--ink-2); } .gp-sd-table .gp-sd-line small { color: var(--ink-3); } .gp-sd-table tfoot th, .gp-sd-table tfoot td { font-weight: 600; }`,
  `@media ${NARROW} { .gp-sd-table [data-col="cost"] { display: none; } }`,
  // typing over a figure, and the flat list of a large estate
  `.gp-sd-editbar, .gp-sd-find { display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(10)}; color: var(--ink-3); font-size: var(--type-s-size); } .gp-sd-editbar:empty { display: none; }`,
  `.gp-sd-editbar [data-tone="pos"] { color: var(--pos); } .gp-sd-editbar [data-tone="neg"] { color: var(--neg); }`,
  `.gp-sd-views { display: inline-flex; gap: ${rem(4)}; } .gp-sd-views [aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }`,
  `.gp-sd-find { margin-bottom: ${rem(8)}; } .gp-sd-find input { width: ${rem(280)}; padding: ${rem(4)} ${rem(10)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); color: var(--ink); font: inherit; } .gp-sd-pager { display: inline-flex; align-items: center; gap: ${rem(8)}; margin-left: auto; }`,
  `.gp-sd-table .gp-sd-cell { font-family: ${num}; font-weight: inherit; border-bottom: ${rem(1)} dashed var(--ink-3); cursor: text; } .gp-sd-table .gp-sd-cell:hover { color: var(--accent); border-bottom-color: var(--accent); } .gp-sd-table .gp-sd-cell:disabled { opacity: .5; cursor: default; }`,
  `.gp-sd-input { width: ${rem(88)}; padding: 0 ${rem(4)}; border: ${rem(1)} solid var(--accent); border-radius: var(--radius-control); background: var(--ground); color: var(--ink); font: inherit; font-family: ${num}; text-align: right; }`,
  `.gp-sd-find input:focus-visible, .gp-sd-input:focus-visible { ${focus} }`,
  // the upload sheet
  // Solid under the glass: the table behind must not show through the figures being checked.
  `.gp-sd-sheet { width: min(${rem(600)}, 92vw); background: linear-gradient(var(--glass-3, var(--glass-2)), var(--glass-3, var(--glass-2))), var(--ground); }`,
  `.gp-sd-steps { list-style: none; margin: 0; padding: 0; display: flex; gap: ${rem(16)}; color: var(--ink-3); font-size: var(--type-s-size); } .gp-sd-steps [aria-current] { color: var(--accent); font-weight: 600; }`,
  `.gp-sd-delta { display: flex; flex-direction: column; gap: ${rem(8)}; } .gp-st-chip[data-tone="neg"] { color: var(--neg); }`,
  `.gp-sd-rows { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(4)}; font-size: var(--type-s-size); } .gp-sd-rows li { display: flex; gap: ${rem(10)}; } .gp-sd-rows li > span { flex: 1; min-width: 0; color: var(--ink-2); } .gp-sd-rows strong { font-family: ${num}; font-weight: 400; font-variant-numeric: tabular-nums; text-align: right; } .gp-sd-rows i { font-style: normal; width: ${rem(14)}; flex: none; }`,
  `.gp-sd-lines { max-height: ${rem(160)}; overflow: auto; border-top: ${line}; padding-top: ${rem(6)}; } .gp-sd-lines [data-status="added"] > span { color: var(--pos); } .gp-sd-lines [data-status="changed"] > span { color: var(--warn); } .gp-sd-lines [data-status="removed"] > span { color: var(--neg); }`,
  `.gp-sd-done { text-align: center; } .gp-sd-done p { margin: ${rem(6)} 0; }`,
].join('\n');
