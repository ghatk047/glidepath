// TEN-03: a bundle of the seed tenant (docs/spec/seed/aa) applied to an in-memory store through the write path.
import { beforeAll, describe, expect, it } from 'vitest';
import { MemoryChangesetStore } from '../test-support/memory-store';
import { ACTOR, MODEL_VERSION, presetId, presetRows, sequentialIds } from '../test-support/seed-drafts';
import { loadSeedFixture, rowsOf, type SeedFixture } from '../test-support/seed-state';
import { applyBundleImport, buildTenantBundle, checkTenantBundle, planBundleImport, type TenantBundleState } from './index';

const AT = '2026-12-04T10:00:00.000Z';
const OTHER_USER = '00000000-0000-4000-8000-0000000000e9';

let fx: SeedFixture;

beforeAll(async () => {
  fx = await loadSeedFixture();
});

/** The seed tenant as a bundle state: its defaults, the five presets, a child of C with a pin and a benchmark override. */
function seedState(): TenantBundleState {
  const presets = fx.seed.scenarios.scenarios;
  return {
    tenant: { slug: 'aa', name: 'Seed Air', currency: 'USD', baseYear: 2026, targetYear: 2027, fiscalCalendar: 'calendar', ticker: null, clientType: 'airline', industry: null },
    modelVersion: { id: MODEL_VERSION, semver: '1.0.0' },
    members: [{ dim: 'bmk_override', key: 'aws-ec2', label: 'EC2', attrs: { value: 0.9, by: OTHER_USER, at: AT }, sort: 1, active: true }],
    lines: [],
    defaults: rowsOf(fx.seed.variableValues).map((r) => ({ var: r.var_key, member: r.member_key, value: r.value, confidence: 'H', note: null })),
    scenarios: [
      ...presets.map((s) => ({ id: presetId(s.id), key: s.id, label: s.label, kind: 'preset' as const, parent_id: null, locked: true, archived: false })),
      { id: 'sc-mine', key: 'mine', label: 'Mine', kind: 'user', parent_id: presetId('C'), locked: false, archived: false },
    ],
    scenarioValues: [
      ...presets.flatMap((s) => rowsOf(s.values).map((r) => ({ scenario_id: presetId(s.id), var: r.var_key, member: r.member_key, value: r.value }))),
      { scenario_id: 'sc-mine', var: 'g.target_net', member: '', value: 123.5 },
    ],
    overrides: [{ scenario_id: 'sc-mine', node: 'res.net', member: '', value: 118, reason: 'finance view' }],
    changesets: [],
  };
}

const emptyState = (): TenantBundleState => ({
  ...seedState(), members: [], defaults: [], scenarios: [], scenarioValues: [], overrides: [],
});

describe('applyBundleImport', () => {
  it('into an empty store: one changeset of members and defaults, one per scenario; presets created then locked, no fork', async () => {
    const bundle = buildTenantBundle(seedState(), { exportedAt: AT });
    checkTenantBundle(bundle, { modelSemver: '1.0.0' });
    const plan = planBundleImport(bundle, emptyState(), { actor: ACTOR });
    const store = new MemoryChangesetStore({ globalMembers: fx.seed.dimensionMembers });
    const steps: string[] = [];
    const out = await applyBundleImport(store, plan, {
      actor: ACTOR, bundle: fx.bundle, modelVersionId: MODEL_VERSION, sourceIds: new Map(),
      afterMembers: async () => void steps.push('levers'), newId: sequentialIds('new'), now: () => AT,
    });
    expect(out.changesetIds).toHaveLength(1 + 6);
    expect(out.changesetId).toBe(out.changesetIds[0]);
    expect(out.created).toEqual(['rates', 'A', 'B', 'C', 'D', 'mine']);
    expect(steps).toEqual(['levers']);
    const t = store.tables;
    expect([...t.changesets.values()].every((c) => c.origin === 'api')).toBe(true);
    // every value as stored where it came from, also past a registry bound (written as is, not rejected)
    expect(t.variableValues.size).toBe(seedState().defaults.length);
    expect(t.dimensionMembers.get('bmk_override')?.get('aws-ec2')).toMatchObject({ attrs: { value: 0.9, by: ACTOR, at: AT } });
    const scenarios = [...t.scenarios.values()];
    expect(scenarios).toHaveLength(6);
    expect(scenarios.filter((s) => s.kind === 'preset').every((s) => s.locked)).toBe(true);
    const mine = scenarios.find((s) => s.key === 'mine')!;
    expect(mine.parent_id).toBe(out.scenarioIds.C);
    expect(mine.locked).toBe(false);
    expect([...t.nodeOverrides.get(mine.id)!.values()]).toEqual([{ node_key: 'res.net', member_key: '', value: 118, reason: 'finance view' }]);
    expect(t.scenarioValues.get(mine.id)?.get('g.target_net[]')?.value).toBe(123.5);
    // imports are not edits
    expect([...t.changesets.values()].every((c) => (c.summary as { edits: number }).edits === 0)).toBe(true);
  });

  it('into a tenant that holds a locked preset: it is written in place (unlocked for the changeset, locked again)', async () => {
    const state = seedState();
    const cRows = rowsOf(fx.seed.scenarios.scenarios.find((s) => s.id === 'C')!.values);
    const cell = cRows[0]!;
    const bump = (v: { var: string; member: string; value: number }) => v.var === cell.var_key && v.member === cell.member_key;
    const bundle = buildTenantBundle(state, { exportedAt: AT });
    const target: TenantBundleState = {
      ...state,
      scenarioValues: state.scenarioValues.map((v) => (v.scenario_id === presetId('C') && bump(v) ? { ...v, value: v.value + 1 } : v)),
    };
    const plan = planBundleImport(bundle, target, { actor: ACTOR });
    expect(plan.scenarios.filter((s) => s.changes.length > 0).map((s) => s.key)).toEqual(['C']);
    const store = new MemoryChangesetStore({
      globalMembers: fx.seed.dimensionMembers,
      defaults: rowsOf(fx.seed.variableValues),
      scenarios: [...presetRows(fx.seed, 1), { id: 'sc-mine', key: 'mine', label: 'Mine', kind: 'user', parent_id: presetId('C'), model_version_id: MODEL_VERSION, version: 0, locked: false, created_by: ACTOR, created_at: AT }],
      scenarioValues: Object.fromEntries(
        fx.seed.scenarios.scenarios.map((s) => [presetId(s.id), rowsOf(s.values).map((r) => (s.id === 'C' && r.var_key === cell.var_key && r.member_key === cell.member_key ? { ...r, value: r.value + 1 } : r))]),
      ),
    });
    const out = await applyBundleImport(store, plan, { actor: ACTOR, bundle: fx.bundle, modelVersionId: MODEL_VERSION, sourceIds: new Map(), newId: sequentialIds('n'), now: () => AT });
    expect(out.created).toEqual([]);
    const c = store.tables.scenarios.get(presetId('C'))!;
    expect(c.locked).toBe(true);
    expect(store.tables.scenarios.size).toBe(6);
    expect(store.tables.scenarioValues.get(presetId('C'))?.get(`${cell.var_key}[${cell.member_key}]`)?.value).toBe(cell.value);
    expect(store.tables.audit.filter((a) => a.action === 'scenario.update').map((a) => a.after)).toEqual([{ locked: false }, { locked: true }]);
  });
});
