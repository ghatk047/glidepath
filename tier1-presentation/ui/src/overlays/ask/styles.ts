/**
 * Ask sheet CSS (ASK-01), generated from the token map like the trace drawer's: every colour, radius, type size, space and
 * motion value comes from tokens. The sheet reuses the drawer's frame (`.gp-drawer`, `.gp-drawer-panel`, same side, width and
 * glass level) and adds its own parts.
 */
import { cssVar, defaultTheme, tokenValue, type TokenPath } from '../../tokens';

const v = (p: TokenPath) => cssVar[p];
type ColorKey = 'ink' | 'ink2' | 'ink3' | 'hair' | 'accent' | 'glass' | 'glass2' | 'glassLine' | 'warn' | 'bad';
const c = (k: ColorKey) => cssVar[`themes.${defaultTheme}.color.${k}` as TokenPath];
const part = (p: TokenPath, num: number, den: number) => `calc(${v(p)} * ${num} / ${den})`;
const hairline = tokenValue['glass.border'].split(' ')[0]!;
const mono = `${v('type.families.mono')}, ui-monospace, monospace`;
const label = `font: ${v('type.scale.xs.weight')} ${v('type.scale.xs.size')}/1.25 ${mono}; letter-spacing: ${v('type.scale.xs.tracking')}; text-transform: uppercase; color: ${c('ink3')};`;

export const askCss = [
  '/* @glidepath/ui ask sheet: generated from tokens in src/overlays/ask/styles.ts */',
  `.gp-ask-q { width: 100%; box-sizing: border-box; min-height: 4.5rem; max-height: 9rem; resize: vertical; padding: ${part('space.gap', 5, 9)} ${part('space.gap', 7, 9)}; border-radius: ${v('radius.control')}; border: ${hairline} solid ${c('glassLine')}; background: ${c('glass')}; color: ${c('ink')}; font: inherit; font-size: ${v('type.scale.s.size')}; line-height: 1.4; }`,
  `.gp-ask-q:disabled { opacity: 0.6; cursor: not-allowed; }`,
  `.gp-ask-row { display: flex; align-items: center; justify-content: space-between; gap: ${part('space.gap', 5, 9)}; margin-top: ${part('space.gap', 5, 9)}; }`,
  `.gp-ask-chip { font-family: ${mono}; font-size: ${v('type.scale.xs.size')}; color: ${c('ink3')}; border: ${hairline} solid ${c('hair')}; border-radius: ${v('radius.control')}; padding: ${part('space.gap', 1, 3)} ${part('space.gap', 4, 9)}; white-space: nowrap; }`,
  `.gp-ask-btn { padding: ${part('space.gap', 4, 9)} ${part('space.gap', 7, 9)}; border-radius: ${v('radius.control')}; border: ${hairline} solid ${c('glassLine')}; background: ${c('glass')}; color: ${c('ink')}; font: inherit; font-size: ${v('type.scale.s.size')}; cursor: pointer; }`,
  `.gp-ask-btn:hover:not(:disabled) { background: ${c('glass2')}; }`,
  `.gp-ask-btn:disabled { opacity: 0.5; cursor: not-allowed; }`,
  `.gp-ask-btn[data-primary] { border-color: ${c('accent')}; }`,
  `.gp-ask-hint { margin: ${part('space.gap', 5, 9)} 0 0; font-size: ${v('type.scale.s.size')}; color: ${c('ink2')}; }`,
  `.gp-ask-err { margin: ${part('space.gap', 5, 9)} 0 0; padding: ${part('space.gap', 4, 9)} ${part('space.gap', 7, 9)}; border-radius: ${v('radius.card')}; border: ${hairline} solid ${c('hair')}; background: ${c('glass')}; font-size: ${v('type.scale.s.size')}; color: ${c('ink')}; }`,
  `.gp-ask-err b { display: block; margin-bottom: ${part('space.gap', 1, 9)}; }`,
  `.gp-ask-run { margin: ${part('space.gap', 5, 9)} 0 0; font-size: ${v('type.scale.s.size')}; color: ${c('ink2')}; }`,
  `.gp-ask-sec { margin-top: ${part('space.gap', 4, 3)}; }`,
  `.gp-ask-h { margin: 0 0 ${part('space.gap', 5, 9)}; ${label} }`,
  `.gp-ask-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: ${part('space.gap', 4, 9)}; }`,
  `.gp-ask-item { display: flex; justify-content: space-between; align-items: baseline; gap: ${part('space.gap', 5, 9)}; padding: ${part('space.gap', 2, 3)} ${part('space.gap', 7, 9)}; background: ${c('glass')}; border: ${hairline} solid ${c('hair')}; border-radius: ${v('radius.card')}; font-size: ${v('type.scale.s.size')}; min-width: 0; }`,
  `.gp-ask-item > span:first-child { min-width: 0; overflow-wrap: anywhere; }`,
  `.gp-ask-item > span:last-child { font-variant-numeric: ${v('type.numerals')}; text-align: right; color: ${c('ink')}; }`,
  `.gp-ask-item[data-rejected] { border-style: dashed; color: ${c('ink3')}; }`,
  `.gp-ask-answer { margin: 0; font-size: ${v('type.scale.s.size')}; line-height: 1.6; color: ${c('ink')}; }`,
  `.gp-ask-answer b { font-weight: 600; font-variant-numeric: ${v('type.numerals')}; white-space: nowrap; }`,
  `.gp-ask-answer [data-part="label"] { font-weight: 600; }`,
  `.gp-ask-read { margin: ${part('space.gap', 4, 9)} 0 0; font-size: ${v('type.scale.s.size')}; color: ${c('ink2')}; }`,
  `.gp-ask-trace { display: flex; flex-direction: column; gap: ${part('space.gap', 2, 9)}; margin: 0 0 ${part('space.gap', 4, 9)}; font-size: ${v('type.scale.s.size')}; }`,
  `.gp-ask-link { align-self: flex-start; padding: 0; border: 0; background: none; color: ${c('accent')}; font: inherit; cursor: pointer; text-align: left; }`,
  `.gp-ask-actions { display: flex; flex-wrap: wrap; gap: ${part('space.gap', 5, 9)}; margin-top: ${part('space.gap', 4, 3)}; }`,
  `.gp-ask-hist button { width: 100%; display: flex; justify-content: space-between; gap: ${part('space.gap', 5, 9)}; padding: ${part('space.gap', 3, 9)} ${part('space.gap', 7, 9)}; border-radius: ${v('radius.card')}; border: ${hairline} solid ${c('hair')}; background: transparent; color: ${c('ink2')}; font: inherit; font-size: ${v('type.scale.s.size')}; cursor: pointer; text-align: left; }`,
  `.gp-ask-hist button:hover { background: ${c('glass')}; color: ${c('ink')}; }`,
  `.gp-ask-hist button > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-ask-hist button > span:last-child { font-family: ${mono}; font-size: ${v('type.scale.xs.size')}; color: ${c('ink3')}; flex: none; }`,
  `.gp-ask-panel :focus-visible { outline: ${hairline} solid ${c('accent')}; outline-offset: ${hairline}; }`,
].join('\n');
