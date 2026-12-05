import { DESKTOP_QUERY, SHORT_DESKTOP_QUERY } from '@glidepath/ui/glass';
import { rem } from '@glidepath/ui/shell';

/**
 * Benchmarks module CSS, token CSS vars only; metrics with no token are rem. The table scrolls inside
 * its panel (header row sticky), so the page never scrolls at 1280x720 or 1920x1080.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const num = 'var(--font-num), ui-monospace, monospace';
const M = '.gp-module[data-module="benchmarks"]';

export const benchmarksCss = [
  '/* web modules/benchmarks: generated from tokens in src/modules/benchmarks/styles.ts */',
  `.gp-bm-eyebrow { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-bm-sr { position: absolute; width: ${rem(1)}; height: ${rem(1)}; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }`,
  `.gp-bm-muted { color: var(--ink-3); font-size: var(--type-s-size); margin: 0; }`,
  `.gp-bm-error { margin: 0 0 ${rem(8)}; color: var(--neg); font-size: var(--type-s-size); }`,
  `.gp-bm-block { display: block; }`,
  // strip
  `.gp-bm-stats { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: ${rem(4)} ${rem(24)}; }`,
  `.gp-bm-stats > div { display: flex; align-items: baseline; gap: ${rem(8)}; min-width: 0; }`,
  `.gp-bm-stats dt { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-bm-stats dd { margin: 0; font-family: ${num}; font-variant-numeric: tabular-nums; font-size: var(--type-m-size); color: var(--ink); }`,
  `.gp-bm-stats dd small { color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-bm-strip-body { display: flex; flex-wrap: wrap; align-items: baseline; gap: ${rem(4)} ${rem(24)}; }`,
  `.gp-bm-strip-body .gp-bm-muted { margin-left: auto; }`,
  // filters
  `.gp-bm-filters { display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(8)}; margin-bottom: ${rem(8)}; }`,
  `.gp-bm-chips { display: flex; flex-wrap: wrap; gap: ${rem(4)}; margin: 0; padding: 0; list-style: none; flex: 1 1 auto; min-width: 0; }`,
  `.gp-bm-chip { height: ${rem(26)}; padding: 0 ${rem(10)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: inherit; font-size: var(--type-s-size); cursor: pointer; white-space: nowrap; }`,
  `.gp-bm-chip:hover { color: var(--ink); background: var(--glass-2); }`,
  `.gp-bm-chip[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }`,
  `.gp-bm-chip:focus-visible { ${focus} }`,
  `.gp-bm-control { height: ${rem(28)}; min-width: 0; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-size: var(--type-s-size); padding: 0 ${rem(8)}; }`,
  `.gp-bm-control:focus-visible { ${focus} }`,
  `.gp-bm-search { width: ${rem(220)}; }`,
  // table
  // positioned, so the visually hidden `.gp-bm-sr` labels (position: absolute) stay inside the scroller instead of
  // stretching the page below the fold (NXT-03: 1280×720 scrolled to 3,400 px)
  `.gp-bm-wrap { position: relative; min-height: 0; overflow: auto; overscroll-behavior: contain; border-radius: var(--radius-small); }`,
  `.gp-bm-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--type-s-size); }`,
  `.gp-bm-table th, .gp-bm-table td { padding: ${rem(5)} ${rem(6)}; border-bottom: ${line}; text-align: left; vertical-align: middle; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-bm-table thead th { position: sticky; top: 0; z-index: 1; background: color-mix(in srgb, var(--ground) 88%, transparent); font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; text-transform: uppercase; letter-spacing: var(--type-xs-tracking); color: var(--ink-3); }`,
  `.gp-bm-table tbody th { font-weight: inherit; color: var(--ink); }`,
  `.gp-bm-table tbody tr:hover { background: var(--glass); }`,
  `.gp-bm-table tbody tr[data-selected="true"] { background: var(--glass-2); }`,
  `.gp-bm-c-name { width: 28%; } .gp-bm-c-value { width: 15%; } .gp-bm-c-unit { width: 12%; } .gp-bm-c-region { width: 9%; } .gp-bm-c-asof { width: 9%; } .gp-bm-c-source { width: 13%; } .gp-bm-c-conf { width: 6%; } .gp-bm-c-actions { width: 11%; }`,
  `.gp-bm-num, .gp-bm-date { font-family: ${num}; font-variant-numeric: tabular-nums; }`,
  `.gp-bm-v { display: block; color: var(--ink); }`,
  `.gp-bm-v[data-overridden="true"] { color: var(--accent); font-weight: var(--type-m-weight); }`,
  `.gp-bm-was { display: block; color: var(--ink-3); font-family: ${mono}; font-size: var(--type-xs-size); overflow: hidden; text-overflow: ellipsis; }`,
  `.gp-bm-empty { text-align: center !important; color: var(--ink-3); padding: ${rem(24)} 0 !important; }`,
  `.gp-bm-pick { max-width: 100%; border: 0; background: transparent; color: var(--ink); font: inherit; text-align: left; padding: 0; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-bm-pick:hover, .gp-bm-pick[aria-current="true"] { color: var(--accent); }`,
  `.gp-bm-pick:focus-visible { ${focus} }`,
  `.gp-bm-src { color: var(--accent); text-decoration: none; }`,
  `.gp-bm-src:hover { text-decoration: underline; }`,
  `.gp-bm-src:focus-visible { ${focus} }`,
  `.gp-bm-input { width: 100%; height: ${rem(26)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-family: ${num}; font-size: var(--type-s-size); padding: 0 ${rem(6)}; text-align: right; }`,
  `.gp-bm-input:focus-visible { ${focus} }`,
  `.gp-bm-actions { display: inline-flex; gap: ${rem(4)}; }`,
  `.gp-bm-btn { height: ${rem(24)}; padding: 0 ${rem(8)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: inherit; font-size: var(--type-xs-size); cursor: pointer; }`,
  `.gp-bm-btn:hover:not(:disabled) { color: var(--ink); background: var(--glass-2); }`,
  `.gp-bm-btn[data-primary="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }`,
  `.gp-bm-btn:disabled { opacity: .45; cursor: default; }`,
  `.gp-bm-btn:focus-visible { ${focus} }`,
  // confidence dot
  `.gp-bm-conf { display: inline-flex; align-items: center; gap: ${rem(4)}; font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; color: var(--ink-2); }`,
  `.gp-bm-conf > i { width: ${rem(8)}; height: ${rem(8)}; border-radius: var(--radius-pill); background: var(--ink-3); flex: none; }`,
  `.gp-bm-conf[data-level="H"] > i { background: var(--pos); }`,
  `.gp-bm-conf[data-level="M"] > i { background: var(--warn); }`,
  `.gp-bm-conf[data-level="L"] > i { background: var(--neg); }`,
  `.gp-bm-legend { list-style: none; margin: ${rem(8)} 0 0; padding: 0; display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(4)} ${rem(16)}; }`,
  `.gp-bm-legend li { display: inline-flex; align-items: center; gap: ${rem(6)}; min-width: 0; }`,
  `.gp-bm-legend small { color: var(--ink-3); font-size: var(--type-xs-size); }`,
  // side
  `.gp-bm-detail { display: flex; flex-direction: column; gap: ${rem(12)}; min-width: 0; }`,
  `.gp-bm-detail-name { margin: ${rem(2)} 0 0; color: var(--ink); font-size: var(--type-m-size); line-height: 1.3; }`,
  `.gp-bm-facts { margin: 0; display: flex; flex-direction: column; gap: ${rem(6)}; }`,
  `.gp-bm-facts > div { display: flex; justify-content: space-between; align-items: baseline; gap: ${rem(8)}; min-width: 0; }`,
  `.gp-bm-facts dt { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); flex: none; }`,
  `.gp-bm-facts dd { margin: 0; text-align: right; font-family: ${num}; font-variant-numeric: tabular-nums; color: var(--ink); font-size: var(--type-s-size); min-width: 0; overflow: hidden; text-overflow: ellipsis; }`,
  `.gp-bm-facts dd small { color: var(--ink-3); font-family: ${mono}; font-size: var(--type-xs-size); }`,
  `.gp-bm-facts [data-in-use="true"] dd { color: var(--accent); font-size: var(--type-m-size); }`,
  `.gp-bm-peers { display: flex; flex-direction: column; gap: ${rem(6)}; min-width: 0; }`,
  `.gp-bm-peer-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: ${rem(2)}; font-size: var(--type-s-size); }`,
  `.gp-bm-peer-list li { display: flex; justify-content: space-between; gap: ${rem(8)}; padding: ${rem(2)} ${rem(4)}; border-radius: var(--radius-small); min-width: 0; }`,
  `.gp-bm-peer-list li[data-current="true"] { background: var(--glass-2); }`,
  // desktop (UIX-01): no page scroll. Strip on top; the table panel and the detail share the rest, each scrolls inside.
  `@media ${DESKTOP_QUERY} {`,
  `  ${M} > .gp-grid { grid-template-rows: auto minmax(0, 1fr); }`,
  `  ${M} .gp-panel { min-height: 0; display: flex; flex-direction: column; }`,
  `  ${M} .gp-panel > .gp-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }`,
  `  ${M} .gp-bm-wrap { flex: 1 1 0; }`,
  `  ${M} .gp-bm-side > .gp-body { overflow-y: auto; overscroll-behavior: contain; }`,
  `}`,
  `@media ${SHORT_DESKTOP_QUERY} {`,
  `  .gp-bm-table th, .gp-bm-table td { padding: ${rem(3)} ${rem(6)}; }`,
  `  .gp-bm-filters { margin-bottom: ${rem(6)}; }`,
  `  .gp-bm-legend { margin-top: ${rem(4)}; }`,
  `  .gp-bm-detail { gap: ${rem(8)}; }`,
  `}`,
  // full-screen view (POP-01/02): the overlay carries the panel's class, not the module ancestor
  `.gp-expand.gp-bm-table-panel > .gp-body, .gp-expand.gp-bm-side > .gp-body { display: flex; flex-direction: column; min-height: 0; }`,
  `.gp-expand .gp-bm-wrap { flex: 1 1 0; min-height: 0; overflow: auto; }`,
  `.gp-expand.gp-bm-side > .gp-body { overflow-y: auto; }`,
].join('\n');
