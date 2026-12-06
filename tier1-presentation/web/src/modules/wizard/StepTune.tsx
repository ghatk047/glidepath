import { useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import { MONTH_NAMES } from '@glidepath/ui/charts/monthly';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { formatByUnit } from '@glidepath/ui/inputs/slider';
import { Value, useBindContext, useVariable, useView } from '../../bind';
import { useBundle } from '../../data';
import { COPY, leverPrefix } from './copy';
import { MonthlyPanel } from './MonthlyPanel';
import { useWizard, wizardStore } from './store';
import { useLeverLabels } from './StepLevers';

/** A chosen lever: renders only while `lev.on` is 1; click focuses it. */
function ChosenRow({ lever, label, focused }: { lever: string; label: string; focused: boolean }) {
  const on = useVariable('lev.on', lever);
  if (on.value !== 1) return null;
  return (
    <li className="gp-wz-pick-row" data-on={focused || undefined}>
      <button
        type="button"
        className="gp-wz-pick"
        data-lever={lever}
        aria-pressed={focused}
        onClick={() => wizardStore.getState().setFocusLever(lever)}
      >
        <span title={label}>{label}</span>
      </button>
      {/* outside the button: the value may open the trace drawer (no nested interactive controls) */}
      <Value node="lev.iy" member={lever} format="money" className="gp-wz-pick-iy" />
    </li>
  );
}

/** One setting of the lever, read only: the registry label and the value tier 2 holds, formatted by its unit. */
function Setting({ id, member = '' }: { id: string; member?: string }) {
  const v = useVariable(id, member);
  const d = v.definition;
  const text =
    typeof v.value === 'number' && d ? formatByUnit(v.value, d.unit, d.step ?? 1, d.percentScale) : '—';
  return (
    <div className="gp-wz-setting" data-variable-id={id} data-member={member || undefined} data-stale={v.stale || undefined}>
      <dt title={d?.label}>{d?.label ?? id}</dt>
      <dd data-value={typeof v.value === 'number' ? v.value : undefined}>{text}</dd>
    </div>
  );
}

/** Start month and ramp of the lever (`lev.start`, `lev.ramp`), read only. */
function Timing({ lever }: { lever: string }) {
  const start = useVariable('lev.start', lever);
  const ramp = useVariable('lev.ramp', lever);
  const month = typeof start.value === 'number' ? MONTH_NAMES[start.value - 1] : undefined;
  return (
    <>
      <div className="gp-wz-setting" data-variable-id="lev.start" data-member={lever}>
        <dt>{COPY.start}</dt>
        <dd data-value={typeof start.value === 'number' ? start.value : undefined}>{month ?? '—'}</dd>
      </div>
      <div className="gp-wz-setting" data-variable-id="lev.ramp" data-member={lever}>
        <dt>{COPY.ramp}</dt>
        <dd data-value={typeof ramp.value === 'number' ? ramp.value : undefined}>
          {typeof ramp.value === 'number' ? COPY.months(ramp.value) : '—'}
        </dd>
      </div>
    </>
  );
}

/** The focused lever: what it gives, its settings as tier 2 holds them, and the way to the Lever studio to tune it. */
function Detail({ lever, label }: { lever: string; label: string }) {
  const { tenant, scenarioId } = useBindContext();
  const bundle = useBundle(tenant);
  const params = useMemo(
    () =>
      (bundle.data?.variables ?? []).filter(
        (v) => v.id.startsWith(leverPrefix(lever)) && v.ui.control === 'slider',
      ),
    [bundle.data, lever],
  );
  // decisions first, then the estimates, each in the registry's order
  const ordered = [...params.filter((v) => v.kind === 'decision'), ...params.filter((v) => v.kind !== 'decision')];
  return (
    <GlassPanel
      as="section"
      span={5}
      header={{ label, labelAs: 'h2' }}
      className="gp-wz-tune"
      data-lever-detail={lever}
    >
      <div className="gp-wz-kpis">
        <div className="gp-wz-kpi" data-hero="true">
          <span className="gp-wz-eyebrow">{COPY.inYear}</span>
          <Value node="lev.iy" member={lever} format="money" />
        </div>
        <div className="gp-wz-kpi">
          <span className="gp-wz-eyebrow">{COPY.runRate}</span>
          <Value node="lev.rr" member={lever} format="money" />
        </div>
        <div className="gp-wz-kpi">
          <span className="gp-wz-eyebrow">{COPY.oneTime}</span>
          <Value node="lev.ot" member={lever} format="money" />
        </div>
      </div>
      <h3 className="gp-wz-eyebrow">{COPY.settings}</h3>
      <dl className="gp-wz-settings">
        {ordered.map((v) => (
          <Setting key={v.id} id={v.id} />
        ))}
        <Setting id="lev.conf" member={lever} />
        <Timing lever={lever} />
      </dl>
      <div className="gp-wz-studio">
        <p className="gp-wz-empty">{COPY.tuneHint}</p>
        <Link
          to="/$tenant/$scenario/$module"
          params={{ tenant, scenario: scenarioId, module: 'levers' }}
          search={{ lever }}
          className="gp-wz-btn"
          data-variant="primary"
          data-wizard-studio={lever}
        >
          {COPY.tuneIn}
        </Link>
      </div>
    </GlassPanel>
  );
}

/**
 * Step 2 · Tune (UAT-07): the levers chosen in step 1 (`lev.on` = 1), the focused one's yield and settings, and its
 * 2027 month by month. A lever is tuned in one place only, the Lever studio (`levers?lever=`), so the settings here
 * are read-outs with a link there; the per-lever month chart moved here from the studio.
 */
export function StepTune() {
  const families = useView('levers.families', {});
  const monthly = useView('levers.monthly', {});
  const labels = useLeverLabels();
  const focus = useWizard((s) => s.focusLever);
  const order: readonly string[] = families.payload?.families.flatMap((f) => f.levers) ?? [];
  const shown = focus !== null && order.includes(focus) ? focus : (order[0] ?? null);
  const familyLabels = useMemo(() => {
    const out: Record<string, string> = { ...labels };
    for (const f of families.payload?.families ?? []) out[f.key] = f.label;
    return out;
  }, [labels, families.payload]);
  return (
    <section data-wizard-step="2" aria-label="Step 2">
      <Grid>
        <GlassPanel
          as="section"
          span={3}
          header={{ label: COPY.chosen, labelAs: 'h2' }}
          loading={families.payload === undefined}
        >
          <ul className="gp-wz-chosen">
            {order.map((lever) => (
              <ChosenRow
                key={lever}
                lever={lever}
                label={labels[lever] ?? lever}
                focused={lever === shown}
              />
            ))}
          </ul>
        </GlassPanel>
        {shown !== null ? (
          <Detail key={shown} lever={shown} label={labels[shown] ?? shown} />
        ) : (
          <GlassPanel as="section" span={5} header={{ label: COPY.levers, labelAs: 'h2' }} loading />
        )}
        <MonthlyPanel monthly={monthly.payload} labels={familyLabels} selected={shown} />
      </Grid>
    </section>
  );
}
