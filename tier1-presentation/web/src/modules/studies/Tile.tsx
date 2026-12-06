import type { StudyTile } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Icon } from '../../global/shell/modules';
import { COPY, STATE_LABEL } from './copy';
import { studyKind } from './registry';
import { tileState } from './state';

export interface TileProps {
  tile: StudyTile;
  onOpen: (id: StudyTile['study']) => void;
  onAddData: (id: StudyTile['study']) => void;
  canWrite: boolean;
}

/**
 * One study: icon, short name, one status chip, and the headline of its latest run. The whole tile opens the study;
 * "Add data" is the one other action. Empty and sample states are designed, not blank.
 */
export function StudyTileCard({ tile, onOpen, onAddData, canWrite }: TileProps) {
  const kind = studyKind(tile.study);
  const state = tileState(tile);
  const h = tile.run?.headline ?? null;
  return (
    <article className="gp-st-tile" data-study={tile.study} data-state={state} data-testid={`study-${tile.study}`}>
      <button type="button" className="gp-st-open" onClick={() => onOpen(tile.study)} aria-label={`${COPY.open} ${tile.title}`}>
        <span className="gp-st-icon" aria-hidden="true">
          <Icon paths={kind.icon} />
        </span>
        <span className="gp-st-name">{kind.short}</span>
        <span className="gp-st-chip" data-tone={state === 'plan' ? 'pos' : state === 'stale' ? 'warn' : undefined} data-part="state">
          {STATE_LABEL[state]}
        </span>
        <span className="gp-st-head" data-part="headline" data-empty={h === null || undefined}>
          {h === null ? '—' : `${fmt.money(h.value)}`}
          {h !== null && <small>{h.label}</small>}
        </span>
      </button>
      {tile.data.length > 0 && (
      <button type="button" className="gp-st-add" disabled={!canWrite} onClick={() => onAddData(tile.study)} aria-label={`${COPY.addData}: ${kind.short}`} title={COPY.addData}>
        <Icon paths='<path d="M12 5v14M5 12h14"/>' />
      </button>
      )}
    </article>
  );
}
