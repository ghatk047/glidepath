// SSS-01 acceptance on the seed tenant (preset C): the real engine, the seed spend cube and the simulator. Pure: reads files only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STRATEGY_DEFAULTS, readSourcingParams, sourcingLines, vendorSpend } from '@glidepath/domain';
import { compileModel, findScenario, resolveInputs as engineInputs } from '@glidepath/engine';
import { compareStrategies } from '@glidepath/solvers';
import type { Member, TenantMembers } from '@glidepath/spec';
import { loadModelBundleFromDir, readTenantSeed } from '@glidepath/spec/node';
import { describe, expect, it } from 'vitest';
import { consolidationVendors } from './consolidation';
import { strategyTowers } from './strategy';

const repo = (p: string): string => fileURLToPath(new URL(`../../../../../${p}`, import.meta.url));

describe('seed tenant, preset C', async () => {
  const [bundle, seed] = await Promise.all([loadModelBundleFromDir(repo('docs/spec')), readTenantSeed(repo('docs/spec/seed/aa'))]);
  const members: TenantMembers = seed.dimensionMembers;
  const model = compileModel(bundle, members);
  const { values, overrides } = engineInputs(bundle, seed.variableValues, findScenario(seed.scenarios, 'C'));
  const ev = model.evaluate(values, overrides);
  const sourcing = JSON.parse(readFileSync(repo('tier3-data/seed/aa/sourcing.json'), 'utf8')) as {
    dimensions: Record<'contract' | 'sourcing_param' | 'vendor_bucket', Member[]>;
  };
  const rows = new Map((members['line'] ?? []).map((l) => [l.id, { vendor_text: l['vendor'], vendor_key: null, qty: l['qty'], unit: l['unit'] }]));
  const lines = sourcingLines(members, rows, ev);
  const cube = vendorSpend({ scenarioId: 'C', lines, members, contracts: sourcing.dimensions.contract, buckets: sourcing.dimensions.vendor_bucket });
  const vendors = consolidationVendors(cube, lines, members);
  const params = readSourcingParams(sourcing.dimensions.sourcing_param).params;
  const towers = strategyTowers(vendors, members);
  const tower = towers.find((t) => t.preferred.length >= 4)!;

  it('the catalog has towers, and one with at least four preferred vendors', () => {
    expect(towers.length).toBeGreaterThan(1);
    expect(tower).toBeDefined();
  });

  it('panel 6 to 3 and captive 30% on the largest such tower: concentration up, third-party total down, ranges ordered', () => {
    const keep = tower.preferred.slice(0, 3).map((p) => p.vendor);
    const started = Date.now();
    const out = compareStrategies({
      vendors,
      params,
      defaults: STRATEGY_DEFAULTS,
      draws: 200,
      strategies: [
        { id: 'panel', name: 'Panel', blocks: [{ type: 'panel', pool: tower.pool, keep }] },
        { id: 'captive', name: 'Captive 30%', blocks: [{ type: 'captive', pool: tower.pool, share: 0.3 }] },
      ],
    });
    const [panel, captive] = out.strategies as [(typeof out.strategies)[number], (typeof out.strategies)[number]];
    expect(panel.concentration.hhiAfter).toBeGreaterThan(panel.concentration.hhiBefore);
    expect(panel.concentration.vendorsAfter).toBeLessThan(panel.concentration.vendorsBefore);
    expect(captive.concentration.thirdPartyAfter).toBeLessThan(captive.concentration.thirdPartyBefore);
    for (const s of out.strategies) {
      for (const p of [s.range.net, s.range.npv, s.range.savings, s.range.transition, s.range.dualRun]) {
        expect(p.p10).toBeLessThanOrEqual(p.p50);
        expect(p.p50).toBeLessThanOrEqual(p.p90);
      }
    }
    console.info(
      `seed C: tower ${tower.pool} (${tower.preferred.length} preferred, ${tower.spend.toFixed(1)}M); panel keep ${keep.length}: ` +
        `net3y P50 ${panel.range.net.p50.toFixed(2)} (P10 ${panel.range.net.p10.toFixed(2)}, P90 ${panel.range.net.p90.toFixed(2)}), ` +
        `transition ${panel.range.transition.p50.toFixed(2)}, HHI ${panel.concentration.hhiBefore.toFixed(0)} to ${panel.concentration.hhiAfter.toFixed(0)}, ` +
        `top ${panel.concentration.topVendor} ${(panel.concentration.topShareAfter * 100).toFixed(1)}%, vendors ${panel.concentration.vendorsBefore} to ${panel.concentration.vendorsAfter}; ` +
        `captive net3y P50 ${captive.range.net.p50.toFixed(2)}; ${Date.now() - started} ms`,
    );
  });
});
