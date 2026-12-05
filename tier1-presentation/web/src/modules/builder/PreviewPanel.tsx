import { useMemo } from 'react';
import type { BundleResponse, Violation } from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { GlassPanel } from '@glidepath/ui/glass';
import { COPY } from './copy';
import { deltaText, valueText } from './format';
import { Bar, ViolationNote } from './parts';
import { barScale } from './scale';
import type { PreviewState } from './usePreview';

type NodeDef = BundleResponse['nodes'][number];

/** Tier 2's node id → value map, read by plain string id. */
const byId = (r: object): Readonly<Record<string, number | undefined>> => r as Record<string, number>;

/** Centre: tier 2's headline results of the recipe with their deltas vs the base, and the per-VP results. */
export function PreviewPanel({
  state,
  bundle,
  general,
  canWrite,
}: {
  state: PreviewState;
  bundle: BundleResponse | undefined;
  general: readonly Violation[];
  canWrite: boolean;
}) {
  const nodes = useMemo(() => new Map((bundle?.nodes ?? []).map((n) => [n.id as string, n])), [bundle]);
  const p = state.preview;
  const labelOf = (id: string) => nodes.get(id)?.label || id;
  const vpKeys = p?.perVp[0] ? Object.keys(p.perVp[0].values) : [];
  const barKey = vpKeys[0];
  const vpMax = barScale((p?.perVp ?? []).map((v) => (barKey ? byId(v.values)[barKey] : undefined)));

  return (
    <GlassPanel
      as="section"
      span={5}
      className="gp-bd-preview"
      header={{
        label: COPY.preview,
        labelAs: 'h2',
        status: state.pending ? (
          <span className="gp-bd-computing" role="status">
            <ComputeFlow active variant="inline" />
            <span>{COPY.computing}</span>
          </span>
        ) : null,
      }}
      loading={canWrite && p === null && state.detail === null}
      aria-busy={state.pending || undefined}
    >
      {!canWrite ? (
        <p className="gp-bd-note" role="note">
          {COPY.readOnly}
        </p>
      ) : (
        <>
          {state.detail && (
            <p className="gp-bd-detail" role="alert">
              {state.detail}
            </p>
          )}
          {p && (
            <div className="gp-bd-preview-body" data-stale={state.pending || state.detail !== null || undefined}>
              <ul className="gp-bd-kpis" aria-label={COPY.preview}>
                {Object.entries(p.results).map(([id, v]) => {
                  const def: NodeDef | undefined = nodes.get(id);
                  const d = byId(p.delta)[id];
                  return (
                    <li key={id} className="gp-bd-kpi" data-node={id} data-value={v}>
                      <span className="gp-bd-eyebrow" title={labelOf(id)}>
                        {labelOf(id)}
                      </span>
                      <b className="gp-bd-kpi-v">{valueText(v, def?.unit, def?.percentScale)}</b>
                      <span className="gp-bd-delta" data-sign={d === undefined || d === 0 ? undefined : d > 0 ? 'up' : 'down'}>
                        {deltaText(d, def?.unit, def?.percentScale)} <small>{COPY.vsBase}</small>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {p.perVp.length > 0 && (
                <table className="gp-bd-vps">
                  <caption className="gp-bd-eyebrow">{COPY.perVp}</caption>
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="gp-bd-sr">{COPY.vp}</span>
                      </th>
                      {vpKeys.map((k) => (
                        <th key={k} scope="col" data-node={k} title={labelOf(k)}>
                          {labelOf(k)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.perVp.map((row) => (
                      <tr key={row.vp} data-vp={row.vp}>
                        <th scope="row" title={row.label}>
                          {row.label}
                        </th>
                        {vpKeys.map((k, i) => {
                          const def = nodes.get(k);
                          return (
                            <td key={k} data-node={k} data-value={byId(row.values)[k]}>
                              {i === 0 && <Bar value={byId(row.values)[k]} max={vpMax} />}
                              <span>{valueText(byId(row.values)[k], def?.unit, def?.percentScale)}</span>
                              <small className="gp-bd-delta">{deltaText(byId(row.delta)[k], def?.unit, def?.percentScale)}</small>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          {general.length > 0 && (
            <section className="gp-bd-general" aria-label={COPY.general}>
              <h3 className="gp-bd-eyebrow">{COPY.general}</h3>
              <ViolationNote list={general} />
            </section>
          )}
        </>
      )}
    </GlassPanel>
  );
}
