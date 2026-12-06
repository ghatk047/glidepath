import type { ReactNode } from 'react';
import { Gauge } from '@glidepath/ui/charts/gauge';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel, Skeleton } from '@glidepath/ui/glass';
import { StatusChip } from '@glidepath/ui/hud';
import { Value, useNode } from '../../bind';
import { COPY, NET_NODES } from './copy';
import { gaugeMax } from './scale';

export interface NetSavingsPanelProps {
  /** Panel label year (`CY27`) from the tenant row. */
  year: string | null;
  /** The year the run-rate is read in, from the tenant row. */
  runRateYear: number | null;
  /** Scenario chip (`Balanced`, `· edited`). */
  status?: ReactNode;
  /** The net after lever overlap (LIX-01), under the stats; tier 2's number. */
  adjusted?: ReactNode;
}

/** The hero number without its unit; the unit is drawn smaller beside it (render: `$119.3`M). */
const heroFormat = (v: number) => fmt.money(v).replace(/M$/, '');

/**
 * "of $143.0M bar": the bar is `res.bar`, read only (UAT-07: the target is set on Path, the solver's screen; the
 * Cockpit shows where it stands). Its value opens the trace like any output.
 */
function BarTarget() {
  const bar = useNode(NET_NODES.bar);
  return (
    <span
      className="gp-cockpit-bar"
      data-node={NET_NODES.bar}
      data-value={typeof bar.value === 'number' ? bar.value : undefined}
      data-stale={bar.stale || undefined}
    >
      <Value node={NET_NODES.bar} format="money" />
    </span>
  );
}

function Stat({ label, node }: { label: string; node: string }) {
  return (
    <div className="gp-cockpit-stat" data-node={node}>
      <dt>{label}</dt>
      <dd>
        <Value node={node} format="money" />
      </dd>
    </div>
  );
}

/**
 * Net savings (5 cols): 270° gauge (net fill, bar notch, target notch), hero `res.net`, "of
 * `res.bar` bar" (edits the target), gap chip `res.gap`; stat row `res.risk`, `res.tot_rr`,
 * `res.tot_ot_it`. Every number is the session's; nothing is computed here.
 */
export function NetSavingsPanel({ year, runRateYear, status, adjusted }: NetSavingsPanelProps) {
  const net = useNode(NET_NODES.net);
  const bar = useNode(NET_NODES.bar);
  const target = useNode(NET_NODES.target);
  const gap = useNode(NET_NODES.gap);
  const loading = net.value === undefined;

  return (
    <GlassPanel
      span={5}
      className="gp-cockpit-net"
      data-testid="cockpit-net"
      header={{
        label: year ? COPY.netLabel(year) : <Skeleton size="label" width="40%" />,
        status,
      }}
      loading={loading}
    >
      <Gauge
        net={net.value}
        bar={bar.value}
        target={target.value}
        max={gaugeMax(bar.value, net.value)}
      >
        <span className="gp-gauge-hero gp-cockpit-hero" data-stale={net.stale || undefined}>
          <Value node={NET_NODES.net} format={heroFormat} className="gp-cockpit-hero-value" />
          <span className="gp-gauge-hero-unit" aria-hidden="true">
            M
          </span>
        </span>
        <span className="gp-cockpit-of">
          {COPY.of} <BarTarget /> {COPY.bar}
        </span>
        <span data-node={NET_NODES.gap} data-value={gap.value ?? undefined}>
          <StatusChip gap={gap.value} />
        </span>
      </Gauge>
      <dl className="gp-cockpit-stats">
        <Stat label={COPY.risk} node={NET_NODES.risk} />
        <Stat label={COPY.runRate(runRateYear)} node={NET_NODES.runRate} />
        <Stat label={COPY.oneTimeIt} node={NET_NODES.oneTimeIt} />
      </dl>
      {adjusted}
    </GlassPanel>
  );
}
