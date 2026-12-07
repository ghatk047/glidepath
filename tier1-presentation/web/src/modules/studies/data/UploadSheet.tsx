import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScenarioId, StudyDelta, StudyTile, TenantSlug } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useForkNavigation } from '../../../commit';
import { dataKeys, invalidateForChangeset, useApiClient, useServerState } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import { STUDY_NAME, UPLOAD } from './copy';
import { saveWorkbook } from './download';
import { cellText } from './format';
import { TIE_GLYPH, tieState, tieText } from './TieStrip';
import type { Participation } from './useParticipation';
import { useRunStudy } from './useRunStudy';
import { useStudyImport } from './useStudyImport';

const UP = '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>';
const MARK = { added: '+', changed: '~', removed: '−' } as const;

type Rerun = 'saving' | 'running' | 'done' | 'planned' | 'failed';

export interface UploadSheetProps {
  tenant: TenantSlug;
  scenarioId: string;
  tile: StudyTile;
  /** Whether the study is in the plan now: it decides how the re-run happens after Apply. */
  inPlan: boolean;
  participation: Participation;
  onClose: () => void;
}

/** What the upload changes, as tier 2 worked it out. Arrows only compare; no difference is computed here. */
function Delta({ delta }: { delta: StudyDelta }) {
  const after = delta.reconcile.after;
  return (
    <div className="gp-sd-delta" data-part="delta">
      <p className="gp-st-counts">
        <span className="gp-st-chip" data-tone="pos" data-field="added">
          {UPLOAD.added(fmt.fte(delta.added))}
        </span>
        <span className="gp-st-chip" data-tone="warn" data-field="changed">
          {UPLOAD.changed(fmt.fte(delta.changed))}
        </span>
        <span className="gp-st-chip" data-tone="neg" data-field="removed">
          {UPLOAD.removed(fmt.fte(delta.removed))}
        </span>
      </p>
      <ul className="gp-sd-rows" data-part="delta-tiles">
        {delta.tiles.map((t) => (
          <li key={t.id} data-tile={t.id}>
            <span>{t.label}</span>
            <strong>
              {cellText(t.before, t.unit)} → {cellText(t.after, t.unit)}
            </strong>
            <i aria-hidden="true">{cellText(t.before, t.unit) === cellText(t.after, t.unit) ? '' : t.after > t.before ? '▲' : '▼'}</i>
          </li>
        ))}
        <li data-part="delta-tie" data-tie={tieState(after)}>
          <span>{UPLOAD.tie}</span>
          <strong>
            {tieText(delta.reconcile.before)} → {tieText(after)}
          </strong>
          <i aria-hidden="true">{TIE_GLYPH[tieState(after)]}</i>
        </li>
      </ul>
      <ul className="gp-sd-rows gp-sd-lines" data-part="delta-lines">
        {delta.lines.map((l) => (
          <li key={`${l.group}|${l.label}|${l.status}`} data-status={l.status}>
            <span title={l.group}>
              {MARK[l.status]} {l.label}
            </span>
            <strong>
              {cellText(l.before, 'count')} → {cellText(l.after, 'count')}
            </strong>
          </li>
        ))}
        {delta.moreLines > 0 && <li>{UPLOAD.more(fmt.fte(delta.moreLines))}</li>}
      </ul>
      {delta.rejected.count > 0 && (
        <p className="gp-st-note" data-part="rejected" data-tone="warn" title={delta.rejected.first.map((r) => UPLOAD.row(r.row, r.reason)).join('\n')}>
          ⚠ {UPLOAD.skipped(fmt.fte(delta.rejected.count))}
          {delta.rejected.first[0] !== undefined && ` (${UPLOAD.row(delta.rejected.first[0].row, delta.rejected.first[0].reason)})`}
        </p>
      )}
      {delta.alsoChanges.length > 0 && (
        <p className="gp-st-note" data-part="also">
          ⟲ {UPLOAD.also(delta.alsoChanges.map((s) => STUDY_NAME[s]).join(', '))}
        </p>
      )}
    </div>
  );
}

/**
 * Upload in three steps: drop the file, check the delta, apply. Applying re-runs the study straight away: a study in the
 * plan is re-run and re-applied by tier 2 (the switch's own call); one that is off is only re-run.
 */
export function UploadSheet({ tenant, scenarioId, tile, inPlan, participation, onClose }: UploadSheetProps) {
  const api = useApiClient();
  const serverState = useServerState();
  const follow = useForkNavigation();
  const imp = useStudyImport(tenant, scenarioId, tile.study);
  const run = useRunStudy(tenant);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [rerun, setRerun] = useState<Rerun | null>(null);
  const { job } = imp;
  const saved = rerun !== null && rerun !== 'saving';
  const step = saved ? 2 : job === null ? 0 : 1;

  /** Closing before Apply drops the pending file. */
  const close = useCallback(() => {
    if (rerun === null && job !== null && job.status !== 'applied' && job.status !== 'discarded') void imp.discard();
    onClose();
  }, [rerun, job, imp, onClose]);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    root.current?.querySelector<HTMLElement>('button, input')?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const apply = async () => {
    setRerun('saving');
    const res = await imp.apply();
    if (res === null) {
      setRerun(null);
      return;
    }
    setRerun('running');
    await invalidateForChangeset(serverState, tenant, { scenarioId: res.scenarioId, ...(res.forkedFrom ? { forkedFrom: res.forkedFrom } : {}) });
    // inventory is shared by every scenario of the tenant
    void serverState.invalidate(['t', tenant, 'scenario']);
    void serverState.invalidate(dataKeys.inventory(tenant), { exact: true });
    try {
      if (!tile.available) setRerun('done');
      else if (inPlan) {
        const out = await participation.set(tile.study, true, res.scenarioId);
        setRerun(out.ok ? 'planned' : 'failed');
      } else {
        await run(tile, res.scenarioId);
        setRerun('done');
      }
    } catch {
      setRerun('failed');
    }
    if (res.scenarioId !== scenarioId) follow(res.scenarioId);
  };

  const pick = (file: File | undefined) => file && void imp.upload(file);
  const headline = job?.delta?.tiles[0];
  const download = () => void saveWorkbook(api, tenant, scenarioId as ScenarioId, tile.study).catch(() => undefined);

  return (
    <div className="gp-st-scrim" onClick={(e) => e.target === e.currentTarget && close()}>
      <div ref={root} className="gp-st-sheet gp-sd-sheet" role="dialog" aria-modal="true" aria-label={UPLOAD.title}>
        <header className="gp-st-sheet-head">
          <h2>{UPLOAD.title}</h2>
          <button type="button" className="gp-st-icon-btn" aria-label={UPLOAD.close} onClick={close}>
            <Icon paths='<path d="M6 6l12 12M18 6L6 18"/>' />
          </button>
        </header>
        <ol className="gp-sd-steps">
          {UPLOAD.steps.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined}>
              {i + 1} {label}
            </li>
          ))}
        </ol>

        {job === null && (
          <div
            className="gp-st-drop"
            data-over={over || undefined}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              pick(e.dataTransfer.files[0]);
            }}
          >
            <Icon paths={UP} />
            <p>{UPLOAD.drop}</p>
            <small>{UPLOAD.accept}</small>
            <input ref={input} type="file" hidden accept=".xlsx,.csv" aria-label={UPLOAD.choose} onChange={(e) => pick(e.target.files?.[0])} />
            <button type="button" className="gp-st-btn" data-primary disabled={imp.busy} onClick={() => input.current?.click()}>
              {UPLOAD.choose}
            </button>
          </div>
        )}

        {job !== null && !saved && job.status === 'checking' && (
          <p className="gp-st-reading" role="status" data-part="reading">
            <span className="gp-sd-spin" aria-hidden="true" /> {UPLOAD.reading} {job.fileName}
          </p>
        )}

        {job !== null && !saved && job.status === 'ready' && job.delta !== null && (
          <>
            <p className="gp-st-found">
              <strong>{job.fileName}</strong> <span>{UPLOAD.replaces[job.delta.from]}</span>
            </p>
            <Delta delta={job.delta} />
          </>
        )}

        {job !== null && !saved && job.status === 'failed' && (
          <div data-part="failed">
            <p className="gp-st-problem" role="alert">
              {job.error?.title ?? UPLOAD.failed}
              {job.error?.detail ? ` · ${job.error.detail}` : ''}
            </p>
            {job.missing.length > 0 && <p className="gp-st-note">{UPLOAD.missing(job.missing.join(', '))}</p>}
            <button type="button" className="gp-st-link" onClick={download}>
              {UPLOAD.again}
            </button>
          </div>
        )}

        {saved && (
          <div className="gp-sd-done" data-part="done" role="status" data-rerun={rerun}>
            <p>
              <strong>✓ {UPLOAD.saved}</strong>
            </p>
            {headline !== undefined && (
              <p>
                {cellText(headline.after, headline.unit)} {headline.label}
              </p>
            )}
            <p>
              {rerun === 'running' && <span className="gp-sd-spin" aria-hidden="true" />}
              {rerun === 'running' ? ` ${UPLOAD.rerunning}` : rerun === 'planned' ? UPLOAD.replanned : rerun === 'done' ? UPLOAD.reran : UPLOAD.rerunFailed}
            </p>
            {rerun === 'failed' && participation.problem[tile.study] !== undefined && <p className="gp-st-problem">{participation.problem[tile.study]}</p>}
          </div>
        )}

        {imp.error !== null && (
          <p className="gp-st-problem" role="alert">
            {imp.error}
          </p>
        )}

        <footer className="gp-st-sheet-foot">
          {saved ? (
            <button type="button" className="gp-st-btn" data-primary onClick={close}>
              {UPLOAD.close}
            </button>
          ) : (
            job !== null && (
              <>
                <button type="button" className="gp-st-btn" disabled={imp.busy || rerun !== null} onClick={() => void imp.discard()}>
                  {UPLOAD.discard}
                </button>
                <button type="button" className="gp-st-btn" data-primary data-part="apply" disabled={imp.busy || rerun !== null || job.status !== 'ready' || job.delta === null} onClick={() => void apply()}>
                  {rerun === 'saving' ? UPLOAD.applying : UPLOAD.apply}
                </button>
              </>
            )
          )}
        </footer>
      </div>
    </div>
  );
}
