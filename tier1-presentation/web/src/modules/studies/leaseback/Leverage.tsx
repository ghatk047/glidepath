import { fmt } from '@glidepath/ui/format';
import { SLB } from './copy';

/** Room either side of the larger value so both markers sit inside the track. */
const PAD = 1.25;
const HALF = 50;

export interface HeadroomProps {
  /** Covenant headroom before and after the plan, $M. Zero is the covenant limit; right of it is room. */
  before: number;
  after: number;
}

/**
 * Covenant headroom, before and after: a track with the limit (zero) in the middle, a hollow marker for today and a solid
 * one for the plan. Only places tier 2's two numbers; the colour says which side of the limit the plan sits.
 */
export function Headroom({ before, after }: HeadroomProps) {
  const span = Math.max(Math.abs(before), Math.abs(after), Number.EPSILON) * PAD;
  const at = (v: number): number => HALF + (v / span) * HALF;
  const tone = after < 0 ? 'warn' : 'pos';
  return (
    <figure className="gp-sb-gauge" data-part="gauge" data-tone={tone} aria-label={`${SLB.gauge}: ${SLB.before} ${fmt.money(before, { digits: 0 })}, ${SLB.after} ${fmt.money(after, { digits: 0 })}`}>
      <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
        <line className="track" x1="0" x2="100" y1="6" y2="6" />
        <line className="move" x1={at(before)} x2={at(after)} y1="6" y2="6" />
        <line className="limit" x1="50" x2="50" y1="1" y2="11" />
        <circle className="before" data-mark="before" cx={at(before)} cy="6" r="2.6" />
        <circle className="after" data-mark="after" cx={at(after)} cy="6" r="2.6" />
      </svg>
      <figcaption>
        <span data-part="before">{SLB.before} {fmt.money(before, { digits: 0 })}</span>
        <span data-part="after">{SLB.after} <strong>{fmt.money(after, { digits: 0 })}</strong></span>
      </figcaption>
      <span className="gp-sb-limit">{SLB.limit}</span>
    </figure>
  );
}
