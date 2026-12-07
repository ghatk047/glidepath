import { useEffect } from 'react';
import type { StudyReconcile } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { DATA, STUDY_NAME } from './copy';
import { cellText, cellTitle } from './format';

export type TieState = 'ties' | 'partial' | 'over' | 'none' | 'broken';

/** Section 2.6: ties within 0.05% of the model, read off tier 2's `covered` (itemised over model). */
const TIE_BAND = { from: 0.9995, to: 1.0005 } as const;

/**
 * How the data sits against the model: ties, or tier 2's remainder says whether something is not itemised or the data
 * says more than the model. Without `covered` (a model value of zero) only a remainder that shows as zero ties.
 */
export function tieState(r: StudyReconcile): TieState {
  if (!r.internal.ok) return 'broken';
  if (r.model === null || r.remainder === null) return 'none';
  const unit = r.measure.unit;
  const ties = r.covered !== null ? r.covered >= TIE_BAND.from && r.covered <= TIE_BAND.to : cellText(Math.abs(r.remainder), unit) === cellText(0, unit);
  if (ties) return 'ties';
  return r.remainder > 0 ? 'partial' : 'over';
}

export const TIE_GLYPH: Readonly<Record<TieState, string>> = { ties: '✓', partial: '◐', over: '⚠', none: 'ⓘ', broken: '⚠' };

/** The remainder in a few words (also the before and after of the upload preview). */
export function tieText(r: StudyReconcile): string {
  const state = tieState(r);
  if (state === 'broken') return DATA.broken;
  if (state === 'none') return DATA.noModel;
  if (state === 'ties') return DATA.ties(r.model!.label);
  return `${state === 'over' ? DATA.over : DATA.notItemised} ${cellText(Math.abs(r.remainder!), r.measure.unit)}`;
}

/** itemised + Not itemised = model, with the spec ids; every number is tier 2's. */
export function TieStrip({ reconcile: r }: { reconcile: StudyReconcile }) {
  const state = tieState(r);
  const unit = r.measure.unit;
  useEffect(() => {
    if (state === 'broken') console.error('Study totals do not add up', r.internal);
  }, [state, r.internal]);
  const value = (v: number) => (
    <strong title={cellTitle(v, unit)}>{cellText(v, unit)}</strong>
  );
  return (
    <div className="gp-sd-tie" data-part="tie" data-tie={state} role="status">
      <p>
        <span className="gp-sd-glyph" aria-hidden="true">
          {TIE_GLYPH[state]}
        </span>
        <span>
          {r.measure.label} {value(r.itemised)}
        </span>
        {r.model !== null && r.remainder !== null && state !== 'broken' && (
          <>
            <span data-part="remainder">
              {state === 'over' ? `− ${DATA.over}` : `+ ${DATA.notItemised}`} {value(Math.abs(r.remainder))}
              {state === 'partial' && r.covered !== null && <small> {DATA.covers(fmt.pct(r.covered, { digits: 0 }))}</small>}
            </span>
            <span>
              = {r.model.label} {value(r.model.value)}
            </span>
          </>
        )}
        {state === 'broken' && <span>{DATA.broken}</span>}
        {state === 'ties' && <span className="gp-sd-ok">{DATA.ties(r.model!.label)}</span>}
        {r.note !== null && <span className="gp-sd-note">{r.note}</span>}
        {r.model !== null && <code>{r.model.ids.join(' + ')}</code>}
      </p>
      {r.sharedTie !== null && (
        <p data-part="shared-tie" data-same={r.sharedTie.same}>
          {r.sharedTie.label} {value(r.sharedTie.value)} {r.sharedTie.same ? DATA.same : DATA.differs} {STUDY_NAME[r.sharedTie.study]} {r.sharedTie.same ? '✓' : '⚠'}
        </p>
      )}
    </div>
  );
}
