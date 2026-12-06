import { rem } from '@glidepath/ui/shell';

/** Lever interactions CSS (LIX-01), token CSS vars; metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), var(--font-ui), system-ui, sans-serif';
const mono = 'var(--font-mono), ui-monospace, monospace';
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;

export const interactionsCss = [
  '/* web modules/interactions: generated from tokens in src/modules/interactions/styles.ts */',
  `.gp-ix { display: flex; flex-direction: column; gap: ${rem(14)}; transition: opacity var(--motion-value) var(--motion-ease); }`,
  `.gp-ix[data-stale] { opacity: .7; }`,
  `.gp-ix-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: ${rem(8)}; margin: 0; font: 400 var(--type-m-size)/1.3 ${num}; color: var(--ink-2); font-variant-numeric: var(--type-numerals); }`,
  `.gp-ix-head strong { font-weight: 500; color: var(--ink); }`,
  `.gp-ix-delta { margin-left: auto; color: var(--ink-3); }`,
  `.gp-ix-note { margin: 0; font-size: var(--type-s-size); color: var(--ink-3); }`,
  `.gp-ix-link { background: none; border: 0; padding: 0; font: inherit; color: var(--accent); cursor: pointer; text-decoration: underline; }`,
  // the matrix: one square per pair, lit by tier 2's adjustment
  `.gp-ix-matrix { display: flex; flex-direction: column; gap: ${rem(2)}; }`,
  `.gp-ix-row { display: grid; grid-template-columns: repeat(calc(var(--n) + 1), minmax(0, 1fr)); gap: ${rem(2)}; }`,
  `.gp-ix-axis { font: var(--type-xs-weight) ${rem(10)}/${rem(18)} ${mono}; letter-spacing: var(--type-xs-tracking); color: var(--ink-3); text-align: center; overflow: hidden; }`,
  `.gp-ix-blank, .gp-ix-corner { display: block; }`,
  `.gp-ix-empty { display: block; aspect-ratio: 1; border-radius: ${rem(3)}; background: var(--track); opacity: .35; }`,
  `.gp-ix-cell { position: relative; display: block; aspect-ratio: 1; padding: 0; border: ${line}; border-radius: ${rem(3)}; background: var(--glass); cursor: pointer; overflow: hidden; }`,
  `.gp-ix-cell::before { content: ''; position: absolute; inset: 0; background: var(--accent); opacity: calc(.15 + .85 * var(--value, 0) / var(--max, 1)); }`,
  `.gp-ix-cell[data-engine]::after { content: ''; position: absolute; right: ${rem(2)}; bottom: ${rem(2)}; width: ${rem(4)}; height: ${rem(4)}; border-radius: 50%; background: var(--ink); }`,
  `.gp-ix-cell[data-own] { border-color: var(--accent); }`,
  `.gp-ix-cell[aria-pressed="true"] { border-color: var(--ink); }`,
  `.gp-ix-cell:focus-visible { ${focus} }`,
  // the pair
  `.gp-ix-pair { display: flex; flex-direction: column; gap: ${rem(10)}; padding-top: ${rem(12)}; border-top: ${line}; }`,
  `.gp-ix-title { margin: 0; font-size: var(--type-m-size); font-weight: 500; color: var(--ink); }`,
  `.gp-ix-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; }`,
  `.gp-ix-facts > div { display: flex; flex-direction: column; gap: ${rem(4)}; padding: 0 ${rem(12)}; min-width: 0; }`,
  `.gp-ix-facts > div:first-child { padding-left: 0; }`,
  `.gp-ix-facts > div + div { border-left: ${line}; }`,
  `.gp-ix-facts dt { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-ix-facts dd { margin: 0; font: 400 var(--type-m-size)/1.2 ${num}; font-variant-numeric: var(--type-numerals); color: var(--ink); overflow-wrap: anywhere; }`,
  `.gp-ix-dial { position: relative; padding-left: ${rem(10)}; border-left: ${rem(2)} solid transparent; }`,
  `.gp-ix-dial[data-overridden] { border-left-color: var(--accent); }`,
  `.gp-ix-locked { opacity: .6; pointer-events: none; }`,
  `.gp-ix-reset { position: absolute; top: 0; right: 0; width: ${rem(22)}; height: ${rem(22)}; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--ink-3); font: inherit; line-height: 1; cursor: pointer; }`,
  `.gp-ix-reset:hover { background: var(--glass-2); color: var(--ink); }`,
  `.gp-ix-reset:focus-visible { ${focus} }`,
  // the top five
  `.gp-ix-top { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }`,
  `.gp-ix-topbtn { display: flex; justify-content: space-between; width: 100%; padding: ${rem(4)} ${rem(6)}; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--ink-2); font: 400 var(--type-s-size)/1.3 ${num}; font-variant-numeric: var(--type-numerals); cursor: pointer; }`,
  `.gp-ix-topbtn:hover { background: var(--glass); color: var(--ink); }`,
  `.gp-ix-topbtn:focus-visible { ${focus} }`,
  // Cockpit: the adjusted net under the gauge
  `.gp-ix-adjusted { display: flex; align-items: baseline; justify-content: center; gap: ${rem(8)}; margin: ${rem(6)} 0 0; font: 400 var(--type-s-size)/1.3 ${num}; color: var(--ink-3); font-variant-numeric: var(--type-numerals); }`,
  `.gp-ix-adjusted strong { font-weight: 500; color: var(--ink); }`,
  `@media (prefers-reduced-motion: reduce) { .gp-ix { transition: none; } }`,
].join('\n');
