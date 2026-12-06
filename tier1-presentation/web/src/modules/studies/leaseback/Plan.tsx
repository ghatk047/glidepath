import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import type { StudyStepProps } from '../registry';
import { SLB } from './copy';
import { useRunDetail } from './useRunDetail';

const FROM_TO_DIGITS = 0;

/**
 * Leaseback, step 4: the cash input the study adds to, `from → to` in tier 2's labels, then the net debt before and after
 * (the plan's net is unchanged by design: this is financing) and what is shown but not written.
 */
export function LeasebackPlan({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { detail } = useRunDetail(tenant, tile.run?.runId);
  if (detail === null) return null;
  const { rows, warnings, unmapped } = detail.handoff;
  const cov = detail.covenant;
  return (
    <div className="gp-dv-plan" data-part="handoff">
      <ul aria-label={SLB.lever}>
        {rows.map((r) => (
          <li key={r.var} data-lever={r.lever}>
            <span className="gp-st-chip">{SLB.lever}</span>
            <span className="gp-dv-rowname" title={r.label}>
              {r.label}
            </span>
            <span className="gp-dv-delta">
              {fmt.money(r.from, { digits: FROM_TO_DIGITS })} → <strong>{fmt.money(r.to, { digits: FROM_TO_DIGITS })}</strong>
            </span>
          </li>
        ))}
        {cov !== null && (
          <li data-part="net-debt">
            <span className="gp-st-chip">{SLB.netDebt}</span>
            <span className="gp-dv-rowname">{SLB.netDebt}</span>
            <span className="gp-dv-delta">
              {fmt.money(cov.netDebt, { digits: FROM_TO_DIGITS })} → <strong>{fmt.money(cov.netDebtAfter, { digits: FROM_TO_DIGITS })}</strong>
            </span>
          </li>
        )}
      </ul>
      {[...warnings, ...unmapped].map((w) => (
        <p key={w} className="gp-st-note">
          {w}
        </p>
      ))}
    </div>
  );
}
