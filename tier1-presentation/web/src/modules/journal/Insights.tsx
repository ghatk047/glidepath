import type { BundleResponse, JournalDrift, JournalInsights } from '@glidepath/api-contract';
import { COPY } from './copy';
import { cellFormatter } from './format';

const r1 = (n: number): number => Math.round(n * 10) / 10;
const W = 120;
const H = 28;

/** The drift series as a polyline, scaled into its box (tokens colour it). Values are tier 2's; only the box fit is here. */
export function Sparkline({ drift }: { drift: JournalDrift }) {
  const values = drift.points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const step = values.length > 1 ? W / (values.length - 1) : 0;
  const points = values.map((v, i) => `${r1(i * step)},${r1(H - ((v - lo) / span) * (H - 4) - 2)}`).join(' ');
  return (
    <svg className="gp-jr-spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${COPY.drift} ${drift.scenarioLabel}`} data-testid="journal-spark">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const SHOWN_LEVERS = 5;

/** Three small blocks: the most-challenged assumptions, the levers nobody has switched on, the plan drift. */
export function InsightsStrip({ insights, bundle }: { insights: JournalInsights | null; bundle: BundleResponse | undefined }) {
  if (insights === null) return <p className="gp-jr-muted">{COPY.loading}</p>;
  const drift = insights.drift[0];
  const show = drift ? cellFormatter(bundle, drift.cell) : null;
  return (
    <div className="gp-jr-insights" data-testid="journal-insights">
      <section aria-label={COPY.challenged}>
        <h3 className="gp-jr-eyebrow">{COPY.challenged}</h3>
        {insights.challenged.length === 0 ? (
          <p className="gp-jr-muted">{COPY.none}</p>
        ) : (
          <ol className="gp-jr-top">
            {insights.challenged.map((c) => (
              <li key={`${c.var}|${c.member}`}>
                <span>{c.label}{c.member !== '' ? ` · ${c.member}` : ''}</span>
                <small>{COPY.challengedLine(c.changes, c.people)}</small>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-label={COPY.unused}>
        <h3 className="gp-jr-eyebrow">{COPY.unused}</h3>
        {insights.unusedLevers.length === 0 ? (
          <p className="gp-jr-muted">{COPY.allUsed}</p>
        ) : (
          <ul className="gp-jr-levers">
            {insights.unusedLevers.slice(0, SHOWN_LEVERS).map((l) => (
              <li key={l.id}>{l.label}</li>
            ))}
            {insights.unusedLevers.length > SHOWN_LEVERS && (
              <li data-more="true">{COPY.moreLevers(insights.unusedLevers.length - SHOWN_LEVERS)}</li>
            )}
          </ul>
        )}
      </section>
      <section aria-label={COPY.drift}>
        <h3 className="gp-jr-eyebrow">{COPY.drift}</h3>
        {drift ? (
          <div className="gp-jr-drift">
            <Sparkline drift={drift} />
            <small>
              {drift.scenarioLabel} · {show!(drift.points[drift.points.length - 1]!.value)}
            </small>
          </div>
        ) : (
          <p className="gp-jr-muted">{COPY.noDrift}</p>
        )}
      </section>
    </div>
  );
}
