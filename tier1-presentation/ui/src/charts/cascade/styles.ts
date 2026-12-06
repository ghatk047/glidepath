/** Cascade CSS, generated from the token map (same marks and text sizes as charts/bridge). */
import { cssVar, defaultTheme, type TokenPath } from '../../tokens';

const v = (p: TokenPath) => cssVar[p];
type ColorKey = 'ink' | 'ink2' | 'ink3' | 'accent' | 'neg' | 'warn' | 'total' | 'chartGrid' | 'glassLine';
const c = (k: ColorKey) => cssVar[`themes.${defaultTheme}.color.${k}` as TokenPath];
const part = (p: TokenPath, num: number, den: number) => `calc(${v(p)} * ${num} / ${den})`;
const mono = `${v('type.families.mono')}, ui-monospace, monospace`;
const numFont = `${v('type.families.num')}, ui-sans-serif, system-ui, sans-serif`;
const motion = `${v('motion.value')} ${v('motion.ease')}`;

export const cascadeCss = [
  '/* @glidepath/ui charts/cascade: generated from tokens in src/charts/cascade/styles.ts */',
  `.gp-cascade { display: block; width: 100%; height: auto; overflow: visible; font-variant-numeric: ${v('type.numerals')}; }`,
  `.gp-cascade text { fill: ${c('ink3')}; font: 500 ${part('type.scale.xs.size', 21, 22)} ${mono}; }`,
  `.gp-cascade text.gp-cascade-value { fill: ${c('ink')}; font: 500 ${part('type.scale.s.size', 12, 13)} ${numFont}; }`,
  `.gp-cascade text.gp-cascade-ref-label { fill: ${c('ink2')}; }`,
  `.gp-cascade-zero { stroke: ${c('chartGrid')}; stroke-width: 1; }`,
  `.gp-cascade-bar { transition: y ${motion}, height ${motion}; }`,
  `.gp-cascade-bar[data-tone="total"] { fill: ${c('total')}; stroke: ${c('glassLine')}; }`,
  `.gp-cascade-bar[data-tone="soft"] { fill: ${c('warn')}; opacity: 0.92; }`,
  `.gp-cascade-bar[data-tone="avoid"] { fill: ${c('neg')}; opacity: 0.92; }`,
  `.gp-cascade-bar[data-tone="once"] { fill: ${c('ink3')}; opacity: 0.7; }`,
  `.gp-cascade-bar[data-tone="hard"] { fill: ${c('accent')}; opacity: 0.92; }`,
  `.gp-cascade-part[data-part="capex"] { fill: ${c('ink')}; opacity: 0.32; }`,
  `.gp-cascade-connector { stroke: ${c('ink3')}; stroke-dasharray: 2 3; opacity: 0.6; }`,
  `.gp-cascade-ref { stroke: ${c('ink')}; stroke-width: 1.2; stroke-dasharray: 4 4; opacity: 0.75; }`,
  `.gp-cascade-step:has(> [role="button"]) { cursor: pointer; }`,
  `.gp-cascade-bar[role="button"] { outline: none; }`,
  `.gp-cascade-bar[role="button"]:focus-visible { stroke: ${c('accent')}; stroke-width: 2; }`,
  `@media (prefers-reduced-motion: reduce) {\n  .gp-cascade-bar { transition: none; }\n}`,
].join('\n');
