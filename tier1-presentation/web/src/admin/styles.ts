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
].join('\n');
