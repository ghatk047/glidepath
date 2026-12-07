import { rem } from '@glidepath/ui/shell';
import { media } from '@glidepath/ui/tokens';

/**
 * Landing CSS (ONB-05). Token CSS vars only; metrics with no token are rem. The page is one viewport
 * (no scroll) at 1280×720 and 1920×1080: hero and visual share the upper rows, the three feature tiles
 * sit in the last one. Signed in (`.gp-land-in`, UAT-03), the hero with "Build your own" sits left and the
 * "Pick an existing company" list fills the right column (it scrolls inside itself beyond about eight rows). Motion is transform, opacity and
 * stroke offsets, and stops under reduced motion.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const ui = 'var(--font-ui), system-ui, sans-serif';
const mono = 'var(--font-mono), ui-monospace, monospace';
const loop = '9s';
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;

export const landingCss = [
  '/* web landing: generated from tokens in src/landing/styles.ts */',
  `.gp-land { height: 100%; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr); grid-template-rows: minmax(0, 1fr) auto; gap: clamp(${rem(14)}, 3vh, ${rem(36)}) clamp(${rem(24)}, 4vw, ${rem(80)}); max-width: ${rem(1600)}; margin: 0 auto; width: 100%; }`,
  // hero
  `.gp-land-hero { align-self: center; display: flex; flex-direction: column; align-items: flex-start; gap: clamp(${rem(10)}, 2vh, ${rem(22)}); min-width: 0; animation: gp-land-rise var(--motion-roll) var(--motion-ease) both; }`,
  `.gp-land-title { margin: 0; font: var(--type-hero-weight) clamp(${rem(56)}, 7.4vw, ${rem(128)})/.92 ${ui}; letter-spacing: var(--type-hero-tracking); background: linear-gradient(100deg, var(--ink) 30%, var(--accent) 120%); -webkit-background-clip: text; background-clip: text; color: transparent; padding-bottom: .06em; }`,
  `.gp-land-pitch { margin: 0; max-width: 22ch; font: 300 clamp(${rem(20)}, 2vw, ${rem(32)})/1.25 ${ui}; letter-spacing: -.015em; color: var(--ink-2); }`,
  `.gp-land-ctas { display: flex; gap: ${rem(12)}; margin-top: clamp(${rem(4)}, 1vh, ${rem(12)}); }`,
  `.gp-land-arrow { width: ${rem(18)}; height: ${rem(18)}; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: transform var(--motion-value) var(--motion-spring); }`,
  `.gp-btn:hover .gp-land-arrow { transform: translateX(${rem(3)}); }`,
  `.gp-panel.gp-land-signin { width: min(100%, ${rem(460)}); }`,
  // visual
  `.gp-land-visual { align-self: center; min-height: 0; height: 100%; display: grid; place-items: center; }`,
  `.gp-gv { position: relative; margin: 0; width: min(100%, calc((100vh - ${rem(330)}) * 1.6)); max-height: 100%; animation: gp-land-rise var(--motion-roll) var(--motion-ease) .12s both; }`,
  `.gp-panel.gp-gv-main { position: relative; aspect-ratio: 8 / 5; width: 100%; overflow: hidden; border-radius: var(--radius-panel); }`,
  `.gp-gv-main > .gp-body { position: absolute; inset: 0; }`,
  `.gp-gv-chart { position: absolute; inset: 0; width: 100%; height: 100%; }`,
  `.gp-gv-grid { stroke: var(--chart-grid); stroke-width: 1; }`,
  `.gp-gv-target { stroke: var(--ink-3); stroke-width: 1.2; stroke-dasharray: 4 5; }`,
  `.gp-gv-line { fill: none; stroke-width: 3; stroke-linecap: round; stroke-dasharray: 100; stroke-dashoffset: 100; animation: gp-gv-draw ${loop} var(--motion-ease) infinite; }`,
  `.gp-gv-area { opacity: 0; animation: gp-gv-area ${loop} var(--motion-ease) infinite; }`,
  `.gp-gv-dot { fill: var(--accent); filter: drop-shadow(0 0 ${rem(6)} var(--accent-glow)); offset-distance: 0%; offset-rotate: 0deg; animation: gp-gv-ride ${loop} var(--motion-ease) infinite; }`,
  `.gp-gv-goal { fill: var(--ground); stroke: var(--accent); stroke-width: 2; animation: gp-gv-goal ${loop} var(--motion-ease) infinite; transform-box: fill-box; transform-origin: center; }`,
  `.gp-gv-target-label { position: absolute; right: 7%; bottom: 24%; font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-gv-flow { position: absolute; left: 5%; top: 8%; opacity: .85; }`,
  `.gp-gv-levers { position: absolute; inset: 0; margin: 0; padding: 0; list-style: none; pointer-events: none; }`,
  `.gp-gv-lever { position: absolute; display: inline-flex; align-items: center; gap: ${rem(8)}; padding: ${rem(6)} ${rem(12)} ${rem(6)} ${rem(6)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); box-shadow: var(--glass-highlight), var(--shadow); color: var(--ink); font: 500 var(--type-s-size)/1 ${ui}; animation: gp-gv-float 6s var(--motion-ease) calc(var(--i) * -1.4s) infinite alternate; }`,
  `.gp-gv-lever:nth-child(1) { left: -4%; top: 20%; }`,
  `.gp-gv-lever:nth-child(2) { left: 34%; top: -5%; }`,
  `.gp-gv-lever:nth-child(3) { right: -3%; top: 26%; }`,
  `.gp-gv-lever:nth-child(4) { left: 22%; bottom: 6%; }`,
  `.gp-gv-knob { width: ${rem(18)}; height: ${rem(18)}; border-radius: var(--radius-pill); background: radial-gradient(circle at 35% 35%, var(--glass-hi), var(--accent) 70%); box-shadow: 0 0 ${rem(10)} var(--accent-glow); }`,
  `.gp-panel.gp-gv-card { position: absolute; right: -4%; bottom: -9%; width: 30%; aspect-ratio: 2 / 1; padding: ${rem(12)}; border-radius: var(--radius-card); animation: gp-gv-float 7s var(--motion-ease) -2s infinite alternate; }`,
  `.gp-gv-card svg { width: 100%; height: 100%; display: block; }`,
  `.gp-gv-bar { fill: var(--accent); opacity: .3; transform-box: fill-box; transform-origin: bottom; animation: gp-gv-bar ${loop} var(--motion-ease) calc(var(--i) * .12s) infinite; }`,
  `.gp-gv-bar:last-child { opacity: .9; }`,
  // feature tiles
  `.gp-land-tiles { grid-column: 1 / -1; margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: clamp(${rem(12)}, 1.6vw, ${rem(24)}); }`,
  `.gp-land-tiles > li { animation: gp-land-rise var(--motion-roll) var(--motion-ease) calc(.2s + var(--i) * var(--motion-stagger)) both; }`,
  `.gp-panel.gp-land-tile { height: 100%; box-sizing: border-box; transition: transform var(--motion-value) var(--motion-spring); }`,
  `.gp-panel.gp-land-tile:hover { transform: translateY(${rem(-3)}); }`,
  `.gp-land-tile > .gp-body { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto; column-gap: ${rem(14)}; row-gap: ${rem(4)}; align-items: center; }`,
  `.gp-land-icon { grid-row: 1 / span 2; width: ${rem(40)}; height: ${rem(40)}; padding: ${rem(8)}; box-sizing: border-box; border-radius: var(--radius-control); border: ${line}; background: var(--glass); fill: none; stroke: var(--accent); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-land-tile h2 { margin: 0; font: 500 var(--type-m-size)/1.2 ${ui}; }`,
  `.gp-land-tile p { margin: 0; font-size: var(--type-s-size); line-height: 1.4; color: var(--ink-2); }`,
  // the tutorial link (UAT-03), signed in and out
  // the brand: the title with a small "beta" badge and the version beside it
  `.gp-land-brand { display: flex; align-items: flex-start; gap: ${rem(10)}; }`,
  `.gp-land-beta { margin-top: .5em; display: inline-flex; align-items: baseline; gap: ${rem(6)}; padding: ${rem(3)} ${rem(10)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); box-shadow: var(--glass-highlight); color: var(--ink-2); font: 600 var(--type-xs-size)/1.2 ${mono}; letter-spacing: .12em; text-transform: uppercase; }`,
  `.gp-land-beta small { font: 500 var(--type-xs-size)/1.2 ${mono}; letter-spacing: .04em; text-transform: none; color: var(--ink-3); }`,
  // the tutorial link: big and bold, the first thing to read
  `.gp-land-tutorial { display: inline-flex; align-items: center; gap: ${rem(14)}; padding: ${rem(14)} ${rem(26)} ${rem(14)} ${rem(18)}; border-radius: var(--radius-card); border: ${rem(1)} solid color-mix(in srgb, var(--accent) 55%, transparent); background: linear-gradient(120deg, color-mix(in srgb, var(--accent) 24%, var(--glass-2)), var(--glass-2)); box-shadow: var(--glass-highlight), 0 ${rem(14)} ${rem(36)} ${rem(-14)} var(--accent-glow); color: var(--ink); font: 800 clamp(${rem(22)}, 2.2vw, ${rem(32)})/1.1 ${ui}; letter-spacing: -.01em; text-decoration: none; transition: transform var(--motion-value) var(--motion-spring); }`,
  `.gp-land-tutorial:hover { transform: translateY(${rem(-3)}); color: var(--ink); }`,
  `.gp-land-tutorial:focus-visible { ${focus} }`,
  `.gp-land-tutorial svg { flex: none; width: ${rem(32)}; height: ${rem(32)}; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }`,
  // signed in (UAT-03): hero with "Build your own" on the left, "Pick an existing company" list on the right
  `.gp-land-in { grid-template-columns: minmax(0, .92fr) minmax(0, 1.08fr); grid-template-rows: minmax(0, 1fr); align-items: stretch; }`,
  `.gp-land-in .gp-land-hero { align-self: center; }`,
  `.gp-land-in .gp-land-title { font-size: clamp(${rem(44)}, 5.2vw, ${rem(96)}); }`,
  `.gp-land-in .gp-land-pitch { font-size: clamp(${rem(18)}, 1.6vw, ${rem(26)}); }`,
  `.gp-land-own { display: flex; align-items: center; gap: ${rem(16)}; width: min(100%, ${rem(520)}); box-sizing: border-box; margin-top: clamp(${rem(4)}, 1vh, ${rem(12)}); padding: clamp(${rem(14)}, 2.4vh, ${rem(24)}) ${rem(20)}; border-radius: var(--radius-card); border: ${rem(1)} solid color-mix(in srgb, var(--accent) 45%, transparent); background: linear-gradient(120deg, color-mix(in srgb, var(--accent) 18%, var(--glass-2)), var(--glass-2)); box-shadow: var(--glass-highlight), 0 ${rem(14)} ${rem(36)} ${rem(-14)} var(--accent-glow); color: var(--ink); text-decoration: none; transition: transform var(--motion-value) var(--motion-spring), box-shadow var(--motion-value) var(--motion-ease); }`,
  `.gp-land-own:hover { transform: translateY(${rem(-3)}); }`,
  `.gp-land-own:focus-visible { ${focus} }`,
  `.gp-land-own .gp-land-mono { background: var(--accent); color: var(--accent-ink); border-color: transparent; }`,
  `.gp-land-own-t { font: var(--type-l-weight) var(--type-l-size)/1.2 ${ui}; }`,
  `.gp-land-own .gp-land-own-l { white-space: normal; }`,
  `.gp-land-companies { min-height: 0; display: flex; flex-direction: column; gap: ${rem(10)}; padding: clamp(${rem(12)}, 2vh, ${rem(20)}); box-sizing: border-box; border-radius: var(--radius-panel); border: ${line}; background: var(--glass); animation: gp-land-rise var(--motion-roll) var(--motion-ease) .1s both; }`,
  `.gp-land-companies-head { display: flex; align-items: center; justify-content: space-between; gap: ${rem(12)}; }`,
  `.gp-land-h2 { margin: 0; font: 500 var(--type-l-size)/1.2 ${ui}; letter-spacing: -.01em; }`,
  `.gp-land-empty { padding: ${rem(12)} 0; }`,
  `.gp-land-cos { margin: 0; padding: ${rem(2)}; list-style: none; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: clamp(${rem(6)}, 1vh, ${rem(10)}); }`,
  `.gp-land-cos > li { min-width: 0; flex: none; animation: gp-land-rise var(--motion-roll) var(--motion-ease) calc(.12s + var(--i) * var(--motion-stagger)) both; }`,
  `.gp-land-co { display: flex; align-items: center; gap: ${rem(14)}; box-sizing: border-box; min-height: clamp(${rem(52)}, 7.4vh, ${rem(68)}); padding: ${rem(6)} ${rem(14)}; border-radius: var(--radius-card); border: ${line}; background: var(--glass-2); color: var(--ink); text-decoration: none; transition: background var(--motion-value) var(--motion-ease), border-color var(--motion-value) var(--motion-ease); }`,
  `.gp-land-co:hover { background: var(--glass-3); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }`,
  `.gp-land-co:focus-visible { ${focus} }`,
  `.gp-land-co-go { flex: none; display: grid; place-items: center; color: var(--ink-3); }`,
  `.gp-land-co:hover .gp-land-co-go, .gp-land-own:hover .gp-land-co-go { color: var(--accent); }`,
  `.gp-land-co:hover .gp-land-arrow, .gp-land-own:hover .gp-land-arrow { transform: translateX(${rem(3)}); }`,
  `.gp-land-mono { flex: none; display: grid; place-items: center; width: ${rem(42)}; height: ${rem(42)}; box-sizing: border-box; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--accent); font: 600 var(--type-s-size)/1 ${mono}; letter-spacing: .06em; }`,
  `.gp-land-mono svg { width: ${rem(20)}; height: ${rem(20)}; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }`,
  `.gp-land-co-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: ${rem(3)}; }`,
  `.gp-land-co-name, .gp-land-co-ind { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-land-co-name { font: 500 var(--type-m-size)/1.25 ${ui}; }`,
  `.gp-land-co-ind { font-size: var(--type-s-size); line-height: 1.3; color: var(--ink-2); }`,
  // a brewing company (UAT-5): a ring turns around the monogram, a live timer under the name
  `.gp-land-co[data-lifecycle="brewing"] .gp-land-mono { position: relative; border-color: transparent; }`,
  `.gp-land-build { position: absolute; inset: ${rem(-3)}; width: calc(100% + ${rem(6)}); height: calc(100% + ${rem(6)}); overflow: visible; }`,
  `.gp-land-build-track { fill: none; stroke: var(--track); stroke-width: 1.5; }`,
  `.gp-land-build-arc { fill: none; stroke: var(--accent); stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: 26 74; transform-origin: 50% 50%; animation: gp-land-build 1.8s linear infinite; }`,
  `.gp-land-co-brew { display: flex; gap: ${rem(8)}; align-items: baseline; }`,
  `.gp-land-co-timer { font-family: var(--font-num), ${ui}; font-variant-numeric: tabular-nums; color: var(--accent); }`,
  `.gp-land-co-timer[data-brew-timer="over"] { color: var(--warn); }`,
  `@keyframes gp-land-build { to { transform: rotate(360deg); } }`,
  `@keyframes gp-land-rise { from { opacity: 0; transform: translateY(${rem(14)}); } to { opacity: 1; transform: none; } }`,
  `@keyframes gp-gv-draw { 0% { stroke-dashoffset: 100; } 45%, 85% { stroke-dashoffset: 0; opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 0; } }`,
  `@keyframes gp-gv-area { 0%, 25% { opacity: 0; } 50%, 85% { opacity: 1; } 100% { opacity: 0; } }`,
  `@keyframes gp-gv-ride { 0% { offset-distance: 0%; opacity: 0; } 5% { opacity: 1; } 45%, 85% { offset-distance: 100%; opacity: 1; } 100% { offset-distance: 100%; opacity: 0; } }`,
  `@keyframes gp-gv-goal { 0%, 40% { transform: scale(1); } 48% { transform: scale(1.8); } 56%, 100% { transform: scale(1); } }`,
  `@keyframes gp-gv-float { from { transform: translateY(${rem(-5)}); } to { transform: translateY(${rem(6)}); } }`,
  `@keyframes gp-gv-bar { 0% { transform: scaleY(.2); } 40%, 85% { transform: scaleY(1); } 100% { transform: scaleY(.2); } }`,
  `@media ${media.tablet} {`,
  `  .gp-land { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; }`,
  `  .gp-land-in { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }`,
  '}',
  `@media ${media.phone} {`,
  `  .gp-land-tiles { grid-template-columns: minmax(0, 1fr); }`,
  `  .gp-gv { width: 100%; }`,
  '}',
  '@media (prefers-reduced-motion: reduce) {',
  `  .gp-land-build-arc { animation: none !important; stroke-dasharray: 60 40; }`,
  `  .gp-land-hero, .gp-gv, .gp-land-tiles > li, .gp-land-cos > li, .gp-land-companies, .gp-gv-lever, .gp-panel.gp-gv-card, .gp-gv-bar, .gp-gv-goal, .gp-gv-dot, .gp-gv-area, .gp-gv-line { animation: none !important; }`,
  `  .gp-gv-line { stroke-dashoffset: 0; }`,
  `  .gp-gv-area { opacity: 1; }`,
  `  .gp-gv-dot { offset-distance: 100%; }`,
  '}',
].join('\n');
