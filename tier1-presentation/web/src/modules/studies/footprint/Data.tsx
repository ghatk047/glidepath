import { useState } from 'react';
import type { FootprintToday, LocationChannel } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { CHANNEL_LABEL, LOC, SPLIT_CHANNELS } from './copy';
import { Legend, slotOf } from './Legend';
import { useFootprintSettings } from './params';
import { useFootprintToday } from './useToday';

const SHARE_STEP = 0.05;
const ROUND = 100;
const PERCENT = 100;
const EDIT = '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.500 6.500l4 4"/>';
const MINUS = '<path d="M6 12h12"/>';
const PLUS = '<path d="M12 6v12M6 12h12"/>';

/** One stacked bar: a segment per location, as wide as its heads. Geometry only: the heads are tier 2's. */
function Stack({ locations, heads, total, label }: { locations: FootprintToday['locations']; heads: Readonly<Record<string, number>>; total: number; label: string }) {
  return (
    <span className="gp-fp-stack" role="img" aria-label={label}>
      {locations.map((l, i) => {
        const n = heads[l.id] ?? 0;
        return n > 0 && total > 0 ? <i key={l.id} data-slot={slotOf(i)} style={{ width: `${(n / total) * PERCENT}%` }} title={`${l.label} ${fmt.fte(n)}`} /> : null;
      })}
    </span>
  );
}

const sum = (m: Readonly<Record<string, number>>): number => Object.values(m).reduce((a, b) => a + b, 0);

/**
 * Footprint, step 1 (Today): where the work sits now, read by tier 2 from the model. One total bar by location, one thin
 * bar per role family, and `Edit split`, the family by channel share grid. No upload: the model is the data.
 */
export function FootprintTodayStep({ scenarioId, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const [s, set] = useFootprintSettings();
  const { today, error } = useFootprintToday(tenant, scenarioId, s.split);
  const [editing, setEditing] = useState(false);
  if (error !== null && today === null)
    return (
      <p className="gp-st-problem" role="alert">
        {error}
      </p>
    );
  if (today === null)
    return (
      <p className="gp-st-empty" role="status">
        {LOC.running}
      </p>
    );
  const byLocation = Object.fromEntries(today.locations.map((l) => [l.id, today.families.reduce((a, f) => a + (f.today[l.id] ?? 0), 0)]));
  const widest = Math.max(1, ...today.families.map((f) => sum(f.today)));
  const nudge = (family: string, channel: LocationChannel, by: number) => {
    // send the whole column as it is shown, with this cell moved: tier 2 normalises the column to 100%
    const column = Object.fromEntries(today.families.map((f) => [f.family, f.split[channel] ?? 0]));
    column[family] = Math.min(1, Math.max(0, Math.round(((column[family] ?? 0) + by) * ROUND) / ROUND));
    const split = { ...(s.split ?? {}) };
    for (const [f, v] of Object.entries(column)) split[f] = { ...(split[f] ?? {}), [channel]: v };
    set({ split });
  };
  return (
    <div className="gp-fp-today" data-part="today">
      <header className="gp-fp-head">
        <p className="gp-st-hero" data-part="total">
          <strong>{fmt.fte(today.total)}</strong>
          <span>{LOC.heads}</span>
        </p>
        <span className="gp-st-chip" data-part="from-model">
          {LOC.fromModel}
        </span>
        <button type="button" className="gp-st-btn" data-part="edit-split" aria-pressed={editing} disabled={!canWrite} onClick={() => setEditing(!editing)}>
          <Icon paths={EDIT} /> {editing ? LOC.closeSplit : LOC.editSplit}
        </button>
      </header>
      <Stack locations={today.locations} heads={byLocation} total={today.total} label={LOC.chart} />
      <Legend locations={today.locations} shown={today.locations.filter((l) => (byLocation[l.id] ?? 0) > 0).map((l) => l.id)} />
      {!editing && (
        <ul className="gp-fp-fams" aria-label="Role families" data-part="families">
          {today.families.map((f) => (
            <li key={f.family} data-family={f.family}>
              <span className="gp-fp-ficon" aria-hidden="true">
                <Icon paths={f.icon} />
              </span>
              <span className="gp-fp-fname">{f.label}</span>
              <span className="gp-fp-fbar">
                <span style={{ width: `${(sum(f.today) / widest) * PERCENT}%` }}>
                  <Stack locations={today.locations} heads={f.today} total={sum(f.today)} label={f.label} />
                </span>
              </span>
              <span className="gp-fp-fn">{fmt.fte(sum(f.today))}</span>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <div className="gp-fp-split" data-part="split">
          <table aria-label={LOC.editSplit}>
            <thead>
              <tr>
                <th />
                {SPLIT_CHANNELS.map((c) => (
                  <th key={c} scope="col">
                    {CHANNEL_LABEL[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {today.families.map((f) => (
                <tr key={f.family} data-family={f.family}>
                  <th scope="row">{f.label}</th>
                  {SPLIT_CHANNELS.map((c) => (
                    <td key={c}>
                      <span className="gp-dv-step" role="group" aria-label={`${f.label} ${CHANNEL_LABEL[c]}`}>
                        <button type="button" aria-label={`${f.label} ${CHANNEL_LABEL[c]} down`} onClick={() => nudge(f.family, c, -SHARE_STEP)}>
                          <Icon paths={MINUS} />
                        </button>
                        <output>{fmt.pct(f.split[c] ?? 0, { digits: 0 })}</output>
                        <button type="button" aria-label={`${f.label} ${CHANNEL_LABEL[c]} up`} onClick={() => nudge(f.family, c, SHARE_STEP)}>
                          <Icon paths={PLUS} />
                        </button>
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="gp-st-note">{LOC.splitHint}</p>
        </div>
      )}
      {today.warnings.map((w) => (
        <p key={w} className="gp-st-note">
          {w}
        </p>
      ))}
    </div>
  );
}
