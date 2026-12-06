import type { KeyboardEvent } from 'react';
import { fmt } from '../../format';
import {
  CASCADE_PLOT,
  CASCADE_VIEWBOX,
  cascadeGeometry,
  type CascadeStep,
} from './layout';
import { cascadeCss } from './styles';

export interface CascadeProps {
  /** Bars left to right; each runs from `y(from)` to `y(to)`, nothing is summed here. */
  steps: readonly CascadeStep[];
  /** A dashed line across the plot (the bar to clear), with its label. */
  reference?: { value: number; label: string };
  /** Accessible name of the chart. */
  label: string;
  /** Makes bars with a `cell` keyboard buttons; called with the step. */
  onStep?: (step: CascadeStep) => void;
  className?: string;
}

function CascadeStyles() {
  return (
    <style href="glidepath-cascade" precedence="glidepath">
      {cascadeCss}
    </style>
  );
}

/** A level bar shows its value, a reduction its signed change. */
const stepText = (s: CascadeStep) => (s.tone === 'total' || s.tone === 'hard' ? fmt.money(s.value) : fmt.signed(s.value));

/**
 * Cascade (waterfall of a gross figure down to a net one): total → reductions → result, with an optional stacked
 * result (`parts`) and a reference line. Presentational: tier 2 sends the extents.
 */
export function Cascade({ steps, reference, label, onStep, className }: CascadeProps) {
  const g = cascadeGeometry(steps, reference?.value ?? null);
  const floorY = CASCADE_PLOT.bottom;
  const onKey = (step: CascadeStep) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onStep?.(step);
    }
  };
  return (
    <>
      <CascadeStyles />
      <svg
        className={className ? `gp-cascade ${className}` : 'gp-cascade'}
        viewBox={`0 0 ${CASCADE_VIEWBOX.width} ${CASCADE_VIEWBOX.height}`}
        role="group"
        aria-label={label}
      >
        <line className="gp-cascade-zero" aria-hidden="true" x1={CASCADE_PLOT.left} x2={CASCADE_PLOT.right} y1={floorY} y2={floorY} />
        {g.bars.slice(0, -1).map((b, i) => {
          const next = g.bars[i + 1]!;
          const yTo = g.y(b.step.to);
          return <line key={`c-${b.step.key}`} className="gp-cascade-connector" aria-hidden="true" x1={b.x + b.width} x2={next.x} y1={yTo} y2={yTo} />;
        })}
        {g.bars.map((b) => {
          const interactive = onStep !== undefined && b.step.cell != null;
          const name = `${b.step.label} ${stepText(b.step)}`;
          return (
            <g key={b.step.key} className="gp-cascade-step" data-step={b.step.key} data-cell={b.step.cell ?? undefined}>
              <title>{name}</title>
              <rect
                className="gp-cascade-bar"
                data-step={b.step.key}
                data-tone={b.step.tone}
                role={interactive ? 'button' : 'img'}
                aria-label={name}
                tabIndex={interactive ? 0 : undefined}
                onClick={interactive ? () => onStep(b.step) : undefined}
                onKeyDown={interactive ? onKey(b.step) : undefined}
                x={b.x}
                y={b.y}
                width={b.width}
                height={b.height}
                rx={5}
              />
              {b.parts.map((p) => (
                <rect key={p.key} className="gp-cascade-part" data-part={p.key} aria-hidden="true" x={b.x} y={p.y} width={b.width} height={p.height} rx={5} />
              ))}
              <text className="gp-cascade-value" data-part="value" aria-hidden="true" x={b.cx} y={b.y - 8} textAnchor="middle">
                {stepText(b.step)}
              </text>
              <text data-part="category" aria-hidden="true" x={b.cx} y={floorY + 22} textAnchor="middle">
                {b.step.label}
              </text>
            </g>
          );
        })}
        {reference && g.yRef !== null && (
          <g role="img" aria-label={`${reference.label} ${fmt.money(reference.value)}`} data-part="reference">
            <title>{`${reference.label} ${fmt.money(reference.value)}`}</title>
            <line className="gp-cascade-ref" x1={CASCADE_PLOT.left} x2={CASCADE_PLOT.right} y1={g.yRef} y2={g.yRef} />
            <text className="gp-cascade-ref-label" aria-hidden="true" x={CASCADE_PLOT.right} y={g.yRef - 6} textAnchor="end">
              {`${reference.label} ${fmt.money(reference.value)}`}
            </text>
          </g>
        )}
      </svg>
    </>
  );
}
