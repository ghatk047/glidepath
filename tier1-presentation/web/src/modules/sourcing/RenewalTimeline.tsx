import { useState, type CSSProperties } from 'react';
import type { RenewalAction, RenewalPlan, RenewalPlanRow, SourcingMember } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { parsePercent } from '@glidepath/ui/inputs/editable';
import { MemberEditor, type MemberExtra, type MemberField } from './MemberEditor';
import { Kpis, ReadError, Tag, dayLabel, monthLabel, type Tone } from './parts';
import type { Read } from './useSourcing';

/** CRT-01 · what to do with each contract, in a word (the colour carries the rest). */
const ACTION: Record<RenewalAction, { word: string; tone: Tone }> = {
  renegotiate: { word: 'renegotiate', tone: 'accent' },
  exit: { word: 'exit', tone: 'accent' },
  terminate_early: { word: 'terminate early', tone: 'warn' },
  locked: { word: 'locked', tone: undefined },
  none: { word: '', tone: undefined },
};

/** Terms edited from a timeline row (attributes of the `contract` member). */
const TERMS: readonly MemberField[] = [
  { attr: 'notice_days', label: 'Notice days', step: 1, min: 0, format: (v) => fmt.fte(v) },
  { attr: 'term_months', label: 'Term months', step: 1, min: 0, format: (v) => fmt.fte(v) },
  { attr: 'etf_pct', label: 'Exit fee', step: 0.05, min: 0, format: (v) => fmt.pct(v, { digits: 0 }), parse: parsePercent('fraction') },
];
const EXTRAS: readonly MemberExtra[] = [
  { attr: 'start_month', label: 'Start', kind: 'month' },
  { attr: 'renewal_month', label: 'End', kind: 'month' },
  { attr: 'auto_renew', label: 'Auto-renew', kind: 'flag' },
  { attr: 'locked', label: 'Locked', kind: 'flag' },
];

const LockIcon = () => (
  <svg className="gp-tl-lock" viewBox="0 0 12 12" width="12" height="12" role="img" aria-label="Locked for the plan year">
    <rect x="2" y="5.5" width="8" height="5.5" rx="1.2" fill="currentColor" />
    <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
  </svg>
);

/** A date as the unitless number the track's CSS scale reads (`--a`, `--b`, ...). */
const stamp = (iso: string): number => Date.parse(iso);

/**
 * The renewal timeline (CRT-01): a strip of spend locked for the plan year, the next notice deadlines and the month
 * the plan reaches the bar, then one Gantt row per contract from today to the end of the plan year: the term bar, the notice window shaded and the recommended
 * action as a marker at the notice-by date; locked contracts are greyed with a lock. Click a row to edit its terms (each
 * edit is a structural change through tier 2 and the plan is read again). Every date and amount is tier 2's; the track
 * positions are drawn by CSS `calc()` from the dates (as the month histogram is).
 */
export function RenewalTimeline({
  read,
  rows: stored,
  onCommitted,
}: {
  read: Read<RenewalPlan>;
  rows: readonly SourcingMember[] | null;
  onCommitted(): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const p = read.data;
  if (!p) return <ReadError error={read.error} />;

  const lo = stamp(p.today);
  const hi = stamp(`${p.year}-12-31`);
  const next = p.rows.filter((r) => r.noticeBy !== null && r.noticeBy >= p.today && r.action !== 'locked' && r.action !== 'none').slice(0, 3);
  const label = new Map((stored ?? []).map((m) => [m.key, m]));
  const track = { '--lo': lo, '--hi': hi } as CSSProperties;
  const startOf = (r: RenewalPlanRow): string => {
    const s = label.get(r.contract)?.attrs['start_month'];
    return typeof s === 'string' ? `${s}-01` : r.termEnd;
  };

  return (
    <section className="gp-tl" data-testid="renewal-timeline" aria-label="Renewal timeline">
      <ReadError error={read.error} />
      <Kpis
        label="Renewal plan"
        items={[
          {
            id: 'locked',
            label: `Locked ${p.year}`,
            value: (
              <span title={p.totals.lockedContracts.join(', ')}>
                {fmt.money(p.totals.lockedSpend)} <small>{p.totals.lockedContracts.length}</small>
              </span>
            ),
          },
          {
            id: 'bar',
            label: 'Bar',
            value:
              p.hitDate !== null ? (
                <span title={`Run-rate reaches ${p.bar === null ? 'the bar' : fmt.money(p.bar)} in month ${p.hitMonth}`}>{monthLabel(p.hitDate)}</span>
              ) : (
                <span title="The plan does not reach the bar in the horizon">gap {fmt.money(p.gap)}</span>
              ),
          },
        ]}
      />
      <ol className="gp-tl-next" aria-label="Next notice deadlines">
        {next.map((r) => (
          <li key={r.contract} data-next={r.contract} title={`${r.label}: ${ACTION[r.action].word} by ${r.noticeBy}`}>
            <b>{dayLabel(r.noticeBy!)}</b> {r.label}
          </li>
        ))}
      </ol>
      <ul className="gp-tl-rows" aria-label="Contracts">
        {p.rows.map((r) => {
          const locked = r.action === 'locked';
          const edit = open === r.contract;
          const a = ACTION[r.action];
          return (
            <li key={r.contract} className="gp-tl-item" data-tl-contract={r.contract} data-action={r.action} data-locked={locked || undefined}>
              <button
                type="button"
                className="gp-tl-row"
                aria-expanded={edit}
                aria-label={`Edit contract ${r.label}`}
                onClick={() => setOpen((o) => (o === r.contract ? null : r.contract))}
              >
                <span className="gp-tl-name">
                  {locked && <LockIcon />}
                  {r.label}
                </span>
                <span
                  className="gp-tl-track"
                  style={{
                    ...track,
                    '--s': stamp(startOf(r)),
                    '--e': stamp(r.termEnd),
                    '--n': stamp(r.noticeBy ?? r.termEnd),
                  } as CSSProperties}
                >
                  <i className="gp-tl-term" />
                  <i className="gp-tl-notice" />
                  {r.noticeBy !== null && !locked && <i className="gp-tl-mark" data-action={r.action} title={`${a.word} by ${dayLabel(r.noticeBy)}`} />}
                </span>
                <span className="gp-tl-act">{a.word !== '' && <Tag tone={a.tone}>{a.word}</Tag>}</span>
              </button>
              {edit && (
                <div className="gp-src-editor">
                  <MemberEditor dim="contract" member={label.get(r.contract) ?? null} fields={TERMS} extras={EXTRAS} onCommitted={onCommitted} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
