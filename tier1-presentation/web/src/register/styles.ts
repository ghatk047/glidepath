import { rem } from '@glidepath/ui/shell';

/**
 * CSS of the register page (NXT-05). Token CSS vars only; metrics with no token are rem. One centred glass card that
 * fits 1280×720 and 1920×1080 with no page scroll.
 */
const ui = 'var(--font-ui), system-ui, sans-serif';
const mono = 'var(--font-mono), ui-monospace, monospace';
const line = `${rem(1)} solid var(--glass-line)`;

export const registerCss = [
  '/* web register page: generated from tokens in src/register/styles.ts */',
  `.gp-reg { height: 100%; min-height: 0; display: grid; place-items: center; }`,
  `.gp-panel.gp-reg-card { width: min(100%, ${rem(520)}); animation: gp-reg-rise var(--motion-roll) var(--motion-ease) both; }`,
  `.gp-reg-card form { display: flex; flex-direction: column; gap: clamp(${rem(14)}, 2.4vh, ${rem(22)}); }`,
  `.gp-reg-card h1 { margin: 0; font: var(--type-xl-weight) var(--type-xl-size)/1.1 ${ui}; letter-spacing: var(--type-xl-tracking); }`,
  `.gp-reg-head { display: flex; flex-direction: column; gap: ${rem(8)}; }`,
  `.gp-reg-email { display: flex; align-items: center; gap: ${rem(10)}; padding: ${rem(10)} ${rem(14)}; border-radius: var(--radius-control); border: ${line}; background: var(--glass); color: var(--ink-2); font-size: var(--type-s-size); }`,
  `.gp-reg-email output { color: var(--ink); font: 500 var(--type-s-size)/1.3 ${mono}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-reg-actions { display: flex; justify-content: flex-end; }`,
  `@keyframes gp-reg-rise { from { opacity: 0; transform: translateY(${rem(14)}); } to { opacity: 1; transform: none; } }`,
  '@media (prefers-reduced-motion: reduce) {',
  `  .gp-panel.gp-reg-card { animation: none !important; }`,
  '}',
].join('\n');
