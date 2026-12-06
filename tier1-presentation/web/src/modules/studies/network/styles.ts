import { rem } from '@glidepath/ui/shell';

/** Network study CSS: token vars only (it reuses the device study's controls and tiles); metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), ui-monospace, monospace';

export const networkCss = [
  `.gp-nt-matrix { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(6)}; } .gp-nt-matrix li { display: flex; align-items: center; justify-content: space-between; gap: ${rem(12)}; font-size: var(--type-s-size); } .gp-nt-matrix li > span:first-child { display: inline-flex; align-items: baseline; gap: ${rem(6)}; } .gp-nt-matrix small { color: var(--ink-3); font-size: var(--type-xs-size); }`,
  `.gp-nt-hint { margin: 0; color: var(--ink-3); font-size: var(--type-xs-size); }`,
  // result
  `.gp-nt-result { display: grid; gap: ${rem(10)}; } .gp-nt-vs { color: var(--ink-3); font-family: ${num}; font-size: var(--type-s-size); } .gp-nt-delta { font-family: ${num}; font-size: var(--type-s-size); } .gp-nt-delta[data-tone="pos"] { color: var(--pos); } .gp-nt-delta[data-tone="warn"] { color: var(--warn); }`,
  `.gp-nt-body { display: grid; grid-template-columns: minmax(0, 3fr) minmax(${rem(180)}, 1fr); gap: ${rem(16)}; align-items: start; }`,
  `.gp-nt-map { min-width: 0; max-height: ${rem(330)}; } .gp-nt-map svg.gp-sitemap { max-height: ${rem(290)}; }`,
  `.gp-nt-kpis { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(10)}; } .gp-nt-kpis li { display: flex; flex-direction: column; gap: ${rem(4)}; padding: ${rem(10)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); } .gp-nt-kpis strong { font-family: ${num}; font-size: var(--type-m-size); font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; gap: ${rem(6)}; } .gp-nt-kpis li[data-tone="warn"] strong { color: var(--warn); } .gp-nt-kpis span { color: var(--ink-3); font-size: var(--type-xs-size); } .gp-nt-kpis svg { width: ${rem(16)}; height: ${rem(16)}; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-nt-share { display: flex; height: ${rem(6)}; border-radius: var(--radius-pill); overflow: hidden; background: var(--glass-2); } .gp-nt-share i { display: block; height: 100%; background: var(--accent); } .gp-nt-share i:nth-child(2) { opacity: .7; } .gp-nt-share i:nth-child(3) { opacity: .5; } .gp-nt-share i:nth-child(n+4) { opacity: .3; }`,
].join('\n');
