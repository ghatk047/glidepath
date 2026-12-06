import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../bind';
import { COPY } from './copy';
import { useInteractions } from './useInteractions';

/**
 * Cockpit (LIX-01): the net after lever overlap, under the headline net. Tier 2 sends it (`GET interactions`); nothing
 * is computed here. Left out until tier 2 answers, and when nothing overlaps.
 */
export function AdjustedNet() {
  const { tenant, scenarioId } = useBindContext();
  const { view, busy } = useInteractions(tenant, scenarioId);
  if (view === null || view.adjustment <= 0) return null;
  return (
    <p className="gp-ix-adjusted" data-testid="cockpit-adjusted" data-stale={busy || undefined}>
      <span>{COPY.adjusted}</span>
      <strong data-testid="cockpit-adjusted-net">{fmt.money(view.adjustedNet)}</strong>
      <span>{fmt.signed(-view.adjustment)}</span>
    </p>
  );
}
