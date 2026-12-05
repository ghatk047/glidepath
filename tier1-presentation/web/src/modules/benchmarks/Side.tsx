import { useMemo } from 'react';
import type { MarketBenchmark } from '@glidepath/api-contract';
import { CATEGORY_LABEL, COPY } from './copy';
import { dayOf, showUnit, showValue } from './format';
import { ConfidenceDot, SourceLink } from './Table';

/**
 * The selected benchmark and the other rows that share its unit, ranked by the value in use
 * (the cloud vCPU-hour rates side by side, for one). Values are tier 2's; only the order is chosen here.
 */
export function SideDetail({
  row,
  all,
  onSelect,
}: {
  row: MarketBenchmark | null;
  /** The whole snapshot, so peers show whatever the table filters hide. */
  all: readonly MarketBenchmark[];
  onSelect(id: string): void;
}) {
  const peers = useMemo(
    () => (row ? all.filter((b) => b.unit === row.unit).sort((a, b) => a.effective - b.effective || a.name.localeCompare(b.name)) : []),
    [all, row],
  );
  if (!row) return <p className="gp-bm-muted">{COPY.pickOne}</p>;
  const d = COPY.detail;
  const unit = showUnit(row.unit);
  return (
    <div className="gp-bm-detail" data-testid="benchmarks-detail">
      <div>
        <p className="gp-bm-eyebrow">{CATEGORY_LABEL[row.category]}</p>
        <p className="gp-bm-detail-name">{row.name}</p>
      </div>
      <dl className="gp-bm-facts">
        <div>
          <dt>{d.market}</dt>
          <dd data-fact="market">
            {showValue(row.value, row.unit)} <small>{unit}</small>
          </dd>
        </div>
        {row.override && (
          <div>
            <dt>{d.yours}</dt>
            <dd data-fact="yours">
              {showValue(row.override.value, row.unit)} <small>{unit}</small>
              <small className="gp-bm-block">{COPY.setBy(row.override.by, dayOf(row.override.at))}</small>
            </dd>
          </div>
        )}
        <div data-in-use="true">
          <dt>{d.inUse}</dt>
          <dd data-fact="in-use">
            {showValue(row.effective, row.unit)} <small>{unit}</small>
          </dd>
        </div>
        <div>
          <dt>{d.region}</dt>
          <dd>{row.region}</dd>
        </div>
        <div>
          <dt>{d.asOf}</dt>
          <dd>{row.asOf}</dd>
        </div>
        <div>
          <dt>{d.confidence}</dt>
          <dd>
            <ConfidenceDot level={row.confidence} />
          </dd>
        </div>
        <div>
          <dt>{d.source}</dt>
          <dd>
            <SourceLink b={row} />
          </dd>
        </div>
      </dl>
      <section className="gp-bm-peers" aria-label={COPY.sameUnit(row.unit)}>
        <p className="gp-bm-eyebrow">{COPY.sameUnit(row.unit)}</p>
        {peers.length < 2 ? (
          <p className="gp-bm-muted">{COPY.sameUnitNone}</p>
        ) : (
          <ol className="gp-bm-peer-list">
            {peers.map((p) => (
              <li key={p.id} data-current={p.id === row.id}>
                <button type="button" className="gp-bm-pick" aria-current={p.id === row.id ? 'true' : undefined} onClick={() => onSelect(p.id)}>
                  {p.name}
                </button>
                <span className="gp-bm-num">{showValue(p.effective, p.unit)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
