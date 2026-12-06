/** Pie (donut) CSS, generated from the token map: series colours by slot, legend in the UI type. */
import { cssVar, defaultTheme, type TokenPath } from '../../tokens';

const v = (p: TokenPath) => cssVar[p];
type ColorKey = 'ink' | 'ink2' | 'ink3' | 'accent' | 'ground' | 'glassLine';
const c = (k: ColorKey) => cssVar[`themes.${defaultTheme}.color.${k}` as TokenPath];
const series = (i: number) => cssVar[`themes.${defaultTheme}.color.series.${i}` as TokenPath];
/** Colour slots of the palette (tokens `color.series`). */
export const PIE_SLOTS = Object.keys(cssVar).filter((k) => k.startsWith(`themes.${defaultTheme}.color.series.`)).length;
const num = `${v('type.families.num')}, ui-monospace, monospace`;
const motion = `${v('motion.value')} ${v('motion.ease')}`;

export const pieCss = [
  '/* @glidepath/ui charts/pie: generated from tokens in src/charts/pie/styles.ts */',
  `.gp-pie { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; min-height: 0; width: 100%; }`,
  `.gp-pie-svg { display: block; width: 100%; max-width: 15rem; height: auto; flex: 0 1 auto; min-height: 0; overflow: visible; }`,
  `.gp-pie-slice { stroke: ${c('ground')}; stroke-width: 1.5; transition: opacity ${motion}; cursor: default; }`,
  ...Array.from({ length: PIE_SLOTS }, (_, i) => `.gp-pie [data-slot="${i}"] { fill: ${series(i)}; background: ${series(i)}; }`),
  `.gp-pie[data-hover] .gp-pie-slice:not([data-hover]) { opacity: 0.45; }`,
  `.gp-pie-centre { fill: ${c('ink')}; font: 600 0.8rem ${num}; font-variant-numeric: ${v('type.numerals')}; }`,
  `.gp-pie-centre-sub { fill: ${c('ink3')}; font: 500 0.42rem ${v('type.families.mono')}, ui-monospace, monospace; letter-spacing: 0.06em; text-transform: uppercase; }`,
  `.gp-pie-legend { list-style: none; margin: 0; padding: 0; width: 100%; display: flex; flex-direction: column; gap: 0.25rem; }`,
  `.gp-pie-legend li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: baseline; column-gap: 0.5rem; padding: 0.2rem 0.25rem; border-radius: 0.375rem; font-size: ${v('type.scale.s.size')}; color: ${c('ink2')}; }`,
  `.gp-pie-legend li[data-hover] { background: color-mix(in oklab, ${c('ink')} 6%, transparent); }`,
  `.gp-pie-swatch { width: 0.625rem; height: 0.625rem; border-radius: 0.2rem; align-self: center; }`,
  `.gp-pie-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.gp-pie-value { font-family: ${num}; font-variant-numeric: ${v('type.numerals')}; color: ${c('ink')}; }`,
  `.gp-pie-share { font-family: ${num}; font-variant-numeric: ${v('type.numerals')}; color: ${c('ink3')}; min-width: 2.75rem; text-align: right; }`,
  `@media (prefers-reduced-motion: reduce) { .gp-pie-slice { transition: none; } }`,
].join('\n');
