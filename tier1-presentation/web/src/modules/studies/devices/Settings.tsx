import { useState } from 'react';
import { ApiError, type DeviceOption } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { dataKeys, useApiClient, useServerState } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { DEV, OPTION_LABEL, SHOWN_DEFAULTS } from './copy';
import { deviceParams, useDeviceSettings } from './params';
import { useRunDetail } from './useRunDetail';

const OPTIONS: readonly DeviceOption[] = ['buy', 'lease', 'daas'];
const HORIZONS = [3, 5] as const;
const FILLS = [0.9, 0.95, 0.99] as const;
/** Steps of the refresh-share stepper (a control's grid). */
const SHARE_STEP = 0.1;
const SHARE_MIN = 0.1;
const SHARE_MAX = 1;
const CYCLE_MIN = 2;
const CYCLE_MAX = 8;

const MINUS = '<path d="M6 12h12"/>';
const PLUS = '<path d="M12 6v12M6 12h12"/>';
const PLAY = '<path d="M8 5l11 7-11 7z"/>';

function Seg<T extends number>({ label, value, options, text, onPick }: { label: string; value: T; options: readonly T[]; text: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <div className="gp-dv-row" role="group" aria-label={label}>
      <span className="gp-dv-label">{label}</span>
      <span className="gp-dv-seg">
        {options.map((o) => (
          <button key={o} type="button" aria-pressed={o === value} onClick={() => onPick(o)}>
            {text(o)}
          </button>
        ))}
      </span>
    </div>
  );
}

function Stepper({ label, text, onMinus, onPlus, minusOff, plusOff }: { label: string; text: string; onMinus: () => void; onPlus: () => void; minusOff?: boolean; plusOff?: boolean }) {
  return (
    <span className="gp-dv-step" role="group" aria-label={label}>
      <button type="button" aria-label={`${label} down`} disabled={minusOff} onClick={onMinus}>
        <Icon paths={MINUS} />
      </button>
      <output>{text}</output>
      <button type="button" aria-label={`${label} up`} disabled={plusOff} onClick={onPlus}>
        <Icon paths={PLUS} />
      </button>
    </span>
  );
}

const num = (v: string): number | undefined => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

/**
 * Devices, step 2: four controls and one action. Horizon, options, spares fill and the largest refresh share a year are
 * always visible; the rest sits behind More. Nothing is computed here: Run sends what was chosen and tier 2 answers.
 */
export function DevicesSettings({ tile, scenarioId, go, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const serverState = useServerState();
  const [s, set] = useDeviceSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRunDetail(tenant, tile.run?.runId);
  const hasData = tile.ready;
  const options = s.options ?? [...OPTIONS];
  const share = s.share ?? SHOWN_DEFAULTS.share;

  const toggle = (o: DeviceOption) => {
    const next = options.includes(o) ? options.filter((x) => x !== o) : OPTIONS.filter((x) => x === o || options.includes(x));
    if (next.length > 0) set({ options: next });
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.solverRunQuick({ params: { tenant }, body: { scenarioId: scenarioId as never, spec: { problem: 'device_lifecycle', params: deviceParams(s, hasData) } } });
      await serverState.invalidate(dataKeys.studies(tenant, scenarioId as never));
      go('result');
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : DEV.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gp-dv-set" data-part="settings">
      <Seg label={DEV.horizon} value={s.horizon ?? SHOWN_DEFAULTS.horizon} options={HORIZONS} text={(v) => DEV.years(v)} onPick={(v) => set({ horizon: v })} />
      <div className="gp-dv-row" role="group" aria-label={DEV.options}>
        <span className="gp-dv-label">{DEV.options}</span>
        <span className="gp-dv-chips">
          {OPTIONS.map((o) => (
            <button key={o} type="button" className="gp-dv-chip" aria-pressed={options.includes(o)} onClick={() => toggle(o)}>
              {OPTION_LABEL[o]}
            </button>
          ))}
        </span>
      </div>
      <Seg label={DEV.spares} value={s.fill ?? SHOWN_DEFAULTS.fill} options={FILLS} text={(v) => fmt.pct(v, { digits: 0 })} onPick={(v) => set({ fill: v })} />
      <div className="gp-dv-row">
        <span className="gp-dv-label">{DEV.maxRefresh}</span>
        <Stepper
          label={DEV.maxRefresh}
          text={fmt.pct(share, { digits: 0 })}
          minusOff={share <= SHARE_MIN + 1e-9}
          plusOff={share >= SHARE_MAX - 1e-9}
          onMinus={() => set({ share: Math.max(SHARE_MIN, Math.round((share - SHARE_STEP) * 10) / 10) })}
          onPlus={() => set({ share: Math.min(SHARE_MAX, Math.round((share + SHARE_STEP) * 10) / 10) })}
        />
      </div>
      <details className="gp-dv-more">
        <summary>{DEV.more}</summary>
        <div className="gp-dv-more-body">
          <label className="gp-dv-field">
            <span>{DEV.discount}</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" max="0.3" placeholder="—" value={s.discountRate ?? ''} onChange={(e) => set({ discountRate: num(e.target.value) })} />
          </label>
          <label className="gp-dv-field">
            <span>{DEV.energy}</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" placeholder="—" value={s.energyPrice ?? ''} onChange={(e) => set({ energyPrice: num(e.target.value) })} />
          </label>
          <label className="gp-dv-field">
            <span>{DEV.downtime}</span>
            <input type="number" inputMode="decimal" step="1" min="0" placeholder="—" value={s.loadedHourly ?? ''} onChange={(e) => set({ loadedHourly: num(e.target.value) })} />
          </label>
          {last.detail !== null && (
            <ul className="gp-dv-cycles" aria-label={DEV.cycles}>
              {last.detail.classes.slice(0, 8).map((c) => {
                const v = s.cycles?.[c.class] ?? c.today.cycle;
                return (
                  <li key={c.class}>
                    <span className="gp-st-icon" aria-hidden="true">
                      <Icon paths={c.icon} />
                    </span>
                    <span>{c.label}</span>
                    <Stepper
                      label={`${c.label} cycle`}
                      text={DEV.years(v)}
                      minusOff={v <= CYCLE_MIN}
                      plusOff={v >= CYCLE_MAX}
                      onMinus={() => set({ cycles: { ...s.cycles, [c.class]: v - 1 } })}
                      onPlus={() => set({ cycles: { ...s.cycles, [c.class]: v + 1 } })}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </details>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
      <div className="gp-dv-act">
        <button type="button" className="gp-st-btn" data-primary data-part="run" disabled={!canWrite || busy} onClick={() => void run()}>
          <Icon paths={PLAY} /> {busy ? DEV.running : DEV.run}
        </button>
      </div>
    </div>
  );
}
