import { rem } from '@glidepath/ui/shell';

/**
 * CSS of the bundle import widget (TEN-05), shared by the Data module and the brewing screen. Token CSS vars
 * only; metrics with no token are rem. Own class names (`gp-bnd-*`), so it looks the same inside the app shell
 * and on the public frame, whichever buttons the page styles.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const num = 'var(--font-num), ui-monospace, monospace';

export const bundleCss = [
  '/* web bundle: generated from tokens in src/bundle/styles.ts */',
  `.gp-bnd { display: flex; flex-direction: column; gap: ${rem(10)}; min-width: 0; min-height: 0; }`,
  `.gp-bnd-file { display: flex; align-items: center; gap: ${rem(12)}; flex-wrap: wrap; }`,
  `.gp-bnd-hidden { position: absolute; width: ${rem(1)}; height: ${rem(1)}; overflow: hidden; clip-path: inset(50%); opacity: 0; }`,
  `.gp-bnd-name { font-family: ${mono}; font-size: var(--type-s-size); color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }`,
  `.gp-bnd-note { margin: 0; color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-bnd-error { margin: 0; color: var(--neg); font-size: var(--type-s-size); line-height: 1.4; }`,
  `.gp-bnd-eyebrow { margin: 0; font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-bnd-btn { display: inline-flex; align-items: center; justify-content: center; min-height: ${rem(32)}; padding: 0 ${rem(14)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass-2); color: var(--ink); font: 500 var(--type-s-size)/1 var(--font-ui), system-ui, sans-serif; cursor: pointer; white-space: nowrap; }`,
  `.gp-bnd-btn:hover:not(:disabled) { background: var(--glass-3); }`,
  `.gp-bnd-btn:focus-visible { ${focus} }`,
  `.gp-bnd-btn:disabled { opacity: .4; cursor: default; }`,
  `.gp-bnd-btn[data-variant="primary"] { background: var(--accent); color: var(--accent-ink); border-color: transparent; }`,
  `.gp-bnd-actions { display: flex; gap: ${rem(8)}; flex-wrap: wrap; }`,
  `.gp-bnd-table { width: 100%; border-collapse: collapse; font-size: var(--type-s-size); }`,
  `.gp-bnd-table th, .gp-bnd-table td { padding: ${rem(3)} ${rem(8)}; border-bottom: ${line}; text-align: right; font-weight: inherit; }`,
  `.gp-bnd-table th:first-child { text-align: left; }`,
  `.gp-bnd-table thead th { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-bnd-table tbody th { color: var(--ink); }`,
  `.gp-bnd-table td { font-family: ${num}; font-variant-numeric: tabular-nums; color: var(--ink-2); }`,
  `.gp-bnd-table td[data-nonzero="true"] { color: var(--ink); }`,
  `.gp-bnd-warn { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: ${rem(2)}; font-size: var(--type-s-size); color: var(--warn); }`,
  `.gp-bnd-done { margin: 0; color: var(--pos); font-size: var(--type-s-size); }`,
].join('\n');
