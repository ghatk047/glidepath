import type { CSSProperties } from 'react';
import type { SobolDetail, SolverRun } from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { COPY } from './copy';
import { count, indexText } from './format';

export const sobolOf = (run: SolverRun | null): SobolDetail | null =>
  run?.result?.detail?.problem === 'sobol' ? run.result.detail : null;

/** The bar scale: the largest index or interval end tier 2 sent (display scaling only), at least a sliver. */
function scaleMax(detail: SobolDetail): number {
  let max = 0;
  for (const r of detail.rows) for (const v of [r.first, r.total, r.firstCi.hi, r.totalCi.hi]) if (v > max) max = v;
  return max > 0 ? max : 1;
}

function Bar({ kind, value, lo, hi }: { kind: 'first' | 'total'; value: number; lo: number; hi: number }) {
  const style = { '--v': value, '--lo': lo, '--hi': hi } as CSSProperties;
  return (
    <span className="gp-qt-sbar" data-kind={kind} data-value={value} data-lo={lo} data-hi={hi} style={style} aria-hidden="true">
      <i />
      <b />
    </span>
  );
}

export interface SobolPanelProps {
  run: SolverRun | null;
  current: boolean;
  busy: boolean;
  looked: boolean;
}

/**
 * Sobol sensitivity (QNT-03 result): per input, the first-order index S1 and the total index ST as horizontal bars
 * with their bootstrap confidence intervals as whiskers, in tier 2's order (largest total first) and with tier 2's
 * labels. Bars are drawn by CSS from the raw indices over the set's largest value.
 */
export function SobolPanel({ run, current, busy, looked }: SobolPanelProps) {
  const detail = sobolOf(run);
  const max = detail ? scaleMax(detail) : 1;
  const status = detail ? (
    <span className="gp-qt-status">
      {run?.status === 'cancelled' && (
        <span className="gp-qt-chip" data-tone="warn" title={COPY.partialTitle}>
          {COPY.partial}
        </span>
      )}
      {!current && (
        <span className="gp-qt-chip" title={COPY.staleTitle}>
          {COPY.stale}
        </span>
      )}
      <span className="gp-qt-faint">{COPY.sobolSummary(count(detail.samples), fmt.pct(detail.confidence, { digits: 0 }))}</span>
    </span>
  ) : undefined;

  return (
    <GlassPanel
      span={3}
      className="gp-qt-sobol-panel"
      data-testid="quant-sobol"
      loading={!looked && !detail}
      header={{ label: COPY.sobolPanel, status }}
    >
      {!detail ? (
        <div className="gp-qt-empty">
          {busy && <ComputeFlow active variant="field" />}
          <p>{COPY.noSobol}</p>
        </div>
      ) : (
        <div className="gp-qt-sobol" data-stale={!current || undefined} style={{ '--max': max } as CSSProperties}>
          {busy && (
            <div className="gp-qt-flow" aria-hidden="true">
              <ComputeFlow active variant="field" />
            </div>
          )}
          <p className="gp-qt-legend">
            <span className="gp-qt-key" data-kind="first">
              {COPY.first}
            </span>{' '}
            {COPY.firstLong}{' '}
            <span className="gp-qt-key" data-kind="total">
              {COPY.total}
            </span>{' '}
            {COPY.totalLong}
          </p>
          <ol className="gp-qt-sobol-rows" aria-label={COPY.sobolList} tabIndex={0}>
            {detail.rows.map((r) => (
              <li key={r.input} data-input={r.input}>
                <div className="gp-qt-srow-head">
                  <span className="gp-qt-srow-label" title={r.label}>
                    {r.label}
                  </span>
                  <span className="gp-qt-mono">
                    {COPY.rowText(`${COPY.first} ${indexText(r.first)}`, `${COPY.total} ${indexText(r.total)}`)}
                  </span>
                </div>
                <Bar kind="first" value={r.first} lo={r.firstCi.lo} hi={r.firstCi.hi} />
                <Bar kind="total" value={r.total} lo={r.totalCi.lo} hi={r.totalCi.hi} />
                <span className="gp-qt-sr">
                  {`${COPY.first} ${COPY.ci(indexText(r.firstCi.lo), indexText(r.firstCi.hi))}; ${COPY.total} ${COPY.ci(indexText(r.totalCi.lo), indexText(r.totalCi.hi))}`}
                </span>
              </li>
            ))}
          </ol>
          <p className="gp-qt-faint gp-qt-legend-note">{COPY.legend}</p>
        </div>
      )}
    </GlassPanel>
  );
}
