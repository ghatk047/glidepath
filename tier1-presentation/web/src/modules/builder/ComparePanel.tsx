import { Fragment, type ReactNode } from 'react';
import type { BuilderCompare, CompareGroup, Scenario } from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { GlassPanel } from '@glidepath/ui/glass';
import { COPY } from './copy';
import { deltaText, valueText } from './format';
import { COMPARE } from './params';
import { Bar } from './parts';
import { barScale } from './scale';
import type { CompareState } from './useBuilder';

/** Left in compare mode: tick 2–4 scenarios; the first ticked is the reference for deltas. */
export function ComparePicker({
  scenarios,
  picked,
  onToggle,
  modeSwitch,
}: {
  scenarios: readonly Scenario[];
  picked: readonly string[];
  onToggle: (id: string) => void;
  modeSwitch: ReactNode;
}) {
  const full = picked.length >= COMPARE.max;
  return (
    <GlassPanel
      as="section"
      span={4}
      className="gp-bd-recipe"
      header={{ label: COPY.compare, labelAs: 'h2', status: modeSwitch }}
      loading={scenarios.length === 0}
    >
      <fieldset className="gp-bd-fields">
        <legend className="gp-bd-eyebrow">{COPY.pick(COMPARE.min, COMPARE.max)}</legend>
        <ul className="gp-bd-picks gp-bd-scroll">
          {scenarios.map((s) => {
            const on = picked.includes(s.id);
            const order = picked.indexOf(s.id);
            return (
              <li key={s.id} data-scenario={s.id}>
                <label className="gp-bd-pick">
                  <input type="checkbox" checked={on} disabled={!on && full} onChange={() => onToggle(s.id)} />
                  <span title={s.label}>{s.shortLabel}</span>
                  {on && <small className="gp-bd-order">{order === 0 ? COPY.reference : String(order + 1)}</small>}
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
    </GlassPanel>
  );
}

const GROUP_LABEL: Record<CompareGroup, string> = { headline: COPY.headline, vp: COPY.vpGroup };

/** Right in compare mode: tier 2's rows × scenarios, each value with its delta vs the first and a bar. */
export function CompareTable({ state, enough }: { state: CompareState; enough: boolean }) {
  const data: BuilderCompare | null = state.data;
  const first = data?.scenarios[0];
  return (
    <GlassPanel
      as="section"
      span={8}
      className="gp-bd-compare"
      header={{
        label: COPY.compareTable,
        labelAs: 'h2',
        status: state.loading ? (
          <span className="gp-bd-computing" role="status">
            <ComputeFlow active variant="inline" />
            <span>{COPY.computing}</span>
          </span>
        ) : null,
      }}
      loading={enough && data === null && state.detail === null}
    >
      {!enough && <p className="gp-bd-muted">{COPY.comparePrompt(COMPARE.min)}</p>}
      {state.detail && (
        <p className="gp-bd-detail" role="alert">
          {state.detail}
        </p>
      )}
      {enough && data && first && (
        <div className="gp-bd-table-wrap">
          <table className="gp-bd-cmp" data-columns={data.scenarios.length}>
            <thead>
              <tr>
                <th scope="col">{COPY.node}</th>
                {data.scenarios.map((s, i) => (
                  <th key={s.id} scope="col" data-scenario={s.id} title={s.label}>
                    {s.shortLabel}
                    {i > 0 && <small>{COPY.vsFirst(first.shortLabel)}</small>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, r) => {
                const max = barScale(row.values);
                const groupStart = r === 0 || data.rows[r - 1]!.group !== row.group;
                return (
                  <Fragment key={`${row.node}[${row.member}]`}>
                    {groupStart && (
                      <tr className="gp-bd-cmp-group">
                        <th scope="colgroup" colSpan={data.scenarios.length + 1}>
                          {GROUP_LABEL[row.group]}
                        </th>
                      </tr>
                    )}
                    <tr data-node={row.node} data-member={row.member || undefined}>
                      <th scope="row" title={row.label}>
                        {row.label}
                      </th>
                      {row.values.map((v, i) => (
                        <td key={data.scenarios[i]?.id ?? i} data-value={v ?? undefined}>
                          <span className="gp-bd-cmp-v">{valueText(v, row.unit)}</span>
                          {i > 0 && (
                            <small
                              className="gp-bd-delta"
                              data-sign={row.deltas[i] == null || row.deltas[i] === 0 ? undefined : row.deltas[i]! > 0 ? 'up' : 'down'}
                            >
                              {deltaText(row.deltas[i], row.unit)}
                            </small>
                          )}
                          <Bar value={v} max={max} />
                        </td>
                      ))}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </GlassPanel>
  );
}
