// CRT-01 acceptance on the seed tenant (preset C): the real engine, the seed contracts and the solver. Pure: reads files only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readSourcingParams, renewalPlanInputs, sourcingLines } from '@glidepath/domain';
import { compileModel, findScenario, resolveInputs as engineInputs } from '@glidepath/engine';
import { renewalPlan } from '@glidepath/solvers';
import type { Member, TenantMembers } from '@glidepath/spec';
import { loadModelBundleFromDir, readTenantSeed } from '@glidepath/spec/node';
import { describe, expect, it } from 'vitest';

const repo = (p: string): string => fileURLToPath(new URL(`../../../../../${p}`, import.meta.url));
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.max(1e-9 * Math.abs(b), 1e-9));

describe('seed tenant, preset C', async () => {
  const [bundle, seed] = await Promise.all([loadModelBundleFromDir(repo('docs/spec')), readTenantSeed(repo('docs/spec/seed/aa'))]);
  const members: TenantMembers = seed.dimensionMembers;
  const model = compileModel(bundle, members);
  const { values, overrides } = engineInputs(bundle, seed.variableValues, findScenario(seed.scenarios, 'C'));
  const ev = model.evaluate(values, overrides);
  const sourcing = JSON.parse(readFileSync(repo('tier3-data/seed/aa/sourcing.json'), 'utf8')) as {
    dimensions: Record<'contract' | 'sourcing_param', Member[]>;
  };
  const rows = new Map((members['line'] ?? []).map((l) => [l.id, { vendor_text: l['vendor'], vendor_key: null, qty: l['qty'], unit: l['unit'] }]));
  const lines = sourcingLines(members, rows, ev);
  const params = readSourcingParams(sourcing.dimensions.sourcing_param);
  const input = renewalPlanInputs({ ev, members, contracts: sourcing.dimensions.contract, lines, params, year: 2027 });
  const plan = renewalPlan(input);

  it('the hosted PSS contract is locked for 2027, listed in the locked spend; nothing is lost or counted twice', () => {
    const sabre = plan.rows.find((r) => r.contract === 'c_sabre_pss')!;
    expect(sabre.action).toBe('locked');
    expect(plan.totals.lockedContracts).toContain('c_sabre_pss');
    expect(plan.totals.lockedSpend).toBeGreaterThanOrEqual(sabre.annualValue);
    near(plan.totals.unconstrained, input.free + input.contracts.reduce((s, c) => s + c.saving, 0));
    expect(plan.totals.captured).toBeGreaterThan(0);
    expect(plan.totals.captured).toBeLessThan(plan.totals.unconstrained);
    near(plan.totals.captured, input.free + plan.rows.reduce((s, r) => s + r.captured, 0));
  });

  it('as of Dec 2026, every notice date is in order and the bar is the engine bar', () => {
    expect(plan.today).toBe('2026-12-01');
    near(input.bar!, ev.get('res.bar'));
    const dates = plan.rows.map((r) => r.noticeBy).filter((d): d is string => d !== null);
    expect([...dates].sort()).toEqual(dates);
    const upcoming = plan.rows.filter((r) => r.noticeBy !== null && r.noticeBy >= plan.today && r.action !== 'locked');
    console.info(
      `seed C: locked ${plan.totals.lockedSpend.toFixed(1)}M in ${plan.totals.lockedContracts.length} contracts, ` +
        `unconstrained ${plan.totals.unconstrained.toFixed(1)}, captured ${plan.totals.captured.toFixed(1)}, bar ${plan.bar!.toFixed(1)}, ` +
        `bar month ${plan.hitMonth ?? 'none'} (${plan.hitDate ?? '-'}), gap ${plan.gap.toFixed(1)}; next ` +
        upcoming.slice(0, 3).map((r) => `${r.contract} ${r.noticeBy} ${r.action}`).join(', ') +
        `; early ${plan.rows.filter((r) => r.action === 'terminate_early').map((r) => r.contract).join(',') || 'none'}`,
    );
  });
});
