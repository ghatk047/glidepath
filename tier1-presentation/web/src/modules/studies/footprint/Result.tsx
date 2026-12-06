import type { LeversMonthlyView, LocationPlanDetail } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { MonthlyCurve } from '@glidepath/ui/charts/monthly';
import { useBindContext } from '../../../bind';
import { Assumes } from '../Assumes';
import { headlineText } from '../format';
import type { StudyStepProps } from '../registry';
import { LOC } from './copy';
import { Legend, monogram } from './Legend';
import { useRunDetail } from './useRunDetail';

const FIRST = 0;
const BINDING_SHOWN = 1;

/** The bars' series: one band per location (the home location first), a point for today and one per year. */
function heads(detail: LocationPlanDetail): LeversMonthlyView {
  return {
    families: detail.locations.map((l) => ({ key: l.id, values: [detail.today[l.id] ?? 0, ...detail.years.map((y) => y.heads[l.id] ?? 0)] })),
    levers: [],
  };
}

/**
 * Footprint, step 3: one hero number (the saving over the horizon, the NPV muted), heads by location as stacked bars
 * (today, then each year), and three tiles: the GCC path, the first year's saving and what binds. Everything shown is
 * tier 2's; the geometry only places its numbers.
 */
export function FootprintResult({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { run, detail, error } = useRunDetail(tenant, tile.run?.runId);
  if (tile.run === null) return <p className="gp-st-empty">{LOC.noResult}</p>;
  if (error !== null)
    return (
      <p className="gp-st-problem" role="alert">
        {error}
      </p>
    );
  if (run !== null && run.status === 'failed')
    return (
      <p className="gp-st-problem" role="alert">
        {run.error?.detail ?? LOC.failed}
      </p>
    );
  if (detail === null)
    return (
      <p className="gp-st-empty" role="status" data-part="running">
        {LOC.running}
      </p>
    );
  if (detail.message !== undefined)
    return (
      <p className="gp-st-problem" role="alert" data-part="message">
        {detail.message}
      </p>
    );
  const labels = Object.fromEntries(detail.locations.map((l) => [l.id, monogram(l, detail.locations)]));
  const xLabels = ['Today', ...detail.years.map((y) => `Y${y.year}`)];
  const year1 = detail.years[FIRST];
  const binding = detail.binding[FIRST];
  return (
    <div className="gp-fp-result" data-part="result">
      <header className="gp-dv-hero">
        <p className="gp-st-hero" data-part="hero">
          <strong>{LOC.saveHero(headlineText(detail.headline))}</strong>
        </p>
        <Assumes assumed={detail.handoff.assumed} />
        <span className="gp-fp-sub" data-part="sub">
          {LOC.total(detail.horizon)} {fmt.money(detail.cumulative)} · {LOC.npv} {fmt.money(detail.npv)}
        </span>
        {detail.sample && (
          <span className="gp-st-chip" data-part="sample">
            {LOC.fromModel}
          </span>
        )}
      </header>
      <figure className="gp-fp-chart" data-part="chart">
        <MonthlyCurve series={heads(detail)} mode="bars" unit="count" labels={labels} xLabels={xLabels} title={LOC.chart} />
        <Legend locations={detail.locations} />
      </figure>
      <ul className="gp-dv-kpis" aria-label="KPIs">
        <li data-kpi="gcc">
          <strong className="gp-fp-path" data-part="gcc-path">
            {detail.gccPath.map((n, i) => (
              <span key={i}>{fmt.signed(n, 'fte')}</span>
            ))}
          </strong>
          <span>{LOC.path}</span>
        </li>
        <li data-kpi="year1">
          <strong>{year1 === undefined ? LOC.none : fmt.money(year1.saving)}</strong>
          <span>{LOC.year1}</span>
        </li>
        <li data-kpi="binding">
          <strong>
            {binding === undefined ? LOC.none : binding.label}
            {detail.binding.length > BINDING_SHOWN && <small> +{detail.binding.length - BINDING_SHOWN}</small>}
          </strong>
          <span>{LOC.binding}</span>
        </li>
      </ul>
    </div>
  );
}
