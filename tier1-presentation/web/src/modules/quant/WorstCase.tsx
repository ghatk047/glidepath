import { useEffect, useRef, useState } from 'react';
import type { RobustFamily, WorstCaseDetail } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { COPY } from './copy';

/** 24-unit icon paths, `currentColor` (one per family; an unknown family gets the sliders). */
const ICONS: Readonly<Record<string, string>> = {
  rates: 'M6 18L18 6M8 9a1.5 1.5 0 100-.01M16 17a1.5 1.5 0 100-.01',
  adoption: 'M9 11a3 3 0 100-6 3 3 0 000 6M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5a3 3 0 010 6M21 20c0-2.5-1.5-4.6-3.5-5.5',
  delays: 'M12 3a9 9 0 100 18 9 9 0 000-18M12 7v5l3 2',
  growth: 'M4 17l6-6 4 4 6-7M15 8h5v5',
  one_time: 'M12 3a9 9 0 100 18 9 9 0 000-18M12 7v10M9.5 9.5h3.5a2 2 0 010 4H10',
};
const SLIDERS = 'M5 8h14M5 16h14M9 6v4M15 14v4';

export function FamilyIcon({ id }: { id: string }) {
  return (
    <svg className="gp-qt-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[id] ?? SLIDERS} />
    </svg>
  );
}

/** Clamp to the family's bounds and snap to its step (the stepper's rounding, not a business number). */
function stepped(f: RobustFamily, value: number): number {
  const { lo, hi, step } = f.bounds;
  const snapped = Math.round(value / step) * step;
  return Math.min(hi, Math.max(lo, Math.round(snapped * 1e6) / 1e6));
}

/** The reach as a chip shows it once edited (tier 2 words the defaults: `text`). */
export function reachLabel(f: RobustFamily, reach: number): string {
  const sign = f.symmetric ? '±' : '+';
  if (f.unit === '%') return `${sign}${fmt.pct(reach, { digits: 0 })}`;
  if (f.unit === 'pts') return `${sign}${fmt.pct(reach, { digits: 1 }).replace('%', '')} pts`;
  return `${sign}${fmt.fte(reach)} mo`;
}

export interface WorstSetBarProps {
  families: readonly RobustFamily[];
  /** Edited reach by family id. */
  edits: Readonly<Record<string, number>>;
  onEdit: (id: string, reach: number | null) => void;
  /** Γ on screen. */
  atOnce: number;
  atOnceBounds: { lo: number; hi: number };
  onAtOnce: (n: number) => void;
  disabled: boolean;
}

/**
 * The worst-case set: one chip per family (icon, label, reach) that opens a tiny stepper, and the `At once` stepper. The
 * default reach is tier 2's text; an edited one is the stepper's value in the family's unit.
 */
export function WorstSetBar({ families, edits, onEdit, atOnce, atOnceBounds, onAtOnce, disabled }: WorstSetBarProps) {
  const [open, setOpen] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="gp-qt-sets" ref={root} role="group" aria-label={COPY.setRow} data-part="set">
      {families.map((f) => {
        const edited = edits[f.id];
        const reach = edited ?? f.reach;
        const text = edited === undefined ? f.text : reachLabel(f, edited);
        return (
          <span key={f.id} className="gp-qt-famwrap">
            <button
              type="button"
              className="gp-qt-fam"
              data-family={f.id}
              data-edited={edited !== undefined || undefined}
              aria-expanded={open === f.id}
              aria-label={`${f.label} ${text}`}
              disabled={disabled}
              onClick={() => setOpen(open === f.id ? null : f.id)}
            >
              <FamilyIcon id={f.id} />
              <span className="gp-qt-fam-label">{f.label}</span>
              <span className="gp-qt-mono" data-part="reach">
                {text}
              </span>
            </button>
            {open === f.id && (
              <div className="gp-qt-pop" role="group" aria-label={COPY.reachOf(f.label)}>
                <button type="button" className="gp-qt-step" aria-label={COPY.lessOf(f.label)} disabled={reach <= f.bounds.lo} onClick={() => onEdit(f.id, stepped(f, reach - f.bounds.step))}>
                  −
                </button>
                <output className="gp-qt-mono" aria-live="polite">
                  {text}
                </output>
                <button type="button" className="gp-qt-step" aria-label={COPY.moreOf(f.label)} disabled={reach >= f.bounds.hi} onClick={() => onEdit(f.id, stepped(f, reach + f.bounds.step))}>
                  +
                </button>
                {edited !== undefined && (
                  <button type="button" className="gp-qt-step" aria-label={COPY.resetFamily} title={COPY.resetFamily} onClick={() => onEdit(f.id, null)}>
                    ↺
                  </button>
                )}
              </div>
            )}
          </span>
        );
      })}
      <span className="gp-qt-atonce" title={COPY.atOnceHint}>
        <span className="gp-qt-eyebrow">{COPY.atOnce}</span>
        <button type="button" className="gp-qt-step" aria-label={COPY.lessAtOnce} disabled={disabled || atOnce <= atOnceBounds.lo} onClick={() => onAtOnce(atOnce - 1)}>
          −
        </button>
        <output className="gp-qt-mono" data-part="at-once">
          {fmt.fte(atOnce)}
        </output>
        <button type="button" className="gp-qt-step" aria-label={COPY.moreAtOnce} disabled={disabled || atOnce >= atOnceBounds.hi} onClick={() => onAtOnce(atOnce + 1)}>
          +
        </button>
      </span>
    </div>
  );
}

export interface WorstResultProps {
  detail: WorstCaseDetail;
  /** Start a bad-year run for the contrast column (`Run`). */
  onRunBadYear: () => void;
  canRun: boolean;
}

/**
 * The result, as tier 2 answers it: the hero (worst case, and what it lifts today's by), the three-column table
 * (today, bad-year plan, worst-case plan) over worst and expected, the cost of safety, and where the plan does worst.
 */
export function WorstResult({ detail, onRunBadYear, canRun }: WorstResultProps) {
  const by = detail.badYear;
  return (
    <div className="gp-qt-by-main" data-part="worst-case">
      <p className="gp-qt-hero" data-part="hero">
        <span className="gp-qt-eyebrow">{COPY.worstHero}</span>
        <strong data-field="hero">{fmt.money(detail.plan.worst, { digits: 0 })}</strong>
        <span className="gp-qt-faint" data-field="gain">
          {fmt.signed(detail.worstGain)} {COPY.vsToday}
        </span>
      </p>
      <table className="gp-qt-compare" data-part="compare">
        <thead>
          <tr>
            <th aria-hidden="true" />
            <th>{COPY.colToday}</th>
            <th>{COPY.colBadYear}</th>
            <th>{COPY.colWorst}</th>
          </tr>
        </thead>
        <tbody>
          <tr data-row="worst">
            <th scope="row">{COPY.rowWorstCase}</th>
            <td>{fmt.money(detail.current.worst)}</td>
            <td data-field="bad-year-worst">{by ? fmt.money(by.worst) : '—'}</td>
            <td data-field="worst">{fmt.money(detail.plan.worst)}</td>
          </tr>
          <tr data-row="expected">
            <th scope="row">{COPY.rowExpectedCase}</th>
            <td>{fmt.money(detail.current.nominal)}</td>
            <td data-field="bad-year-expected">{by ? fmt.money(by.nominal) : '—'}</td>
            <td data-field="expected">{fmt.money(detail.plan.nominal)}</td>
          </tr>
        </tbody>
      </table>
      {by === null && (
        <button type="button" className="gp-qt-link" data-part="run-bad-year" title={COPY.runBadYearHint} disabled={!canRun} onClick={onRunBadYear}>
          {COPY.colBadYear} · {COPY.runLink}
        </button>
      )}
      <div className="gp-qt-chips" data-part="chips">
        <span className="gp-qt-chip" data-tone={detail.priceOfSafety > 0 ? 'warn' : 'accent'} data-part="safety">
          {detail.priceOfSafety > 0 ? `${COPY.safety} ${fmt.money(detail.priceOfSafety, { digits: 0 })}` : COPY.noCost}
        </span>
        {detail.worstPoint.length > 0 && <span className="gp-qt-faint">{COPY.worstAt}</span>}
        {detail.worstPoint.map((p) => (
          <span key={p.id} className="gp-qt-chip" data-part="worst-point">
            {p.text}
          </span>
        ))}
      </div>
    </div>
  );
}
