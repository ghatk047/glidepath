import type { BundleResponse } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { MONTH_NAMES } from '@glidepath/ui/charts/monthly';
import { Dial } from '@glidepath/ui/inputs/controls';
import { BoundEditable, BoundSlider, Value, useGhosts, useVariable } from '../../bind';
import { LeverQuality, type QualityData } from '../quality';

export interface LeverDetailProps {
  lever: string;
  label: string;
  /** Family label from `levers.families` (the chip "Technology"). */
  family: string | undefined;
  /** `hypothesis` attribute of the lever member, when tier 2 sends it. */
  hypothesis: string | undefined;
  variables: BundleResponse['variables'] | undefined;
  /** Savings quality (SQW-01): the lever's four shares; the row is left out without it. */
  quality?: QualityData;
}

/** Scenario keys whose values show as ghost ticks (inventory #7). */
const GHOSTS = ['C', 'D'] as const;

/** `lev.conf` as a Dial (#11): the default tick is the Balanced preset's value. */
function ConfidenceDial({ lever }: { lever: string }) {
  const conf = useVariable('lev.conf', lever);
  const ghost = useGhosts('lev.conf', lever, ['C']);
  const d = conf.definition;
  if (!d || d.min === null || d.max === null || d.step === null || typeof conf.value !== 'number') {
    return null;
  }
  return (
    <div className="gp-lv-conf" data-stale={conf.stale || undefined}>
      <Dial
        variableId="lev.conf"
        label="Confidence"
        value={conf.value}
        min={d.min}
        max={d.max}
        step={d.step}
        defaultValue={ghost[0]?.value ?? conf.value}
        format={(n) => fmt.pct(n)}
        onChange={(n) => conf.preview(n)}
        onCommit={(n) => void conf.commit(n).catch(() => undefined)}
      />
    </div>
  );
}

/**
 * Timing: `lev.start` select and `lev.ramp`. UAT-05: the lever's month-by-month chart moved to Build's Tune step,
 * so the studio keeps only the two settings.
 */
function Timing({ lever }: { lever: string }) {
  const start = useVariable('lev.start', lever);
  return (
    <section className="gp-lv-timing" aria-label="Timing" data-stale={start.stale || undefined}>
      <div className="gp-lv-timing-head">
        <h3 className="gp-lv-eyebrow">Timing · 2027</h3>
        <label className="gp-lv-eyebrow" htmlFor={`gp-lv-start-${lever}`}>
          Start
        </label>
        <select
          id={`gp-lv-start-${lever}`}
          className="gp-lv-select"
          data-variable-id="lev.start"
          value={typeof start.value === 'number' ? String(start.value) : ''}
          disabled={typeof start.value !== 'number'}
          onChange={(e) => void start.commit(Number(e.target.value)).catch(() => undefined)}
        >
          {typeof start.value !== 'number' && <option value="" />}
          {MONTH_NAMES.map((name, i) => (
            <option key={name} value={String(i + 1)}>
              {name}
            </option>
          ))}
        </select>
        <span className="gp-lv-eyebrow">
          ramp <BoundEditable variable="lev.ramp" member={lever} />
        </span>
      </div>
    </section>
  );
}

/**
 * The selected lever's detail, the one editor of a lever's settings (UAT-07): chips, yield, the confidence dial
 * (UAT-06: click or drag it), one slider per `lev.<Lxx>.*` parameter, start month and ramp, hypothesis. It sits in
 * the middle card beside its category's levers (UAT-05).
 */
export function LeverDetail({
  lever,
  label,
  family,
  hypothesis,
  variables,
  quality,
}: LeverDetailProps) {
  // One slider per `lev.Lxx.*` parameter in the registry (ids verbatim, order as tier 2 sent).
  const params = (variables ?? []).filter(
    (v) => v.id.startsWith(`lev.${lever}.`) && v.ui.control === 'slider',
  );
  return (
    <div className="gp-lv-detail" data-lever-detail={lever}>
      <div className="gp-lv-chips">
        <span className="gp-lv-chip" data-chip="id">
          {lever}
        </span>
        {family !== undefined && (
          <span className="gp-lv-chip" data-chip="category">
            {family}
          </span>
        )}
        <span className="gp-lv-chip" data-chip="confidence" data-tone="accent">
          Confidence <Value node="lev.conf" member={lever} format="pct" />
        </span>
      </div>
      <h3 className="gp-lv-title">{label}</h3>
      <div className="gp-lv-kpis">
        <div className="gp-lv-kpi" data-hero="true">
          <span className="gp-lv-eyebrow">In-year</span>
          <Value node="lev.iy" member={lever} format="money" />
        </div>
        <div className="gp-lv-kpi">
          <span className="gp-lv-eyebrow">Run-rate</span>
          <Value node="lev.rr" member={lever} format="money" />
        </div>
        <div className="gp-lv-kpi">
          <span className="gp-lv-eyebrow">One-time</span>
          <Value node="lev.ot" member={lever} format="money" />
        </div>
      </div>
      <ConfidenceDial lever={lever} />
      <div className="gp-lv-sliders">
        {params.map((p) => (
          <BoundSlider key={p.id} variable={p.id} ghosts={GHOSTS} />
        ))}
      </div>
      <Timing lever={lever} />
      {quality && <LeverQuality lever={lever} quality={quality} />}
      {hypothesis !== undefined && hypothesis !== '' && <p className="gp-lv-hyp">{hypothesis}</p>}
    </div>
  );
}
