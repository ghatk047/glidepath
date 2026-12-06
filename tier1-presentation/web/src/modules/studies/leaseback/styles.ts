import { rem } from '@glidepath/ui/shell';

/** Leaseback study CSS: token vars only (it reuses the device study's controls and tiles); metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), ui-monospace, monospace';

export const leasebackCss = [
  `.gp-sb-result { display: grid; gap: ${rem(14)}; } .gp-sb-sub { color: var(--ink-3); font-family: ${num}; font-size: var(--type-s-size); }`,
  `.gp-sb-mid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: ${rem(20)}; align-items: center; }`,
  `.gp-sb-gauge { margin: 0; display: grid; gap: ${rem(4)}; position: relative; } .gp-sb-gauge svg { width: 100%; height: ${rem(22)}; overflow: visible; }`,
  `.gp-sb-gauge .track { stroke: var(--glass-line); stroke-width: 4; stroke-linecap: round; vector-effect: non-scaling-stroke; } .gp-sb-gauge .move { stroke: var(--ink-3); stroke-width: 2; vector-effect: non-scaling-stroke; } .gp-sb-gauge .limit { stroke: var(--ink-2); stroke-width: 1.5; vector-effect: non-scaling-stroke; }`,
  `.gp-sb-gauge .before { fill: var(--glass); stroke: var(--ink-3); stroke-width: 1.5; vector-effect: non-scaling-stroke; } .gp-sb-gauge .after { fill: var(--pos); } .gp-sb-gauge[data-tone="warn"] .after { fill: var(--warn); }`,
  `.gp-sb-gauge figcaption { display: flex; justify-content: space-between; font-family: ${num}; font-size: var(--type-xs-size); color: var(--ink-3); } .gp-sb-gauge figcaption strong { color: var(--ink); font-weight: 600; }`,
  `.gp-sb-limit { position: absolute; top: -${rem(2)}; left: 50%; transform: translate(-50%, -100%); font-size: var(--type-xs-size); color: var(--ink-3); }`,
  `.gp-sb-compare { border-collapse: collapse; width: 100%; font-size: var(--type-s-size); } .gp-sb-compare th, .gp-sb-compare td { padding: ${rem(6)} ${rem(10)}; text-align: right; border-bottom: ${line}; font-weight: 400; } .gp-sb-compare tbody th { text-align: left; color: var(--ink-2); }`,
  `.gp-sb-compare thead th { font-weight: 600; } .gp-sb-compare td { font-family: ${num}; font-variant-numeric: tabular-nums; } .gp-sb-compare [data-plan="carveOut"] .gp-st-chip { margin-left: ${rem(6)}; }`,
  `.gp-sb-compare th[data-plan="leaseback"], .gp-sb-compare tbody td:nth-child(3) { color: var(--ink); }`,
  `.gp-sb-facts { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(8)}; max-width: ${rem(420)}; } .gp-sb-facts li { display: flex; align-items: center; gap: ${rem(10)}; padding: ${rem(8)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); font-size: var(--type-s-size); } .gp-sb-facts li > span:first-child { flex: 1; color: var(--ink-2); }`,
  `.gp-sb-facts input { width: ${rem(104)}; height: ${rem(28)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-family: ${num}; padding: 0 ${rem(8)}; text-align: right; }`,
].join('\n');
