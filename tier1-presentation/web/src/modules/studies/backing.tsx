import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../bind';
import { useStudies } from '../../data';
import { Icon } from '../../global/shell/modules';
import { COPY } from './copy';

/** What the studies back, as tier 2 last said it (`GET studies`); `undefined` until it answers. */
export function useStudyBacking() {
  const { tenant, scenarioId } = useBindContext();
  return useStudies(tenant, scenarioId).data?.backed;
}

const FLASK = '<path d="M9 3h6M10 3v5.5L5 19a1.5 1.5 0 0 0 1.4 2h11.2a1.5 1.5 0 0 0 1.4-2l-5-10.5V3"/>';

/** Cockpit chip: how much of the run-rate is backed by a study. Shown only when a study backs something. */
export function StudyBackedChip() {
  const backed = useStudyBacking();
  if (!backed || backed.amount <= 0) return null;
  return (
    <span className="gp-chip gp-st-backed" data-part="study-backed" title={COPY.backed}>
      <Icon paths={FLASK} />
      {fmt.money(backed.amount)}
    </span>
  );
}

/** Levers mark: a flask on a lever whose input a study wrote. */
export function EvidenceMark({ lever }: { lever: string }) {
  const backed = useStudyBacking();
  if (!backed?.levers.some((l) => l.lever === lever)) return null;
  return (
    <span className="gp-st-mark" data-evidence={lever} role="img" aria-label={COPY.backed} title={COPY.backed}>
      <Icon paths={FLASK} />
    </span>
  );
}
