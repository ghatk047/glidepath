import { SITEMAP_DOT, SITEMAP_VIEWBOX, layoutSitemap, linkPath, type SitemapEdge, type SitemapNode } from './layout';
import { sitemapCss } from './styles';

/** Words of the legend; the caller owns the copy. */
export interface SitemapLabels {
  readonly gold: string;
  readonly silver: string;
  readonly bronze: string;
  readonly risk: string;
  readonly backup: string;
  /** Accessible name of the whole figure. */
  readonly figure: string;
}

export const DEFAULT_SITEMAP_LABELS: SitemapLabels = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze', risk: 'At risk', backup: 'Backup', figure: 'Site map' };

export interface SitemapProps {
  readonly nodes: readonly SitemapNode[];
  readonly edges?: readonly SitemapEdge[];
  readonly labels?: Partial<SitemapLabels>;
  readonly className?: string;
}

function SitemapStyles() {
  return (
    <style href="glidepath-charts-sitemap" precedence="glidepath">
      {sitemapCss}
    </style>
  );
}

/**
 * Sitemap (TEL-16): sites as dots coloured by tier on a plain equirectangular plot. Hubs are larger, a site at risk wears
 * a warn ring, core links are hairlines and a backup link is dashed. Presentational: nothing is computed from the data
 * beyond where to draw it, and nothing leaves the page (no map tiles, no external URL).
 */
export function Sitemap({ nodes, edges = [], labels, className }: SitemapProps) {
  const t = { ...DEFAULT_SITEMAP_LABELS, ...labels };
  const { placed, at } = layoutSitemap(nodes);
  return (
    <figure className={className} style={{ margin: 0 }} data-part="sitemap">
      <SitemapStyles />
      <svg className="gp-sitemap" viewBox={`0 0 ${SITEMAP_VIEWBOX.width} ${SITEMAP_VIEWBOX.height}`} role="img" aria-label={t.figure}>
        <g aria-hidden="true">
          {edges.map((e, i) => {
            const a = at.get(e.from);
            const b = at.get(e.to);
            if (a === undefined || b === undefined) return null;
            return <path key={`${e.from}>${e.to}>${e.kind}>${i}`} className={`gp-sitemap-${e.kind}`} d={linkPath(a, b, e.kind === 'backup')} data-kind={e.kind} />;
          })}
        </g>
        <g>
          {placed.map(({ node, x, y }) => {
            const r = node.hub === true ? SITEMAP_DOT.hub : SITEMAP_DOT.site;
            return (
              <g key={node.id} data-site={node.id} data-hub={node.hub === true || undefined} data-risk={node.risk === true || undefined}>
                <title>{node.title ?? node.label}</title>
                {node.risk === true && <circle className="gp-sitemap-ring" cx={x} cy={y} r={r + SITEMAP_DOT.ring} />}
                <circle className="gp-sitemap-dot" data-tier={node.tier} cx={x} cy={y} r={r} />
              </g>
            );
          })}
        </g>
      </svg>
      <ul className="gp-sitemap-legend" aria-label={t.figure}>
        {(['gold', 'silver', 'bronze'] as const).map((k) => (
          <li key={k}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <circle className="gp-sitemap-dot" data-tier={k} cx="5" cy="5" r="3.4" />
            </svg>
            {t[k]}
          </li>
        ))}
        <li>
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <circle className="gp-sitemap-ring" cx="5" cy="5" r="4" />
          </svg>
          {t.risk}
        </li>
        <li>
          <svg viewBox="0 0 20 10" aria-hidden="true">
            <path className="gp-sitemap-backup" d="M1 5h18" />
          </svg>
          {t.backup}
        </li>
      </ul>
    </figure>
  );
}
