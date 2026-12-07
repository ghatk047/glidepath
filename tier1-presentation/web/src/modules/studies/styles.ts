import { rem } from '@glidepath/ui/shell';
import { devicesCss } from './devices/styles';
import { footprintCss } from './footprint/styles';
import { leasebackCss } from './leaseback/styles';
import { licencesCss } from './licences/styles';
import { networkCss } from './network/styles';
import { studyDataCss } from './data/styles';

/**
 * Studies module CSS, token CSS vars only; metrics with no token are rem. The tile grid and each step fit the desktop
 * viewport (nothing scrolls the page at 1280x720); the data sheet is a fixed-size dialog.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const num = 'var(--font-num), ui-monospace, monospace';

export const studiesCss = [
  '/* web modules/studies: generated from tokens in src/modules/studies/styles.ts */',
  `.gp-st-chip { display: inline-flex; align-items: center; height: ${rem(22)}; padding: 0 ${rem(10)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); color: var(--ink-2); font-size: var(--type-xs-size); white-space: nowrap; }`,
  `.gp-st-chip[data-tone="pos"] { color: var(--pos); } .gp-st-chip[data-tone="warn"] { color: var(--warn); }`,
  `.gp-st-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(${rem(180)}, 1fr)); gap: ${rem(16)}; align-content: start; }`,
  `.gp-st-tile { position: relative; display: flex; }`,
  `.gp-st-open { flex: 1; display: flex; flex-direction: column; align-items: flex-start; gap: ${rem(8)}; padding: ${rem(16)}; min-height: ${rem(160)}; border-radius: var(--radius-card); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; text-align: left; cursor: pointer; transition: background var(--motion-value) var(--motion-ease); }`,
  `.gp-st-open:hover { background: var(--glass-2); }`,
  `.gp-st-tile[data-state="plan"] .gp-st-open { border-color: var(--pos); }`,
  `.gp-st-open:focus-visible, .gp-st-add:focus-visible, .gp-st-icon-btn:focus-visible, .gp-st-btn:focus-visible, .gp-st-link:focus-visible { ${focus} }`,
  `.gp-st-icon { display: inline-grid; place-items: center; width: ${rem(28)}; height: ${rem(28)}; color: var(--accent); }`,
  `.gp-st-icon svg, .gp-st-icon-btn svg, .gp-st-add svg, .gp-st-btn svg, .gp-st-drop > svg, .gp-st-soon svg { width: 100%; height: 100%; stroke: currentColor; fill: none; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-st-name { font-size: var(--type-m-size); font-weight: 600; }`,
  `.gp-st-head { margin-top: auto; font-family: ${num}; font-size: var(--type-l-size); font-variant-numeric: tabular-nums; display: flex; flex-direction: column; }`,
  `.gp-st-head[data-empty] { color: var(--ink-3); font-family: inherit; font-size: var(--type-s-size); }`,
  `.gp-st-sub-name { color: var(--ink-3); font-size: var(--type-s-size); margin-top: -${rem(4)}; }`,
  `.gp-st-open .gp-st-chip { position: absolute; top: ${rem(12)}; right: ${rem(12)}; }`,
  `.gp-st-home { display: flex; align-items: flex-end; justify-content: space-between; gap: ${rem(16)}; margin-bottom: ${rem(16)}; }`,
  `.gp-st-backed-hero { margin: 0; display: flex; align-items: baseline; gap: ${rem(10)}; } .gp-st-backed-hero strong { font-family: ${num}; font-size: var(--type-xl-size); font-variant-numeric: tabular-nums; color: var(--pos); } .gp-st-backed-hero span { color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-st-add, .gp-st-icon-btn { display: inline-grid; place-items: center; width: ${rem(32)}; height: ${rem(32)}; padding: ${rem(6)}; box-sizing: border-box; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink-2); cursor: pointer; }`,
  `.gp-st-add { position: absolute; top: ${rem(12)}; right: ${rem(12)}; } .gp-st-add:hover, .gp-st-icon-btn:hover { color: var(--ink); background: var(--glass-2); } .gp-st-add:disabled { opacity: .45; cursor: default; }`,
  // the study screen
  `.gp-st-screen { display: flex; flex-direction: column; gap: ${rem(16)}; min-height: 0; }`,
  `.gp-st-bar { display: flex; align-items: center; gap: ${rem(12)}; } .gp-st-bar h2 { margin: 0; font-size: var(--type-m-size); font-weight: 600; flex: 1; }`,
  `.gp-st-step { min-height: ${rem(200)}; display: flex; flex-direction: column; gap: ${rem(12)}; padding: ${rem(8)} 0; }`,
  `.gp-st-data { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(8)}; max-width: ${rem(420)}; }`,
  `.gp-st-data li { display: flex; justify-content: space-between; gap: ${rem(12)}; padding: ${rem(10)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); font-size: var(--type-s-size); }`,
  `.gp-st-data li[data-empty] strong { color: var(--ink-3); font-weight: 400; } .gp-st-data li.gp-st-data-add { border: 0; background: none; padding: 0; justify-content: flex-start; gap: ${rem(8)}; }`,
  `.gp-st-hero[data-tone="pos"] strong { color: var(--pos); } .gp-st-hero[data-tone="warn"] strong { color: var(--warn); }`,
  `.gp-st-sub, .gp-st-assumes { margin: 0; color: var(--ink-3); font-size: var(--type-s-size); font-family: ${num}; }`,
  `.gp-st-plan { display: flex; flex-direction: column; gap: ${rem(10)}; }`,
  `.gp-st-rows { list-style: none; margin: ${rem(4)} 0 0; padding: 0; display: grid; gap: ${rem(6)}; } .gp-st-rows li { display: flex; align-items: center; gap: ${rem(10)}; padding: ${rem(8)} ${rem(12)}; border: ${line}; border-radius: var(--radius-control); background: var(--glass); font-size: var(--type-s-size); }`,
  `.gp-st-rowname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .gp-st-rate { color: var(--ink-3); white-space: nowrap; } .gp-st-dollars { font-family: ${num}; font-variant-numeric: tabular-nums; white-space: nowrap; } .gp-st-rows li[data-kept] { color: var(--ink-3); }`,
  `.gp-st-lines { list-style: none; margin: 0; padding: 0; display: grid; gap: ${rem(2)}; font-size: var(--type-s-size); } .gp-st-lines[data-kind="note"] { color: var(--ink-3); } .gp-st-lines[data-kind="warn"] { color: var(--warn); } .gp-st-lines li { display: flex; align-items: center; gap: ${rem(6)}; } .gp-st-lines svg { width: ${rem(14)}; height: ${rem(14)}; flex: none; stroke: currentColor; fill: none; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-st-hero { margin: 0; display: flex; flex-direction: column; gap: ${rem(4)}; } .gp-st-hero strong { font-family: ${num}; font-size: var(--type-xl-size); font-variant-numeric: tabular-nums; } .gp-st-hero span { color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-st-empty, .gp-st-soon { margin: 0; color: var(--ink-3); font-size: var(--type-s-size); display: flex; align-items: center; gap: ${rem(8)}; } .gp-st-soon svg { width: ${rem(18)}; height: ${rem(18)}; }`,
  `.gp-st-problem { margin: 0; color: var(--neg); font-size: var(--type-s-size); }`,
  `.gp-st-btn { display: inline-flex; align-items: center; gap: ${rem(6)}; height: ${rem(32)}; padding: 0 ${rem(14)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-size: var(--type-s-size); cursor: pointer; }`,
  `.gp-st-btn svg { width: ${rem(16)}; height: ${rem(16)}; } .gp-st-btn[data-primary] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); } .gp-st-btn:disabled { opacity: .45; cursor: default; }`,
  `.gp-st-link { background: none; border: 0; padding: 0; color: var(--accent); font: inherit; font-size: var(--type-xs-size); cursor: pointer; }`,
  // the data sheet
  `.gp-st-scrim { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; background: color-mix(in srgb, var(--ink) 35%, transparent); }`,
  `.gp-st-sheet { box-sizing: border-box; width: min(${rem(520)}, 92vw); max-height: 86vh; overflow: auto; display: flex; flex-direction: column; gap: ${rem(14)}; padding: ${rem(20)}; border-radius: var(--radius-card); border: ${line}; background: var(--glass-3, var(--glass-2)); backdrop-filter: blur(${rem(20)}); }`,
  `.gp-st-sheet-head { display: flex; align-items: center; justify-content: space-between; } .gp-st-sheet-head h2 { margin: 0; font-size: var(--type-m-size); }`,
  `.gp-st-sheet-foot { display: flex; justify-content: flex-end; gap: ${rem(8)}; }`,
  `.gp-st-drop { display: flex; flex-direction: column; align-items: center; gap: ${rem(8)}; padding: ${rem(24)}; border: ${rem(1)} dashed var(--glass-line); border-radius: var(--radius-card); text-align: center; } .gp-st-drop[data-over] { border-color: var(--accent); background: var(--glass); }`,
  `.gp-st-drop > svg { width: ${rem(32)}; height: ${rem(32)}; color: var(--accent); } .gp-st-drop p { margin: 0; } .gp-st-drop small { color: var(--ink-3); }`,
  `.gp-st-templates { list-style: none; margin: ${rem(8)} 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: ${rem(12)}; justify-content: center; }`,
  `.gp-st-found { margin: 0; display: flex; align-items: baseline; gap: ${rem(8)}; } .gp-st-found span, .gp-st-found small, .gp-st-note { color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-st-counts { display: flex; flex-wrap: wrap; gap: ${rem(6)}; margin: ${rem(8)} 0; } .gp-st-note { margin: 0; }`,
  `.gp-st-map { display: grid; gap: ${rem(10)}; } .gp-st-field { display: grid; gap: ${rem(4)}; font-size: var(--type-s-size); color: var(--ink-2); }`,
  `.gp-st-field select { height: ${rem(30)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; padding: 0 ${rem(8)}; }`,
  `.gp-st-reading { margin: 0; color: var(--ink-3); }`,
  devicesCss,
  licencesCss,
  networkCss,
  leasebackCss,
  footprintCss,
  studyDataCss,
].join('\n');
