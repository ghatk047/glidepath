import { DESKTOP_QUERY, SHORT_DESKTOP_QUERY } from '@glidepath/ui/glass';
import { rem } from '@glidepath/ui/shell';

/**
 * Quant lab CSS, token CSS vars only; metrics with no token are rem. Gauge and Sobol bars are drawn by CSS from
 * tier 2's raw values (`--v`, `--lo`, `--hi` over `--max`; the gauge's `--start`, `--end`, `--limit` are 0..1
 * positions on its track).
 */
const line = `${rem(1)} solid var(--glass-line)`;
const hair = `${rem(1)} solid var(--hair)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const num = 'var(--font-num), ui-monospace, monospace';
const eyebrow = `font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3);`;
const M = '.gp-module[data-module="quant"]';
const pct = (v: string) => `calc(100% * clamp(0, ${v}, var(--max, 1)) / var(--max, 1))`;
/** Panels whose body is a flex column (in place on desktop, and in the full-screen overlay). */
const COLUMN = ['gp-qt-tape-panel', 'gp-qt-frontier-panel', 'gp-qt-sobol-panel'];

export const quantCss = [
  '/* web modules/quant: generated from tokens in src/modules/quant/styles.ts */',
  `.gp-qt-eyebrow { ${eyebrow} margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-qt-faint { color: var(--ink-3); font-size: var(--type-xs-size); margin: 0; }`,
  `.gp-qt-mono { font-family: ${mono}; font-variant-numeric: tabular-nums; font-size: var(--type-xs-size); color: var(--ink-2); white-space: nowrap; }`,
  `.gp-qt-sr { position: absolute; width: ${rem(1)}; height: ${rem(1)}; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }`,
  `.gp-qt-status { display: inline-flex; align-items: center; gap: ${rem(8)}; min-width: 0; }`,
  `.gp-qt-chip { ${eyebrow} padding: ${rem(2)} ${rem(6)}; border-radius: var(--radius-pill); border: ${line}; color: var(--ink-2); white-space: nowrap; }`,
  `.gp-qt-chip[data-tone="warn"] { color: var(--warn); border-color: var(--warn); }`,
  `.gp-qt-chip[data-tone="accent"] { color: var(--accent); border-color: var(--accent); }`,
  `.gp-qt-problem { margin: 0; color: var(--neg); font-size: var(--type-s-size); }`,
  `.gp-qt-empty { position: relative; flex: 1 1 auto; min-height: ${rem(120)}; display: grid; place-items: center; text-align: center; color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-qt-empty > p { position: relative; margin: 0; max-width: 28ch; }`,
  `.gp-qt-flow { position: absolute; inset: 0; pointer-events: none; z-index: 1; }`,
  // controls
  `.gp-qt-btn { display: inline-flex; align-items: center; justify-content: center; gap: ${rem(6)}; min-height: ${rem(32)}; padding: 0 ${rem(16)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); color: var(--ink); font: inherit; font-size: var(--type-s-size); font-weight: var(--type-m-weight); cursor: pointer; white-space: nowrap; }`,
  `.gp-qt-btn[data-primary] { background: var(--accent); border-color: transparent; color: var(--accent-ink); box-shadow: 0 ${rem(8)} ${rem(24)} ${rem(-12)} var(--accent-glow); }`,
  `.gp-qt-btn:disabled { opacity: .5; cursor: default; box-shadow: none; }`,
  `.gp-qt-btn:focus-visible { ${focus} }`,
  `.gp-qt-field { display: flex; flex-direction: column; gap: ${rem(2)}; min-width: 0; }`,
  `.gp-qt-input { height: ${rem(30)}; min-width: 0; width: 100%; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-size: var(--type-s-size); padding: 0 ${rem(8)}; }`,
  `.gp-qt-input::placeholder { color: var(--ink-3); }`,
  `.gp-qt-input:focus-visible { ${focus} }`,
  `.gp-qt-num { font-family: ${num}; font-variant-numeric: tabular-nums; text-align: right; width: ${rem(84)}; }`,
  `.gp-qt-field[data-tone="error"] .gp-qt-input { border-color: var(--neg); }`,
  // run bar
  `.gp-qt-bar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: ${rem(8)} ${rem(14)}; }`,
  `.gp-qt-fields { display: flex; flex-wrap: wrap; align-items: flex-end; gap: ${rem(8)}; }`,
  `.gp-qt-base { align-self: center; }`,
  `.gp-qt-bar-status { flex: 1 1 auto; min-width: 0; display: flex; justify-content: flex-end; align-self: center; }`,
  `.gp-qt-bar > .gp-qt-problem { flex-basis: 100%; }`,
  // tape
  `.gp-qt-tape-body { display: flex; flex-direction: column; gap: ${rem(8)}; min-height: 0; }`,
  `.gp-qt-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: ${rem(6)}; margin: 0; }`,
  `.gp-qt-stats > div { display: flex; flex-direction: column; gap: ${rem(2)}; padding: ${rem(6)} ${rem(8)}; border-radius: var(--radius-small); border: ${line}; background: var(--glass); min-width: 0; }`,
  `.gp-qt-stats dt { ${eyebrow} overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-qt-stats dd { margin: 0; font-family: ${num}; font-variant-numeric: tabular-nums; font-size: var(--type-m-size); color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`,
  `.gp-qt-instruments { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: ${rem(8)}; align-items: stretch; }`,
  `.gp-qt-spark { width: 100%; height: ${rem(44)}; border-radius: var(--radius-small); border: ${line}; background: var(--glass); }`,
  `.gp-qt-spark polyline { fill: none; vector-effect: non-scaling-stroke; stroke-linejoin: round; }`,
  `.gp-qt-spark-obj { stroke: var(--accent); stroke-width: 1.5; }`,
  `.gp-qt-spark-best { stroke: var(--pos); stroke-width: 1; stroke-dasharray: 3 2; opacity: .8; }`,
  `.gp-qt-gauge { display: flex; flex-direction: column; justify-content: center; gap: ${rem(6)}; padding: ${rem(6)} ${rem(8)}; border-radius: var(--radius-small); border: ${line}; background: var(--glass); min-width: 0; }`,
  `.gp-qt-gauge-head { display: flex; justify-content: space-between; align-items: baseline; gap: ${rem(6)}; min-width: 0; }`,
  `.gp-qt-gauge-head .gp-qt-mono { overflow: hidden; text-overflow: ellipsis; }`,
  `.gp-qt-gauge-limit { text-align: right; font-family: ${mono}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`,
  `.gp-qt-gauge-track { position: relative; display: block; height: ${rem(6)}; border-radius: var(--radius-pill); background: var(--track); }`,
  `.gp-qt-gauge-track > i { position: absolute; top: 0; bottom: 0; left: calc(100% * var(--start, 0)); width: calc(100% * (var(--end, 0) - var(--start, 0))); border-radius: inherit; background: var(--accent); transition: left var(--motion-value) var(--motion-ease), width var(--motion-value) var(--motion-ease); }`,
  `.gp-qt-gauge-track > b { position: absolute; top: ${rem(-3)}; bottom: ${rem(-3)}; left: calc(100% * var(--limit, 0)); width: ${rem(2)}; margin-left: ${rem(-1)}; background: var(--warn); border-radius: ${rem(1)}; }`,
  `.gp-qt-row { display: grid; grid-template-columns: 3.5ch minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.6fr) minmax(0, 1fr); gap: ${rem(6)}; align-items: baseline; font-family: ${mono}; font-variant-numeric: tabular-nums; font-size: var(--type-xs-size); line-height: 1.5; }`,
  `.gp-qt-row > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; }`,
  `.gp-qt-row > span:first-child { text-align: left; color: var(--ink-3); }`,
  `.gp-qt-tape-head { ${eyebrow} padding: 0 ${rem(8)}; }`,
  `.gp-qt-tape { list-style: none; margin: 0; padding: ${rem(4)} ${rem(8)}; min-height: ${rem(120)}; max-height: ${rem(260)}; overflow-y: auto; overscroll-behavior: contain; border-radius: var(--radius-small); border: ${line}; background: var(--glass); color: var(--ink-2); }`,
  `.gp-qt-tape:focus-visible { ${focus} }`,
  `.gp-qt-tape > .gp-qt-row { border-bottom: ${hair}; }`,
  `.gp-qt-tape > .gp-qt-row:last-child { color: var(--ink); border-bottom: 0; animation: gp-qt-tick var(--motion-flash) var(--motion-ease); }`,
  `.gp-qt-tape-empty { padding: ${rem(16)} ${rem(4)}; color: var(--ink-3); font-size: var(--type-s-size); }`,
  `@keyframes gp-qt-tick { from { background: var(--glass-3); } to { background: transparent; } }`,
  `.gp-qt-tape-note { min-height: 1.2em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ${mono}; }`,
  // frontier
  `.gp-qt-frontier { display: grid; grid-template-columns: minmax(0, 1fr) minmax(${rem(170)}, 38%); gap: ${rem(12)}; min-height: 0; }`,
  `.gp-qt-frontier[data-stale] .gp-qt-scatter, .gp-qt-sobol[data-stale] .gp-qt-sobol-rows { opacity: .6; }`,
  `.gp-qt-scatter-wrap { position: relative; min-width: 0; min-height: 0; display: flex; align-items: flex-start; }`,
  `.gp-qt-scatter { width: 100%; height: auto; max-height: 100%; overflow: visible; }`,
  `.gp-qt-axis { stroke: var(--chart-grid); stroke-width: 1; }`,
  `.gp-qt-tick { fill: var(--ink-3); font: var(--type-xs-size) ${num}; }`,
  `.gp-qt-axis-label { fill: var(--ink-3); font: var(--type-xs-size) ${mono}; letter-spacing: var(--type-xs-tracking); }`,
  `.gp-qt-curve { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; }`,
  `.gp-qt-plan { fill: var(--warn); stroke: var(--ground); stroke-width: 1.5; }`,
  `.gp-qt-plan-label { fill: var(--warn); font: var(--type-xs-weight) var(--type-xs-size) ${mono}; }`,
  `.gp-qt-point { cursor: pointer; outline: none; }`,
  `.gp-qt-hit { fill: transparent; }`,
  `.gp-qt-dot { fill: var(--accent); stroke: var(--ground); stroke-width: 1.5; transition: r var(--motion-value) var(--motion-ease); }`,
  `.gp-qt-point[data-efficient="false"] .gp-qt-dot { fill: var(--ink-3); opacity: .6; }`,
  `.gp-qt-point[aria-pressed="true"] .gp-qt-dot { stroke: var(--ink); stroke-width: 2; }`,
  `.gp-qt-point:focus-visible .gp-qt-hit { stroke: var(--accent); stroke-width: 2; }`,
  `.gp-qt-card { display: flex; flex-direction: column; gap: ${rem(6)}; min-width: 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: ${rem(8)} ${rem(10)}; border-radius: var(--radius-card); border: ${line}; background: var(--glass); }`,
  `.gp-qt-card-head { display: flex; justify-content: space-between; align-items: center; gap: ${rem(6)}; }`,
  `.gp-qt-kv { display: grid; grid-template-columns: 1fr 1fr; gap: ${rem(4)} ${rem(8)}; margin: 0; }`,
  `.gp-qt-kv > div { display: flex; flex-direction: column; min-width: 0; }`,
  `.gp-qt-kv dt { ${eyebrow} }`,
  `.gp-qt-kv dd { margin: 0; font-family: ${num}; font-variant-numeric: tabular-nums; color: var(--ink); font-size: var(--type-s-size); }`,
  `.gp-qt-mix { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: ${rem(2)}; }`,
  `.gp-qt-mix > li { display: flex; justify-content: space-between; gap: ${rem(6)}; font-size: var(--type-xs-size); border-bottom: ${hair}; padding-bottom: ${rem(2)}; }`,
  `.gp-qt-mix-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-2); }`,
  `.gp-qt-name { margin-top: ${rem(4)}; }`,
  // sobol
  `.gp-qt-sobol { position: relative; display: flex; flex-direction: column; gap: ${rem(6)}; min-height: 0; }`,
  `.gp-qt-legend { margin: 0; font-size: var(--type-xs-size); color: var(--ink-3); display: flex; align-items: center; gap: ${rem(4)}; flex-wrap: wrap; }`,
  `.gp-qt-key { ${eyebrow} padding: 0 ${rem(4)}; border-left: ${rem(8)} solid var(--accent); color: var(--ink-2); }`,
  `.gp-qt-key[data-kind="total"] { border-left-color: var(--series-2); }`,
  `.gp-qt-sobol-rows { list-style: none; margin: 0; padding: 0 ${rem(2)} 0 0; display: flex; flex-direction: column; gap: ${rem(8)}; overflow-y: auto; overscroll-behavior: contain; }`,
  `.gp-qt-sobol-rows:focus-visible { ${focus} }`,
  `.gp-qt-sobol-rows > li { display: flex; flex-direction: column; gap: ${rem(2)}; }`,
  `.gp-qt-srow-head { display: flex; justify-content: space-between; align-items: baseline; gap: ${rem(6)}; min-width: 0; }`,
  `.gp-qt-srow-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-xs-size); color: var(--ink); }`,
  `.gp-qt-sbar { position: relative; display: block; height: ${rem(6)}; border-radius: var(--radius-pill); background: var(--track); }`,
  `.gp-qt-sbar > i { position: absolute; left: 0; top: 0; bottom: 0; width: ${pct('var(--v)')}; border-radius: inherit; background: var(--accent); transition: width var(--motion-value) var(--motion-ease); }`,
  `.gp-qt-sbar[data-kind="total"] > i { background: var(--series-2); }`,
  `.gp-qt-sbar > b { position: absolute; top: 50%; height: ${rem(1)}; left: ${pct('var(--lo)')}; width: calc(${pct('var(--hi)')} - ${pct('var(--lo)')}); background: var(--ink); opacity: .75; }`,
  `.gp-qt-sbar > b::before { content: ''; position: absolute; left: ${rem(-1)}; right: ${rem(-1)}; top: ${rem(-4)}; bottom: ${rem(-4)}; border-left: ${rem(1)} solid var(--ink); border-right: ${rem(1)} solid var(--ink); }`,
  `.gp-qt-legend-note { line-height: 1.35; }`,
  `@media (prefers-reduced-motion: reduce) { .gp-qt-gauge-track > i, .gp-qt-sbar > i, .gp-qt-dot { transition: none; } .gp-qt-tape > .gp-qt-row:last-child { animation: none; } }`,
  // desktop (UIX-01): no page scroll. The bar on top, the three panels one row as tall as what is left; long parts
  // (tape, lever mix, Sobol rows) scroll inside their panel.
  `@media ${DESKTOP_QUERY} {`,
  `  ${M} > .gp-grid { grid-template-rows: auto minmax(0, 1fr); }`,
  `  ${M} .gp-panel { min-height: 0; display: flex; flex-direction: column; }`,
  `  ${M} .gp-panel > .gp-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }`,
  `  ${M} .gp-qt-tape-body, ${M} .gp-qt-frontier, ${M} .gp-qt-sobol { flex: 1 1 0; }`,
  `  ${M} .gp-qt-tape { flex: 1 1 0; max-height: none; }`,
  `  ${M} .gp-qt-sobol-rows { flex: 1 1 0; min-height: 0; }`,
  `}`,
  `@media ${SHORT_DESKTOP_QUERY} {`,
  `  .gp-qt-stats > div { padding: ${rem(4)} ${rem(6)}; }`,
  `  .gp-qt-stats dd { font-size: var(--type-s-size); }`,
  `  .gp-qt-spark { height: ${rem(36)}; }`,
  `  .gp-qt-legend-note { display: none; }`,
  `  .gp-qt-sobol-rows { gap: ${rem(5)}; }`,
  `}`,
  // full-screen view (POP-01): the overlay carries the panel's class, not the module ancestor
  ...COLUMN.map((c) => `.gp-expand.${c} > .gp-body { display: flex; flex-direction: column; min-height: 0; }`),
  `.gp-expand .gp-qt-tape-body, .gp-expand .gp-qt-frontier, .gp-expand .gp-qt-sobol { flex: 1 1 0; min-height: 0; }`,
  `.gp-expand .gp-qt-tape { flex: 1 1 0; max-height: none; }`,
  `.gp-expand .gp-qt-sobol-rows { flex: 1 1 0; min-height: 0; }`,
  `.gp-expand .gp-qt-legend-note { display: block; }`,
].join('\n');
