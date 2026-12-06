import type { DeviceClassRow, DeviceLifecycleDetail } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { Icon } from '../../../global/shell/modules';
import { Assumes } from '../Assumes';
import { headlineText } from '../format';
import type { StudyStepProps } from '../registry';
import { DEV, OPTION_LABEL } from './copy';
import { useRunDetail } from './useRunDetail';

/** Rows of the dumbbell chart; the rest is one count. */
const TOP_ROWS = 8;
const SPREAD_PAD = 1.1;

/** One number per unit of tier 2's KPI, in the app's formats. */
function kpiText(k: DeviceLifecycleDetail['kpis'][number]): string {
  if (k.unit === '$M') return fmt.money(k.value);
  if (k.unit === 'pct') return fmt.pct(k.value, { digits: 0, signed: true });
  return fmt.fte(k.value);
}

/** P10 to P90 as one line with the median marked: positions are tier 2's numbers on a common scale. */
function Whisker({ range }: { range: DeviceLifecycleDetail['range'] }) {
  const top = Math.max(range.p90, range.p50, Number.EPSILON) * SPREAD_PAD;
  const at = (v: number): number => Math.max(0, Math.min(100, (v / top) * 100));
  return (
    <figure className="gp-dv-whisker" data-part="range" aria-label={DEV.range}>
      <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
        <line x1={at(range.p10)} x2={at(range.p90)} y1="5" y2="5" />
        <line x1={at(range.p10)} x2={at(range.p10)} y1="2" y2="8" />
        <line x1={at(range.p90)} x2={at(range.p90)} y1="2" y2="8" />
        <circle cx={at(range.p50)} cy="5" r="2.4" />
      </svg>
      <figcaption>
        <span>{fmt.money(range.p10)}</span>
        <span>{fmt.money(range.p90)}</span>
      </figcaption>
    </figure>
  );
}

/** Today's cost per device-year against the best one: two dots, the best to the left of today when it is cheaper. */
function Dumbbell({ row }: { row: DeviceClassRow }) {
  const ratio = row.today.eac > 0 ? Math.max(0, Math.min(1, row.best.eac / row.today.eac)) : 1;
  const bestX = 4 + ratio * 92;
  return (
    <svg className="gp-dv-bell" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
      <line x1={bestX} x2="96" y1="5" y2="5" />
      <circle className="today" cx="96" cy="5" r="2.6" />
      <circle className="best" cx={bestX} cy="5" r="2.6" />
    </svg>
  );
}

export function ClassRow({ row }: { row: DeviceClassRow }) {
  const keep = row.saving <= 0;
  return (
    <li className="gp-dv-class" data-class={row.class} data-option={row.best.option} data-keep={keep || undefined}>
      <span className="gp-st-icon" aria-hidden="true">
        <Icon paths={row.icon} />
      </span>
      <span className="gp-dv-name">{row.label}</span>
      <span className="gp-dv-cycle">
        {DEV.years(row.today.cycle)} <Icon paths='<path d="M5 12h14M13 6l6 6-6 6"/>' /> {DEV.years(row.best.cycle)}
      </span>
      <Dumbbell row={row} />
      <span className="gp-st-chip" data-part="option">
        {keep ? DEV.keep : OPTION_LABEL[row.best.option]}
      </span>
      <strong className="gp-dv-save">{keep ? '—' : fmt.money(row.saving)}</strong>
    </li>
  );
}

/**
 * Devices, step 3: one hero number with its P10 to P90 line, one chart (a dumbbell row per class, the biggest savings
 * first) and three tiles. Everything shown is tier 2's; the geometry only places its numbers.
 */
export function DevicesResult({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { run, detail, error } = useRunDetail(tenant, tile.run?.runId);
  if (tile.run === null) return <p className="gp-st-empty">{DEV.noResult}</p>;
  if (error !== null)
    return (
      <p className="gp-st-problem" role="alert">
        {error}
      </p>
    );
  if (run !== null && run.status === 'failed')
    return (
      <p className="gp-st-problem" role="alert">
        {run.error?.detail ?? DEV.failed}
      </p>
    );
  if (detail === null)
    return (
      <p className="gp-st-empty" role="status" data-part="running">
        {DEV.running}
      </p>
    );
  const top = detail.classes.slice(0, TOP_ROWS);
  const more = detail.classes.length - top.length;
  return (
    <div className="gp-dv-result" data-part="result">
      <header className="gp-dv-hero">
        <p className="gp-st-hero" data-part="hero">
          <strong>{DEV.save(headlineText(detail.headline))}</strong>
        </p>
        <Assumes assumed={detail.handoff.assumed} />
        {detail.sample && (
          <span className="gp-st-chip" data-part="sample">
            {DEV.sample}
          </span>
        )}
        {detail.basis !== null && (
          <span className="gp-st-chip" data-tone={detail.basis.covered < 0.5 ? 'warn' : undefined} data-part="basis">
            {DEV.covers(fmt.pct(detail.basis.covered, { digits: 0 }), detail.basis.label)}
          </span>
        )}
        <Whisker range={detail.range} />
      </header>
      <ul className="gp-dv-classes" aria-label={DEV.best}>
        {top.map((c) => (
          <ClassRow key={c.class} row={c} />
        ))}
        {more > 0 && <li className="gp-dv-more-rows">{DEV.more_classes(more)}</li>}
      </ul>
      <ul className="gp-dv-kpis" aria-label="KPIs">
        {detail.kpis.map((k) => (
          <li key={k.id} data-kpi={k.id} data-tone={k.tone}>
            <strong>{kpiText(k)}</strong>
            <span>{k.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
