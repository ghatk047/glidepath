import { Grid, GlassPanel } from '@glidepath/ui/glass';
import { BoundSlider, Value, useBindContext } from '../../bind';
import { useBundle, useMembers } from '../../data';
import { Controls } from '../vps/Controls';
import { OwnershipPanel } from '../vps/OwnershipPanel';
import { vpsCss } from '../vps/styles';
import { COPY, DIM, NODES, POLICY, VP } from './copyResult';
import { ResultStyles } from './resultStyles';

/** A labelled output read-out; the number is tier 2's. */
function Stat({ label, node, member = '' }: { label: string; node: string; member?: string }) {
  return (
    <div className="gp-wzr-stat" data-node={node} data-member={member || undefined}>
      <dt>{label}</dt>
      <dd>
        <Value node={node} member={member} format="money" />
      </dd>
    </div>
  );
}

function Funding() {
  return (
    <GlassPanel span={4} header={{ label: COPY.funding }} data-testid="wizard-funding">
      <div className="gp-wzr-stack">
        <BoundSlider variable={POLICY.otOutShare} />
        <dl className="gp-wzr-stats">
          <Stat label={COPY.onIt} node={NODES.otIt} />
          <Stat label={COPY.outsideIt} node={NODES.otOut} />
        </dl>
      </div>
    </GlassPanel>
  );
}

/** Head start (`g.head_start`); each lever's own start and ramp are set in the Lever studio (UAT-07). */
function Timing() {
  return (
    <GlassPanel span={4} header={{ label: COPY.timing }} data-testid="wizard-timing">
      <div className="gp-wzr-stack">
        <BoundSlider variable={POLICY.headStart} />
        <p className="gp-wzr-faint">{COPY.leverTiming}</p>
      </div>
    </GlassPanel>
  );
}

function Ownership() {
  const { tenant } = useBindContext();
  const members = useMembers(tenant);
  const bundle = useBundle(tenant);
  const dims = members.data?.dimensions;
  const active = (id: string) =>
    (Object.entries(dims ?? {}).find(([k]) => k === id)?.[1] ?? [])
      .filter((m) => m.active)
      .map((m) => ({ key: m.key as string, label: m.label }));
  const vps = active(VP.dim);
  const domains = active(DIM.domain);
  const step = bundle.data?.variables.find((v) => v.id === POLICY.domShare)?.step ?? undefined;
  return (
    <>
      <style href="glidepath-vps" precedence="glidepath">
        {vpsCss}
      </style>
      <div
        className="gp-wzr-own"
        data-testid="wizard-ownership"
      >
        <Controls />
        <Grid>
          <OwnershipPanel vps={vps} domains={domains} step={step} />
          <GlassPanel span={5} header={{ label: COPY.outlay }}>
            <ul className="gp-wzr-outlays" aria-label={COPY.outlay}>
              {vps.map((v) => (
                <li key={v.key} data-member={v.key}>
                  <span>{v.label}</span>
                  <span data-node={VP.outlay} data-member={v.key}>
                    <Value node={VP.outlay} member={v.key} format="money" />
                  </span>
                </li>
              ))}
            </ul>
          </GlassPanel>
        </Grid>
      </div>
    </>
  );
}

/**
 * Step 3 · Policy (WIZ-06; UAT-07): outside funding share, head start, VP ownership and method. The target moved to
 * Path (the solver's screen) and each lever's start and ramp to the Lever studio, so each setting has one home.
 * Every control is bound to its registry id; every number is tier 2's.
 */
export function StepPolicy() {
  return (
    <section data-wizard-step="3" aria-label={COPY.policy}>
      <ResultStyles />
      <Grid>
        <Funding />
        <Timing />
      </Grid>
      <Ownership />
    </section>
  );
}
