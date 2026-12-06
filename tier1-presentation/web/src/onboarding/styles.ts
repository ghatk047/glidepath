import { rem } from '@glidepath/ui/shell';
import { media } from '@glidepath/ui/tokens';

/**
 * CSS of the pages outside a tenant (ONB-05/06/07): frame, buttons, sign-in, wizard, brewing, invite.
 * Token CSS vars only; metrics with no token are rem. Every screen fits the viewport (no page scroll)
 * at 1280×720 and 1920×1080: heights are viewport-bound and content scales with clamp(). Animation
 * touches transform, opacity and stroke offsets only, and stops under reduced motion.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const ui = 'var(--font-ui), system-ui, sans-serif';
const ease = 'var(--motion-value) var(--motion-ease)';
const eyebrow = `font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); margin: 0;`;

const frame = [
  `.gp-pub { position: relative; box-sizing: border-box; height: 100vh; height: 100dvh; overflow: hidden; display: grid; grid-template-rows: auto minmax(0, 1fr); gap: clamp(${rem(10)}, 2.2vh, ${rem(28)}); padding: clamp(${rem(14)}, 2.4vh, ${rem(32)}) clamp(${rem(20)}, 3.4vw, ${rem(64)}); color: var(--ink); font-family: ${ui}; }`,
  `.gp-pub-top { display: flex; align-items: center; justify-content: space-between; gap: ${rem(16)}; min-height: ${rem(40)}; }`,
  `.gp-brand { display: inline-flex; align-items: center; gap: ${rem(10)}; color: var(--ink); text-decoration: none; border-radius: var(--radius-small); }`,
  `.gp-brand:focus-visible { ${focus} }`,
  `.gp-brand-mark { width: ${rem(26)}; height: ${rem(26)}; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; }`,
  `.gp-brand-mark circle { fill: var(--accent); stroke: none; }`,
  `.gp-brand-mark .gp-brand-line { stroke: var(--ink-3); stroke-width: 1.2; stroke-dasharray: 2 3; }`,
  `.gp-brand-word { font: 500 var(--type-l-size)/1 ${ui}; letter-spacing: -.02em; }`,
  `.gp-pub-actions { display: flex; align-items: center; gap: ${rem(10)}; }`,
  `.gp-pub-main { min-height: 0; min-width: 0; }`,
  `.gp-eyebrow-x { ${eyebrow} }`,
  // ---- buttons and chips
  `.gp-btn { display: inline-flex; align-items: center; justify-content: center; gap: ${rem(8)}; min-height: ${rem(42)}; padding: 0 ${rem(20)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass-2); color: var(--ink); font: 500 var(--type-s-size)/1 ${ui}; text-decoration: none; cursor: pointer; white-space: nowrap; transition: background ${ease}, transform ${ease}, opacity ${ease}; }`,
  `.gp-btn:hover:not(:disabled) { background: var(--glass-3); }`,
  `.gp-btn:active:not(:disabled) { transform: scale(.98); }`,
  `.gp-btn:focus-visible { ${focus} }`,
  `.gp-btn:disabled { opacity: .4; cursor: default; }`,
  `.gp-btn[data-variant="primary"] { background: var(--accent); color: var(--accent-ink); border-color: transparent; box-shadow: 0 ${rem(12)} ${rem(34)} ${rem(-12)} var(--accent-glow); }`,
  `.gp-btn[data-variant="ghost"] { background: transparent; }`,
  `.gp-btn[data-size="l"] { min-height: ${rem(50)}; padding: 0 ${rem(28)}; font-size: var(--type-m-size); border-radius: var(--radius-card); }`,
  `.gp-kbd-x { font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; opacity: .7; }`,
  `.gp-chip-x { display: inline-flex; align-items: center; gap: ${rem(6)}; min-height: ${rem(26)}; padding: 0 ${rem(10)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: 500 var(--type-xs-size)/1 ${mono}; letter-spacing: .04em; white-space: nowrap; }`,
  `.gp-chip-x[data-tone="accent"] { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 40%, transparent); }`,
  `.gp-chip-x[data-tone="warn"] { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); }`,
  `.gp-chip-x[data-tone="pos"] { color: var(--pos); border-color: color-mix(in srgb, var(--pos) 40%, transparent); }`,
  `.gp-dot-x { width: ${rem(6)}; height: ${rem(6)}; border-radius: var(--radius-pill); background: currentColor; }`,
  `.gp-note-x { margin: 0; color: var(--ink-2); font-size: var(--type-s-size); line-height: 1.45; }`,
  `.gp-alert-x { margin: 0; color: var(--neg); font-size: var(--type-s-size); line-height: 1.4; }`,
  // ---- inputs
  `.gp-field { display: flex; flex-direction: column; gap: ${rem(6)}; min-width: 0; }`,
  `.gp-field > label, .gp-field > .gp-field-label { ${eyebrow} display: flex; align-items: center; gap: ${rem(8)}; min-height: ${rem(26)}; }`,
  `.gp-input { box-sizing: border-box; width: 100%; min-height: ${rem(46)}; padding: 0 ${rem(16)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: 400 var(--type-m-size)/1.2 ${ui}; transition: border-color ${ease}, background ${ease}; }`,
  `.gp-input::placeholder { color: var(--ink-3); }`,
  `.gp-input:hover { background: var(--glass-2); }`,
  `.gp-input:focus-visible { ${focus} background: var(--glass-2); }`,
  `.gp-input[aria-invalid="true"] { border-color: var(--neg); }`,
  `.gp-input[data-size="xl"] { min-height: clamp(${rem(56)}, 8vh, ${rem(76)}); font: var(--type-xl-weight) var(--type-xl-size)/1.1 ${ui}; letter-spacing: var(--type-xl-tracking); padding: 0 ${rem(20)}; }`,
];

const signIn = [
  `.gp-signin { display: flex; flex-direction: column; gap: ${rem(12)}; width: min(100%, ${rem(420)}); }`,
  `.gp-signin h2 { margin: 0; font: 500 var(--type-l-size)/1.2 ${ui}; }`,
  `.gp-signin-row { display: flex; gap: ${rem(8)}; }`,
  `.gp-signin-row .gp-input { flex: 1; }`,
  `.gp-signin[data-state="sent"] .gp-signin-sent { display: flex; align-items: center; gap: ${rem(10)}; }`,
  `.gp-signin-sent svg { width: ${rem(28)}; height: ${rem(28)}; fill: none; stroke: var(--accent); stroke-width: 1.5; flex: none; }`,
];

const wizard = [
  `.gp-onb { height: 100%; width: 100%; max-width: ${rem(1320)}; margin: 0 auto; display: grid; grid-template-columns: clamp(${rem(180)}, 16vw, ${rem(260)}) minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; gap: clamp(${rem(12)}, 2vh, ${rem(22)}) clamp(${rem(16)}, 2.2vw, ${rem(36)}); }`,
  // progress rail
  `.gp-onb-rail { grid-row: 1 / span 2; align-self: center; position: relative; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: clamp(${rem(4)}, 1.2vh, ${rem(14)}); }`,
  `.gp-onb-rail::before { content: ""; position: absolute; left: ${rem(15)}; top: ${rem(16)}; bottom: ${rem(16)}; width: ${rem(1)}; background: var(--glass-line); }`,
  `.gp-onb-rail::after { content: ""; position: absolute; left: ${rem(15)}; top: ${rem(16)}; bottom: ${rem(16)}; width: ${rem(1)}; background: var(--accent); transform-origin: top; transform: scaleY(var(--at, 0)); transition: transform var(--motion-roll) var(--motion-ease); }`,
  `.gp-onb-step { position: relative; z-index: 1; display: flex; align-items: center; gap: ${rem(12)}; width: 100%; min-height: ${rem(40)}; padding: 0 ${rem(10)} 0 0; border: 0; background: transparent; color: var(--ink-3); font: 500 var(--type-s-size)/1.1 ${ui}; text-align: left; cursor: pointer; border-radius: var(--radius-pill); transition: color ${ease}; }`,
  `.gp-onb-step:hover { color: var(--ink); }`,
  `.gp-onb-step:focus-visible { ${focus} }`,
  `.gp-onb-step:disabled { cursor: default; }`,
  `.gp-onb-step:disabled:hover { color: var(--ink-3); }`,
  `.gp-onb-dot { flex: none; display: grid; place-items: center; width: ${rem(31)}; height: ${rem(31)}; border-radius: var(--radius-pill); border: ${line}; background: var(--ground); font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; color: var(--ink-2); transition: background ${ease}, color ${ease}, transform var(--motion-value) var(--motion-spring); }`,
  `.gp-onb-step[data-state="done"] { color: var(--ink-2); }`,
  `.gp-onb-step[data-state="done"] .gp-onb-dot { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }`,
  `.gp-onb-step[aria-current="step"] { color: var(--ink); }`,
  `.gp-onb-step[aria-current="step"] .gp-onb-dot { background: var(--accent); color: var(--accent-ink); border-color: transparent; transform: scale(1.12); box-shadow: 0 0 0 ${rem(6)} var(--accent-glow); }`,
  `.gp-onb-step-text { display: flex; flex-direction: column; gap: ${rem(3)}; min-width: 0; }`,
  `.gp-onb-step-val { font: 400 var(--type-xs-size)/1.2 ${ui}; color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }`,
  // the stage: one question
  `.gp-onb-stage { min-height: 0; display: flex; align-items: center; justify-content: center; }`,
  `.gp-panel.gp-onb-card { box-sizing: border-box; width: min(100%, ${rem(840)}); max-height: 100%; min-height: 0; display: flex; flex-direction: column; }`,
  `.gp-onb-card > .gp-body { flex: 1 1 auto; display: flex; flex-direction: column; gap: clamp(${rem(12)}, 2.2vh, ${rem(24)}); min-height: 0; }`,
  `.gp-onb-form { flex: 1 1 auto; display: flex; flex-direction: column; gap: clamp(${rem(12)}, 2.2vh, ${rem(24)}); min-height: 0; animation: gp-onb-in var(--motion-roll) var(--motion-ease) both; }`,
  `.gp-onb-head { display: flex; flex-direction: column; gap: ${rem(8)}; }`,
  `.gp-onb-q { margin: 0; font: var(--type-xl-weight) var(--type-xl-size)/1.1 ${ui}; letter-spacing: var(--type-xl-tracking); }`,
  `.gp-onb-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: ${rem(4)}; margin: ${rem(-4)}; }`,
  `.gp-onb-foot { display: flex; align-items: center; justify-content: space-between; gap: ${rem(12)}; padding-top: ${rem(4)}; }`,
  `.gp-onb-foot-r { display: flex; align-items: center; gap: ${rem(12)}; }`,
  // client type tiles
  // client type tiles: about fifty short labels in one dense grid, no scrolling at 1280x720 (UAT-2)
  `.gp-panel.gp-onb-card[data-onboarding-step="client"] { width: min(100%, ${rem(1080)}); }`,
  `.gp-onb-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(${rem(138)}, 1fr)); gap: clamp(${rem(4)}, 0.8vh, ${rem(8)}); }`,
  `.gp-onb-tile { display: flex; align-items: center; min-width: 0; min-height: clamp(${rem(28)}, 4.4vh, ${rem(40)}); padding: ${rem(3)} ${rem(10)}; border-radius: var(--radius-small); border: ${line}; background: var(--glass); color: var(--ink); font: 500 var(--type-s-size)/1.15 ${ui}; text-align: left; cursor: pointer; transition: background ${ease}, transform var(--motion-value) var(--motion-spring), border-color ${ease}; }`,
  `.gp-onb-tile:hover { background: var(--glass-2); transform: translateY(${rem(-1)}); }`,
  `.gp-onb-tile:focus-visible { ${focus} }`,
  `.gp-onb-tile[aria-pressed="true"] { background: var(--glass-3); border-color: var(--accent); box-shadow: 0 0 0 ${rem(1)} var(--accent), 0 ${rem(10)} ${rem(24)} ${rem(-16)} var(--accent-glow); }`,
  // detect line
  `.gp-onb-detect { display: flex; align-items: center; gap: ${rem(10)}; min-height: ${rem(28)}; flex-wrap: wrap; }`,
  // size grid
  `.gp-onb-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: clamp(${rem(10)}, 1.8vh, ${rem(18)}) ${rem(18)}; }`,
  `.gp-onb-grid .gp-span2 { grid-column: 1 / -1; }`,
  `.gp-onb-pills { display: flex; flex-wrap: wrap; gap: ${rem(8)}; }`,
  `.gp-onb-pill { min-height: ${rem(36)}; padding: 0 ${rem(14)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: 500 var(--type-s-size)/1 ${ui}; cursor: pointer; transition: background ${ease}, color ${ease}, border-color ${ease}; }`,
  `.gp-onb-pill:hover { background: var(--glass-2); color: var(--ink); }`,
  `.gp-onb-pill:focus-visible { ${focus} }`,
  `.gp-onb-pill[aria-pressed="true"], .gp-onb-pill[aria-checked="true"] { background: var(--glass-3); color: var(--ink); border-color: var(--accent); }`,
  `.gp-onb-range { display: flex; align-items: center; gap: ${rem(12)}; min-height: ${rem(46)}; }`,
  `.gp-onb-range input[type="range"] { flex: 1; accent-color: var(--accent); }`,
  `.gp-onb-range output { min-width: ${rem(56)}; font: 500 var(--type-m-size)/1 var(--font-num), ${ui}; font-variant-numeric: tabular-nums; text-align: right; }`,
  // depth choice (UAT-03): two large options
  `.gp-onb-depth { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: clamp(${rem(10)}, 1.8vh, ${rem(18)}); }`,
  `.gp-onb-choice { display: flex; flex-direction: column; align-items: flex-start; gap: ${rem(8)}; min-height: clamp(${rem(120)}, 20vh, ${rem(190)}); padding: clamp(${rem(14)}, 2.4vh, ${rem(24)}); border-radius: var(--radius-card); border: ${line}; background: var(--glass); color: var(--ink); text-align: left; cursor: pointer; transition: background ${ease}, border-color ${ease}, transform var(--motion-value) var(--motion-spring); }`,
  `.gp-onb-choice:hover { background: var(--glass-2); transform: translateY(${rem(-2)}); }`,
  `.gp-onb-choice:focus-visible { ${focus} }`,
  `.gp-onb-choice[aria-pressed="true"] { background: var(--glass-3); border-color: var(--accent); box-shadow: 0 0 0 ${rem(1)} var(--accent); }`,
  `.gp-onb-choice[data-depth="now"] .gp-onb-choice-t { color: var(--accent); }`,
  `.gp-onb-choice-t { font: var(--type-l-weight) var(--type-l-size)/1.2 ${ui}; }`,
  `.gp-onb-choice-l { color: var(--ink-2); font-size: var(--type-s-size); line-height: 1.45; }`,
  `.gp-onb-text { min-height: ${rem(88)}; padding: ${rem(10)} ${rem(16)}; resize: vertical; font-size: var(--type-s-size); line-height: 1.45; }`,
  `.gp-onb-missing { display: flex; align-items: center; justify-content: space-between; gap: ${rem(12)}; padding: ${rem(8)} ${rem(8)} ${rem(8)} ${rem(14)}; margin-bottom: ${rem(8)}; border-radius: var(--radius-control); border: ${rem(1)} solid color-mix(in srgb, var(--warn) 45%, transparent); color: var(--warn); font-size: var(--type-s-size); line-height: 1.4; }`,
  // files (UAT-03)
  `.gp-onb-files { display: flex; flex-direction: column; gap: clamp(${rem(10)}, 1.6vh, ${rem(16)}); }`,
  `.gp-onb-files-pick { display: flex; align-items: center; gap: ${rem(14)}; flex-wrap: wrap; }`,
  `.gp-onb-file-input { position: absolute; width: ${rem(1)}; height: ${rem(1)}; opacity: 0; pointer-events: none; }`,
  `.gp-onb-file-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: ${rem(8)}; }`,
  `.gp-onb-file { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(${rem(200)}, auto) auto; align-items: center; gap: ${rem(12)}; padding: ${rem(6)} ${rem(6)} ${rem(6)} ${rem(14)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); }`,
  `.gp-onb-file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-s-size); }`,
  `.gp-onb-file-size { font: 500 var(--type-xs-size)/1 ${mono}; color: var(--ink-3); }`,
  `.gp-onb-file-kind { display: flex; align-items: center; gap: ${rem(8)}; ${eyebrow} }`,
  `.gp-onb-file-kind .gp-input { min-height: ${rem(36)}; font-size: var(--type-s-size); text-transform: none; letter-spacing: normal; }`,
  // e-mail chips
  `.gp-onb-mails { display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(8)}; min-height: ${rem(56)}; max-height: 36vh; overflow: auto; padding: ${rem(8)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); }`,
  `.gp-onb-mails:focus-within { ${focus} }`,
  `.gp-onb-mails ul { display: contents; margin: 0; padding: 0; list-style: none; }`,
  `.gp-onb-mails input { flex: 1; min-width: ${rem(200)}; min-height: ${rem(36)}; border: 0; background: transparent; color: var(--ink); font: 400 var(--type-m-size)/1 ${ui}; outline: none; }`,
  `.gp-onb-mail { display: inline-flex; align-items: center; gap: ${rem(4)}; min-height: ${rem(30)}; padding: 0 ${rem(4)} 0 ${rem(12)}; border-radius: var(--radius-pill); background: var(--glass-3); color: var(--ink); font: 400 var(--type-s-size)/1 ${ui}; animation: gp-onb-pop var(--motion-value) var(--motion-spring) both; }`,
  `.gp-onb-mail button { display: grid; place-items: center; width: ${rem(24)}; height: ${rem(24)}; border: 0; border-radius: var(--radius-pill); background: transparent; color: var(--ink-3); cursor: pointer; font: 500 var(--type-m-size)/1 ${ui}; }`,
  `.gp-onb-mail button:hover { color: var(--ink); background: var(--glass-2); }`,
  `.gp-onb-mail button:focus-visible { ${focus} }`,
  `.gp-onb-bad { display: flex; flex-wrap: wrap; gap: ${rem(6)}; }`,
  // review
  `.gp-onb-review { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: ${rem(8)}; }`,
  `.gp-onb-review li.gp-span2 { grid-column: 1 / -1; }`,
  // the brew estimate under the review (NXT-06)
  `.gp-onb-estimate { display: grid; gap: ${rem(6)}; padding: clamp(${rem(10)}, 1.6vh, ${rem(16)}) ${rem(16)}; border-radius: var(--radius-card); border: ${line}; background: var(--glass-2); }`,
  `.gp-onb-estimate-k { ${eyebrow} }`,
  `.gp-onb-estimate-v { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(6)} ${rem(18)}; font: var(--type-l-weight) var(--type-l-size)/1.2 ${ui}; color: var(--ink); font-variant-numeric: tabular-nums; }`,
  `.gp-onb-estimate-v > span:not(.gp-chip-x) + span:not(.gp-chip-x)::before { content: '·'; margin-right: ${rem(18)}; color: var(--ink-3); }`,
  `.gp-onb-row { box-sizing: border-box; width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: ${rem(4)}; padding: clamp(${rem(8)}, 1.4vh, ${rem(12)}) ${rem(14)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); text-align: left; cursor: pointer; transition: background ${ease}, border-color ${ease}; }`,
  `.gp-onb-row:hover { background: var(--glass-2); border-color: var(--accent); }`,
  `.gp-onb-row:focus-visible { ${focus} }`,
  `.gp-onb-row-k { ${eyebrow} }`,
  `.gp-onb-row-v { font: 400 var(--type-m-size)/1.3 ${ui}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }`,
  `.gp-onb-row-v[data-empty] { color: var(--ink-3); }`,
  // answers tape
  `.gp-panel.gp-onb-tape { grid-column: 2; }`,
  `.gp-onb-tape > .gp-body { display: flex; align-items: center; gap: ${rem(10)}; min-width: 0; overflow: hidden; }`,
  `.gp-onb-tape ol { margin: 0; padding: 0; list-style: none; display: flex; align-items: center; gap: ${rem(8)}; min-width: 0; overflow: hidden; }`,
  `.gp-onb-tape li { flex: none; animation: gp-onb-pop var(--motion-value) var(--motion-spring) both; }`,
  `.gp-onb-tape button { display: inline-flex; align-items: center; gap: ${rem(6)}; min-height: ${rem(30)}; padding: 0 ${rem(12)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass-2); color: var(--ink); font: 400 var(--type-s-size)/1 ${ui}; cursor: pointer; white-space: nowrap; }`,
  `.gp-onb-tape button:hover { border-color: var(--accent); }`,
  `.gp-onb-tape button:focus-visible { ${focus} }`,
  `.gp-onb-tape-k { flex: none; white-space: nowrap; font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; color: var(--ink-3); text-transform: uppercase; letter-spacing: var(--type-xs-tracking); }`,
  `@keyframes gp-onb-in { from { opacity: 0; transform: translateY(${rem(10)}); } to { opacity: 1; transform: none; } }`,
  `@keyframes gp-onb-pop { from { opacity: 0; transform: scale(.85); } to { opacity: 1; transform: none; } }`,
];

const brewing = [
  `.gp-brew { height: 100%; display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); align-items: center; gap: clamp(${rem(20)}, 4vw, ${rem(72)}); max-width: ${rem(1240)}; margin: 0 auto; }`,
  `.gp-brew-hero { display: flex; flex-direction: column; gap: clamp(${rem(12)}, 2.4vh, ${rem(24)}); min-width: 0; }`,
  `.gp-brew-orb { position: relative; width: clamp(${rem(140)}, 26vh, ${rem(260)}); aspect-ratio: 1; }`,
  `.gp-brew-orb svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }`,
  `.gp-brew-orb .gp-orb-track { fill: none; stroke: var(--track); stroke-width: 1.2; }`,
  `.gp-brew-orb .gp-orb-ring { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linecap: round; stroke-dasharray: 60 240; transform-origin: 50% 50%; animation: gp-orb-spin 2.8s linear infinite; }`,
  `.gp-brew-orb .gp-orb-ring2 { fill: none; stroke: var(--accent-2); stroke-width: 1.2; stroke-linecap: round; stroke-dasharray: 20 160; transform-origin: 50% 50%; animation: gp-orb-spin-back 4.6s linear infinite; opacity: .7; }`,
  `.gp-brew-orb .gp-orb-core { fill: var(--glass-3); stroke: var(--glass-line); }`,
  `.gp-brew-orb[data-state="ready"] .gp-orb-ring, .gp-brew-orb[data-state="ready"] .gp-orb-ring2 { animation: none; stroke-dasharray: none; stroke: var(--pos); }`,
  `.gp-brew-orb[data-state="failed"] .gp-orb-ring, .gp-brew-orb[data-state="failed"] .gp-orb-ring2 { animation: none; stroke: var(--warn); }`,
  `.gp-brew-orb .gp-compute { position: absolute; inset: 30%; border-radius: var(--radius-pill); overflow: hidden; }`,
  `.gp-brew-orb-label { position: absolute; inset: 0; display: grid; place-items: center; font: 500 var(--type-l-size)/1 var(--font-num), ${ui}; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }`,
  `.gp-brew h1 { margin: 0; font: var(--type-xl-weight) var(--type-xl-size)/1.08 ${ui}; letter-spacing: var(--type-xl-tracking); }`,
  `.gp-brew-meta { display: flex; align-items: center; gap: ${rem(10)}; flex-wrap: wrap; }`,
  // the brew timer (UAT-5): count-down to the estimate, count-up past it, clearly visible
  `.gp-brew-timer { display: flex; align-items: baseline; flex-wrap: wrap; gap: ${rem(6)} ${rem(14)}; }`,
  `.gp-brew-timer-main { font: 500 clamp(${rem(40)}, 7vh, ${rem(64)})/1 var(--font-num), ${ui}; font-variant-numeric: tabular-nums; letter-spacing: -.02em; color: var(--accent); }`,
  `.gp-brew-timer[data-timer="over"] .gp-brew-timer-main { color: var(--warn); }`,
  `.gp-brew-timer-k { font: 500 var(--type-m-size)/1.2 ${ui}; color: var(--ink-2); }`,
  `.gp-brew-timer-sub { flex-basis: 100%; font: 400 var(--type-s-size)/1.2 ${ui}; color: var(--ink-3); font-variant-numeric: tabular-nums; }`,
  `.gp-panel.gp-brew-steps { min-width: 0; }`,
  `.gp-brew-steps ol { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: clamp(${rem(2)}, .8vh, ${rem(8)}); }`,
  `.gp-brew-step { display: grid; grid-template-columns: ${rem(28)} minmax(0, 1fr) auto; align-items: center; gap: ${rem(12)}; min-height: clamp(${rem(34)}, 5.4vh, ${rem(48)}); color: var(--ink-3); font: 400 var(--type-m-size)/1.2 ${ui}; transition: color ${ease}; }`,
  `.gp-brew-step[data-state="done"] { color: var(--ink-2); }`,
  `.gp-brew-step[data-state="running"] { color: var(--ink); }`,
  `.gp-brew-step[data-state="failed"] { color: var(--warn); }`,
  `.gp-brew-icon { display: grid; place-items: center; width: ${rem(24)}; height: ${rem(24)}; border-radius: var(--radius-pill); border: ${line}; }`,
  `.gp-brew-icon svg { width: ${rem(14)}; height: ${rem(14)}; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-brew-step[data-state="done"] .gp-brew-icon { color: var(--pos); border-color: color-mix(in srgb, var(--pos) 45%, transparent); }`,
  `.gp-brew-step[data-state="running"] .gp-brew-icon { border-color: var(--accent); box-shadow: 0 0 0 ${rem(4)} var(--accent-glow); animation: gp-brew-pulse var(--motion-flash) var(--motion-ease) infinite alternate; }`,
  `.gp-brew-step[data-state="running"] .gp-brew-icon::after { content: ""; width: ${rem(8)}; height: ${rem(8)}; border-radius: var(--radius-pill); background: var(--accent); }`,
  `.gp-brew-state { font: var(--type-xs-weight) var(--type-xs-size)/1 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-brew-fail { display: flex; flex-direction: column; gap: ${rem(10)}; padding: ${rem(14)} ${rem(16)}; border-radius: var(--radius-control); border: ${rem(1)} solid color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 8%, transparent); }`,
  `.gp-brew-fail h2 { margin: 0; font: 500 var(--type-l-size)/1.2 ${ui}; color: var(--warn); }`,
  `@keyframes gp-orb-spin { to { transform: rotate(360deg); } }`,
  // the second ring turns the other way (its own keyframes: the bare CSS word for that direction is also a tier 2
  // export name, which tier-check flags in the bundle)
  `@keyframes gp-orb-spin-back { to { transform: rotate(-360deg); } }`,
  `@keyframes gp-brew-pulse { from { transform: scale(1); } to { transform: scale(1.12); } }`,
];

const invite = [
  `.gp-inv { height: 100%; display: grid; place-items: center; }`,
  `.gp-panel.gp-inv-card { width: min(100%, ${rem(520)}); }`,
  `.gp-inv-card > .gp-body { display: flex; flex-direction: column; gap: ${rem(16)}; align-items: flex-start; }`,
  `.gp-inv-card h1 { margin: 0; font: var(--type-xl-weight) var(--type-xl-size)/1.1 ${ui}; letter-spacing: var(--type-xl-tracking); }`,
];

const narrow = [
  `@media ${media.phone} {`,
  `  .gp-pub { height: auto; min-height: 100dvh; overflow: visible; }`,
  `  .gp-onb { grid-template-columns: minmax(0, 1fr); }`,
  `  .gp-onb-rail { grid-row: auto; flex-direction: row; overflow-x: auto; }`,
  `  .gp-onb-rail::before, .gp-onb-rail::after, .gp-onb-step-text { display: none; }`,
  `  .gp-panel.gp-onb-tape { grid-column: 1; }`,
  `  .gp-onb-grid, .gp-onb-review { grid-template-columns: minmax(0, 1fr); }`,
  `  .gp-brew { grid-template-columns: minmax(0, 1fr); }`,
  '}',
];

const reduced = [
  '@media (prefers-reduced-motion: reduce) {',
  `  .gp-onb-form, .gp-onb-mail, .gp-onb-tape li, .gp-brew-orb .gp-orb-ring, .gp-brew-orb .gp-orb-ring2, .gp-brew-step .gp-brew-icon { animation: none !important; }`,
  `  .gp-onb-rail::after, .gp-onb-tile, .gp-onb-dot { transition: none; }`,
  '}',
];

export const publicCss = [
  '/* web onboarding: generated from tokens in src/onboarding/styles.ts */',
  ...frame,
  ...signIn,
  ...wizard,
  ...brewing,
  ...invite,
  ...narrow,
  ...reduced,
].join('\n');
