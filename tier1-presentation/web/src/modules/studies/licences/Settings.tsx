import { useState } from 'react';
import { ApiError, type LicenceMove } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { dataKeys, useApiClient, useServerState } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { LIC, MOVE_LABEL, SHOWN_DEFAULTS } from './copy';
import { licenceParams, useLicenceSettings } from './params';

const MOVES: readonly LicenceMove[] = ['harvest', 'downgrade', 'rebundle', 'metric'];
/** Steps of the buffer stepper (a control's grid), in points of a percent. */
const BUFFER_STEP = 0.01;
const BUFFER_MIN = 0;
const BUFFER_MAX = 0.2;

const MINUS = '<path d="M6 12h12"/>';
const PLUS = '<path d="M12 6v12M6 12h12"/>';
const PLAY = '<path d="M8 5l11 7-11 7z"/>';
const MOVE_ICON: Readonly<Record<LicenceMove, string>> = {
  harvest: '<path d="M5 12l4 4 10-10"/>',
  downgrade: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  rebundle: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/><path d="M11 8h4v4"/>',
  metric: '<path d="M4 20V10M10 20V5M16 20v-7"/>',
};

/**
 * Licences, step 2: three controls and one action. Which moves may be taken, the buffer above use, and whether savings wait
 * for each product's renewal. Nothing is computed here: Run sends what was chosen and tier 2 answers.
 */
export function LicencesSettings({ tile, scenarioId, go, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const serverState = useServerState();
  const [s, set] = useLicenceSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const moves = s.moves ?? [...MOVES];
  const buffer = s.buffer ?? SHOWN_DEFAULTS.buffer;
  const wait = s.wait ?? SHOWN_DEFAULTS.wait;

  const toggle = (m: LicenceMove) => {
    const next = moves.includes(m) ? moves.filter((x) => x !== m) : MOVES.filter((x) => x === m || moves.includes(x));
    if (next.length > 0) set({ moves: next });
  };
  const nudge = (by: number) => set({ buffer: Math.min(BUFFER_MAX, Math.max(BUFFER_MIN, Math.round((buffer + by) * 100) / 100)) });
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.solverRunQuick({ params: { tenant }, body: { scenarioId: scenarioId as never, spec: { problem: 'licence_mix', params: licenceParams(s, tile) } } });
      await serverState.invalidate(dataKeys.studies(tenant, scenarioId as never));
      go('result');
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : LIC.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gp-dv-set" data-part="settings">
      <div className="gp-dv-row" role="group" aria-label={LIC.moves}>
        <span className="gp-dv-label">{LIC.moves}</span>
        <span className="gp-dv-chips">
          {MOVES.map((m) => (
            <button key={m} type="button" className="gp-dv-chip gp-lc-move" aria-pressed={moves.includes(m)} onClick={() => toggle(m)}>
              <Icon paths={MOVE_ICON[m]} /> {MOVE_LABEL[m]}
            </button>
          ))}
        </span>
      </div>
      <div className="gp-dv-row">
        <span className="gp-dv-label">{LIC.buffer}</span>
        <span className="gp-dv-step" role="group" aria-label={LIC.buffer}>
          <button type="button" aria-label={`${LIC.buffer} down`} disabled={buffer <= BUFFER_MIN + 1e-9} onClick={() => nudge(-BUFFER_STEP)}>
            <Icon paths={MINUS} />
          </button>
          <output>{fmt.pct(buffer, { digits: 0 })}</output>
          <button type="button" aria-label={`${LIC.buffer} up`} disabled={buffer >= BUFFER_MAX - 1e-9} onClick={() => nudge(BUFFER_STEP)}>
            <Icon paths={PLUS} />
          </button>
        </span>
      </div>
      <div className="gp-dv-row">
        <span className="gp-dv-label">{LIC.renewals}</span>
        <button type="button" role="switch" aria-checked={wait} aria-label={LIC.renewals} className="gp-lc-switch" onClick={() => set({ wait: !wait })}>
          <span aria-hidden="true" />
        </button>
      </div>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
      <div className="gp-dv-act">
        <button type="button" className="gp-st-btn" data-primary data-part="run" disabled={!canWrite || busy} onClick={() => void run()}>
          <Icon paths={PLAY} /> {busy ? LIC.running : LIC.run}
        </button>
      </div>
    </div>
  );
}
