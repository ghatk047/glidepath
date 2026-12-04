import { GlassPanel, Grid } from '@glidepath/ui/glass';

/**
 * Tenant data (module 'data'): placeholder until TEN-05 builds the screen. The module id comes from the contract
 * (`AppModule`, NXT-02); this stub keeps the rail, routing and the exhaustive module records complete.
 */
export default function DataStub() {
  return (
    <main className="gp-module gp-data" aria-label="Tenant data">
      <Grid>
        <GlassPanel span={12} header={{ label: 'Tenant data' }}>
          <p>Tenant identity, members, and bundle export and import. Coming soon.</p>
        </GlassPanel>
      </Grid>
    </main>
  );
}
