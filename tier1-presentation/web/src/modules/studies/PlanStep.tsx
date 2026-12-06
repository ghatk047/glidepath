import { useMemo, type ComponentType } from 'react';
import { DimKey } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../bind';
import { useMembers } from '../../data';
import { Icon } from '../../global/shell/modules';
import { COPY } from './copy';
import type { StudyStepProps } from './registry';
import { useStudyDetail } from './useStudyDetail';

const LEVER_DIM = DimKey.parse('lever');
const WARN = '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>';
/** Warning and unmapped lines shown before they fold into `+n`. */
const LINES_SHOWN = 2;

/** A rate to the digit it needs: 15% stays 15%, 1.5% is not rounded to 2%. */
const pct0 = (v: number): string => fmt.pct(v, { digits: Math.abs(v * 100 - Math.round(v * 100)) < 1e-9 ? 0 : 1 });

/** At most `LINES_SHOWN` lines, then one `+n`. */
function Lines({ lines, kind }: { lines: readonly string[]; kind: 'warn' | 'note' }) {
  if (lines.length === 0) return null;
  const more = lines.length - LINES_SHOWN;
  return (
    <ul className="gp-st-lines" data-part={kind === 'warn' ? 'warnings' : 'unmapped'} data-kind={kind}>
      {lines.slice(0, LINES_SHOWN).map((l) => (
        <li key={l}>
          {kind === 'warn' && <Icon paths={WARN} />}
          {l}
        </li>
      ))}
      {more > 0 && <li>{COPY.moreLines(more)}</li>}
    </ul>
  );
}

export interface PlanStepProps extends StudyStepProps {
  /** The net before and after once the plan is written (tier 2's, from the apply). */
  net: { from: number; to: number } | null;
  PlanExtra?: ComponentType<StudyStepProps> | undefined;
}

/**
 * Step 4 of every study: what `Update plan` will do, in dollars, before anything is written. One hero (the change in the
 * plan's net, or the cash for leaseback), the net before and after, a row per lever (its rate and its run-rate, with the
 * cap or `Kept` mark), and what could not be written. The buttons are the flow footer's.
 */
export function PlanStep({ tile, net: written, PlanExtra, ...rest }: PlanStepProps) {
  const { tenant } = useBindContext();
  const { detail } = useStudyDetail(tenant, tile.run?.runId);
  const members = useMembers(tenant);
  const names = useMemo(() => {
    const out = new Map<string, string>();
    for (const m of members.data?.dimensions[LEVER_DIM] ?? []) out.set(m.key, m.label);
    return out;
  }, [members.data]);
  if (detail === null) return null;
  const { handoff } = detail;
  const net = written ?? handoff.net;
  const cash = handoff.net === null;
  const delta = net === null ? 0 : net.to - net.from;
  const tone = cash ? 'pos' : delta > 0 ? 'pos' : delta < 0 ? 'warn' : undefined;
  const levers = new Set<string>();
  const rows = handoff.rows.filter((r) => {
    if (r.rr === null || levers.has(r.lever)) return false;
    levers.add(r.lever);
    return true;
  });
  return (
    <div className="gp-st-plan" data-part="plan">
      <p className="gp-st-hero" data-part="hero" data-tone={tone}>
        <strong>{cash ? COPY.cashDelta(fmt.signed(detail.headline.value)) : COPY.planDelta(fmt.signed(delta))}</strong>
      </p>
      {net !== null && !cash && (
        <p className="gp-st-sub" data-part="net-line">
          {COPY.netFromTo(fmt.money(net.from), fmt.money(net.to))}
        </p>
      )}
      {!cash && delta < 0 && (
        <p className="gp-st-sub" data-part="lower">
          {COPY.lower}
        </p>
      )}
      <ul className="gp-st-rows" data-part="handoff" aria-label={COPY.stepPlan}>
        {rows.map((r) => (
          <li key={r.lever} data-lever={r.lever} data-kept={r.kept || undefined}>
            <span className="gp-st-chip">{r.lever}</span>
            <span className="gp-st-rowname" title={r.label}>
              {names.get(r.lever) ?? r.label}
            </span>
            {r.rate && (
              <span className="gp-st-rate">
                {r.kept ? pct0(r.from) : `${pct0(r.from)} → ${pct0(r.to)}`} {COPY.ofSpend}
              </span>
            )}
            <span className="gp-st-dollars">{r.kept || r.rr!.from === r.rr!.to ? fmt.money(r.rr!.to) : `${fmt.money(r.rr!.from)} → ${fmt.money(r.rr!.to)}`}</span>
            {r.kept && (
              <span className="gp-st-chip" data-part="kept">
                {COPY.kept}
              </span>
            )}
            {r.capped === 'max' && (
              <span className="gp-st-chip" data-tone="warn" data-part="capped">
                {COPY.capped(pct0(r.to))}
              </span>
            )}
            {r.capped === 'min' && (
              <span className="gp-st-chip" data-tone="warn" data-part="capped">
                {COPY.floor(pct0(r.to))}
              </span>
            )}
          </li>
        ))}
      </ul>
      {PlanExtra !== undefined && <PlanExtra tile={tile} {...rest} />}
      <Lines lines={handoff.warnings} kind="warn" />
      <Lines lines={handoff.unmapped} kind="note" />
    </div>
  );
}
