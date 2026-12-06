# charts/sitemap

Site map for the Studies · Network result (TEL-16). Import as `@glidepath/ui/charts/sitemap`.

```tsx
<Sitemap nodes={[{ id: 'S-1', label: 'Main', region: 'na', tier: 'gold', hub: true }]} edges={[{ from: 'S-2', to: 'S-1', kind: 'spoke' }]} />
```

- Presentational. An equirectangular dot plot (longitude across, latitude up) with **no base map and no external tiles**.
- Dots by tier: gold = accent, silver = ink2, bronze = ink3. Hubs are larger. A site at risk wears a warn ring.
- Links: `spoke` (a site to its hub), `backup` (dashed, bowed), `core` (hairline between hubs).
- A node without coordinates sits on a small spiral round its region's centroid, so a site list without lat/lon still reads.
- Hover (native tooltip) shows the node's `title`. Words of the legend come from `labels`.
