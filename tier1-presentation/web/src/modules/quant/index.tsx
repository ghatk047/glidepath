import { GlassPanel, Grid } from '@glidepath/ui/glass';

/**
 * Quant lab (module 'quant'): placeholder until QNT-05 builds the screen. The module id comes from the contract
 * (`AppModule`, NXT-02); this stub keeps the rail, routing and the exhaustive module records complete.
 */
export default function QuantStub() {
  return (
    <main className="gp-module gp-quant" aria-label="Quant lab">
      <Grid>
        <GlassPanel span={12} header={{ label: 'Quant lab' }}>
          <p>CVaR frontier, Sobol sensitivity and a live solver run tape. Coming soon.</p>
        </GlassPanel>
      </Grid>
    </main>
  );
}
