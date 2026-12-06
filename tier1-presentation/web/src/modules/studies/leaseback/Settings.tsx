import { useState } from 'react';
import { ApiError, type LeasebackEnd } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { dataKeys, useApiClient, useServerState } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { SHOWN_DEFAULTS, SLB } from './copy';
import { leasebackParams, useLeasebackSettings } from './params';
import { useRunDetail } from './useRunDetail';

const TERMS = [24, 36, 48] as const;
const ENDS: readonly LeasebackEnd[] = ['buyback', 'refresh'];
const END_LABEL: Readonly<Record<LeasebackEnd, string>> = { buyback: SLB.buyback, refresh: SLB.refresh };
/** Steps of the steppers (a control's grid). */
const AMOUNT_STEP = 10;
const AMOUNT_MIN = 10;
const CAP_STEP = 0.5;
const CAP_MIN = 0.5;
const CAP_MAX = 20;
const FAMILIES = ['dc', 'network', 'facility', 'end_user'] as const;
const FAMILY_LABEL: Readonly<Record<(typeof FAMILIES)[number], string>> = { dc: SLB.dc, network: SLB.network, facility: SLB.facility, end_user: SLB.endUser };
const RATE_STEP = 0.01;
const RATE_MAX = 0.3;
const HAIRCUT_MAX = 0.5;
const ROUND = 100;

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

function Switch({ label, on, onToggle }: { label: string; on: boolean; onToggle: () => void }) {
  return (
    <div className="gp-dv-row">
      <span className="gp-dv-label">{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className="gp-lc-switch" onClick={onToggle}>
        <span aria-hidden="true" />
      </button>
    </div>
  );
}

const round2 = (v: number): number => Math.round(v * ROUND) / ROUND;
const num = (v: string): number | undefined => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

/**
 * Leaseback, step 2: four controls and one action. The cash target (the most the limits allow, or an amount), the asset
 * kinds, the lease terms, and whether to price the carve-out. The end of a lease, the leverage cap and the rate choices sit
 * behind More.
 * Nothing is computed here: Run sends what was chosen and tier 2 answers.
 */
export function LeasebackSettings({ tile, scenarioId, go, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const serverState = useServerState();
  const [s, set] = useLeasebackSettings();
  const last = useRunDetail(tenant, tile.run?.runId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const terms = s.terms ?? [...TERMS];
  const ends = s.ends ?? [...ENDS];
  const target = s.target ?? 'max';
  const seeded = last.detail === null ? AMOUNT_MIN * AMOUNT_STEP : Math.max(AMOUNT_MIN, Math.round(last.detail.maxCash / 2 / AMOUNT_STEP) * AMOUNT_STEP);
  const cap = s.cap ?? null;
  const families = s.families ?? [...SHOWN_DEFAULTS.families];
  const capSeed = last.detail?.leverage == null ? CAP_MIN : Math.min(CAP_MAX, Math.max(CAP_MIN, Math.ceil(last.detail.leverage.before / CAP_STEP) * CAP_STEP));
  const haircut = s.haircut ?? SHOWN_DEFAULTS.haircut;
  const discount = s.discount ?? SHOWN_DEFAULTS.discount;

  const toggleTerm = (t: (typeof TERMS)[number]) => {
    const next = terms.includes(t) ? terms.filter((x) => x !== t) : TERMS.filter((x) => x === t || terms.includes(x));
    if (next.length > 0) set({ terms: next });
  };
  const toggleFamily = (f: (typeof FAMILIES)[number]) => {
    const next = families.includes(f) ? families.filter((x) => x !== f) : FAMILIES.filter((x) => x === f || families.includes(x));
    if (next.length > 0) set({ families: next });
  };
  const toggleEnd = (e: LeasebackEnd) => {
    const next = ends.includes(e) ? ends.filter((x) => x !== e) : ENDS.filter((x) => x === e || ends.includes(x));
    if (next.length > 0) set({ ends: next });
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.solverRunQuick({ params: { tenant }, body: { scenarioId: scenarioId as never, spec: { problem: 'leaseback', params: leasebackParams(s, tile) } } });
      await serverState.invalidate(dataKeys.studies(tenant, scenarioId as never));
      go('result');
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : SLB.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gp-dv-set" data-part="settings">
      <div className="gp-dv-row" role="group" aria-label={SLB.target}>
        <span className="gp-dv-label">{SLB.target}</span>
        <span className="gp-dv-seg">
          <button type="button" aria-pressed={target === 'max'} onClick={() => set({ target: 'max' })}>
            {SLB.max}
          </button>
          <button type="button" aria-pressed={target !== 'max'} onClick={() => set({ target: target === 'max' ? seeded : target })}>
            {SLB.amount}
          </button>
        </span>
      </div>
      {target !== 'max' && (
        <div className="gp-dv-row" data-part="amount">
          <span className="gp-dv-label" />
          <Stepper
            label={SLB.amount}
            text={fmt.money(target, { digits: 0 })}
            minusOff={target <= AMOUNT_MIN}
            onMinus={() => set({ target: Math.max(AMOUNT_MIN, target - AMOUNT_STEP) })}
            onPlus={() => set({ target: target + AMOUNT_STEP })}
          />
        </div>
      )}
      <div className="gp-dv-row" role="group" aria-label={SLB.assets}>
        <span className="gp-dv-label">{SLB.assets}</span>
        <span className="gp-dv-chips">
          {FAMILIES.map((f) => (
            <button key={f} type="button" className="gp-dv-chip" aria-pressed={families.includes(f)} onClick={() => toggleFamily(f)}>
              {FAMILY_LABEL[f]}
            </button>
          ))}
        </span>
      </div>
      <div className="gp-dv-row" role="group" aria-label={SLB.terms}>
        <span className="gp-dv-label">{SLB.terms}</span>
        <span className="gp-dv-chips">
          {TERMS.map((t) => (
            <button key={t} type="button" className="gp-dv-chip" aria-pressed={terms.includes(t)} onClick={() => toggleTerm(t)}>
              {SLB.months(t)}
            </button>
          ))}
        </span>
      </div>
      <Switch label={SLB.carve} on={s.carve ?? false} onToggle={() => set({ carve: !(s.carve ?? false) })} />
      <details className="gp-dv-more">
        <summary>{SLB.more}</summary>
        <div className="gp-dv-more-body">
          <div className="gp-dv-row" role="group" aria-label={SLB.end}>
            <span className="gp-dv-label">{SLB.end}</span>
            <span className="gp-dv-chips">
              {ENDS.map((e) => (
                <button key={e} type="button" className="gp-dv-chip" aria-pressed={ends.includes(e)} onClick={() => toggleEnd(e)}>
                  {END_LABEL[e]}
                </button>
              ))}
            </span>
          </div>
          <div className="gp-dv-row">
            <span className="gp-dv-label">{SLB.cap}</span>
            <Stepper
              label={SLB.cap}
              text={cap === null ? SLB.noCap : fmt.mult(cap, { digits: 1 })}
              minusOff={cap === null}
              plusOff={cap !== null && cap >= CAP_MAX}
              onMinus={() => set({ cap: cap === null || cap <= CAP_MIN ? null : cap - CAP_STEP })}
              onPlus={() => set({ cap: cap === null ? capSeed : Math.min(CAP_MAX, cap + CAP_STEP) })}
            />
          </div>
          <Switch label={SLB.leaseDebt} on={s.leaseDebt ?? SHOWN_DEFAULTS.leaseDebt} onToggle={() => set({ leaseDebt: !(s.leaseDebt ?? SHOWN_DEFAULTS.leaseDebt) })} />
          <div className="gp-dv-row">
            <span className="gp-dv-label">{SLB.haircut}</span>
            <Stepper
              label={SLB.haircut}
              text={fmt.pct(haircut, { digits: 0 })}
              minusOff={haircut <= 0}
              plusOff={haircut >= HAIRCUT_MAX}
              onMinus={() => set({ haircut: Math.max(0, round2(haircut - RATE_STEP)) })}
              onPlus={() => set({ haircut: Math.min(HAIRCUT_MAX, round2(haircut + RATE_STEP)) })}
            />
          </div>
          <div className="gp-dv-row">
            <span className="gp-dv-label">{SLB.discount}</span>
            <Stepper
              label={SLB.discount}
              text={fmt.pct(discount, { digits: 0 })}
              minusOff={discount <= 0}
              plusOff={discount >= RATE_MAX}
              onMinus={() => set({ discount: Math.max(0, round2(discount - RATE_STEP)) })}
              onPlus={() => set({ discount: Math.min(RATE_MAX, round2(discount + RATE_STEP)) })}
            />
          </div>
          <label className="gp-dv-field">
            <span>{SLB.bookLoss}</span>
            <input type="number" inputMode="decimal" step="1" min="0" placeholder="—" value={s.bookLoss ?? ''} onChange={(e) => set({ bookLoss: num(e.target.value) })} />
          </label>
        </div>
      </details>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
      <div className="gp-dv-act">
        <button type="button" className="gp-st-btn" data-primary data-part="run" disabled={!canWrite || busy} onClick={() => void run()}>
          <Icon paths={PLAY} /> {busy ? SLB.running : SLB.run}
        </button>
      </div>
    </div>
  );
}
