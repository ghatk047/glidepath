/**
 * Sitemap CSS, generated from the token map. Tier colours: gold is the accent, silver ink2, bronze ink3; a site at risk
 * has a warn ring; core links are hairlines and a backup link is dashed. Stroke widths and dashes are SVG user units.
 */
import { cssVar, defaultTheme, type TokenPath } from '../../tokens';

type ColorKey = 'ink' | 'ink2' | 'ink3' | 'accent' | 'warn' | 'chartGrid' | 'glassLine';
const c = (k: ColorKey) => cssVar[`themes.${defaultTheme}.color.${k}` as TokenPath];
const v = (p: TokenPath) => cssVar[p];
const mono = `${v('type.families.mono')}, ui-monospace, monospace`;

export const sitemapCss = [
  '/* @glidepath/ui charts/sitemap: generated from tokens in src/charts/sitemap/styles.ts */',
  `.gp-sitemap { display: block; width: 100%; height: auto; max-height: 100%; }`,
  `.gp-sitemap-spoke { stroke: ${c('ink3')}; stroke-width: 0.8; fill: none; opacity: 0.55; }`,
  `.gp-sitemap-backup { stroke: ${c('ink3')}; stroke-width: 0.8; stroke-dasharray: 3 3; fill: none; opacity: 0.7; }`,
  `.gp-sitemap-core { stroke: ${c('ink2')}; stroke-width: 0.6; fill: none; opacity: 0.8; }`,
  `.gp-sitemap-dot[data-tier="gold"] { fill: ${c('accent')}; } .gp-sitemap-dot[data-tier="silver"] { fill: ${c('ink2')}; } .gp-sitemap-dot[data-tier="bronze"] { fill: ${c('ink3')}; }`,
  `.gp-sitemap-dot { stroke: ${c('glassLine')}; stroke-width: 0.6; }`,
  `.gp-sitemap-ring { fill: none; stroke: ${c('warn')}; stroke-width: 1.4; }`,
  `.gp-sitemap-legend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.75rem; font: 500 ${v('type.scale.xs.size')} ${mono}; color: ${c('ink3')}; }`,
  `.gp-sitemap-legend li { display: inline-flex; align-items: center; gap: 0.35rem; } .gp-sitemap-legend svg { width: 1.25rem; height: 0.75rem; overflow: visible; }`,
].join('\n');
