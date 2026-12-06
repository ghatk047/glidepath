/**
 * StepFlow CSS, generated from the token map (rem / em / token calc()s: no raw pixels, no hex).
 */
import { useInsertionEffect } from 'react';
import { cssVar, defaultTheme, type TokenPath } from '../tokens';

const v = (p: TokenPath) => cssVar[p];
const c = (k: string) => cssVar[`themes.${defaultTheme}.color.${k}` as TokenPath];
const gap = v('space.gap');
const ease = `${v('motion.value')} ${v('motion.ease')}`;

export const flowCss = [
  '/* @glidepath/ui flow: generated from tokens in src/flow/styles.ts */',
  `.gp-flow { display: flex; flex-direction: column; gap: ${gap}; min-height: 0; }`,
  `.gp-flow-steps { display: flex; align-items: center; gap: calc(${gap} / 2); margin: 0; padding: 0; list-style: none; }`,
  `.gp-flow-step { display: flex; align-items: center; gap: calc(${gap} / 2); flex: 1 1 0; min-width: 0; }`,
  `.gp-flow-step:last-child { flex: 0 0 auto; }`,
  `.gp-flow-dot { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; flex: none; width: 1.75rem; height: 1.75rem; border-radius: 50%; border: 0.0625rem solid ${c('glassLine')}; background: ${c('glass')}; color: ${c('ink3')}; font: 600 ${v('type.scale.xs.size')}/1 ${v('type.families.ui')}; cursor: pointer; transition: background ${ease}, color ${ease}; padding: 0; }`,
  `.gp-flow-dot svg { width: 1rem; height: 1rem; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }`,
  `.gp-flow-dot:disabled { cursor: default; opacity: .5; }`,
  `.gp-flow-dot:focus-visible { outline: 0.125rem solid ${c('accent')}; outline-offset: 0.125rem; }`,
  `.gp-flow-step[data-state="current"] .gp-flow-dot { background: ${c('accent')}; color: white; border-color: transparent; }`,
  `.gp-flow-step[data-state="done"] .gp-flow-dot { color: ${c('accent')}; border-color: ${c('accent')}; }`,
  `.gp-flow-label { font: 500 ${v('type.scale.s.size')}/1.2 ${v('type.families.ui')}; color: ${c('ink3')}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`,
  `.gp-flow-step[data-state="current"] .gp-flow-label { color: ${c('ink')}; }`,
  `.gp-flow-bar { flex: 1 1 0; min-width: 0.75rem; height: 0.0625rem; background: ${c('hair')}; }`,
  `.gp-flow-body { min-height: 0; }`,
  `.gp-flow-foot { display: flex; align-items: center; justify-content: space-between; gap: ${gap}; }`,
  `@media (prefers-reduced-motion: reduce) { .gp-flow-dot { transition: none; } }`,
].join('\n');

export function useFlowStyles(): void {
  useInsertionEffect(() => {
    if (document.getElementById('gp-flow-styles')) return;
    const el = document.createElement('style');
    el.id = 'gp-flow-styles';
    el.textContent = flowCss;
    document.head.append(el);
  }, []);
}
