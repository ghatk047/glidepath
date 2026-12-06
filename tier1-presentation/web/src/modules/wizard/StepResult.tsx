import type { DimKey } from '@glidepath/api-contract';
import type { CSSProperties } from 'react';
import { Gauge, RingTile, vpColour } from '@glidepath/ui/charts/gauge';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { StatusChip } from '@glidepath/ui/hud';
import { Value, useBindContext, useNode, useVariable } from '../../bind';
import { useMembers } from '../../data';
import { gaugeMax } from '../cockpit/scale';
import { COPY, NODES, POLICY, VP } from './copyResult';
import { Odds } from './Odds';
import { ResultStyles } from './resultStyles';

const heroFormat = (v: number) => fmt.money(v).replace(/M$/, '');

function Stat({ label, node }: { label: string; node: string }) {
  return (
    <div className="gp-wzr-stat" data-node={node}>
      <dt>{label}</dt>
      <dd>
        <Value node={node} format={node === NODES.eps ? 'eps' : 'money'} />
      </dd>
    </div>
  );
}

function NetVsBar() {
  const net = useNode(NODES.net);
  const bar = useNode(NODES.bar);
  const target = useNode(NODES.target);
  const gap = useNode(NODES.gap);
  const absorb = useVariable(POLICY.absorb);
  return (
    <GlassPanel
      span={5}
      header={{ label: COPY.netVsBar }}
      loading={net.value === undefined}
      data-testid="wizard-net"
      className="gp-wzr-net"
    >
      <Gauge net={net.value} bar={bar.value} target={target.value} max={gaugeMax(bar.value, net.value)}>
        <span className="gp-gauge-hero gp-wzr-hero">
          <span data-node={NODES.net} data-value={net.value ?? undefined}>
            <Value node={NODES.net} format={heroFormat} />
          </span>
          <span className="gp-gauge-hero-unit" aria-hidden="true">
            M
          </span>
        </span>
        <span data-node={NODES.gap} data-value={gap.value ?? undefined}>
          <StatusChip gap={gap.value} />
        </span>
        <span className="gp-wzr-faint" data-node={NODES.coverage}>
          <Value node={NODES.coverage} format="pct" />
        </span>
      </Gauge>
      <p className="gp-wzr-parts" aria-label={COPY.barParts}>
        <span data-node={NODES.target}>
          <Value node={NODES.target} format="money" />
        </span>
        {' + '}
        <span data-node={NODES.headwinds} data-dim={absorb.value === 0 || undefined}>
          <Value node={NODES.headwinds} format="money" />
          {absorb.value === 0 ? <em className="gp-wzr-faint"> {COPY.notAbsorbed}</em> : null}
        </span>
        {' = '}
        <span data-node={NODES.bar}>
          <Value node={NODES.bar} format="money" />
        </span>
      </p>
    </GlassPanel>
  );
}

function VpTile({ vp, slot }: { vp: { key: string; label: string }; slot: number }) {
  const net = useNode(VP.net, vp.key);
  const bar = useNode(VP.bar, vp.key);
  const gap = useNode(VP.gap, vp.key);
  const colour = { '--gp-vp-colour': vpColour(slot) } as CSSProperties;
  return (
    <div className="gp-wzr-vp" data-member={vp.key} role="group" aria-label={vp.label}>
      <span className="gp-wzr-vp-name">
        <span className="gp-wzr-swatch" style={colour} aria-hidden="true" />
        {vp.label}
      </span>
      <RingTile value={net.value} max={bar.value} colour={slot} label={vp.label}>
        <span data-node={VP.net} data-member={vp.key} className="gp-wzr-vp-net">
          <Value node={VP.net} member={vp.key} format="money" />
        </span>
        <span className="gp-wzr-faint">
          <span data-node={VP.bar} data-member={vp.key}>
            <Value node={VP.bar} member={vp.key} format="money" />
          </span>
        </span>
      </RingTile>
      <span data-node={VP.gap} data-member={vp.key} data-value={gap.value ?? undefined}>
        <StatusChip gap={gap.value} />
      </span>
    </div>
  );
}

function VpSplit() {
  const { tenant } = useBindContext();
  const members = useMembers(tenant);
  const vps = (members.data?.dimensions[VP.dim as DimKey] ?? []).filter((m) => m.active);
  return (
    <GlassPanel span={7} header={{ label: COPY.vpSplit }} data-testid="wizard-vps">
      <div className="gp-wzr-vps">
        {vps.map((m, slot) => (
          <VpTile key={m.key} vp={{ key: m.key, label: m.label }} slot={slot} />
        ))}
      </div>
    </GlassPanel>
  );
}

function Risk() {
  return (
    <GlassPanel span={4} header={{ label: COPY.risk }} data-testid="wizard-risk">
      <dl className="gp-wzr-stats">
        <Stat label={COPY.riskAdjusted} node={NODES.risk} />
        <Stat label={COPY.gapRisk} node={NODES.gapRisk} />
        <Stat label={COPY.eps} node={NODES.eps} />
      </dl>
    </GlassPanel>
  );
}

/**
 * Step 4 · Result (WIZ-06): net against the bar (target + growth), the VP split, risk and Monte Carlo
 * odds: the plan's summary, under the running-total tape (UAT-03). The solver lives on Path (UAT-07).
 * Every number is a tier 2 node or solver metric.
 */
export function StepResult() {
  return (
    <section data-wizard-step="4" aria-label={COPY.result}>
      <ResultStyles />
      <Grid>
        <NetVsBar />
        <VpSplit />
        <Risk />
        <Odds />
      </Grid>
    </section>
  );
}
