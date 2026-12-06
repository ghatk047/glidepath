// SQW-01 acceptance on the seed tenant (docs/spec/seed/aa), evaluated by the real engine, against golden_results.json.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileModel, findScenario, resolveInputs as engineInputs } from '@glidepath/engine';
import type { TenantMembers } from '@glidepath/spec';
import { loadModelBundleFromDir, readTenantSeed } from '@glidepath/spec/node';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../test-support/schema-json';
import { SEED_DIR, SPEC_DIR } from '../test-support/seed-state';
import { savingsQuality } from './quality';

const golden = JSON.parse(readFileSync(resolve(repoRoot, 'docs/spec/reference/golden_results.json'), 'utf8')) as {
  scenarios: Record<string, Record<string, unknown>>;
};
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6 * Math.abs(b), 1e-9);

describe('seed tenant, every preset', async () => {
  const [bundle, seed] = await Promise.all([loadModelBundleFromDir(SPEC_DIR), readTenantSeed(SEED_DIR)]);
  const members: TenantMembers = seed.dimensionMembers;
  const model = compileModel(bundle, members);
  const run = (id: string) => {
    const { values, overrides } = engineInputs(bundle, seed.variableValues, findScenario(seed.scenarios, id));
    return savingsQuality({ scenarioId: id, ev: model.evaluate(values, overrides), members, overrides: [] });
  };

  it.each(['C', 'D'])('preset %s: gross is the golden res.tot_iy and the classes add back to it', (id) => {
    const v = run(id);
    const g = golden.scenarios[id]!;
    expect(near(v.headline.identified, g['res.tot_iy'] as number)).toBe(true);
    expect(near(v.target.reported, g['res.net'] as number)).toBe(true);
    expect(near(v.target.bar, g['res.bar'] as number)).toBe(true);
    const [gross, soft, avoid, oneTime, hard] = v.steps;
    expect(near(gross.value + soft.value + avoid.value + oneTime.value, hard.value)).toBe(true);
    expect(near(v.split.opex + v.split.capex, hard.value)).toBe(true);
    expect(v.levers).toHaveLength(17);
    // the capex part follows the engine's own capex share: L12 (hardware refresh) is mostly capex, labour far less
    const capex = (l: string) => v.levers.find((x) => x.lever === l)!.effective.capex;
    expect(capex('L12')).toBeGreaterThan(0.2);
    expect(capex('L12')).toBeGreaterThan(capex('L03'));
    // the defaults classify something as soft and as avoidance, but not everything
    expect(v.headline.hardRecurring).toBeLessThan(v.headline.identified);
    expect(v.headline.hardRecurring).toBeGreaterThan(0.5 * v.headline.identified);
    if (id === 'C') console.info(`seed C: identified ${v.headline.identified.toFixed(1)} hard recurring ${v.headline.hardRecurring.toFixed(1)} (${(v.headline.share * 100).toFixed(0)}%) countable ${v.target.countable.toFixed(1)} bar ${v.target.bar.toFixed(1)}`);
  });
});
