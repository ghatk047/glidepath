import { useState } from 'react';
import { ApiError, type FootprintToday } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { dataKeys, useApiClient, useServerState } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { LOC, SHOWN_DEFAULTS } from './copy';
import { monogram } from './Legend';
import { footprintParams, useFootprintSettings } from './params';
import { useFootprintToday } from './useToday';

const HORIZONS = [3, 4, 5] as const;
const CAP_STEP = 0.05;
const CAP_MIN = 0.2;
const CAP_MAX = 1;
const GROWTH_STEP = 0.01;
const GROWTH_MIN = -0.1;
const GROWTH_MAX = 0.2;
const ROUND = 100;
const PERCENT = 100;
const THOUSAND = 1000;

const MINUS = '<path d="M6 12h12"/>';
const PLUS = '<path d="M12 6v12M6 12h12"/>';
const PLAY = '<path d="M8 5l11 7-11 7z"/>';
const LINK = '<path d="M10 14a4 4 0 0 0 5.600 0l3-3a4 4 0 0 0-5.600-5.600l-1 1M14 10a4 4 0 0 0-5.600 0l-3 3a4 4 0 0 0 5.600 5.600l1-1"/>';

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

const round2 = (v: number): number => Math.round(v * ROUND) / ROUND;
const num = (v: string): number | undefined => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

type Loc = FootprintToday['locations'][number];

/** The linked-benchmark mark beside a figure tier 2 took from the market data. */
function Linked({ id }: { id: string | null | undefined }) {
  if (id === null || id === undefined) return null;
  return (
    <span className="gp-fp-link" role="img" title={`${LOC.linked}: ${id}`} aria-label={LOC.linked} data-benchmark={id}>
      <Icon paths={LINK} />
    </span>
  );
}

/**
 * Footprint, step 2: four controls and one action. The horizon, the locations (country monograms; the home location is
 * pinned), the most one location may hold, and whether severance is allowed. Per-location rate, wage inflation, attrition
 * and talent, each with its benchmark mark when it is linked, and demand growth sit behind More. Nothing is computed here:
 * Run sends what was chosen and tier 2 answers.
 */
export function FootprintSettings({ tile, scenarioId, go, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const serverState = useServerState();
  const [s, set] = useFootprintSettings();
  const { today } = useFootprintToday(tenant, scenarioId, s.split);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locations = today?.locations ?? [];
  const included = s.locations ?? locations.map((l) => l.id);
  const horizon = s.horizon ?? SHOWN_DEFAULTS.horizon;
  const cap = s.cap ?? SHOWN_DEFAULTS.cap;
  const growth = s.growth ?? SHOWN_DEFAULTS.growth;
  const severance = s.severance ?? SHOWN_DEFAULTS.severance;
  const family = s.family ?? today?.families[0]?.family ?? '';

  const toggle = (l: Loc) => {
    if (l.home) return;
    set({ locations: included.includes(l.id) ? included.filter((x) => x !== l.id) : locations.filter((x) => x.id === l.id || included.includes(x.id)).map((x) => x.id) });
  };
  const override = (id: string, patch: { rate?: number | undefined; wageInflation?: number | undefined; attrition?: number | undefined; talentShare?: number | undefined }) => {
    const all = { ...(s.overrides ?? {}) };
    const cur = all[id] ?? {};
    const next = { ...cur, ...(patch.rate === undefined ? {} : { rate: { ...(cur.rate ?? {}), [family]: patch.rate } }) };
    for (const k of ['wageInflation', 'attrition', 'talentShare'] as const) {
      if (!(k in patch)) continue;
      const v = patch[k];
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    all[id] = next;
    set({ overrides: all });
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.solverRunQuick({ params: { tenant }, body: { scenarioId: scenarioId as never, spec: { problem: 'location_plan', params: footprintParams(s) } } });
      await serverState.invalidate(dataKeys.studies(tenant, scenarioId as never));
      go('result');
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : LOC.failed);
    } finally {
      setBusy(false);
    }
  };
  void tile;

  const figure = (l: Loc, k: 'wageInflation' | 'attrition' | 'talentShare'): number => s.overrides?.[l.id]?.[k] ?? l[k];
  const rateOf = (l: Loc): number => s.overrides?.[l.id]?.rate?.[family] ?? l.rate[family] ?? 0;

  return (
    <div className="gp-dv-set" data-part="settings">
      <div className="gp-dv-row" role="group" aria-label={LOC.horizon}>
        <span className="gp-dv-label">{LOC.horizon}</span>
        <span className="gp-dv-seg">
          {HORIZONS.map((h) => (
            <button key={h} type="button" aria-pressed={horizon === h} onClick={() => set({ horizon: h })}>
              {LOC.years(h)}
            </button>
          ))}
        </span>
      </div>
      <div className="gp-dv-row" role="group" aria-label={LOC.locations}>
        <span className="gp-dv-label">{LOC.locations}</span>
        <span className="gp-dv-chips" data-part="locations">
          {locations.map((l) => (
            <button key={l.id} type="button" className="gp-dv-chip" data-loc={l.id} aria-pressed={l.home || included.includes(l.id)} aria-disabled={l.home || undefined} title={l.label} onClick={() => toggle(l)}>
              {monogram(l, locations)}
            </button>
          ))}
        </span>
      </div>
      <div className="gp-dv-row">
        <span className="gp-dv-label">{LOC.maxPer}</span>
        <Stepper
          label={LOC.maxPer}
          text={fmt.pct(cap, { digits: 0 })}
          minusOff={cap <= CAP_MIN}
          plusOff={cap >= CAP_MAX}
          onMinus={() => set({ cap: Math.max(CAP_MIN, round2(cap - CAP_STEP)) })}
          onPlus={() => set({ cap: Math.min(CAP_MAX, round2(cap + CAP_STEP)) })}
        />
      </div>
      <div className="gp-dv-row">
        <span className="gp-dv-label">{LOC.severance}</span>
        <button type="button" role="switch" aria-checked={severance} aria-label={LOC.severance} className="gp-lc-switch" onClick={() => set({ severance: !severance })}>
          <span aria-hidden="true" />
        </button>
      </div>
      <details className="gp-dv-more">
        <summary>{LOC.more}</summary>
        <div className="gp-dv-more-body">
          <div className="gp-dv-row" role="group" aria-label={LOC.family}>
            <span className="gp-dv-label">{LOC.family}</span>
            <select className="gp-fp-select" aria-label={LOC.family} value={family} onChange={(e) => set({ family: e.target.value })}>
              {(today?.families ?? []).map((f) => (
                <option key={f.family} value={f.family}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="gp-fp-table" data-part="more">
            <table aria-label={LOC.more}>
              <thead>
                <tr>
                  <th />
                  <th scope="col">{LOC.rate} $k</th>
                  <th scope="col">{LOC.wage} %</th>
                  <th scope="col">{LOC.attrition} %</th>
                  <th scope="col">{LOC.talent} %</th>
                </tr>
              </thead>
              <tbody>
                {locations
                  .filter((l) => l.home || included.includes(l.id))
                  .map((l) => (
                    <tr key={l.id} data-loc={l.id}>
                      <th scope="row" title={l.label}>
                        {monogram(l, locations)}
                      </th>
                      <td>
                        <input type="number" inputMode="decimal" aria-label={`${l.label} ${LOC.rate}`} value={round2(rateOf(l) / THOUSAND)} onChange={(e) => { const v = num(e.target.value); override(l.id, { rate: v === undefined ? undefined : v * THOUSAND }); }} />
                        <Linked id={l.linked.rate[family]} />
                      </td>
                      <td>
                        <input type="number" inputMode="decimal" aria-label={`${l.label} ${LOC.wage}`} value={round2(figure(l, 'wageInflation') * PERCENT)} onChange={(e) => { const v = num(e.target.value); override(l.id, { wageInflation: v === undefined ? undefined : v / PERCENT }); }} />
                        <Linked id={l.linked.wageInflation} />
                      </td>
                      <td>
                        <input type="number" inputMode="decimal" aria-label={`${l.label} ${LOC.attrition}`} value={round2(figure(l, 'attrition') * PERCENT)} onChange={(e) => { const v = num(e.target.value); override(l.id, { attrition: v === undefined ? undefined : v / PERCENT }); }} />
                      </td>
                      <td>
                        <input type="number" inputMode="decimal" aria-label={`${l.label} ${LOC.talent}`} value={round2(figure(l, 'talentShare') * PERCENT)} onChange={(e) => { const v = num(e.target.value); override(l.id, { talentShare: v === undefined ? undefined : v / PERCENT }); }} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="gp-dv-row">
            <span className="gp-dv-label">{LOC.growth}</span>
            <Stepper
              label={LOC.growth}
              text={fmt.signed(growth, 'pct')}
              minusOff={growth <= GROWTH_MIN}
              plusOff={growth >= GROWTH_MAX}
              onMinus={() => set({ growth: Math.max(GROWTH_MIN, round2(growth - GROWTH_STEP)) })}
              onPlus={() => set({ growth: Math.min(GROWTH_MAX, round2(growth + GROWTH_STEP)) })}
            />
          </div>
        </div>
      </details>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
      <div className="gp-dv-act">
        <button type="button" className="gp-st-btn" data-primary data-part="run" disabled={!canWrite || busy || today === null} onClick={() => void run()}>
          <Icon paths={PLAY} /> {busy ? LOC.running : LOC.run}
        </button>
      </div>
    </div>
  );
}
