import { fmt } from '@glidepath/ui/format';
import { SLB } from './copy';

/** Room above the largest value so every marker sits inside the track. */
const PAD = 1.15;
const FULL = 100;

export interface LeverageProps {
  /** Net debt over EBITDAR before and after the plan (the model's own basis), and the cap the person set, if any. */
  before: number;
  after: number;
  cap: number | null;
}

/**
 * Leverage, before and after, on a `×` axis: a hollow marker for today, a solid one for the plan, and the cap as a tick only
 * when the person set one. Only places tier 2's numbers; the colour says whether the plan is over the cap.
 */
export function Leverage({ before, after, cap }: LeverageProps) {
  const span = Math.max(before, after, cap ?? 0, Number.EPSILON) * PAD;
  const at = (v: number): number => (v / span) * FULL;
  const tone = cap !== null && after > cap ? 'warn' : 'pos';
  const today = fmt.mult(before);
  const then = fmt.mult(after);
  return (
    <figure className="gp-sb-gauge" data-part="gauge" data-tone={tone} aria-label={`${SLB.gauge}: ${SLB.leverageNow(today)}, ${SLB.leverageAfter(then)}`}>
      <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
        <line className="track" x1="0" x2="100" y1="6" y2="6" />
        <line className="move" x1={at(before)} x2={at(after)} y1="6" y2="6" />
        {cap !== null && <line className="limit" data-mark="cap" x1={at(cap)} x2={at(cap)} y1="1" y2="11" />}
        <circle className="before" data-mark="before" cx={at(before)} cy="6" r="2.6" />
        <circle className="after" data-mark="after" cx={at(after)} cy="6" r="2.6" />
      </svg>
      <figcaption>
        <span data-part="before">{SLB.leverageNow(today)}</span>
        <span data-part="after">
          <strong>{SLB.leverageAfter(then)}</strong>
        </span>
      </figcaption>
      {cap !== null && (
        <span className="gp-sb-limit" data-part="cap" style={{ left: `${at(cap)}%` }}>
          {SLB.capMark} {fmt.mult(cap, { digits: 1 })}
        </span>
      )}
    </figure>
  );
}
