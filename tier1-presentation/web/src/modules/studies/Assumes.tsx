import { fmt } from '@glidepath/ui/format';
import { COPY } from './copy';

/** What the plan assumes today for the levers this study would set (tier 2's `handoff.assumed`); nothing for cash. */
export function Assumes({ assumed }: { assumed: number | null }) {
  if (assumed === null) return null;
  return (
    <span className="gp-st-assumes" data-part="assumes">
      {COPY.assumes(fmt.money(assumed))}
    </span>
  );
}
