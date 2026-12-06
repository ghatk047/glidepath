import { useMemo, type CSSProperties } from 'react';
import { DimKey, type LeversFamiliesView } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { Toggle } from '@glidepath/ui/inputs/controls';
import { Value, useBindContext, useNode, useVariable, useView } from '../../bind';
import { useMembers } from '../../data';
import { leverGroups, leverTags, showGroupTotal } from '../levers/groups';
import { COPY } from './copy';
import { wizardStore } from './store';

const LEVER_DIM = DimKey.parse('lever');

/** Lever names: the `lever` members' labels, tenant data, never literals. */
export function useLeverLabels(): Readonly<Record<string, string>> {
  const { tenant } = useBindContext();
  const members = useMembers(tenant);
  const leverMembers = members.data?.dimensions[LEVER_DIM];
  return useMemo(() => {
    const out: Record<string, string> = {};
    for (const m of leverMembers ?? []) out[m.key] = m.label;
    return out;
  }, [leverMembers]);
}

interface RowProps {
  lever: string;
  label: string;
  /** Tier 2's sub-family tag of the lever (`SI`, `avoidance`), if any. */
  tag: string | undefined;
  scaleMax: number | undefined;
}

/** One lever: `lev.on` toggle, name and sub-family tag (focus + go to Tune), in-year bar and value, confidence. */
function LeverRow({ lever, label, tag, scaleMax }: RowProps) {
  const on = useVariable('lev.on', lever);
  const iy = useNode('lev.iy', lever);
  const isOn = on.value !== 0;
  const style = { '--value': iy.value ?? 0, '--max': scaleMax ?? 1 } as CSSProperties;
  return (
    <li
      className="gp-wz-row"
      data-off={!isOn || undefined}
      data-stale={on.stale || iy.stale || undefined}
    >
      <Toggle
        variableId="lev.on"
        label={`${label} on`}
        value={isOn}
        disabled={on.value === undefined}
        onChange={(next) => void on.commit(next ? 1 : 0).catch(() => undefined)}
      />
      <span className="gp-wz-main">
        <span className="gp-wz-namerow">
          <button
            type="button"
            className="gp-wz-name"
            data-lever={lever}
            title={label}
            onClick={() => {
              const w = wizardStore.getState();
              w.setFocusLever(lever);
              w.setStep(2);
            }}
          >
            {label}
          </button>
          {tag ? (
            <span className="gp-wz-tag" data-lever-tag={tag}>
              {tag}
            </span>
          ) : null}
        </span>
        <span className="gp-wz-bar" aria-hidden="true">
          <i style={style} />
        </span>
      </span>
      <Value node="lev.iy" member={lever} format="money" className="gp-wz-iy" />
      <Value node="lev.conf" member={lever} format="pct" className="gp-wz-conf" />
    </li>
  );
}

/** The bar list on the right: one bar per broad category (tier 2's groups and totals), then the total. */
function FamilyBars({ families }: { families: LeversFamiliesView }) {
  return (
    <>
      {leverGroups(families).map((g) => {
        const style = { '--value': g.value, '--max': families.total } as CSSProperties;
        return (
          <div key={g.key} className="gp-wz-fam-row" data-family={g.key}>
            <div className="gp-wz-fam-head">
              <span>{g.label}</span>
              <span data-family-total={g.key} data-value={g.value}>
                {fmt.money(g.value)}
              </span>
            </div>
            <span className="gp-wz-fam-bar" aria-hidden="true">
              <i style={style} />
            </span>
          </div>
        );
      })}
      <div className="gp-wz-total" data-node="res.tot_iy">
        <span className="gp-wz-eyebrow">{COPY.total}</span>
        <Value node="res.tot_iy" format="money" />
      </div>
    </>
  );
}

/**
 * Step 1 · Levers: every lever under its broad category (tier 2's `levers.families` groups, one total each, shown
 * only when the group holds more than one lever), with its sub-family tag and on/off switch. Groups, totals, tags and
 * the in-year bar scale are tier 2's views; nothing is counted here.
 */
export function StepLevers() {
  const families = useView('levers.families', {});
  const scale = useView('levers.scale', {});
  const labels = useLeverLabels();
  const loading = families.payload === undefined;
  const tags = useMemo(() => (families.payload ? leverTags(families.payload) : new Map<string, string>()), [families.payload]);
  return (
    <section data-wizard-step="1" aria-label="Step 1">
      <Grid>
        <GlassPanel
          as="section"
          span={8}
          className="gp-wz-levers"
          header={{ label: COPY.levers, labelAs: 'h2' }}
          loading={loading}
        >
          {families.payload &&
            leverGroups(families.payload).map((g) => (
              <div key={g.key} className="gp-wz-group" role="group" aria-label={g.label} data-lever-group={g.key}>
                <div className="gp-wz-family">
                  <h3 className="gp-wz-eyebrow">{g.label}</h3>
                  {showGroupTotal(g) ? (
                    <span className="gp-wz-eyebrow" data-group-total={g.key} data-value={g.value}>
                      {fmt.money(g.value)}
                    </span>
                  ) : null}
                </div>
                <ul className="gp-wz-list">
                  {g.levers.map((lever) => (
                    <LeverRow
                      key={lever}
                      lever={lever}
                      label={labels[lever] ?? lever}
                      tag={tags.get(lever)}
                      scaleMax={scale.payload?.max}
                    />
                  ))}
                </ul>
              </div>
            ))}
        </GlassPanel>
        <GlassPanel
          as="section"
          span={4}
          header={{ label: COPY.families, labelAs: 'h2' }}
          loading={loading}
        >
          {families.payload && <FamilyBars families={families.payload} />}
        </GlassPanel>
      </Grid>
    </section>
  );
}
