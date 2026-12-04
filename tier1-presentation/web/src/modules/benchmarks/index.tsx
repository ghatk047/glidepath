import { GlassPanel, Grid } from '@glidepath/ui/glass';

/**
 * Market benchmarks (module 'benchmarks'): placeholder until BMK-04 builds the screen. The module id comes from the contract
 * (`AppModule`, NXT-02); this stub keeps the rail, routing and the exhaustive module records complete.
 */
export default function BenchmarksStub() {
  return (
    <main className="gp-module gp-benchmarks" aria-label="Market benchmarks">
      <Grid>
        <GlassPanel span={12} header={{ label: 'Market benchmarks' }}>
          <p>Public market benchmarks with sources, and your own overrides. Coming soon.</p>
        </GlassPanel>
      </Grid>
    </main>
  );
}
