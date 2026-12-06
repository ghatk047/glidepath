import { fmt } from '@glidepath/ui/format';
import { Icon } from '../../../global/shell/modules';
import { useBindContext } from '../../../bind';
import type { StudyStepProps } from '../registry';
import { SLB } from './copy';
import { useRunDetail } from './useRunDetail';

const MONEY_DIGITS = 0;
const WARN = '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>';

/**
 * Leaseback, under the shared Plan step: the cash input the study adds to (`$300M → $389M`), the leverage before and after
 * (the plan's net is unchanged by design: this is financing), and the lease payments as a warning, because they are shown
 * and not written to the plan.
 */
export function LeasebackPlanExtra({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { detail } = useRunDetail(tenant, tile.run?.runId);
  if (detail === null) return null;
  const cash = detail.handoff.rows.find((r) => r.var === 'corp.slb');
  const lease = detail.kpis.find((k) => k.id === 'lease');
  return (
    <div className="gp-sb-plan" data-part="slb-extra">
      {cash !== undefined && (
        <ul className="gp-st-rows" aria-label={SLB.lever}>
          <li data-lever="SLB">
            <span className="gp-st-chip">{SLB.lever}</span>
            <span className="gp-st-rowname" title={cash.label}>
              {SLB.proceeds}
            </span>
            <span className="gp-st-dollars">
              {fmt.money(cash.from, { digits: MONEY_DIGITS })} → <strong>{fmt.money(cash.to, { digits: MONEY_DIGITS })}</strong>
            </span>
          </li>
        </ul>
      )}
      {detail.leverage !== null && (
        <p className="gp-st-sub" data-part="leverage-line">
          {SLB.leverageLine(fmt.mult(detail.leverage.before), fmt.mult(detail.leverage.after))}
        </p>
      )}
      {lease !== undefined && lease.value > 0 && (
        <ul className="gp-st-lines" data-part="lease-warn" data-kind="warn">
          <li>
            <Icon paths={WARN} />
            {SLB.leaseNotIn(fmt.money(lease.value))}
          </li>
        </ul>
      )}
    </div>
  );
}
