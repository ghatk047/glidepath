import type { LeversFamiliesView } from '@glidepath/api-contract';
import { Pie } from '@glidepath/ui/charts/pie';
import { GlassPanel } from '@glidepath/ui/glass';
import { leverGroups } from './groups';

/**
 * Savings by category, annualised (UAT-05, replacing "2027 by month"): one slice per broad category, its run-rate
 * (Σ `lev.rr`) and share of `res.tot_rr` as tier 2's `levers.families` view sends them. Expandable like every panel.
 */
export function SavingsPie({ families }: { families: LeversFamiliesView | undefined }) {
  const groups = families ? leverGroups(families) : [];
  const slices = groups.map((g) => ({
    key: g.key,
    label: g.label,
    value: g.runRate ?? g.value,
    share: g.runRateShare ?? 0,
  }));
  return (
    <GlassPanel
      as="section"
      span={3}
      className="gp-lv-pie"
      data-testid="levers-pie"
      header={{ label: 'Savings by category · annualised', labelAs: 'h2' }}
      loading={families === undefined}
    >
      {families && (
        <Pie
          slices={slices}
          total={families.runRateTotal}
          totalLabel="run-rate"
          title="Run-rate savings by lever category"
        />
      )}
    </GlassPanel>
  );
}
