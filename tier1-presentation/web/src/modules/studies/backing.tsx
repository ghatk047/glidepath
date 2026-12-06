import { Link } from '@tanstack/react-router';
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

/** Cockpit chip: how much of the run-rate a study backs, as a link to Studies. Shown only when a study backs something. */
export function StudyBackedChip() {
  const { tenant, scenarioId } = useBindContext();
  const backed = useStudyBacking();
  if (!backed || backed.amount <= 0) return null;
  return (
    <Link
      to="/$tenant/$scenario/$module"
      params={{ tenant, scenario: scenarioId, module: 'studies' }}
      className="gp-chip gp-st-backed"
      data-part="study-backed"
      title={COPY.backedOf(fmt.money(backed.of))}
    >
      <Icon paths={FLASK} />
      {COPY.studyBacked} {fmt.money(backed.amount)}
    </Link>
  );
}

/** Levers mark: a flask on a lever whose input a study wrote, a link to that study's result. */
export function EvidenceMark({ lever }: { lever: string }) {
  const { tenant, scenarioId } = useBindContext();
  const backed = useStudyBacking();
  const hit = backed?.levers.find((l) => l.lever === lever);
  if (!hit) return null;
  return (
    <Link
      to="/$tenant/$scenario/$module"
      params={{ tenant, scenario: scenarioId, module: 'studies' }}
      search={{ study: hit.study, step: 'result' } as never}
      className="gp-st-mark"
      data-evidence={lever}
      aria-label={COPY.backed}
      title={COPY.backed}
    >
      <Icon paths={FLASK} />
    </Link>
  );
}
