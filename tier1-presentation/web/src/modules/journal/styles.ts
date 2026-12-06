import { DESKTOP_QUERY } from '@glidepath/ui/glass';
import { rem } from '@glidepath/ui/shell';

/**
 * Journal module CSS, token CSS vars only; metrics with no token are rem. The timeline scrolls inside its panel, so
 * the page never scrolls at 1280x720 or 1920x1080.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const num = 'var(--font-num), ui-monospace, monospace';

export const journalCss = [
  '/* web modules/journal: generated from tokens in src/modules/journal/styles.ts */',
  `.gp-jr-eyebrow { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); margin: 0 0 ${rem(4)}; font-weight: var(--type-xs-weight); }`,
  `.gp-jr-muted { color: var(--ink-3); font-size: var(--type-s-size); margin: 0; }`,
  `.gp-jr-error { margin: 0 0 ${rem(8)}; color: var(--neg); font-size: var(--type-s-size); }`,
  `.gp-jr-num { font-family: ${num}; font-variant-numeric: tabular-nums; }`,
  `[data-sign="pos"] { color: var(--pos); } [data-sign="neg"] { color: var(--neg); }`,
  // insights strip
  `.gp-jr-insights { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: ${rem(16)}; align-items: start; }`,
  `.gp-jr-insights section { min-width: 0; }`,
  `.gp-jr-top { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: ${rem(2)}; }`,
  `.gp-jr-top li { display: flex; justify-content: space-between; gap: ${rem(8)}; font-size: var(--type-s-size); color: var(--ink); min-width: 0; }`,
  `.gp-jr-top li > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-jr-top small { color: var(--ink-3); font-family: ${num}; white-space: nowrap; }`,
  `.gp-jr-levers { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: ${rem(4)}; }`,
  `.gp-jr-levers li { border: ${line}; border-radius: var(--radius-pill); padding: 0 ${rem(8)}; font-size: var(--type-xs-size); line-height: ${rem(20)}; color: var(--ink-2); background: var(--glass); }`,
  `.gp-jr-drift { display: flex; align-items: center; gap: ${rem(8)}; color: var(--accent); min-width: 0; }`,
  `.gp-jr-drift small { color: var(--ink-2); font-size: var(--type-s-size); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-jr-spark { width: ${rem(120)}; height: ${rem(28)}; flex: none; }`,
  // filters
  `.gp-jr-filters { display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(8)}; margin-bottom: ${rem(8)}; }`,
  `.gp-jr-chips { display: flex; flex-wrap: wrap; gap: ${rem(4)}; margin: 0; padding: 0; list-style: none; flex: 1 1 auto; min-width: 0; }`,
  `.gp-jr-fchip { height: ${rem(26)}; padding: 0 ${rem(10)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: inherit; font-size: var(--type-s-size); cursor: pointer; white-space: nowrap; }`,
  `.gp-jr-fchip:hover { color: var(--ink); background: var(--glass-2); }`,
  `.gp-jr-fchip[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }`,
  `.gp-jr-fchip:focus-visible { ${focus} }`,
  `.gp-jr-control { height: ${rem(28)}; min-width: 0; max-width: ${rem(180)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-size: var(--type-s-size); padding: 0 ${rem(8)}; }`,
  `.gp-jr-control:focus-visible { ${focus} }`,
  `.gp-jr-search { width: ${rem(200)}; }`,
  // timeline
  `.gp-jr-wrap { position: relative; min-height: 0; overflow: auto; overscroll-behavior: contain; border-radius: var(--radius-small); }`,
  `.gp-jr-list { list-style: none; margin: 0; padding: 0; }`,
  `.gp-jr-row { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: ${rem(10)}; padding: ${rem(8)} ${rem(6)}; border-bottom: ${line}; }`,
  `.gp-jr-row:hover { background: var(--glass); }`,
  `.gp-jr-row[data-picked="true"] { background: var(--glass-2); }`,
  `.gp-jr-pick { width: ${rem(16)}; height: ${rem(16)}; accent-color: var(--accent); cursor: pointer; }`,
  `.gp-jr-pick:focus-visible { ${focus} }`,
  `.gp-jr-avatar { width: ${rem(28)}; height: ${rem(28)}; border-radius: var(--radius-pill); display: inline-flex; align-items: center; justify-content: center; border: ${line}; background: var(--glass-2); color: var(--ink); font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; }`,
  `.gp-jr-main { min-width: 0; }`,
  `.gp-jr-line { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: ${rem(2)} ${rem(8)}; min-width: 0; }`,
  `.gp-jr-sub { color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-jr-who { color: var(--ink); font-size: var(--type-s-size); }`,
  `.gp-jr-when { color: var(--ink-3); font-family: ${num}; font-size: var(--type-xs-size); }`,
  `.gp-jr-scn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }`,
  `.gp-jr-changed { font-size: var(--type-xs-size); }`,
  `.gp-jr-kind { border: ${line}; border-radius: var(--radius-pill); padding: 0 ${rem(6)}; font: var(--type-xs-weight) var(--type-xs-size)/${rem(16)} ${mono}; color: var(--ink-2); text-transform: uppercase; letter-spacing: var(--type-xs-tracking); }`,
  `.gp-jr-kind[data-kind="save"] { color: var(--accent); border-color: var(--accent); }`,
  `.gp-jr-note { margin: ${rem(2)} 0 0; color: var(--ink); font-size: var(--type-s-size); }`,
  `.gp-jr-chip { display: inline-flex; align-items: baseline; gap: ${rem(6)}; border: ${line}; border-radius: var(--radius-pill); padding: ${rem(2)} ${rem(10)}; background: var(--glass); font-family: ${num}; font-variant-numeric: tabular-nums; white-space: nowrap; }`,
  `.gp-jr-chip b { font-weight: var(--type-m-weight); color: var(--ink); font-size: var(--type-s-size); }`,
  `.gp-jr-chip small { font-size: var(--type-xs-size); }`,
  `.gp-jr-more { margin: ${rem(8)} auto; display: block; }`,
  // side
  `.gp-jr-side { display: flex; flex-direction: column; gap: ${rem(12)}; min-width: 0; overflow: auto; }`,
  `.gp-jr-card { display: flex; flex-direction: column; gap: ${rem(6)}; padding: ${rem(8)}; border: ${line}; border-radius: var(--radius-small); background: var(--glass); }`,
  `.gp-jr-tag { font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; color: var(--accent); }`,
  `.gp-jr-moves { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: ${rem(2)}; }`,
  `.gp-jr-moves li { display: flex; justify-content: space-between; gap: ${rem(8)}; font-size: var(--type-xs-size); color: var(--ink-2); }`,
  `.gp-jr-table { width: 100%; border-collapse: collapse; font-size: var(--type-s-size); }`,
  `.gp-jr-table th, .gp-jr-table td { padding: ${rem(3)} ${rem(4)}; border-bottom: ${line}; text-align: left; font-weight: inherit; }`,
  `.gp-jr-table td { text-align: right; }`,
  `.gp-jr-btn { height: ${rem(26)}; padding: 0 ${rem(10)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: inherit; font-size: var(--type-s-size); cursor: pointer; }`,
  `.gp-jr-btn:hover:not(:disabled) { color: var(--ink); background: var(--glass-2); }`,
  `.gp-jr-btn[data-primary="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }`,
  `.gp-jr-btn:disabled { opacity: .45; cursor: default; }`,
  `.gp-jr-btn:focus-visible { ${focus} }`,
  `@media ${DESKTOP_QUERY} { .gp-journal .gp-jr-timeline { min-height: 0; } }`,
].join('\n');
