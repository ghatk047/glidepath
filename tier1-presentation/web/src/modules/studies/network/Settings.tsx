import { useState } from 'react';
import { ApiError, type NetworkTier } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { dataKeys, useApiClient, useServerState } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { LATENCY, NET, SHOWN_DEFAULTS, TIER_LABEL } from './copy';
import { networkParams, useNetworkSettings } from './params';
import { useRunDetail } from './useRunDetail';

const TIERS: readonly NetworkTier[] = ['gold', 'silver', 'bronze'];
const CARRIERS_MIN = 1;
const CARRIERS_MAX = 5;
/** Steps of the carrier-cap stepper (a control's grid). */
const CAP_STEP = 0.1;
const CAP_MIN = 0.2;
const CAP_MAX = 1;

const MINUS = '<path d="M6 12h12"/>';
const PLUS = '<path d="M12 6v12M6 12h12"/>';
const PLAY = '<path d="M8 5l11 7-11 7z"/>';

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
 * Network, step 2: three controls and one action. Redundancy per site type, the most carriers one design may use, and how
 * tight the latency targets are. The site types come from the last result (tier 2 names them); the rest sits behind More.
 * Nothing is computed here: Run sends what was chosen and tier 2 answers.
 */
export function NetworkSettings({ tile, scenarioId, go, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const serverState = useServerState();
  const [s, set] = useNetworkSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRunDetail(tenant, tile.run?.runId);
  const kinds = last.detail?.kinds ?? [];
  const max = s.maxCarriers ?? SHOWN_DEFAULTS.maxCarriers;
  const scale = s.latencyScale ?? SHOWN_DEFAULTS.latencyScale;
  const cap = s.carrierCap ?? SHOWN_DEFAULTS.carrierCap;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.solverRunQuick({ params: { tenant }, body: { scenarioId: scenarioId as never, spec: { problem: 'network_design', params: networkParams(s, tile.ready) } } });
      await serverState.invalidate(dataKeys.studies(tenant, scenarioId as never));
      go('result');
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : NET.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gp-dv-set" data-part="settings">
      <div role="group" aria-label={NET.redundancy}>
        <div className="gp-dv-row">
          <span className="gp-dv-label">{NET.redundancy}</span>
        </div>
        {kinds.length === 0 ? (
          <p className="gp-nt-hint">{NET.hint}</p>
        ) : (
          <ul className="gp-nt-matrix" data-part="matrix">
            {kinds.map((k) => {
              const tier = s.tiers?.[k.kind] ?? k.tier;
              return (
                <li key={k.kind} data-kind={k.kind}>
                  <span>
                    {k.label} <small>{fmt.fte(k.sites)}</small>
                  </span>
                  <span className="gp-dv-seg" role="group" aria-label={`${k.label} ${NET.redundancy}`}>
                    {TIERS.map((t) => (
                      <button key={t} type="button" aria-pressed={t === tier} onClick={() => set({ tiers: { ...s.tiers, [k.kind]: t } })}>
                        {TIER_LABEL[t]}
                      </button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="gp-dv-row">
        <span className="gp-dv-label">{NET.maxCarriers}</span>
        <Stepper label={NET.maxCarriers} text={String(max)} minusOff={max <= CARRIERS_MIN} plusOff={max >= CARRIERS_MAX} onMinus={() => set({ maxCarriers: max - 1 })} onPlus={() => set({ maxCarriers: max + 1 })} />
      </div>
      <div className="gp-dv-row" role="group" aria-label={NET.latency}>
        <span className="gp-dv-label">{NET.latency}</span>
        <span className="gp-dv-seg">
          {LATENCY.map((l) => (
            <button key={l.scale} type="button" aria-pressed={l.scale === scale} onClick={() => set({ latencyScale: l.scale })}>
              {l.label}
            </button>
          ))}
        </span>
      </div>
      <details className="gp-dv-more">
        <summary>{NET.more}</summary>
        <div className="gp-dv-more-body">
          <div className="gp-dv-row">
            <span className="gp-dv-label">{NET.carrierCap}</span>
            <Stepper
              label={NET.carrierCap}
              text={fmt.pct(cap, { digits: 0 })}
              minusOff={cap <= CAP_MIN + 1e-9}
              plusOff={cap >= CAP_MAX - 1e-9}
              onMinus={() => set({ carrierCap: Math.max(CAP_MIN, Math.round((cap - CAP_STEP) * 10) / 10) })}
              onPlus={() => set({ carrierCap: Math.min(CAP_MAX, Math.round((cap + CAP_STEP) * 10) / 10) })}
            />
          </div>
          {kinds.map((k) => (
            <label key={k.kind} className="gp-dv-field">
              <span>
                {NET.mbpsPerUser} · {k.label}
              </span>
              <input type="number" inputMode="decimal" step="0.1" min="0" placeholder="—" value={s.mbpsPerUser?.[k.kind] ?? ''} onChange={(e) => set({ mbpsPerUser: { ...s.mbpsPerUser, ...(num(e.target.value) === undefined ? {} : { [k.kind]: num(e.target.value)! }) } })} />
            </label>
          ))}
        </div>
      </details>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
      <div className="gp-dv-act">
        <button type="button" className="gp-st-btn" data-primary data-part="run" disabled={!canWrite || busy} onClick={() => void run()}>
          <Icon paths={PLAY} /> {busy ? NET.running : NET.run}
        </button>
      </div>
    </div>
  );
}
