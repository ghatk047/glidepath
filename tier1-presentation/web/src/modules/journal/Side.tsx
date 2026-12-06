import type { BundleResponse, JournalCompare, JournalRun } from '@glidepath/api-contract';
import { COPY, KIND_LABEL } from './copy';
import { cellFormatter, inputFormatter, stamp } from './format';
import { HeadlineChip } from './Timeline';

/** A picked run with its restore action. */
function RunCard({
  run,
  tag,
  bundle,
  canWrite,
  restoring,
  onRestore,
}: {
  run: JournalRun;
  tag?: string;
  bundle: BundleResponse | undefined;
  canWrite: boolean;
  restoring: boolean;
  onRestore(id: string): void;
}) {
  return (
    <div className="gp-jr-card" data-run={run.id}>
      <p className="gp-jr-line">
        {tag && <span className="gp-jr-tag">{tag}</span>}
        <span className="gp-jr-who">{run.author?.name ?? COPY.none}</span>
        <span className="gp-jr-when">{stamp(run.createdAt)}</span>
        <span className="gp-jr-kind" data-kind={run.kind}>{KIND_LABEL[run.kind]}</span>
      </p>
      <p className="gp-jr-line gp-jr-sub">
        <span className="gp-jr-scn">{run.scenarioLabel}</span>
        <HeadlineChip run={run} bundle={bundle} />
      </p>
      {run.note !== null && run.note !== '' && <p className="gp-jr-note">{run.note}</p>}
      {run.changed.top.length > 0 && (
        <ul className="gp-jr-moves" aria-label={COPY.inputs}>
          {run.changed.top.map((t) => {
            const show = inputFormatter(bundle, t.var);
            return (
              <li key={`${t.var}|${t.member}`}>
                <span>{t.label}{t.member !== '' ? ` · ${t.member}` : ''}</span>
                <span className="gp-jr-num">{show(t.from)} → {show(t.to)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {canWrite && (
        <button type="button" className="gp-jr-btn" data-primary="true" disabled={restoring} onClick={() => onRestore(run.id)}>
          {restoring ? COPY.restoring : COPY.restore}
        </button>
      )}
    </div>
  );
}

/** The two runs side by side: input diffs and headline deltas, all computed by tier 2. */
function ComparePane({ compare, bundle }: { compare: JournalCompare; bundle: BundleResponse | undefined }) {
  return (
    <div className="gp-jr-compare" data-testid="journal-compare">
      <h3 className="gp-jr-eyebrow">{COPY.headline}</h3>
      {compare.headline.length === 0 ? (
        <p className="gp-jr-muted">{COPY.noHeadline}</p>
      ) : (
        <table className="gp-jr-table">
          <tbody>
            {compare.headline.map((h) => {
              const show = cellFormatter(bundle, h.cell);
              const signed = cellFormatter(bundle, h.cell, true);
              return (
                <tr key={h.cell} data-cell={h.cell}>
                  <th scope="row">{h.label}</th>
                  <td className="gp-jr-num">{h.a === null ? COPY.none : show(h.a)}</td>
                  <td className="gp-jr-num">{h.b === null ? COPY.none : show(h.b)}</td>
                  <td className="gp-jr-num" data-sign={h.delta === null ? undefined : h.delta > 0 ? 'pos' : h.delta < 0 ? 'neg' : undefined}>
                    {h.delta === null ? COPY.none : signed(h.delta)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <h3 className="gp-jr-eyebrow">{COPY.inputs}</h3>
      {compare.inputs.length === 0 ? (
        <p className="gp-jr-muted">{COPY.noInputDiff}</p>
      ) : (
        <table className="gp-jr-table">
          <tbody>
            {compare.inputs.map((d) => {
              const show = inputFormatter(bundle, d.var);
              return (
                <tr key={`${d.var}|${d.member}`} data-var={d.var}>
                  <th scope="row">{d.label}{d.member !== '' ? ` · ${d.member}` : ''}</th>
                  <td className="gp-jr-num">{show(d.a)}</td>
                  <td className="gp-jr-num">{show(d.b)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function SidePanel({
  runs,
  compare,
  compareError,
  bundle,
  canWrite,
  restoring,
  onRestore,
}: {
  /** The picked runs, oldest first (A, B). */
  runs: readonly JournalRun[];
  compare: JournalCompare | null;
  compareError: string | null;
  bundle: BundleResponse | undefined;
  canWrite: boolean;
  restoring: string | null;
  onRestore(id: string): void;
}) {
  if (runs.length === 0) return <p className="gp-jr-muted">{COPY.pick}</p>;
  return (
    <div className="gp-jr-side" data-testid="journal-side">
      {runs.map((r, i) => (
        <RunCard
          key={r.id}
          run={r}
          {...(runs.length === 2 ? { tag: i === 0 ? COPY.a : COPY.b } : {})}
          bundle={bundle}
          canWrite={canWrite}
          restoring={restoring === r.id}
          onRestore={onRestore}
        />
      ))}
      {compareError && <p className="gp-jr-error" role="alert">{compareError}</p>}
      {compare && <ComparePane compare={compare} bundle={bundle} />}
    </div>
  );
}
