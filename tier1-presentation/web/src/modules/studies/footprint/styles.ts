import { rem } from '@glidepath/ui/shell';

/** Footprint study CSS: token vars only (it reuses the device study's controls and tiles); metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), ui-monospace, monospace';
const SLOT_COLOURS = ['var(--sequential-2)', 'var(--sequential-3)', 'var(--accent)', 'var(--pos)', 'var(--ink-3)', 'var(--sequential-1)', 'var(--ink-2)', 'color-mix(in srgb, var(--accent) 50%, var(--ink-3))'];
const slots = (sel: string): string => SLOT_COLOURS.map((c, i) => `${sel}[data-slot="${i}"] { background: ${c}; }`).join(' ');

export const footprintCss = [
  `.gp-fp-result { display: grid; gap: ${rem(14)}; } .gp-fp-sub { color: var(--ink-3); font-family: ${num}; font-size: var(--type-s-size); }`,
  `.gp-fp-chart { margin: 0; display: grid; gap: ${rem(8)}; } .gp-fp-chart .gp-monthly { width: 100%; max-height: ${rem(220)}; }`,
  `.gp-fp-legend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: ${rem(6)} ${rem(14)}; font-size: var(--type-xs-size); color: var(--ink-2); } .gp-fp-legend li { display: inline-flex; align-items: center; gap: ${rem(6)}; }`,
  `.gp-fp-sw { width: ${rem(10)}; height: ${rem(10)}; border-radius: ${rem(2)}; display: inline-block; } ${slots('.gp-fp-sw')}`,
  `.gp-fp-stack { display: flex; height: ${rem(12)}; border-radius: ${rem(3)}; overflow: hidden; background: var(--glass-line); width: 100%; } .gp-fp-stack i { display: block; height: 100%; } ${slots('.gp-fp-stack i')}`,
  `.gp-fp-path { display: inline-flex; flex-wrap: wrap; gap: ${rem(6)}; font-family: ${num}; font-size: var(--type-s-size); } .gp-fp-path span + span::before { content: "·"; margin-right: ${rem(6)}; color: var(--ink-3); }`,
  `.gp-fp-select { height: ${rem(28)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; padding: 0 ${rem(8)}; }`,
  `.gp-fp-table { overflow-x: auto; } .gp-fp-table table { border-collapse: collapse; width: 100%; font-size: var(--type-s-size); } .gp-fp-table th, .gp-fp-table td { padding: ${rem(4)} ${rem(8)}; text-align: right; border-bottom: ${line}; font-weight: 400; white-space: nowrap; } .gp-fp-table tbody th { text-align: left; color: var(--ink-2); }`,
  `.gp-fp-table input { width: ${rem(72)}; height: ${rem(26)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-family: ${num}; padding: 0 ${rem(6)}; text-align: right; }`,
  `.gp-fp-link { display: inline-flex; vertical-align: middle; margin-left: ${rem(4)}; color: var(--accent); } .gp-fp-link svg { width: ${rem(12)}; height: ${rem(12)}; }`,
  `.gp-fp-today { display: grid; gap: ${rem(12)}; } .gp-fp-head { display: flex; align-items: center; gap: ${rem(12)}; } .gp-fp-head .gp-st-btn { margin-left: auto; }`,
  `.gp-fp-fams { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(6)}; } .gp-fp-fams li { display: grid; grid-template-columns: ${rem(22)} ${rem(120)} minmax(0, 1fr) ${rem(48)}; align-items: center; gap: ${rem(8)}; font-size: var(--type-s-size); }`,
  `.gp-fp-ficon svg { width: ${rem(18)}; height: ${rem(18)}; color: var(--ink-3); } .gp-fp-fname { color: var(--ink-2); } .gp-fp-fbar > span { display: block; } .gp-fp-fn { text-align: right; font-family: ${num}; font-variant-numeric: tabular-nums; }`,
  `.gp-fp-split table { border-collapse: collapse; width: 100%; font-size: var(--type-s-size); } .gp-fp-split th, .gp-fp-split td { padding: ${rem(4)} ${rem(8)}; text-align: right; border-bottom: ${line}; font-weight: 400; } .gp-fp-split tbody th { text-align: left; color: var(--ink-2); }`,
].join('\n');
