// CAP-01 acceptance on the seed tenant (preset C): the real engine, the seed levers, the default capacity calendar and the
// `wave_plan` solver. Pure: reads files only. Small on purpose (one solver run beside one unconstrained run).
import { fileURLToPath } from 'node:url';
import { capacityInputOf, demandSeries, loadView, resolveCapacity } from '@glidepath/domain';
import { compileModel, findScenario, resolveInputs as engineInputs } from '@glidepath/engine';
import { demandMonths, runSolver, withDecisionBounds } from '@glidepath/solvers';
import type { SolverModel } from '@glidepath/solvers';
import type { Member, TenantMembers } from '@glidepath/spec';
import { decisionBoundsFor } from '@glidepath/spec';
import { loadModelBundleFromDir, readTenantSeed } from '@glidepath/spec/node';
import { describe, expect, it } from 'vitest';

const repo = (p: string): string => fileURLToPath(new URL(`../../../../../${p}`, import.meta.url));
/** The wave-plan seed time budget (solver.pg runs it inside 10 s; capacity makes a move about three times dearer). */
const BUDGET_MS = 10_000;
/** The seed's own wave-plan caps (sourcing_param): IT-charged one-time per quarter ($M) and launches per quarter. */
const SEED_CAPS = { quarterlyOneTimeCap: 10, maxLaunchesPerQuarter: 5 } as const;

describe('seed tenant, preset C, default capacity calendar', async () => {
  const [bundle, seed] = await Promise.all([loadModelBundleFromDir(repo('docs/spec')), readTenantSeed(repo('docs/spec/seed/aa'))]);
  const members: TenantMembers = seed.dimensionMembers;
  const compiled = compileModel(bundle, members);
  const { values, overrides } = engineInputs(bundle, seed.variableValues, findScenario(seed.scenarios, 'C'));
  const base = compiled.evaluate(values, overrides);
  const model: SolverModel = withDecisionBounds({ compiled, base, bundle, members }, decisionBoundsFor(bundle.specVersion));
  const levers: readonly Member[] = members['lever'] ?? [];
  const resolved = resolveCapacity(levers, [], []);
  const capacity = capacityInputOf(resolved);
  const startOf = (l: string) => Math.round(base.get(`lev.start[${l}]`));

  it('the default calendar has the three roles and every seed lever needs at least one', () => {
    expect(resolved.roles.map((r) => r.id)).toEqual(['architects', 'sourcing', 'change_pmo']);
    expect(levers).toHaveLength(17);
    for (const l of levers) expect(resolved.demand.some((d) => d.lever === l.id && d.total > 0)).toBe(true);
  });

  it('the solver and the domain spread demand the same way', () => {
    for (const d of resolved.demand) {
      for (const start of [1, 7, 12]) {
        const a = demandSeries(d, start);
        const b = demandMonths(d, start);
        expect(b.series).toEqual([...a.series]);
        expect(b.spill).toBeCloseTo(a.spill, 12);
      }
    }
  });

  it('wave_plan with the default capacity: every load within the calendar, or infeasible with unstaffable levers; within the time budget', async () => {
    const t0 = performance.now();
    const r = await runSolver(model, { problem: 'wave_plan', params: { ...SEED_CAPS, capacity } }, { yield: () => Promise.resolve() });
    const ms = performance.now() - t0;
    const c = r.detail!.capacity!;
    const starts = Object.fromEntries(r.detail!.levers.map((l) => [l.lever, l.to]));
    const on = Object.fromEntries(levers.map((l) => [l.id, true]));
    const view = loadView(resolved, starts, on);
    if (r.status === 'infeasible') {
      expect(c.unstaffable.length).toBeGreaterThan(0);
    } else {
      expect(view.over).toEqual([]);
      expect(c.over).toEqual([]);
      expect(c.unstaffable).toEqual([]);
    }
    // the solver's own count of the breached cells is the domain's
    expect(c.over.map((o) => `${o.role}:${o.month}`).sort()).toEqual(view.over.map((o) => `${o.role}:${o.month}`).sort());
    expect(c.slips.every((s) => s.to > s.from)).toBe(true);
    expect(c.costOfCapacity).toBeGreaterThan(-1e-9);
    expect(ms).toBeLessThan(BUDGET_MS);
    console.info(
      `seed C: capacity ${r.status}, ${c.slips.length} slips (${c.slips.map((s) => `${s.lever} ${s.from}>${s.to}`).join(', ')}), ` +
        `cost of capacity ${c.costOfCapacity.toFixed(2)} (net ${r.detail!.netAfter.toFixed(2)} vs ${c.objectiveUnconstrained.toFixed(2)} without), ` +
        `${r.metrics.passes} passes, ${Math.round(ms)} ms; start months ${levers.map((l) => `${l.id}:${startOf(l.id)}>${starts[l.id]}`).join(' ')}`,
    );
  });

  it('without capacity the same run is as before: no capacity detail', async () => {
    const r = await runSolver(model, { problem: 'wave_plan', params: SEED_CAPS }, { yield: () => Promise.resolve() });
    expect(r.detail!.capacity).toBeUndefined();
  });
});
