import { useState, type CSSProperties } from 'react';
import type { CapacityView } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { Segmented, Stepper } from '@glidepath/ui/inputs/controls';
import { Tag } from '../sourcing/parts';
import { COPY } from './copy';
import type { CapacityData } from './useCapacity';

/** Calendar cells step by half an FTE (the design's step); demand steps by whole FTE-months, months and lag by one. */
const FTE_STEP = 0.5;
const DEMAND_STEP = 1;
/** Series colours of the stacked levers, by rank (token vars); the rest are `Other`. */
const SLOTS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--sequential-2)'] as const;
const OTHER_COLOUR = 'var(--ink-3)';

/** FTE with one decimal (the calendar steps by half an FTE), as the plain number `fmt.mult` writes. */
const fte1 = (n: number): string => fmt.mult(n, { digits: 1 }).replace('×', '');

/** Load against the calendar of one role: a bar per month stacked by lever, a step line at the available FTE. */
function Chart({ view, role }: { view: CapacityView; role: string }) {
  const calendar = view.roles.find((r) => r.id === role);
  const load = view.load.find((r) => r.role === role);
  if (!calendar || !load) return null;
  const over = new Set(view.over.filter((o) => o.role === role).map((o) => o.month));
  const names = new Map(view.levers.map((l) => [l.lever, l.label]));
  return (
    <div className="gp-cap-chart" data-testid="capacity-chart" role="group" aria-label={`${COPY.loadAgainst}: ${calendar.label}`}>
      <ol className="gp-cap-months" style={{ '--top': load.scale } as CSSProperties}>
        {view.months.map((name, i) => {
          const isOver = over.has(i + 1);
          return (
            <li key={name} className="gp-cap-month" data-month={i + 1} data-over={isOver || undefined} style={{ '--avail': calendar.available[i], '--load': load.load[i] } as CSSProperties}>
              <span className="gp-cap-bar" title={`${name}: ${fte1(load.load[i]!)} / ${fte1(calendar.available[i]!)}`}>
                {load.byLever.map((l, k) =>
                  l.load[i]! > 0 ? (
                    <i key={l.lever} data-seg={l.lever} title={`${names.get(l.lever) ?? l.lever}: ${fte1(l.load[i]!)}`} style={{ '--v': l.load[i], background: SLOTS[k % SLOTS.length] } as CSSProperties} />
                  ) : null,
                )}
                {load.other[i]! > 0 && <i data-seg="other" title={`${COPY.other}: ${fte1(load.other[i]!)}`} style={{ '--v': load.other[i], background: OTHER_COLOUR } as CSSProperties} />}
                <s aria-hidden="true" />
              </span>
              <span className="gp-cap-label">{name}</span>
              {isOver && (
                <span className="gp-cap-over" data-testid="capacity-over">
                  <span aria-hidden="true">▲</span> {COPY.over}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <ul className="gp-cap-legend" aria-label="Levers">
        {load.byLever.map((l, k) => (
          <li key={l.lever}>
            <i aria-hidden="true" style={{ background: SLOTS[k % SLOTS.length] }} />
            {names.get(l.lever) ?? l.lever}
          </li>
        ))}
        {load.other.some((x) => x > 0) && (
          <li>
            <i aria-hidden="true" style={{ background: OTHER_COLOUR }} />
            {COPY.other}
          </li>
        )}
      </ul>
    </div>
  );
}

/** Roles × 12 months of available FTE, each cell a stepper that writes the calendar. */
function Calendar({ view, data }: { view: CapacityView; data: CapacityData }) {
  const disabled = !data.canWrite;
  return (
    <table className="gp-cap-grid" data-testid="capacity-calendar" aria-label={COPY.calendar}>
      <thead>
        <tr>
          <th scope="col">{COPY.roles}</th>
          {view.months.map((m) => (
            <th key={m} scope="col">
              {m}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {view.roles.map((r) => (
          <tr key={r.id} data-role={r.id}>
            <th scope="row" title={r.label}>
              {r.label}
            </th>
            {r.available.map((x, i) => (
              <td key={view.months[i]} data-over={view.over.some((o) => o.role === r.id && o.month === i + 1) || undefined}>
                {disabled ? (
                  <span className="gp-src-num">{fte1(x)}</span>
                ) : (
                  <Stepper label={`${r.label} ${view.months[i]}`} value={x} step={FTE_STEP} min={0} format={fte1} onChange={(n) => void data.setFte(r.id, i + 1, n)} />
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Levers that are on, each with its demand of the chosen role as total / months / lag steppers and a reset. */
function Demand({ view, role, data }: { view: CapacityView; role: string; data: CapacityData }) {
  const on = view.levers.filter((l) => l.on);
  const disabled = !data.canWrite;
  return (
    <details className="gp-cap-demand" data-testid="capacity-demand">
      <summary>{COPY.demand}</summary>
      <p className="gp-src-note">{COPY.demandHint}</p>
      {on.length === 0 ? (
        <p className="gp-src-note">{COPY.noLeversOn}</p>
      ) : (
        <ol className="gp-src-list" aria-label={COPY.demand}>
          {on.map((l) => {
            const p = l.profile.find((x) => x.role === role);
            return (
              <li key={l.lever} className="gp-src-row gp-cap-row" data-demand={l.lever}>
                <span className="gp-src-name" title={`${l.lever} · ${l.label}`}>
                  {l.label}
                </span>
                {p === undefined ? (
                  <span className="gp-src-sub gp-cap-none">—</span>
                ) : disabled ? (
                  <span className="gp-src-num">{`${fte1(p.total)} / ${p.months} / ${p.lag}`}</span>
                ) : (
                  <>
                    <Stepper label={`${l.label} ${COPY.demandTotal}`} value={p.total} step={DEMAND_STEP} min={0} format={fte1} onChange={(n) => void data.setDemand(l.lever, role, { total: n })} />
                    <Stepper label={`${l.label} ${COPY.demandMonths}`} value={p.months} step={1} min={1} max={view.months.length} onChange={(n) => void data.setDemand(l.lever, role, { months: n })} />
                    <Stepper label={`${l.label} ${COPY.demandLag}`} value={p.lag} step={1} min={0} max={view.months.length - 1} onChange={(n) => void data.setDemand(l.lever, role, { lag: n })} />
                  </>
                )}
                <button
                  type="button"
                  className="gp-src-more"
                  aria-label={`${COPY.reset}: ${l.label}`}
                  title={COPY.reset}
                  disabled={disabled || p === undefined || p.source === 'default'}
                  onClick={() => void data.setDemand(l.lever, role, 'reset')}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </details>
  );
}

/**
 * Plan · Capacity (CAP-01): the architects, sourcing managers and change/PMO people available each month against the
 * load the scenario's start months put on them. One role at a time on the chart (a bar per month stacked by lever, the
 * calendar as a step line, an over-capacity month tinted, marked and named), under it the calendar of every role as
 * steppers, and the levers' demand. Tier 2 sends every number and every over-capacity month; edits go to tier 2
 * (`PUT capacity/...`) and the view reloads from its answer. The next wave plan run picks the new calendar up.
 */
export function CapacityPanel({ data }: { data: CapacityData }) {
  const { view } = data;
  const [picked, setPicked] = useState<string | null>(null);
  const role = view === null ? null : (view.roles.find((r) => r.id === picked) ?? view.roles[0] ?? null);
  const illustrative = view?.roles.some((r) => r.source === 'default') ?? false;
  return (
    <GlassPanel
      level={1}
      data-testid="plan-capacity"
      className="gp-cap-panel"
      header={{
        label: COPY.capacity,
        status: (
          <>
            {illustrative && (
              <Tag title={COPY.illustrativeHint}>
                <span data-testid="capacity-illustrative">{COPY.illustrative}</span>
              </Tag>
            )}
            {view !== null && view.over.length > 0 && <Tag tone="warn">{`${COPY.over} ${view.over.length}`}</Tag>}
          </>
        ),
      }}
      loading={view === null && data.error === null}
    >
      <div className="gp-src-body" data-stale={data.busy || undefined}>
        {data.error !== null && (
          <p className="gp-src-error" role="alert">
            {data.error}{' '}
            <button type="button" className="gp-src-more" onClick={data.reload}>
              {COPY.rerun}
            </button>
          </p>
        )}
        {view !== null && role !== null && (
          <>
            <Segmented label={COPY.roles} size="sm" options={view.roles.map((r) => ({ id: r.id, label: r.label }))} value={role.id} onChange={setPicked} />
            {view.levers.every((l) => !l.on) ? <p className="gp-src-note">{COPY.noLeversOn}</p> : <Chart view={view} role={role.id} />}
            <Calendar view={view} data={data} />
            {view.spill.length > 0 && (
              <p className="gp-src-note" data-testid="capacity-spill">
                {COPY.spill}: {view.spill.map((s) => `${s.lever} ${fte1(s.fteMonths)}`).join(', ')}
              </p>
            )}
            <Demand view={view} role={role.id} data={data} />
          </>
        )}
      </div>
    </GlassPanel>
  );
}
