import { rem } from '@glidepath/ui/shell';

/** Why-not CSS: token CSS vars only; metrics with no token are rem. */
const line = `${rem(1)} solid var(--glass-line)`;
const focus = `outline: ${rem(2)} solid var(--accent); outline-offset: ${rem(2)};`;
const mono = 'var(--font-mono), ui-monospace, monospace';
const eyebrow = `font: var(--type-xs-weight) var(--type-xs-size)/1.2 ${mono}; letter-spacing: var(--type-xs-tracking); text-transform: uppercase; color: var(--ink-3);`;

export const whyNotCss = [
  '/* web modules/whynot: generated from tokens in src/modules/whynot/styles.tsx */',
  `.gp-wn { position: absolute; top: ${rem(2)}; right: 0; z-index: 2; }`,
  `.gp-wn-open { ${eyebrow} padding: ${rem(2)} ${rem(8)}; border-radius: var(--radius-pill); border: ${rem(1)} solid transparent; background: transparent; cursor: pointer; opacity: 0; transition: opacity var(--motion-value); }`,
  `li:hover > .gp-wn > .gp-wn-open, .gp-wn-open:focus-visible, .gp-wn-open[aria-expanded="true"] { opacity: 1; border-color: var(--glass-line); }`,
  `.gp-wn-open:focus-visible { ${focus} }`,
  `.gp-wn-card { position: absolute; top: calc(100% + ${rem(6)}); right: 0; width: min(${rem(360)}, 86vw); display: flex; flex-direction: column; gap: ${rem(10)}; padding: ${rem(14)}; border-radius: var(--radius-small); border: ${line}; background: var(--glass-2); backdrop-filter: blur(var(--glass-blur)); color: var(--ink); text-align: left; }`,
  `.gp-wn-sr { position: absolute; width: ${rem(1)}; height: ${rem(1)}; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }`,
  `.gp-wn-switch { display: flex; align-items: center; justify-content: space-between; gap: ${rem(8)}; font-size: var(--type-s-size); }`,
  `.gp-wn-actions { display: flex; gap: ${rem(8)}; justify-content: flex-end; }`,
  `.gp-wn-btn { min-height: ${rem(30)}; padding: 0 ${rem(14)}; border-radius: var(--radius-pill); border: ${line}; background: var(--glass); color: var(--ink); font: inherit; font-size: var(--type-s-size); cursor: pointer; }`,
  `.gp-wn-btn[data-primary] { background: var(--accent); border-color: transparent; color: var(--accent-ink); }`,
  `.gp-wn-btn:disabled { opacity: .5; cursor: default; }`,
  `.gp-wn-btn:focus-visible { ${focus} }`,
  `.gp-wn-problem { margin: 0; color: var(--neg); font-size: var(--type-s-size); }`,
  `.gp-wn-result { display: flex; flex-direction: column; gap: ${rem(8)}; }`,
  `.gp-wn-line { margin: 0; font-size: var(--type-s-size); color: var(--ink); }`,
  `.gp-wn-result[data-possible="false"] .gp-wn-line { color: var(--warn); }`,
  `.gp-wn-table { width: 100%; border-collapse: collapse; font-size: var(--type-xs-size); font-variant-numeric: tabular-nums; }`,
  `.gp-wn-table th, .gp-wn-table td { padding: ${rem(3)} ${rem(4)}; text-align: right; color: var(--ink-2); white-space: nowrap; }`,
  `.gp-wn-table thead th { ${eyebrow} }`,
  `.gp-wn-table tbody th { text-align: left; font-weight: inherit; }`,
  `.gp-wn-table tbody tr + tr > * { border-top: ${rem(1)} solid var(--hair); }`,
].join('\n');

export function WhyNotStyles() {
  return (
    <style href="glidepath-whynot" precedence="glidepath">
      {whyNotCss}
    </style>
  );
}
