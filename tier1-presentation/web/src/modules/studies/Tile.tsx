import type { StudyTile } from '@glidepath/api-contract';
import { Icon } from '../../global/shell/modules';
import { COPY, STATE_LABEL } from './copy';
import { headlineText } from './format';
import { studyKind } from './registry';
import { tileState } from './state';

export interface TileProps {
  tile: StudyTile;
  onOpen: (id: StudyTile['study']) => void;
}

/**
 * One study: icon, name, a short subtitle, and the headline of its latest run (or `Not run`). The whole tile opens the
 * study. A state chip shows only when it says something: In plan, Out of date, Sample or Soon.
 */
export function StudyTileCard({ tile, onOpen }: TileProps) {
  const kind = studyKind(tile.study);
  const state = tileState(tile);
  const h = tile.run?.headline ?? null;
  const label = STATE_LABEL[state];
  return (
    <article className="gp-st-tile" data-study={tile.study} data-state={state} data-testid={`study-${tile.study}`}>
      <button type="button" className="gp-st-open" onClick={() => onOpen(tile.study)} aria-label={`${COPY.open} ${tile.title}`}>
        <span className="gp-st-icon" aria-hidden="true">
          <Icon paths={kind.icon} />
        </span>
        <span className="gp-st-name">{kind.short}</span>
        <span className="gp-st-sub-name" data-part="sub">
          {kind.sub}
        </span>
        {label !== '' && (
          <span className="gp-st-chip" data-tone={state === 'plan' ? 'pos' : state === 'stale' ? 'warn' : undefined} data-part="state">
            {label}
          </span>
        )}
        <span className="gp-st-head" data-part="headline" data-empty={h === null || undefined}>
          {h === null ? COPY.notRun : headlineText(h)}
        </span>
      </button>
    </article>
  );
}
