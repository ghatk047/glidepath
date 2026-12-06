import type { LeasebackDetail, LeasebackPlan } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import type { StudyStepProps } from '../registry';
import { SLB } from './copy';
import { Headroom } from './Headroom';
import { useRunDetail } from './useRunDetail';

const money = (v: number | null): string => (v === null ? SLB.none : fmt.money(v));

function kpiText(k: LeasebackDetail['kpis'][number]): string {
  if (k.unit === '$M') return fmt.money(k.value);
  if (k.unit === '$M/yr') return `${fmt.money(k.value)}/yr`;
  if (k.unit === 'pct') return fmt.pct(k.value, { digits: 0 });
  return fmt.fte(k.value);
}

type Column = { id: 'hold' | 'leaseback' | 'carveOut'; label: string; plan: LeasebackPlan };

/** The plans side by side: rows are the five figures a CFO asks for. The carve-out column carries the Bold chip. */
function Compare({ detail }: { detail: LeasebackDetail }) {
  const cols: Column[] = [
    { id: 'hold', label: SLB.hold, plan: detail.plans.hold },
    { id: 'leaseback', label: SLB.leaseback, plan: detail.plans.leaseback },
    ...(detail.plans.carveOut === undefined ? [] : [{ id: 'carveOut' as const, label: SLB.carveOut, plan: detail.plans.carveOut }]),
  ];
  const rows: { id: string; label: string; of: (p: LeasebackPlan) => string }[] = [
    { id: 'cash', label: SLB.cash, of: (p) => money(p.cashNow) },
    { id: 'npv', label: SLB.npv, of: (p) => money(p.npv) },
    { id: 'pnl', label: SLB.pnl, of: (p) => money(p.pnlY1) },
    { id: 'headroom', label: SLB.headroom, of: (p) => (p.headroom === null ? SLB.none : fmt.money(p.headroom, { digits: 0 })) },
    { id: 'run', label: SLB.itRun, of: (p) => money(p.itRunDelta) },
  ];
  return (
    <table className="gp-sb-compare" data-part="compare" aria-label={SLB.compare}>
      <thead>
        <tr>
          <td />
          {cols.map((c) => (
            <th key={c.id} scope="col" data-plan={c.id}>
              {c.label}
              {c.id === 'carveOut' && <span className="gp-st-chip" data-part="bold">{SLB.bold}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} data-row={r.id}>
            <th scope="row">{r.label}</th>
            {cols.map((c) => (
              <td key={c.id}>{r.of(c.plan)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Leaseback, step 3: one hero number (cash now, with the NPV and implied rate muted), the covenant headroom before and
 * after, three tiles, and the plans side by side. Everything shown is tier 2's; the geometry only places its numbers.
 */
export function LeasebackResult({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { run, detail, error } = useRunDetail(tenant, tile.run?.runId);
  if (tile.run === null) return <p className="gp-st-empty">{SLB.noResult}</p>;
  if (error !== null)
    return (
      <p className="gp-st-problem" role="alert">
        {error}
      </p>
    );
  if (run !== null && run.status === 'failed')
    return (
      <p className="gp-st-problem" role="alert">
        {run.error?.detail ?? SLB.failed}
      </p>
    );
  if (detail === null)
    return (
      <p className="gp-st-empty" role="status" data-part="running">
        {SLB.running}
      </p>
    );
  const lb = detail.plans.leaseback;
  return (
    <div className="gp-sb-result" data-part="result">
      <header className="gp-dv-hero">
        <p className="gp-st-hero" data-part="hero">
          <strong>{fmt.money(detail.headline.value)}</strong>
          <span>{SLB.cash}</span>
        </p>
        <span className="gp-sb-sub" data-part="sub">
          {SLB.npv} {money(lb.npv)}
          {lb.implicitRate !== null && ` · ${fmt.pct(lb.implicitRate, { digits: 1 })} ${SLB.implied}`}
        </span>
        {detail.sample && (
          <span className="gp-st-chip" data-part="sample">
            {SLB.sample}
          </span>
        )}
        {!detail.feasible && (
          <span className="gp-st-chip" data-tone="warn" data-part="missed">
            {SLB.missed(fmt.money(detail.maxCash))}
          </span>
        )}
      </header>
      <div className="gp-sb-mid">
        {detail.covenant !== null && <Headroom before={detail.covenant.before} after={detail.covenant.after} />}
        <ul className="gp-dv-kpis" aria-label="KPIs">
          {detail.kpis.map((k) => (
            <li key={k.id} data-kpi={k.id} data-tone={k.tone}>
              <strong>{kpiText(k)}</strong>
              <span>{k.label}</span>
            </li>
          ))}
        </ul>
      </div>
      <Compare detail={detail} />
    </div>
  );
}
