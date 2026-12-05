import { DESKTOP_QUERY, SHORT_DESKTOP_QUERY } from '@glidepath/ui/glass';
import { rem } from '@glidepath/ui/shell';

/**
 * Data module CSS (TEN-05), token CSS vars only; metrics with no token are rem. Identity and isolation on the
 * top row, team and bundle below; each panel body scrolls inside, so the page never scrolls at 1280x720 or
 * 1920x1080.
 */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const ui = 'var(--font-ui), system-ui, sans-serif';
const M = '.gp-module[data-module="data"]';

export const dataCss = [
  '/* web modules/data: generated from tokens in src/modules/data/styles.ts */',
  `.gp-dt-eyebrow { margin: 0; font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-dt-note { margin: 0; color: var(--ink-3); font-size: var(--type-s-size); }`,
  `.gp-dt-error { margin: 0; color: var(--neg); font-size: var(--type-s-size); }`,
  // identity
  `.gp-dt-id { display: flex; align-items: center; gap: ${rem(16)}; min-width: 0; }`,
  `.gp-dt-mono { flex: none; display: grid; place-items: center; width: ${rem(56)}; height: ${rem(56)}; border-radius: var(--radius-card); border: ${line}; background: var(--glass-3); color: var(--accent); font: 600 var(--type-l-size)/1 ${mono}; letter-spacing: .04em; }`,
  `.gp-dt-facts { margin: 0; flex: 1 1 auto; min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: ${rem(8)} ${rem(16)}; }`,
  `.gp-dt-facts > div { min-width: 0; display: flex; flex-direction: column; gap: ${rem(2)}; }`,
  `.gp-dt-facts dt { font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3); }`,
  `.gp-dt-facts dd { margin: 0; color: var(--ink); font-size: var(--type-m-size); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-dt-chip { display: inline-flex; align-items: center; gap: ${rem(6)}; min-height: ${rem(22)}; padding: 0 ${rem(8)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink-2); font: 500 var(--type-xs-size)/1 ${mono}; white-space: nowrap; }`,
  `.gp-dt-chip[data-tone="pos"] { color: var(--pos); }`,
  `.gp-dt-chip[data-tone="warn"] { color: var(--warn); }`,
  `.gp-dt-chip[data-tone="accent"] { color: var(--accent); }`,
  `.gp-dt-lines { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: ${rem(4)}; color: var(--ink-2); font-size: var(--type-m-size); }`,
  // team
  `.gp-dt-team { display: flex; flex-direction: column; gap: ${rem(10)}; min-width: 0; min-height: 0; }`,
  `.gp-dt-invites { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }`,
  `.gp-dt-invites li { display: flex; align-items: center; gap: ${rem(8)}; min-width: 0; padding: ${rem(4)} 0; border-bottom: ${line}; font-size: var(--type-s-size); }`,
  `.gp-dt-invites .gp-dt-email { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }`,
  `.gp-dt-invites .gp-dt-role { color: var(--ink-3); font-family: ${mono}; font-size: var(--type-xs-size); }`,
  `.gp-dt-add { display: flex; flex-direction: column; gap: ${rem(8)}; }`,
  `.gp-dt-add-row { display: flex; align-items: center; gap: ${rem(8)}; flex-wrap: wrap; }`,
  `.gp-dt-select { height: ${rem(32)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-size: var(--type-s-size); padding: 0 ${rem(8)}; }`,
  `.gp-dt-select:focus-visible { ${focus} }`,
  `.gp-dt-sr { position: absolute; width: ${rem(1)}; height: ${rem(1)}; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }`,
  // the shared e-mail chips (onboarding/EmailChips), styled here because the public CSS is not loaded in the app
  `.gp-dt-team .gp-onb-mails { display: flex; flex-wrap: wrap; align-items: center; gap: ${rem(6)}; min-height: ${rem(40)}; max-height: ${rem(120)}; overflow: auto; padding: ${rem(4)} ${rem(8)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); }`,
  `.gp-dt-team .gp-onb-mails:focus-within { ${focus} }`,
  `.gp-dt-team .gp-onb-mails ul { display: contents; margin: 0; padding: 0; list-style: none; }`,
  `.gp-dt-team .gp-onb-mails input { flex: 1; min-width: ${rem(160)}; min-height: ${rem(28)}; border: 0; background: transparent; color: var(--ink); font: 400 var(--type-s-size)/1 ${ui}; outline: none; }`,
  `.gp-dt-team .gp-onb-mail { display: inline-flex; align-items: center; gap: ${rem(4)}; min-height: ${rem(24)}; padding: 0 ${rem(2)} 0 ${rem(10)}; border-radius: var(--radius-pill); background: var(--glass-3); color: var(--ink); font: 400 var(--type-s-size)/1 ${ui}; }`,
  `.gp-dt-team .gp-onb-mail button { display: grid; place-items: center; width: ${rem(20)}; height: ${rem(20)}; border: 0; border-radius: var(--radius-pill); background: transparent; color: var(--ink-3); cursor: pointer; font: 500 var(--type-s-size)/1 ${ui}; }`,
  `.gp-dt-team .gp-onb-mail button:hover { color: var(--ink); background: var(--glass-2); }`,
  `.gp-dt-team .gp-onb-mail button:focus-visible { ${focus} }`,
  // bundle
  `.gp-dt-bundle { display: flex; flex-direction: column; gap: ${rem(12)}; min-width: 0; min-height: 0; }`,
  `.gp-dt-bar { display: flex; align-items: center; gap: ${rem(8)}; flex-wrap: wrap; }`,
  `.gp-dt-btn { display: inline-flex; align-items: center; justify-content: center; min-height: ${rem(32)}; padding: 0 ${rem(14)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass-2); color: var(--ink); font: 500 var(--type-s-size)/1 ${ui}; cursor: pointer; white-space: nowrap; }`,
  `.gp-dt-btn:hover:not(:disabled) { background: var(--glass-3); }`,
  `.gp-dt-btn:focus-visible { ${focus} }`,
  `.gp-dt-btn:disabled { opacity: .4; cursor: default; }`,
  `.gp-dt-btn[data-variant="primary"] { background: var(--accent); color: var(--accent-ink); border-color: transparent; }`,
  `.gp-dt-rule { border: 0; border-top: ${line}; margin: 0; }`,
  // desktop: no page scroll; the top row sizes to its content, the bottom row takes the rest and scrolls inside
  `@media ${DESKTOP_QUERY} {`,
  `  ${M} > .gp-grid { grid-template-rows: auto minmax(0, 1fr); }`,
  `  ${M} .gp-panel { min-height: 0; display: flex; flex-direction: column; }`,
  `  ${M} .gp-panel > .gp-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }`,
  `}`,
  `@media ${SHORT_DESKTOP_QUERY} {`,
  `  .gp-dt-mono { width: ${rem(44)}; height: ${rem(44)}; }`,
  `  .gp-dt-bundle { gap: ${rem(8)}; }`,
  `}`,
].join('\n');
