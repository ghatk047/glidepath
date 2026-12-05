import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { MarketBenchmark } from '@glidepath/api-contract';
import { CONFIDENCE, COPY } from './copy';
import { dayOf, hostOf, showUnit, showValue } from './format';

/** The confidence dot with its level letter; the word is its text alternative. */
export function ConfidenceDot({ level }: { level: MarketBenchmark['confidence'] }) {
  const c = CONFIDENCE[level];
  return (
    <span className="gp-bm-conf" data-level={level} title={`${COPY.confidenceOf(c.word)}: ${c.meaning}`}>
      <i aria-hidden="true" />
      <span aria-hidden="true">{level}</span>
      <span className="gp-bm-sr">{COPY.confidenceOf(c.word)}</span>
    </span>
  );
}

/** Source as a link to the published page, opened in a new tab. */
export function SourceLink({ b }: { b: MarketBenchmark }) {
  const host = hostOf(b.source.url);
  return (
    <a
      className="gp-bm-src"
      href={b.source.url}
      target="_blank"
      rel="noopener noreferrer"
      title={b.source.title}
      aria-label={COPY.source(host, b.name)}
    >
      {host}
    </a>
  );
}

export function Legend() {
  return (
    <ul className="gp-bm-legend" aria-label={COPY.legend}>
      <li className="gp-bm-eyebrow" aria-hidden="true">
        {COPY.legend}
      </li>
      {(['H', 'M', 'L'] as const).map((l) => (
        <li key={l} data-level={l}>
          <span className="gp-bm-conf" data-level={l}>
            <i aria-hidden="true" />
            <span>{l}</span>
          </span>
          <small>{CONFIDENCE[l].meaning}</small>
        </li>
      ))}
    </ul>
  );
}

export interface EditState {
  id: string;
  text: string;
}

export interface TableProps {
  rows: readonly MarketBenchmark[];
  selectedId: string | null;
  canWrite: boolean;
  editing: EditState | null;
  saving: string | null;
  onSelect(id: string): void;
  onEdit(row: MarketBenchmark): void;
  onDraft(text: string): void;
  onSave(row: MarketBenchmark): void;
  onCancel(): void;
  onReset(row: MarketBenchmark): void;
}

const parsed = (text: string): number | null => {
  const t = text.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

function ValueCell({ row, t }: { row: MarketBenchmark; t: TableProps }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const editing = t.editing?.id === row.id ? t.editing : null;
  const open = editing !== null;
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  if (editing) {
    const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && parsed(editing.text) !== null) t.onSave(row);
      if (e.key === 'Escape') t.onCancel();
    };
    return (
      <input
        ref={inputRef}
        className="gp-bm-input"
        type="number"
        step="any"
        inputMode="decimal"
        aria-label={COPY.valueFor(row.name)}
        value={editing.text}
        disabled={t.saving === row.id}
        onChange={(e) => t.onDraft(e.target.value)}
        onKeyDown={onKey}
      />
    );
  }
  return (
    <>
      <span className="gp-bm-v" data-overridden={row.override !== null}>
        {showValue(row.effective, row.unit)}
      </span>
      {row.override && (
        <small className="gp-bm-was" title={COPY.setBy(row.override.by, dayOf(row.override.at))}>
          {COPY.yours} · {COPY.market(showValue(row.value, row.unit))}
        </small>
      )}
    </>
  );
}

function ActionsCell({ row, t }: { row: MarketBenchmark; t: TableProps }) {
  const editing = t.editing?.id === row.id;
  const busy = t.saving === row.id;
  if (editing) {
    return (
      <span className="gp-bm-actions">
        <button
          type="button"
          className="gp-bm-btn"
          data-primary="true"
          aria-label={COPY.save(row.name)}
          disabled={busy || parsed(t.editing!.text) === null}
          onClick={() => t.onSave(row)}
        >
          {busy ? COPY.saving : 'Save'}
        </button>
        <button type="button" className="gp-bm-btn" aria-label={COPY.cancel(row.name)} disabled={busy} onClick={t.onCancel}>
          Cancel
        </button>
      </span>
    );
  }
  return (
    <span className="gp-bm-actions">
      <button
        type="button"
        className="gp-bm-btn"
        aria-label={COPY.edit(row.name)}
        disabled={t.saving !== null}
        onClick={() => t.onEdit(row)}
      >
        Edit
      </button>
      {row.override && (
        <button
          type="button"
          className="gp-bm-btn"
          aria-label={COPY.reset(row.name)}
          disabled={t.saving !== null}
          onClick={() => t.onReset(row)}
        >
          Reset
        </button>
      )}
    </span>
  );
}

/** The dense table: one row per benchmark, as tier 2 sent them (sorted and filtered there). */
export function BenchmarkTable(t: TableProps) {
  const { rows, canWrite } = t;
  return (
    <table className="gp-bm-table" aria-label={COPY.tableName} data-testid="benchmarks-table">
      <colgroup>
        <col className="gp-bm-c-name" />
        <col className="gp-bm-c-value" />
        <col className="gp-bm-c-unit" />
        <col className="gp-bm-c-region" />
        <col className="gp-bm-c-asof" />
        <col className="gp-bm-c-source" />
        <col className="gp-bm-c-conf" />
        {canWrite && <col className="gp-bm-c-actions" />}
      </colgroup>
      <thead>
        <tr>
          <th scope="col">{COPY.columns.name}</th>
          <th scope="col">{COPY.columns.value}</th>
          <th scope="col">{COPY.columns.unit}</th>
          <th scope="col">{COPY.columns.region}</th>
          <th scope="col">{COPY.columns.asOf}</th>
          <th scope="col">{COPY.columns.source}</th>
          <th scope="col">{COPY.columns.confidence}</th>
          {canWrite && <th scope="col">{COPY.columns.actions}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr>
            <td colSpan={canWrite ? 8 : 7} className="gp-bm-empty">
              {COPY.empty}
            </td>
          </tr>
        )}
        {rows.map((b) => (
          <tr key={b.id} data-id={b.id} data-selected={b.id === t.selectedId} data-overridden={b.override !== null}>
            <th scope="row" className="gp-bm-name">
              <button
                type="button"
                className="gp-bm-pick"
                aria-current={b.id === t.selectedId ? 'true' : undefined}
                aria-label={COPY.select(b.name)}
                title={b.source.title}
                onClick={() => t.onSelect(b.id)}
              >
                {b.name}
              </button>
            </th>
            <td className="gp-bm-num">
              <ValueCell row={b} t={t} />
            </td>
            <td title={b.unit}>{showUnit(b.unit)}</td>
            <td title={b.region}>{b.region}</td>
            <td className="gp-bm-date">{b.asOf}</td>
            <td>
              <SourceLink b={b} />
            </td>
            <td>
              <ConfidenceDot level={b.confidence} />
            </td>
            {canWrite && (
              <td>
                <ActionsCell row={b} t={t} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export { parsed as parseDraft };
