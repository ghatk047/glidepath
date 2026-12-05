import type { CSSProperties } from 'react';
import { GlassPanel } from '@glidepath/ui/glass';
import { StatusChip } from '@glidepath/ui/hud';
import { Value, useNode } from '../../bind';
import { COPY } from './copy';

const T = COPY.tape;

function Term({ id, label, node }: { id: string; label: string; node: string }) {
  return (
    <span className="gp-wz-term" data-term={id} data-node={node}>
      <span className="gp-wz-eyebrow">{label}</span>
      <Value node={node} format="money" />
    </span>
  );
}

const Op = ({ id, children }: { id: string; children: string }) => (
  <span className="gp-wz-op" data-op={id} aria-hidden="true">
    {children}
  </span>
);

/**
 * The running total, a calculator tape on the Result step (UAT-03: the money headline shows only on the plan's
 * summary): In-year − One-time = Net vs Bar, the gap chip and a meter. All three terms and the gap are tier 2's
 * nodes (no arithmetic here); `Value` rolls and flashes each one as it is recalculated. The solver ("Find a path")
 * lives on Path (UAT-07).
 */
export function Tape() {
  const net = useNode('res.net');
  const bar = useNode('res.bar');
  const gap = useNode('res.gap');
  const meter = { '--value': net.value ?? 0, '--max': bar.value ?? 1 } as CSSProperties;

  return (
    <GlassPanel
      as="section"
      level={2}
      padding="none"
      className="gp-wz-tape"
      data-wizard-tape
      aria-label={T.label}
    >
      <Term id="inyear" label={T.inYear} node="res.tot_iy" />
      <Op id="minus">{T.minus}</Op>
      <Term id="onetime" label={T.oneTime} node="res.tot_ot_it" />
      <Op id="equals">{T.equals}</Op>
      <Term id="net" label={T.net} node="res.net" />
      <Op id="vs">{T.vs}</Op>
      <Term id="bar" label={T.bar} node="res.bar" />
      <span data-node="res.gap" data-value={gap.value ?? undefined}>
        <StatusChip gap={gap.value} />
      </span>
      <span className="gp-wz-meter" aria-hidden="true">
        <i style={meter} />
      </span>
    </GlassPanel>
  );
}
