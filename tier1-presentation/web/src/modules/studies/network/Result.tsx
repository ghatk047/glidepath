import { useMemo } from 'react';
import type { NetworkDesignDetail } from '@glidepath/api-contract';
import { Sitemap, type SitemapEdge, type SitemapNode } from '@glidepath/ui/charts/sitemap';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { NET } from './copy';
import { useRunDetail } from './useRunDetail';

const WARN = '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>';

/**
 * What the map draws, placed from tier 2's own facts: a dot per site by tier, a hub is a site others reach the core through,
 * a spoke from each site to its hub (solid), a dashed bowed link where it also has a backup or second link, and hairlines
 * for the core. Nothing is measured here.
 */
export function mapOf(d: NetworkDesignDetail): { nodes: SitemapNode[]; edges: SitemapEdge[] } {
  const risk = new Set(d.atRisk.map((r) => r.site));
  const hubs = new Set<string>([...d.sites.flatMap((s) => (s.hub === undefined ? [] : [s.hub])), ...d.core.flatMap((c) => [c.from, c.to])]);
  const nodes: SitemapNode[] = d.sites.map((s) => ({
    id: s.site,
    label: s.label,
    region: s.region,
    ...(s.lat === undefined ? {} : { lat: s.lat }),
    ...(s.lon === undefined ? {} : { lon: s.lon }),
    tier: s.tier,
    ...(hubs.has(s.site) ? { hub: true } : {}),
    ...(risk.has(s.site) ? { risk: true } : {}),
    title: [s.label, ...s.links.map((l) => `${l.carrier} ${l.tech} ${l.mbps}`)].join(' · '),
  }));
  const edges: SitemapEdge[] = [];
  const seen = new Set<string>();
  for (const c of d.core) {
    const k = `${c.from}>${c.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    edges.push({ from: c.from, to: c.to, kind: 'core' });
  }
  for (const s of d.sites) {
    if (s.hub === undefined) continue;
    edges.push({ from: s.site, to: s.hub, kind: 'spoke' });
    if (s.links.some((l) => l.role !== 'primary')) edges.push({ from: s.site, to: s.hub, kind: 'backup' });
  }
  return { nodes, edges };
}

/**
 * Network, step 3: one hero number (designed run cost, with what it costs today and the difference), the map of sites with
 * their tiers and the sites at risk, and three tiles. Everything shown is tier 2's; the map only places its numbers.
 */
export function NetworkResult({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { run, detail, error } = useRunDetail(tenant, tile.run?.runId);
  const map = useMemo(() => (detail === null ? null : mapOf(detail)), [detail]);
  if (tile.run === null) return <p className="gp-st-empty">{NET.noResult}</p>;
  if (error !== null)
    return (
      <p className="gp-st-problem" role="alert">
        {error}
      </p>
    );
  if (run !== null && run.status === 'failed')
    return (
      <p className="gp-st-problem" role="alert">
        {run.error?.detail ?? NET.failed}
      </p>
    );
  if (detail === null || map === null)
    return (
      <p className="gp-st-empty" role="status" data-part="running">
        {NET.running}
      </p>
    );
  const delta = detail.designed - detail.bill;
  return (
    <div className="gp-nt-result" data-part="result">
      <header className="gp-dv-hero">
        <p className="gp-st-hero" data-part="hero">
          <strong>{NET.perYear(fmt.money(detail.headline.value))}</strong>
          <span>{NET.designed}</span>
        </p>
        <span className="gp-nt-vs" data-part="today">
          {NET.vsToday(fmt.money(detail.bill))}
        </span>
        <span className="gp-nt-delta" data-part="delta" data-tone={delta < 0 ? 'pos' : 'warn'}>
          {fmt.signed(delta)}
        </span>
        {detail.sample && (
          <span className="gp-st-chip" data-part="sample">
            {NET.sample}
          </span>
        )}
        <span className="gp-st-chip" data-part="prices">
          {detail.prices === 'tenant' ? NET.yourPrices : NET.samplePrices}
        </span>
        {detail.basis !== null && (
          <span className="gp-st-chip" data-tone={detail.basis.covered < 0.5 ? 'warn' : undefined} data-part="basis">
            {NET.covers(fmt.pct(detail.basis.covered, { digits: 0 }), detail.basis.label)}
          </span>
        )}
        {detail.unserved.length > 0 && (
          <span className="gp-st-chip" data-tone="warn" data-part="unserved">
            {NET.unserved(fmt.fte(detail.unserved.length))}
          </span>
        )}
      </header>
      <div className="gp-nt-body">
        <div className="gp-nt-map">
          <Sitemap nodes={map.nodes} edges={map.edges} labels={{ gold: NET.gold, silver: NET.silver, bronze: NET.bronze, risk: NET.atRisk, backup: 'Backup', figure: NET.map }} />
        </div>
        <ul className="gp-nt-kpis" aria-label="KPIs">
          {detail.kpis.map((k) => (
            <li key={k.id} data-kpi={k.id} data-tone={k.tone}>
              <strong>
                {k.tone === 'warn' && <Icon paths={WARN} />}
                {k.unit === '$M' ? fmt.money(k.value) : fmt.fte(k.value)}
              </strong>
              <span>{k.label}</span>
              {k.id === 'carriers' && (
                <span className="gp-nt-share" data-part="share" aria-hidden="true">
                  {detail.carriers.map((c) => (
                    <i key={c.carrier} title={c.carrier} style={{ width: `${c.share * 100}%` }} />
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
