import { rem } from '@glidepath/ui/shell';

/**
 * CSS of the access page (platform administrators). Token CSS vars only; metrics with no token are rem. One viewport
 * at 1280×720 and 1920×1080: the rule list scrolls inside its own panel.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const ui = 'var(--font-ui), system-ui, sans-serif';

export const accessCss = [
  '/* web admin access page: generated from tokens in src/admin/styles.ts */',
  `.gp-acc { height: 100%; min-height: 0; display: grid; grid-template-rows: auto auto minmax(0, 1fr); gap: clamp(${rem(12)}, 2vh, ${rem(22)}); width: min(100%, ${rem(980)}); margin: 0 auto; }`,
  `.gp-acc-head { display: flex; flex-direction: column; gap: ${rem(6)}; }`,
  `.gp-acc-head h1 { margin: 0; font: var(--type-xl-weight) var(--type-xl-size)/1.1 ${ui}; letter-spacing: var(--type-xl-tracking); }`,
  `.gp-acc-form > .gp-body { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.2fr) minmax(0, .8fr) auto; gap: ${rem(12)}; align-items: end; }`,
  `.gp-acc-form form { display: contents; }`,
  `.gp-acc-form select.gp-input { appearance: none; cursor: pointer; }`,
  `.gp-acc-form .gp-alert-x { grid-column: 1 / -1; }`,
  `.gp-panel.gp-acc-list { min-height: 0; display: flex; flex-direction: column; }`,
  `.gp-acc-list > .gp-body { min-height: 0; overflow: auto; }`,
  `.gp-acc-rules { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }`,
  `.gp-acc-rule { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.2fr) minmax(0, .8fr) auto; gap: ${rem(12)}; align-items: center; padding: ${rem(10)} 0; border-bottom: ${line}; }`,
  `.gp-acc-rule:last-child { border-bottom: 0; }`,
  `.gp-acc-domain { font: 500 var(--type-m-size)/1.2 ${mono}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-acc-company { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }`,
  `.gp-acc-role { color: var(--ink-2); font-size: var(--type-s-size); }`,
  // NXT-05: the two tabs and the People table (it scrolls inside its own panel)
  `.gp-acc-head-row { display: flex; align-items: flex-end; justify-content: space-between; gap: ${rem(16)}; flex-wrap: wrap; }`,
  `.gp-acc-tabs { display: inline-flex; gap: ${rem(4)}; padding: ${rem(4)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); }`,
  `.gp-acc-tab { border: 0; background: none; color: var(--ink-2); font: 500 var(--type-s-size)/1 ${ui}; padding: ${rem(8)} ${rem(14)}; border-radius: var(--radius-pill); cursor: pointer; }`,
  `.gp-acc-tab[aria-selected="true"] { background: var(--glass-3); color: var(--ink); box-shadow: var(--glass-highlight); }`,
  `.gp-acc-tab:focus-visible, .gp-acc-sort:focus-visible { outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)}; }`,
  `.gp-panel.gp-acc-people { grid-row: 2 / -1; min-height: 0; display: flex; flex-direction: column; }`,
  `.gp-acc-people > .gp-body { min-height: 0; overflow: auto; }`,
  `.gp-acc-table { width: 100%; border-collapse: collapse; font-size: var(--type-s-size); table-layout: fixed; }`,
  `.gp-acc-table th { position: sticky; top: 0; z-index: 1; background: var(--glass-2); text-align: left; font-weight: 500; color: var(--ink-2); padding: ${rem(8)} ${rem(10)}; border-bottom: ${line}; }`,
  `.gp-acc-table td { padding: ${rem(9)} ${rem(10)}; border-bottom: ${line}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-2); }`,
  `.gp-acc-table tr:last-child td { border-bottom: 0; }`,
  `.gp-acc-table .gp-acc-name { color: var(--ink); font-weight: 500; }`,
  `.gp-acc-table .gp-acc-domain { font-size: var(--type-s-size); }`,
  `.gp-acc-table th:nth-child(1) { width: 22%; } .gp-acc-table th:nth-child(2) { width: 30%; } .gp-acc-table th:nth-child(5) { width: 11%; }`,
  `.gp-acc-num { text-align: right !important; font-variant-numeric: tabular-nums; }`,
  `.gp-acc-sort { display: inline-flex; align-items: center; gap: ${rem(6)}; border: 0; padding: 0; background: none; color: inherit; font: inherit; cursor: pointer; }`,
  `.gp-acc-sort:hover { color: var(--ink); }`,
  // UAT usage page: the Now strip, the tables (no fixed column widths) and the click paths
  `.gp-use-days { display: inline-flex; align-items: center; gap: ${rem(8)}; color: var(--ink-2); font-size: var(--type-s-size); }`,
  `.gp-use-days select.gp-input { appearance: none; cursor: pointer; width: auto; }`,
  `.gp-use-now { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: ${rem(8)}; }`,
  `.gp-use-now li { display: inline-flex; align-items: baseline; gap: ${rem(8)}; padding: ${rem(6)} ${rem(12)}; border: ${line}; border-radius: var(--radius-pill); background: var(--glass); font-size: var(--type-s-size); color: var(--ink-2); }`,
  `.gp-use-now b { color: var(--ink); font-weight: 500; }`,
  `.gp-use-now code { font: 500 var(--type-s-size)/1 ${mono}; color: var(--ink); }`,
  `.gp-panel.gp-use-main { min-height: 0; display: flex; flex-direction: column; }`,
  `.gp-use-main > .gp-body { min-height: 0; overflow: auto; }`,
  `.gp-use-table { width: 100%; border-collapse: collapse; font-size: var(--type-s-size); }`,
  `.gp-use-table th { position: sticky; top: 0; z-index: 1; background: var(--glass-2); text-align: left; font-weight: 500; color: var(--ink-2); padding: ${rem(8)} ${rem(10)}; border-bottom: ${line}; }`,
  `.gp-use-table td { padding: ${rem(9)} ${rem(10)}; border-bottom: ${line}; color: var(--ink-2); font-variant-numeric: tabular-nums; }`,
  `.gp-use-table tr:last-child td { border-bottom: 0; }`,
  `.gp-use-table td.gp-acc-name { color: var(--ink); font-weight: 500; }`,
  `.gp-use-table .gp-acc-num { text-align: right; }`,
  `.gp-use-paths { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: ${rem(14)}; }`,
  `.gp-use-path { display: flex; flex-direction: column; gap: ${rem(6)}; padding-bottom: ${rem(12)}; border-bottom: ${line}; }`,
  `.gp-use-path:last-child { border-bottom: 0; }`,
  `.gp-use-path-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: ${rem(10)}; color: var(--ink-2); font-size: var(--type-s-size); }`,
  `.gp-use-path-head b { color: var(--ink); font-weight: 500; }`,
  `.gp-use-steps { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(6)}; }`,
  `.gp-use-steps li { display: inline-flex; align-items: baseline; gap: ${rem(6)}; padding: ${rem(4)} ${rem(10)}; border: ${line}; border-radius: var(--radius-pill); font-size: var(--type-s-size); color: var(--ink-2); }`,
  `.gp-use-steps code { font: 500 var(--type-s-size)/1 ${mono}; color: var(--ink); }`,
].join('\n');
