import { rem } from '@glidepath/ui/shell';

/** Device study CSS: token vars only; metrics with no token are rem. Every step fits the 1280x720 desktop viewport. */
const line = `${rem(1)} solid var(--glass-line)`;
const num = 'var(--font-num), ui-monospace, monospace';

export const devicesCss = [
  `.gp-dv-set { display: grid; gap: ${rem(14)}; max-width: ${rem(520)}; }`,
  `.gp-dv-row { display: flex; align-items: center; justify-content: space-between; gap: ${rem(12)}; min-height: ${rem(36)}; } .gp-dv-label { font-size: var(--type-s-size); color: var(--ink-2); }`,
  `.gp-dv-seg, .gp-dv-chips { display: inline-flex; gap: ${rem(4)}; }`,
  `.gp-dv-seg button, .gp-dv-chip { height: ${rem(30)}; min-width: ${rem(44)}; padding: 0 ${rem(12)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink-2); font: inherit; font-size: var(--type-s-size); cursor: pointer; }`,
  `.gp-dv-seg button[aria-pressed="true"], .gp-dv-chip[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }`,
  `.gp-dv-step { display: inline-flex; align-items: center; gap: ${rem(8)}; } .gp-dv-step output { min-width: ${rem(44)}; text-align: center; font-family: ${num}; font-size: var(--type-s-size); }`,
  `.gp-dv-step button { display: inline-grid; place-items: center; width: ${rem(28)}; height: ${rem(28)}; padding: ${rem(6)}; box-sizing: border-box; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink-2); cursor: pointer; } .gp-dv-step button:disabled { opacity: .45; cursor: default; } .gp-dv-step svg { width: 100%; height: 100%; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; }`,
  `.gp-dv-seg button:focus-visible, .gp-dv-chip:focus-visible, .gp-dv-step button:focus-visible, .gp-dv-more summary:focus-visible { outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)}; }`,
  `.gp-dv-more summary { cursor: pointer; font-size: var(--type-s-size); color: var(--ink-2); width: fit-content; } .gp-dv-more-body { display: grid; gap: ${rem(10)}; padding-top: ${rem(10)}; }`,
  `.gp-dv-field { display: flex; align-items: center; justify-content: space-between; gap: ${rem(12)}; font-size: var(--type-s-size); color: var(--ink-2); } .gp-dv-field input { width: ${rem(96)}; height: ${rem(30)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-family: ${num}; padding: 0 ${rem(8)}; text-align: right; }`,
  `.gp-dv-cycles { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(6)}; max-height: ${rem(160)}; overflow: auto; } .gp-dv-cycles li { display: flex; align-items: center; gap: ${rem(8)}; font-size: var(--type-s-size); } .gp-dv-cycles li span:nth-child(2) { flex: 1; }`,
  `.gp-dv-act { display: flex; justify-content: flex-start; }`,
  // result
  `.gp-dv-result { display: grid; gap: ${rem(12)}; }`,
  `.gp-dv-hero { display: flex; align-items: center; flex-wrap: wrap; gap: ${rem(12)}; } .gp-dv-hero .gp-st-hero { margin-right: ${rem(4)}; }`,
  `.gp-dv-whisker { margin: 0; width: ${rem(200)}; } .gp-dv-whisker svg { width: 100%; height: ${rem(14)}; stroke: var(--ink-3); fill: var(--accent); stroke-width: 1; vector-effect: non-scaling-stroke; } .gp-dv-whisker line { vector-effect: non-scaling-stroke; } .gp-dv-whisker figcaption { display: flex; justify-content: space-between; font-family: ${num}; font-size: var(--type-xs-size); color: var(--ink-3); }`,
  `.gp-dv-classes { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(2)}; }`,
  `.gp-dv-class { display: grid; grid-template-columns: ${rem(28)} minmax(${rem(110)}, 1fr) ${rem(96)} ${rem(120)} ${rem(64)} ${rem(72)}; align-items: center; gap: ${rem(10)}; min-height: ${rem(30)}; font-size: var(--type-s-size); }`,
  `.gp-dv-class[data-keep] { color: var(--ink-3); } .gp-dv-cycle { display: inline-flex; align-items: center; gap: ${rem(4)}; font-family: ${num}; color: var(--ink-2); } .gp-dv-cycle svg { width: ${rem(12)}; height: ${rem(12)}; stroke: currentColor; fill: none; stroke-width: 1.8; }`,
  `.gp-dv-bell { width: 100%; height: ${rem(12)}; } .gp-dv-bell line { stroke: var(--glass-line); stroke-width: 2; vector-effect: non-scaling-stroke; } .gp-dv-bell .today { fill: none; stroke: var(--ink-3); stroke-width: 1.5; vector-effect: non-scaling-stroke; } .gp-dv-bell .best { fill: var(--accent); }`,
  `.gp-dv-save { font-family: ${num}; font-variant-numeric: tabular-nums; text-align: right; font-weight: 600; }`,
  `.gp-dv-more-rows { color: var(--ink-3); font-size: var(--type-xs-size); padding-left: ${rem(38)}; }`,
  `.gp-dv-kpis { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: ${rem(10)}; } .gp-dv-kpis li { display: flex; flex-direction: column; gap: ${rem(2)}; padding: ${rem(10)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); } .gp-dv-kpis strong { font-family: ${num}; font-size: var(--type-m-size); font-variant-numeric: tabular-nums; } .gp-dv-kpis li[data-tone="pos"] strong { color: var(--pos); } .gp-dv-kpis span { color: var(--ink-3); font-size: var(--type-xs-size); }`,
  // plan
  `.gp-dv-plan { display: grid; gap: ${rem(8)}; max-width: ${rem(560)}; } .gp-dv-plan ul { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(6)}; } .gp-dv-plan li { display: flex; align-items: center; gap: ${rem(10)}; font-size: var(--type-s-size); } .gp-dv-rowname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .gp-dv-delta { font-family: ${num}; font-variant-numeric: tabular-nums; }`,
].join('\n');
