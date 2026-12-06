// LIX-01 acceptance on the seed tenant (docs/spec/seed/aa), evaluated by the real engine, against golden_results.json.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileModel, findScenario, resolveInputs as engineInputs } from '@glidepath/engine';
import type { TenantMembers } from '@glidepath/spec';
import { loadModelBundleFromDir, readTenantSeed } from '@glidepath/spec/node';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../test-support/schema-json';
import { SEED_DIR, SPEC_DIR } from '../test-support/seed-state';
import { engineNets, leverInteractions } from './interactions';

const golden = JSON.parse(readFileSync(resolve(repoRoot, 'docs/spec/reference/golden_results.json'), 'utf8')) as {
  scenarios: Record<string, Record<string, unknown>>;
};
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6 * Math.abs(b), 1e-9);

describe('seed tenant, preset C', async () => {
  const [bundle, seed] = await Promise.all([loadModelBundleFromDir(SPEC_DIR), readTenantSeed(SEED_DIR)]);
  const members: TenantMembers = seed.dimensionMembers;
  const model = compileModel(bundle, members);
  const { values, overrides } = engineInputs(bundle, seed.variableValues, findScenario(seed.scenarios, 'C'));
  const ev = model.evaluate(values, overrides);
  const levers = (members['lever'] ?? []).map((l) => l.id);
  const run = (extra: typeof members['lever'] = []) =>
    leverInteractions({ scenarioId: 'C', ev, members, overrides: extra ?? [], nets: engineNets(model, ev, levers) });

  it('net is the golden res.net; the adjusted net is below it by the top overlaps; the engine already interacts', () => {
    const v = run();
    expect(near(v.net, golden.scenarios['C']!['res.net'] as number)).toBe(true);
    expect(v.adjustment).toBeGreaterThan(0);
    expect(near(v.adjustedNet, v.net - v.adjustment)).toBe(true);
    expect(v.adjustment).toBeLessThan(0.2 * v.net);
    expect(v.top.length).toBeLessThanOrEqual(5);
    expect(v.top[0]!.adjustment).toBeGreaterThanOrEqual(v.top.at(-1)!.adjustment);
    // the pairs sharing the SI pool, and the engine's own interaction between them (frontier.ts: L03 × L06)
    const pair = (a: string, b: string) => v.pairs.find((p) => p.a === a && p.b === b)!;
    expect(pair('L03', 'L06').pools).toContain('si_contingent');
    expect(pair('L03', 'L06').engine).toBeGreaterThan(0.1);
    // levers on no common pool carry no default, no adjustment
    expect(v.pairs.find((p) => p.a === 'L13' && p.b === 'L14')).toBeUndefined();
    // every pair adjustment stays inside factor × base
    for (const p of v.pairs) expect(p.adjustment).toBeLessThanOrEqual(p.factor * p.base + 1e-9);
    // the dials move it: all off → no adjustment; all full → capped below the sum of the smaller savings
    const zero = run(v.pairs.map((p) => ({ id: `${p.a},${p.b}`, label: 'x', factor: 0 })));
    expect(zero.adjustment).toBe(0);
    const full = run(v.pairs.map((p) => ({ id: `${p.a},${p.b}`, label: 'x', factor: 1 })));
    expect(full.adjustment).toBeGreaterThan(v.adjustment);
    expect(full.adjustedNet).toBeGreaterThan(0);
    console.info(
      `seed C: engine net ${v.net.toFixed(2)} adjusted ${v.adjustedNet.toFixed(2)} (−${v.adjustment.toFixed(2)}); top ` +
        v.top.map((t) => `${t.a}×${t.b} ${t.adjustment.toFixed(2)}`).join(', ') +
        `; engine L03×L06 ${pair('L03', 'L06').engine.toFixed(2)}`,
    );
  });
});
