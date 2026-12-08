import { rem } from '@glidepath/ui/shell';

/** Licence study CSS: token vars only (it reuses the device study's controls and tiles); metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), ui-monospace, monospace';

export const licencesCss = [
  `.gp-lc-move svg { width: ${rem(14)}; height: ${rem(14)}; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; vertical-align: -${rem(2)}; }`,
  `.gp-lc-switch { position: relative; width: ${rem(40)}; height: ${rem(22)}; padding: 0; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); cursor: pointer; } .gp-lc-switch span { position: absolute; top: ${rem(2)}; left: ${rem(2)}; width: ${rem(16)}; height: ${rem(16)}; border-radius: var(--radius-pill); background: var(--ink-3); transition: transform var(--motion-value) var(--motion-ease); }`,
  `.gp-lc-switch[aria-checked="true"] { background: var(--accent); border-color: var(--accent); } .gp-lc-switch[aria-checked="true"] span { transform: translateX(${rem(18)}); background: var(--accent-ink); } .gp-lc-switch:focus-visible { outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)}; }`,
  // result
  `.gp-lc-result { display: grid; gap: ${rem(12)}; } .gp-lc-inyear { color: var(--ink-3); font-family: ${num}; font-size: var(--type-s-size); }`,
  `.gp-lc-body { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: ${rem(20)}; align-items: start; } .gp-lc-left { display: grid; gap: ${rem(12)}; }`,
  `.gp-lc-fall { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: ${rem(6)}; } .gp-lc-fall li { display: grid; grid-template-rows: auto ${rem(120)} auto; gap: ${rem(4)}; text-align: center; min-width: 0; }`,
  `.gp-lc-val { font-family: ${num}; font-size: var(--type-xs-size); font-variant-numeric: tabular-nums; color: var(--ink-2); } .gp-lc-lbl { font-size: var(--type-xs-size); color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-lc-plot { position: relative; border-bottom: ${line}; } .gp-lc-bar { position: absolute; left: 18%; right: 18%; border-radius: ${rem(2)}; background: var(--pos); min-height: ${rem(2)}; } .gp-lc-fall li[data-level] .gp-lc-bar { background: var(--ink-3); } .gp-lc-fall li[data-cost] .gp-lc-bar { background: var(--warn); }`,
  `.gp-lc-list { display: grid; gap: ${rem(4)}; min-width: 0; } .gp-lc-count { margin: 0; font-size: var(--type-xs-size); font-weight: 500; color: var(--ink-3); } .gp-lc-products { list-style: none; margin: 0; padding: 0 ${rem(8)} 0 0; display: grid; align-content: start; gap: ${rem(2)}; max-height: max(${rem(220)}, calc(100vh - ${rem(440)})); overflow-y: auto; } .gp-lc-products:focus-visible { outline: ${rem(2)} solid var(--accent); } .gp-lc-product { display: grid; grid-template-columns: minmax(${rem(80)}, 1fr) auto ${rem(64)}; align-items: center; gap: ${rem(10)}; min-height: ${rem(30)}; font-size: var(--type-s-size); }`,
  `.gp-lc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .gp-lc-seats { display: inline-flex; align-items: center; gap: ${rem(4)}; font-family: ${num}; color: var(--ink-2); font-variant-numeric: tabular-nums; } .gp-lc-seats svg { width: ${rem(12)}; height: ${rem(12)}; stroke: currentColor; fill: none; stroke-width: 1.8; }`,
].join('\n');
