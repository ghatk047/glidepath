import type { LicenceMixDetail, LicenceProductRow } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { Icon } from '../../../global/shell/modules';
import { Assumes } from '../Assumes';
import { headlineText } from '../format';
import type { StudyStepProps } from '../registry';
import { LIC, MONTHS, MOVE_LABEL } from './copy';
import { useRunDetail } from './useRunDetail';

const PCT = 100;
/** Headroom above the tallest bar so its value label has room. */
const HEADROOM = 1.12;

const seats = (cs: readonly { n: number }[]): number => cs.reduce((s, c) => s + c.n, 0);

function kpiText(k: LicenceMixDetail['kpis'][number]): string {
  if (k.unit === 'month') return k.value >= 1 && k.value <= MONTHS.length ? MONTHS[Math.round(k.value) - 1]! : LIC.none;
  return fmt.fte(k.value);
}

interface Column {
  key: string;
  label: string;
  /** Bottom and top of the bar on the money axis, $M. */
  from: number;
  to: number;
  text: string;
  level: boolean;
  /** A step that costs (the bar rises). */
  cost?: boolean;
}

/** The columns of the waterfall: today, each move's drop, the best. Placement only: every number is tier 2's. */
export function columns(d: LicenceMixDetail): Column[] {
  const out: Column[] = [{ key: 'today', label: LIC.today, from: 0, to: d.today, text: fmt.money(d.today), level: true }];
  let at = d.today;
  for (const s of d.steps) {
    const next = at - s.saving;
    out.push({ key: s.move, label: MOVE_LABEL[s.move], from: Math.min(at, next), to: Math.max(at, next), text: fmt.signed(-s.saving), level: false, cost: s.saving < 0 });
    at = next;
  }
  out.push({ key: 'best', label: LIC.best, from: 0, to: d.best, text: fmt.money(d.best), level: true });
  return out;
}

/** One waterfall: Today → the moves → Compliance → Best. A drop is a saving; a rise is what the estate lacks. */
export function Waterfall({ detail }: { detail: LicenceMixDetail }) {
  const cols = columns(detail);
  const top = Math.max(...cols.map((c) => c.to), Number.EPSILON) * HEADROOM;
  const pct = (v: number): string => `${Math.max(0, Math.min(PCT, (v / top) * PCT))}%`;
  return (
    <ul className="gp-lc-fall" aria-label={LIC.steps} data-part="waterfall">
      {cols.map((c) => (
        <li key={c.key} data-step={c.key} data-level={c.level || undefined} data-cost={c.cost || undefined}>
          <span className="gp-lc-val">{c.text}</span>
          <span className="gp-lc-plot">
            <span className="gp-lc-bar" style={{ bottom: pct(c.from), height: `calc(${pct(c.to)} - ${pct(c.from)})` }} />
          </span>
          <span className="gp-lc-lbl">{c.label}</span>
        </li>
      ))}
    </ul>
  );
}

function ProductRow({ row }: { row: LicenceProductRow }) {
  return (
    <li className="gp-lc-product" data-product={row.product}>
      <span className="gp-lc-name" title={row.publisher}>
        {row.product}
      </span>
      <span className="gp-lc-seats">
        {fmt.fte(seats(row.owned))} <Icon paths='<path d="M5 12h14M13 6l6 6-6 6"/>' /> {fmt.fte(seats(row.best))}
      </span>
      <strong className="gp-dv-save">{row.saving > 0 ? fmt.money(row.saving) : '—'}</strong>
    </li>
  );
}

/**
 * Licences, step 3: one hero number (with the in-year part muted), one waterfall, three tiles and every product.
 * Everything shown is tier 2's; the geometry only places its numbers.
 */
export function LicencesResult({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { run, detail, error } = useRunDetail(tenant, tile.run?.runId);
  if (tile.run === null) return <p className="gp-st-empty">{LIC.noResult}</p>;
  if (error !== null)
    return (
      <p className="gp-st-problem" role="alert">
        {error}
      </p>
    );
  if (run !== null && run.status === 'failed')
    return (
      <p className="gp-st-problem" role="alert">
        {run.error?.detail ?? LIC.failed}
      </p>
    );
  if (detail === null)
    return (
      <p className="gp-st-empty" role="status" data-part="running">
        {LIC.running}
      </p>
    );
  return (
    <div className="gp-lc-result" data-part="result">
      <header className="gp-dv-hero">
        <p className="gp-st-hero" data-part="hero">
          <strong>{LIC.save(headlineText(detail.headline))}</strong>
        </p>
        <Assumes assumed={detail.handoff.assumed} />
        <span className="gp-lc-inyear" data-part="in-year">
          {LIC.inYear(fmt.money(detail.inYear))}
        </span>
        {detail.sample && (
          <span className="gp-st-chip" data-part="sample">
            {LIC.sample}
          </span>
        )}
        {detail.basis !== null && (
          <span className="gp-st-chip" data-tone={detail.basis.covered < 0.5 ? 'warn' : undefined} data-part="basis">
            {LIC.covers(fmt.pct(detail.basis.covered, { digits: 0 }), detail.basis.label)}
          </span>
        )}
      </header>
      <div className="gp-lc-body">
        <div className="gp-lc-left">
          <Waterfall detail={detail} />
          <ul className="gp-dv-kpis" aria-label="KPIs">
            {detail.kpis.map((k) => (
              <li key={k.id} data-kpi={k.id} data-tone={k.tone}>
                <strong>{kpiText(k)}</strong>
                <span>{k.label}</span>
              </li>
            ))}
          </ul>
        </div>
        <section className="gp-lc-list">
          <h3 className="gp-lc-count" data-part="product-count">
            {LIC.allProducts(fmt.fte(detail.products.length))}
          </h3>
          {/* every product, the biggest saving first as tier 2 orders them; it scrolls */}
          <ul className="gp-lc-products" aria-label={LIC.products} tabIndex={0}>
            {detail.products.map((p) => (
              <ProductRow key={`${p.publisher}|${p.product}`} row={p} />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
