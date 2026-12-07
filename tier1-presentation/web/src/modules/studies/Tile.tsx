import type { ScenarioId, StudyTile, TenantSlug } from '@glidepath/api-contract';
import { useStudyData } from '../../data';
import { Icon } from '../../global/shell/modules';
import { COPY, STATE_LABEL } from './copy';
import { PLAN } from './data/copy';
import { cellText } from './data/format';
import { TIE_GLYPH, tieState, tieText } from './data/TieStrip';
import type { Participation } from './data/useParticipation';
import { useFootprintSettings } from './footprint/params';
import { headlineText } from './format';
import { studyKind } from './registry';
import { tileState } from './state';

const REFRESH = '<path d="M20 11a8 8 0 1 0-2.3 6"/><path d="M20 5v6h-6"/>';

export interface TileProps {
  tenant: TenantSlug;
  scenarioId: string;
  tile: StudyTile;
  canWrite: boolean;
  participation: Participation;
  onOpen: (id: StudyTile['study']) => void;
}

/** The first total of the study's data and how it ties to the model; nothing until tier 2 answers. */
function DataLine({ tenant, scenarioId, tile }: Pick<TileProps, 'tenant' | 'scenarioId' | 'tile'>) {
  const [footprint] = useFootprintSettings();
  const view = useStudyData(tenant, scenarioId as ScenarioId, tile.study, tile.study === 'loc' ? footprint.split : undefined).data;
  const first = view?.tiles[0];
  if (view === undefined || first === undefined) return null;
  const state = tieState(view.reconcile);
  return (
    <span className="gp-sd-units">
      <span data-part="units">
        {cellText(first.value, first.unit)} {first.label}
      </span>
      <span data-part="tie-mark" data-tie={state} title={tieText(view.reconcile)}>
        {TIE_GLYPH[state]}
      </span>
    </span>
  );
}

/**
 * One study: icon, name, a short subtitle, the headline of its latest run (or `Not run`) and its data total; the tile
 * body opens the study. The footer is the "In plan" switch. The chip shows only when it says something (the switch
 * already says In plan).
 */
export function StudyTileCard({ tenant, scenarioId, tile, canWrite, participation, onOpen }: TileProps) {
  const kind = studyKind(tile.study);
  const state = tileState(tile);
  const h = tile.run?.headline ?? null;
  const label = state === 'plan' ? '' : STATE_LABEL[state];
  const part = tile.participation;
  const on = part?.on ?? false;
  const pending = participation.pending[tile.study];
  const running = pending === 'running' || part?.state === 'running';
  const moved = part?.state === 'moved';
  const problem = participation.problem[tile.study];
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
          <span className="gp-st-chip" data-tone={state === 'stale' ? 'warn' : undefined} data-part="state">
            {label}
          </span>
        )}
        <span className="gp-st-head" data-part="headline" data-empty={h === null || undefined}>
          {h === null ? COPY.notRun : headlineText(h)}
        </span>
        <DataLine tenant={tenant} scenarioId={scenarioId} tile={tile} />
      </button>
      {tile.available && (
        <div className="gp-sd-foot" data-part="participation" data-participation={part?.state ?? 'off'}>
          <span>{PLAN.inPlan}</span>
          {running && <span className="gp-sd-spin" role="img" aria-label={PLAN.running} />}
          {part?.state === 'out_of_date' && (
            <button type="button" className="gp-st-icon-btn" data-part="refresh" aria-label={`${PLAN.refresh} ${kind.short}`} title={PLAN.refresh} disabled={!canWrite || pending !== undefined} onClick={() => void participation.set(tile.study, true)}>
              <Icon paths={REFRESH} />
            </button>
          )}
          {moved && (
            <>
              <span className="gp-st-chip" data-tone="warn" data-part="by-hand">
                ✋ {PLAN.byHand}
              </span>
              {canWrite && (
                <details className="gp-sd-more">
                  <summary className="gp-st-btn" aria-label={`${kind.short} ⋯`}>
                    ⋯
                  </summary>
                  <div>
                    <button type="button" className="gp-st-btn" data-part="remove-values" disabled={pending !== undefined} onClick={() => void participation.set(tile.study, false)}>
                      {PLAN.remove}
                    </button>
                  </div>
                </details>
              )}
            </>
          )}
          <button
            type="button"
            role="switch"
            className="gp-sd-switch"
            aria-checked={on}
            aria-busy={pending !== undefined || undefined}
            aria-label={PLAN.switchLabel(kind.short)}
            title={!canWrite ? PLAN.readOnly : moved ? PLAN.byHandHint : undefined}
            disabled={!canWrite || pending !== undefined}
            onClick={() => void participation.set(tile.study, !on)}
          />
        </div>
      )}
      {problem !== undefined && (
        <p className="gp-st-problem" role="alert">
          {problem}
        </p>
      )}
    </article>
  );
}
