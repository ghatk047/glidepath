/**
 * Sitemap layout (TEL-16): an equirectangular dot plot with no base map and no external tiles. Pure geometry: it places
 * the nodes tier 2 sent and measures nothing else. A node with a latitude and longitude sits where they say; a node
 * without sits on a small spiral around its region's centroid, so a site list with no coordinates still reads.
 */

export const SITEMAP_VIEWBOX = { width: 720, height: 340 } as const;
/** Space kept clear around the plot (user units). */
export const SITEMAP_PAD = 26;
/** Dot radii (user units): a site, a hub, and the ring of a site at risk beyond its dot. */
export const SITEMAP_DOT = { site: 3.4, hub: 6, ring: 3.2 } as const;
/** Spiral step of the nodes around a region centroid, and the golden angle between them. */
const SPIRAL_STEP = 6.5;
const GOLDEN_ANGLE = 2.399963229728653;
/** The least span (degrees) the plot covers, so one point or one line still gets a sensible scale. */
const MIN_SPAN = 24;
/** Bow of a backup link as a share of its length. */
const BOW = 0.14;

/** Where a region sits on the plot when a node has no coordinates (degrees; the region ids are the product's). */
export const REGION_CENTROID: Readonly<Record<string, { readonly lat: number; readonly lon: number }>> = {
  na: { lat: 40, lon: -98 },
  latam: { lat: -14, lon: -60 },
  eu: { lat: 50, lon: 10 },
  mea: { lat: 14, lon: 32 },
  in: { lat: 22, lon: 78 },
  apac: { lat: 12, lon: 115 },
};
const FALLBACK = { lat: 0, lon: 0 };

export type SitemapTier = 'gold' | 'silver' | 'bronze';

export interface SitemapNode {
  readonly id: string;
  readonly label: string;
  readonly region: string;
  readonly lat?: number;
  readonly lon?: number;
  readonly tier: SitemapTier;
  readonly hub?: boolean;
  /** Draws the warn ring. */
  readonly risk?: boolean;
  /** Hover text: the site's label and links, as the caller words them. */
  readonly title?: string;
}

export interface SitemapEdge {
  readonly from: string;
  readonly to: string;
  /** `spoke`: a site's primary link to its hub; `backup`: dashed, bowed; `core`: a hairline between hubs. */
  readonly kind: 'spoke' | 'backup' | 'core';
}

export interface Placed {
  readonly node: SitemapNode;
  readonly x: number;
  readonly y: number;
}

export interface SitemapLayout {
  readonly placed: readonly Placed[];
  readonly at: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
}

/** Positions of every node in the viewBox. Deterministic: the same nodes in any order land in the same places. */
export function layoutSitemap(nodes: readonly SitemapNode[]): SitemapLayout {
  const geo = (n: SitemapNode): { lat: number; lon: number } | null => (n.lat !== undefined && n.lon !== undefined ? { lat: n.lat, lon: n.lon } : null);
  const centre = (region: string) => REGION_CENTROID[region] ?? FALLBACK;
  const pts: { lat: number; lon: number }[] = [];
  for (const n of nodes) pts.push(geo(n) ?? centre(n.region));
  const lons = pts.map((p) => p.lon);
  const lats = pts.map((p) => p.lat);
  const lo = { lon: Math.min(...lons, Infinity), lat: Math.min(...lats, Infinity) };
  const hi = { lon: Math.max(...lons, -Infinity), lat: Math.max(...lats, -Infinity) };
  const w = SITEMAP_VIEWBOX.width - 2 * SITEMAP_PAD;
  const h = SITEMAP_VIEWBOX.height - 2 * SITEMAP_PAD;
  const spanLon = Math.max(MIN_SPAN, hi.lon - lo.lon);
  const spanLat = Math.max(MIN_SPAN, hi.lat - lo.lat);
  const scale = Math.min(w / spanLon, h / spanLat);
  const midLon = (hi.lon + lo.lon) / 2;
  const midLat = (hi.lat + lo.lat) / 2;
  const project = (p: { lat: number; lon: number }) => ({ x: SITEMAP_VIEWBOX.width / 2 + (p.lon - midLon) * scale, y: SITEMAP_VIEWBOX.height / 2 - (p.lat - midLat) * scale });
  // Nodes of one region without coordinates take the spiral in id order.
  const order = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const nth = new Map<string, number>();
  const at = new Map<string, { x: number; y: number }>();
  for (const n of order) {
    const g = geo(n);
    if (g !== null) {
      at.set(n.id, project(g));
      continue;
    }
    const i = nth.get(n.region) ?? 0;
    nth.set(n.region, i + 1);
    const c = project(centre(n.region));
    const r = SPIRAL_STEP * Math.sqrt(i);
    at.set(n.id, { x: c.x + r * Math.cos(i * GOLDEN_ANGLE), y: c.y + r * Math.sin(i * GOLDEN_ANGLE) });
  }
  return { placed: nodes.map((node) => ({ node, ...at.get(node.id)! })), at };
}

/** Path of a link between two placed points: straight, or bowed to one side for a backup. */
export function linkPath(a: { x: number; y: number }, b: { x: number; y: number }, bowed: boolean): string {
  const f = (v: number) => Math.round(v * 10) / 10;
  if (!bowed) return `M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}`;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const cx = mx - (b.y - a.y) * BOW;
  const cy = my + (b.x - a.x) * BOW;
  return `M${f(a.x)} ${f(a.y)}Q${f(cx)} ${f(cy)} ${f(b.x)} ${f(b.y)}`;
}
