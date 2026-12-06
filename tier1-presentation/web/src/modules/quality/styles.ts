import { rem } from '@glidepath/ui/shell';

/** Savings quality CSS (SQW-01), token CSS vars; metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), var(--font-ui), system-ui, sans-serif';
const mono = 'var(--font-mono), ui-monospace, monospace';

export const qualityCss = [
  '/* web modules/quality: generated from tokens in src/modules/quality/styles.ts */',
  `.gp-quality-body { display: flex; flex-direction: column; gap: ${rem(10)}; transition: opacity var(--motion-value) var(--motion-ease); }`,
  `.gp-quality-body[data-stale] { opacity: .7; }`,
  `.gp-quality-headline { margin: 0; font: 400 var(--type-m-size)/1.3 ${num}; color: var(--ink-2); font-variant-numeric: var(--type-numerals); }`,
  `.gp-quality-headline strong { font-weight: 500; color: var(--ink); }`,
  `.gp-quality-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; padding-top: ${rem(12)}; border-top: ${line}; }`,
  `.gp-quality-facts > div { display: flex; flex-direction: column; gap: ${rem(4)}; padding: 0 ${rem(14)}; min-width: 0; }`,
  `.gp-quality-facts > div:first-child { padding-left: 0; }`,
  `.gp-quality-facts > div + div { border-left: ${line}; }`,
  `.gp-quality-facts dt { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-quality-facts dd { margin: 0; font: 400 var(--type-m-size)/1.1 ${num}; font-variant-numeric: var(--type-numerals); color: var(--ink); }`,
  `.gp-quality-note { margin: 0; font-size: var(--type-s-size); color: var(--ink-3); }`,
  `.gp-quality-link { background: none; border: 0; padding: 0; font: inherit; color: var(--accent); cursor: pointer; text-decoration: underline; }`,
  // Lever studio row
  `.gp-quality-row { display: flex; flex-direction: column; gap: ${rem(8)}; margin-top: ${rem(14)}; }`,
  `.gp-quality-axes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: ${rem(10)} ${rem(18)}; }`,
  `.gp-quality-axis { position: relative; min-width: 0; padding-left: ${rem(10)}; border-left: ${rem(2)} solid transparent; }`,
  `.gp-quality-axis[data-overridden] { border-left-color: var(--accent); }`,
  `.gp-quality-row[data-stale] { opacity: .85; }`,
  `.gp-quality-locked { opacity: .6; pointer-events: none; }`,
  `.gp-quality-reset { position: absolute; top: 0; right: 0; width: ${rem(22)}; height: ${rem(22)}; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--ink-3); font: inherit; line-height: 1; cursor: pointer; }`,
  `.gp-quality-reset:hover { background: var(--glass-2); color: var(--ink); }`,
  `.gp-quality-reset:focus-visible { outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)}; }`,
].join('\n');
