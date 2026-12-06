import type { LeversMonthlyView } from '@glidepath/api-contract';
import { MonthlyCurve } from '@glidepath/ui/charts/monthly';
import { GlassPanel } from '@glidepath/ui/glass';
import { COPY } from './copy';

export interface MonthlyPanelProps {
  monthly: LeversMonthlyView | undefined;
  /** Lever and family labels by key (tenant data). */
  labels: Readonly<Record<string, string>>;
  selected: string | null;
}

/**
 * 2027 by month: tier 2's `levers.monthly` (family areas, already summed) with the focused lever as the line. UAT-05
 * moved this per-lever chart from the Lever studio to Build's Tune step, beside the lever it follows.
 */
export function MonthlyPanel({ monthly, labels, selected }: MonthlyPanelProps) {
  return (
    <GlassPanel
      as="section"
      span={4}
      className="gp-wz-month"
      data-testid="wizard-monthly"
      header={{
        label: COPY.monthly,
        status: <span className="gp-wz-eyebrow">{COPY.perMonth}</span>,
        labelAs: 'h2',
      }}
      loading={monthly === undefined}
    >
      {monthly && (
        <MonthlyCurve
          series={monthly}
          selected={selected}
          labels={labels}
          title="Monthly savings in 2027 by lever family"
        />
      )}
    </GlassPanel>
  );
}
