import { useId, type CSSProperties } from 'react';
import { ComputeFlow } from '@glidepath/ui/compute';
import { GlassPanel } from '@glidepath/ui/glass';
import { LANDING } from './copy';

/** The glide path (viewBox units): a cost line easing down onto the target line. Decorative geometry. */
const GLIDE = 'M24 58 C 110 58, 150 92, 200 132 S 312 196, 376 198';
const AREA = `${GLIDE} L 376 236 L 24 236 Z`;
const GRID_Y = [58, 104, 150, 198];
/** Bars of the small bridge card, as heights in its own viewBox (decorative, not data). */
const BRIDGE = [44, 34, 26, 20, 14];

/**
 * The landing's animated glass visual (ONB-05): a raised glass chart where a line glides down to a
 * dashed target, lever chips drifting over it and a small bridge card layered on the corner. Built
 * from ui glass, the compute flow and CSS; decorative (one accessible name), still under reduced motion.
 */
export function GlideVisual() {
  const gid = `gv${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <figure className="gp-gv" role="img" aria-label={LANDING.visual}>
      <GlassPanel level={2} as="div" padding="none" className="gp-gv-main">
        <svg className="gp-gv-chart" viewBox="0 0 400 250" aria-hidden="true">
          <defs>
            <linearGradient id={`${gid}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: 'var(--accent)', stopOpacity: 0.28 }} />
              <stop offset="1" style={{ stopColor: 'var(--accent)', stopOpacity: 0 }} />
            </linearGradient>
            <linearGradient id={`${gid}-line`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" style={{ stopColor: 'var(--ink-3)' }} />
              <stop offset="1" style={{ stopColor: 'var(--accent)' }} />
            </linearGradient>
          </defs>
          {GRID_Y.map((y) => (
            <line key={y} className="gp-gv-grid" x1="24" x2="376" y1={y} y2={y} />
          ))}
          <path className="gp-gv-area" d={AREA} fill={`url(#${gid}-fill)`} />
          <line className="gp-gv-target" x1="24" x2="376" y1="198" y2="198" />
          <path className="gp-gv-line" d={GLIDE} pathLength="100" stroke={`url(#${gid}-line)`} />
          <circle
            className="gp-gv-dot"
            r="5"
            style={{ offsetPath: `path("${GLIDE}")` } as CSSProperties}
          />
          <circle className="gp-gv-goal" cx="376" cy="198" r="4" />
        </svg>
        <span className="gp-gv-target-label" aria-hidden="true">
          {LANDING.visualTarget}
        </span>
        <span className="gp-gv-flow" aria-hidden="true">
          <ComputeFlow active variant="inline" />
        </span>
      </GlassPanel>
      <ul className="gp-gv-levers" aria-hidden="true">
        {LANDING.visualLevers.map((l, i) => (
          <li key={l} className="gp-gv-lever" style={{ '--i': i } as CSSProperties}>
            <span className="gp-gv-knob" />
            {l}
          </li>
        ))}
      </ul>
      <GlassPanel level={1} as="div" padding="none" className="gp-gv-card" aria-hidden="true">
        <svg viewBox="0 0 100 50" preserveAspectRatio="none">
          {BRIDGE.map((h, i) => (
            <rect
              key={i}
              className="gp-gv-bar"
              x={6 + i * 19}
              y={50 - h}
              width="12"
              height={h}
              rx="2"
              style={{ '--i': i } as CSSProperties}
            />
          ))}
        </svg>
      </GlassPanel>
    </figure>
  );
}
