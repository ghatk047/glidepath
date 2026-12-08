import { useRef, useState } from 'react';
import type { StudyDataCell, StudyDataColumn } from '@glidepath/api-contract';
import { DATA } from './copy';
import { cellText, cellTitle } from './format';

/** Decimals the input starts with, by unit: typing over a rounded figure must not read as a change. */
const DECIMALS: Readonly<Record<string, number>> = { usd_m: 3, years: 1, usd: 2, fte: 0, count: 0, mbps: 0 };

export const draftOf = (v: number, unit: string): string => {
  const scale = 10 ** (DECIMALS[unit] ?? 2);
  return String(Math.round(v * scale) / scale);
};

export interface EditCellProps {
  column: StudyDataColumn;
  value: StudyDataCell | undefined;
  row: string;
  /** Absent: read only. */
  onSave?: ((value: number) => void) | undefined;
  disabled: boolean;
}

/** One figure of the table. Click to type over it; Enter saves, Escape or leaving the box puts it back. */
export function EditCell({ column, value, row, onSave, disabled }: EditCellProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const start = useRef('');
  if (onSave === undefined || typeof value !== 'number') {
    return (
      <td data-col={column.id} title={cellTitle(value, column.unit)}>
        {cellText(value, column.unit)}
      </td>
    );
  }
  const label = DATA.editCell(column.label, row);
  const commit = () => {
    const text = (draft ?? '').trim();
    setDraft(null);
    const n = Number(text);
    if (text !== '' && text !== start.current && Number.isFinite(n) && n >= 0) onSave(n);
  };
  return (
    <td data-col={column.id} data-edit>
      {draft === null ? (
        <button
          type="button"
          className="gp-sd-cell"
          disabled={disabled}
          aria-label={label}
          title={label}
          onClick={() => {
            start.current = draftOf(value, column.unit);
            setDraft(start.current);
          }}
        >
          {cellText(value, column.unit)}
        </button>
      ) : (
        <input
          className="gp-sd-input"
          type="number"
          min={0}
          step="any"
          autoFocus
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setDraft(null);
            }
          }}
        />
      )}
    </td>
  );
}
