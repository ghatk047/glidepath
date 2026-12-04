import { GlassPanel, Grid } from '@glidepath/ui/glass';

/**
 * Scenario builder (module 'builder'): placeholder until SCN-03 builds the screen. The module id comes from the contract
 * (`AppModule`, NXT-02); this stub keeps the rail, routing and the exhaustive module records complete.
 */
export default function BuilderStub() {
  return (
    <main className="gp-module gp-builder" aria-label="Scenario builder">
      <Grid>
        <GlassPanel span={12} header={{ label: 'Scenario builder' }}>
          <p>Build a scenario from a base, preview it live and compare up to four. Coming soon.</p>
        </GlassPanel>
      </Grid>
    </main>
  );
}
