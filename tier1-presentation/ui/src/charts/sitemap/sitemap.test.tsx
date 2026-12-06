// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Sitemap, SITEMAP_VIEWBOX, layoutSitemap, linkPath, sitemapCss, type SitemapNode } from './index';

afterEach(cleanup);

const nodes: SitemapNode[] = [
  { id: 'H1', label: 'Hub NA', region: 'na', tier: 'gold', hub: true, lat: 40.7, lon: -74 },
  { id: 'H2', label: 'Hub EU', region: 'eu', tier: 'gold', hub: true, lat: 51.5, lon: -0.1 },
  { id: 'S1', label: 'Airport NA 1', region: 'na', tier: 'silver', risk: true, title: 'Airport NA 1 · Carrier B dia 100' },
  { id: 'S2', label: 'Store EU 1', region: 'eu', tier: 'bronze' },
  { id: 'S3', label: 'Store EU 2', region: 'eu', tier: 'bronze' },
];

describe('TEL-16 Sitemap', () => {
  it('draws a dot per node by tier, larger hubs, a warn ring for a site at risk, and core, spoke and dashed backup links', () => {
    render(
      <Sitemap
        nodes={nodes}
        edges={[
          { from: 'H1', to: 'H2', kind: 'core' },
          { from: 'S1', to: 'H1', kind: 'spoke' },
          { from: 'S1', to: 'H1', kind: 'backup' },
          { from: 'S9', to: 'H1', kind: 'spoke' },
        ]}
      />,
    );
    const dot = (id: string) => document.querySelector(`[data-site="${id}"] .gp-sitemap-dot`)!;
    expect(document.querySelectorAll('[data-site]')).toHaveLength(5);
    expect(dot('H1').getAttribute('data-tier')).toBe('gold');
    expect(dot('S2').getAttribute('data-tier')).toBe('bronze');
    expect(Number(dot('H1').getAttribute('r'))).toBeGreaterThan(Number(dot('S1').getAttribute('r')));
    expect(document.querySelectorAll('.gp-sitemap-ring')).toHaveLength(2); // the site's ring and the legend's
    expect(document.querySelector('[data-site="S1"] .gp-sitemap-ring')).not.toBeNull();
    expect(document.querySelector('[data-site="S2"] .gp-sitemap-ring')).toBeNull();
    expect(document.querySelectorAll('path[data-kind="core"]')).toHaveLength(1);
    expect(document.querySelectorAll('path[data-kind="spoke"]')).toHaveLength(1); // the edge to an unknown node is skipped
    expect(document.querySelector('path[data-kind="backup"]')!.getAttribute('d')).toContain('Q');
    expect(document.querySelector('[data-site="S1"] title')!.textContent).toBe('Airport NA 1 · Carrier B dia 100');
  });

  it('places nodes without coordinates on a ring round their region, inside the viewBox, and is order independent', () => {
    const a = layoutSitemap(nodes);
    const b = layoutSitemap([...nodes].reverse());
    for (const n of nodes) expect(a.at.get(n.id)).toEqual(b.at.get(n.id));
    for (const { x, y } of a.placed) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(SITEMAP_VIEWBOX.width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(SITEMAP_VIEWBOX.height);
    }
    // two EU stores share a region and are not on the same spot
    expect(a.at.get('S2')).not.toEqual(a.at.get('S3'));
    // longitude runs left to right, latitude bottom to top
    expect(a.at.get('H2')!.x).toBeGreaterThan(a.at.get('H1')!.x);
    expect(a.at.get('H2')!.y).toBeLessThan(a.at.get('H1')!.y);
    expect(layoutSitemap([]).placed).toEqual([]);
    expect(linkPath({ x: 0, y: 0 }, { x: 10, y: 0 }, false)).toBe('M0 0L10 0');
  });

  it('holds no external URL and passes axe', async () => {
    const { container } = render(<Sitemap nodes={nodes} edges={[{ from: 'S2', to: 'H2', kind: 'spoke' }]} />);
    expect(container.innerHTML).not.toMatch(/https?:\/\//);
    expect(sitemapCss).not.toMatch(/https?:\/\/|url\(/);
    const r = await axe.run(container);
    expect(r.violations).toEqual([]);
  });
});
