import { useEffect, useRef, useState } from 'react';
import type { InventoryApplyResponse, InventoryKind, TenantSlug } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Icon } from '../../global/shell/modules';
import { KIND_LABEL, SHEET } from './copy';
import { useImportSheet } from './useImportSheet';

const count = (n: number): string => fmt.fte(n);

const download = (fileName: string, csv: string): void => {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
};

export interface DataSheetProps {
  tenant: TenantSlug;
  /** Kinds this sheet was opened for (the template list); the file's own kind is detected. */
  kinds: readonly InventoryKind[];
  onClose: () => void;
  onSaved: (res: InventoryApplyResponse) => void;
}

/**
 * The data sheet (INV-01): drop a file, see what tier 2 recognised and how many rows it keeps, pick a column only when
 * a required one is missing, then save. Counts only: the sheet never shows a row of people.
 */
export function DataSheet({ tenant, kinds, onClose, onSaved }: DataSheetProps) {
  const sheet = useImportSheet(tenant, onSaved);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const { job } = sheet;
  const p = job?.preview ?? null;
  const reading = job !== null && (job.status === 'queued' || job.status === 'reading');
  const kindName = job?.kind ? KIND_LABEL[job.kind] : null;

  useEffect(() => {
    root.current?.querySelector<HTMLElement>('button, input, select')?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);

  useEffect(() => {
    if (sheet.saved) onClose();
  }, [sheet.saved, onClose]);

  const pick = (file: File | undefined) => file && void sheet.upload(file);
  const columnOf = (field: string): string => job?.mapping.find((m) => m.field === field)?.column ?? '';

  return (
    <div className="gp-st-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={root} className="gp-st-sheet" role="dialog" aria-modal="true" aria-label={SHEET.title} data-testid="data-sheet">
        <header className="gp-st-sheet-head">
          <h2>{SHEET.title}</h2>
          <button type="button" className="gp-st-icon-btn" aria-label={SHEET.close} onClick={onClose}>
            <Icon paths='<path d="M6 6l12 12M18 6L6 18"/>' />
          </button>
        </header>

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
            <Icon paths='<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>' />
            <p>{SHEET.drop}</p>
            <small>{SHEET.accept}</small>
            <input ref={input} type="file" hidden accept=".xlsx,.csv" aria-label={SHEET.choose} onChange={(e) => pick(e.target.files?.[0])} />
            <button type="button" className="gp-st-btn" data-primary disabled={sheet.busy} onClick={() => input.current?.click()}>
              {SHEET.choose}
            </button>
            <ul className="gp-st-templates" aria-label={SHEET.template}>
              {kinds.map((k) => (
                <li key={k}>
                  <button
                    type="button"
                    className="gp-st-link"
                    onClick={() => void sheet.template(k).then((t) => t && download(t.fileName, t.csv))}
                  >
                    {SHEET.template} · {KIND_LABEL[k]}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {reading && (
          <p className="gp-st-reading" role="status" data-part="reading">
            {SHEET.reading} {job.fileName}
          </p>
        )}

        {job !== null && !reading && job.status === 'ready' && p !== null && (
          <div className="gp-st-check" data-part="check">
            <p className="gp-st-found">
              <span>{SHEET.found}</span> <strong data-field="kind">{kindName ?? '—'}</strong>
              {job.score !== null && <small>{fmt.pct(job.score, { digits: 0 })}</small>}
            </p>
            <div className="gp-st-counts">
              <span className="gp-st-chip" data-tone="pos" data-field="kept">
                {SHEET.members(count(p.members))}
              </span>
              {p.rejectedCount > 0 && (
                <span className="gp-st-chip" data-tone="warn" data-field="rejected">
                  {SHEET.rejected(count(p.rejectedCount))}
                </span>
              )}
              {p.replaces > 0 && <span className="gp-st-chip">{SHEET.replaces(count(p.replaces))}</span>}
              {Object.entries(p.totals).map(([k, n]) => (
                <span key={k} className="gp-st-chip">
                  {count(n)} {k}
                </span>
              ))}
            </div>
            <p className="gp-st-note">{SHEET.privacy}</p>
          </div>
        )}

        {job !== null && !reading && (job.missing.length > 0 || job.status === 'failed') && (
          <div className="gp-st-map" data-part="columns">
            {job.error && <p className="gp-st-problem" role="alert">{job.error.detail}</p>}
            {job.kind === null && (
              <label className="gp-st-field">
                <span>{SHEET.kindOf}</span>
                <select value="" onChange={(e) => void sheet.setMapping({}, e.target.value as InventoryKind)}>
                  <option value="" disabled />
                  {(Object.keys(KIND_LABEL) as InventoryKind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {job.missing.map((field) => (
              <label key={field} className="gp-st-field">
                <span>
                  {SHEET.missing} {job.fields.find((f) => f.id === field)?.label ?? field}
                </span>
                <select
                  value={columnOf(field)}
                  onChange={(e) => void sheet.setMapping({ ...Object.fromEntries(job.mapping.map((m) => [m.field, m.column])), [field]: e.target.value })}
                >
                  <option value="">{SHEET.noColumn}</option>
                  {job.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}

        {sheet.error && (
          <p className="gp-st-problem" role="alert">
            {sheet.error}
          </p>
        )}

        {job !== null && (
          <footer className="gp-st-sheet-foot">
            <button type="button" className="gp-st-btn" disabled={sheet.busy} onClick={() => void sheet.discard()}>
              {SHEET.discard}
            </button>
            <button
              type="button"
              className="gp-st-btn"
              data-primary
              disabled={sheet.busy || job.status !== 'ready' || job.missing.length > 0}
              onClick={() => void sheet.save()}
            >
              {sheet.busy ? SHEET.saving : SHEET.save}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
