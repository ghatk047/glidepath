// SCN-01: the scenario builder on the seed tenant (docs/spec/seed/aa) with the real engine: a recipe as
// one changeset for a new user scenario, bounds and rule rejections with recipe paths, preview, save and
// compare.
import { compile, type CompiledModel } from '@glidepath/engine';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyChangeset } from '../apply';
import { ChangesetRejectedError, ScenarioNotFoundError, ScenarioOperationError } from '../apply-errors';
import { ChangesetDraftError } from '../changeset';
import { modelCacheKey } from '../ports';
import { recomputeHook, type RecomputeResult } from '../recompute';
import { resolveInputs } from '../resolve';
import type { MemoryChangesetStore } from '../test-support/memory-store';
import { CountingModelCache } from '../test-support/model-cache';
import {
  ACTOR,
  CUSTOM,
  MODEL_VERSION,
  T0,
  aaStore,
  presetId,
  sequentialIds,
} from '../test-support/seed-drafts';
import { loadSeedFixture, type SeedFixture } from '../test-support/seed-state';
import { toCellKey } from '../validation';
import {
  BUILDER_COMPARE_NODES,
  BUILDER_KEY_NODES,
  RECIPE_PATHS,
  RecipeRejectedError,
  buildScenarioChangeset,
  compareScenarios,
  leverIntensityInputs,
  leverIntensityValue,
  loadRecipeContext,
  previewScenarioRecipe,
  recipeCellKey,
  saveScenarioRecipe,
  shiftedStart,
  type RecipeContext,
  type ScenarioRecipe,
  type ScenarioRecipeChangeset,
} from './index';

const TENANT = '00000000-0000-4000-8000-0000000000a1';
const C = presetId('C');
const D = presetId('D');

let fx: SeedFixture;
let model: CompiledModel;
let newId: () => string;

beforeAll(async () => {
  fx = await loadSeedFixture();
  model = compile(fx.bundle, fx.seed.dimensionMembers);
});
beforeEach(() => {
  newId = sequentialIds('new');
});

const recipe = (over: Partial<ScenarioRecipe> = {}): ScenarioRecipe => ({
  baseScenarioId: C,
  leverIntensities: {},
  inputOverrides: [],
  phasingShiftMonths: 0,
  ...over,
});

async function contextOf(store: MemoryChangesetStore, base = C): Promise<RecipeContext> {
  return store.transaction((tx) => loadRecipeContext(tx, base, fx.bundle));
}

async function build(r: ScenarioRecipe, store = aaStore(fx.seed)): Promise<ScenarioRecipeChangeset> {
  return buildScenarioChangeset(r, await contextOf(store, r.baseScenarioId));
}

/** Resolved values as `cell -> value`. */
const cells = (rows: readonly { var_key: string; member_key: string; value: number }[]) =>
  new Map(rows.map((r) => [toCellKey(r.var_key, r.member_key), r.value]));

const value = (b: ScenarioRecipeChangeset, cell: string): number | undefined =>
  cells(b.state.values).get(cell);
const baseValue = (b: ScenarioRecipeChangeset, cell: string): number | undefined =>
  cells(b.base.values).get(cell);
const changed = (b: ScenarioRecipeChangeset) =>
  b.changes.filter((c) => c.target === 'variable').map((c) => toCellKey(c.key, c.member_key));
const errors = (b: ScenarioRecipeChangeset) => b.issues.filter((i) => i.severity === 'error');

describe('lever intensity and phasing mapping (pure)', () => {
  it('an intensity scales an input between its registry floor and the base: 1 is the base, 0 the floor, integers round', () => {
    const pct = { min: 0, type: 'number' as const };
    expect(leverIntensityValue(pct, 0.25, 1)).toBe(0.25);
    expect(leverIntensityValue(pct, 0.25, 0)).toBe(0);
    expect(leverIntensityValue(pct, 0.25, 0.8)).toBeCloseTo(0.2, 15);
    expect(leverIntensityValue(pct, 0.25, 1.2)).toBeCloseTo(0.3, 15);
    expect(leverIntensityValue({ min: 0.02, type: 'number' }, 0.1, 0.5)).toBeCloseTo(0.06, 15);
    expect(leverIntensityValue({ min: 0, type: 'int' }, 170, 0.83)).toBe(141);
    expect(leverIntensityValue({ min: null, type: 'number' }, 4, 0.5)).toBe(2);
  });

  it('the intensity inputs of a lever are its scalar, scenario-varying decision inputs (estimates are held)', () => {
    const ids = (lever: string) => leverIntensityInputs(fx.bundle.variables, lever).map((v) => v.id);
    expect(ids('L01')).toEqual(['lev.L01.cut', 'lev.L01.rel']);
    expect(ids('L09')).toEqual(['lev.L09.n']); // not lev.L09.dc (estimate) nor the splits (not per scenario)
    expect(ids('L03')).toEqual(['lev.L03.pct']); // not lev.L03.tc
    expect(ids('L99')).toEqual([]);
  });

  it('a phasing shift saturates at the registry bounds of the start month', () => {
    const start = { min: 1, max: 12 };
    expect(shiftedStart(start, 4, -1)).toBe(3);
    expect(shiftedStart(start, 1, -2)).toBe(1);
    expect(shiftedStart(start, 10, 5)).toBe(12);
  });

  it('a recipe path is written as a pseudo cell for the wire violations', () => {
    expect(recipeCellKey(RECIPE_PATHS.lever('L01'))).toBe('recipe.leverIntensities[L01]');
    expect(recipeCellKey(RECIPE_PATHS.input(2))).toBe('recipe.inputOverrides[2]');
    expect(recipeCellKey(RECIPE_PATHS.phasing)).toBe('recipe.phasingShiftMonths[]');
    expect(recipeCellKey(RECIPE_PATHS.name)).toBe('recipe.name[]');
  });
});

describe('buildScenarioChangeset: a recipe becomes one changeset for a user scenario forked from the base', () => {
  it('an empty recipe reproduces the base exactly: no value changes, the same resolved state and outputs', async () => {
    const b = await build(recipe());
    expect(b.changes).toEqual([]);
    expect(b.ok).toBe(true);
    expect(errors(b)).toEqual([]);
    expect(b.scenario).toEqual({ kind: 'user', parent_id: C, model_version_id: MODEL_VERSION, label: null });
    expect(cells(b.state.values)).toEqual(cells(b.base.values));
    const ev = (v: typeof b.state.values, o: typeof b.overrides) =>
      model.evaluate(
        new Map(v.map((r) => [r.member_key === '' ? r.var_key : `${r.var_key}[${r.member_key}]`, r.value])),
        new Map(o.map((r) => [r.member_key === '' ? r.node_key : `${r.node_key}[${r.member_key}]`, r.value])),
      );
    const post = ev(b.state.values, b.overrides);
    const base = ev(b.base.values, b.base.overrides);
    for (const id of BUILDER_KEY_NODES) expect(post.get(id)).toBe(base.get(id));
  });

  it('an empty recipe on a pinned base copies the pins (overrides are not inherited), so it still reproduces it', async () => {
    const b = await build(recipe(), aaStore(fx.seed, { pins: true }));
    expect(b.changes).toEqual([
      { target: 'override', key: 'res.net', member_key: '', op: 'set', new_value: 118, note: 'finance view' },
    ]);
    expect(b.overrides).toEqual(b.base.overrides);
    expect(b.overrides).toEqual([{ node_key: 'res.net', member_key: '', value: 118, reason: 'finance view' }]);
  });

  it('lever intensities, input overrides and a phasing shift: one set per changed cell, overrides win, saturated starts warn', async () => {
    const b = await build(
      recipe({
        name: '  Cloud first ',
        leverIntensities: { L01: 0.8, L09: 1 },
        inputOverrides: [
          { var: 'g.target_net', value: 150 },
          { var: 'lev.start', member: 'L09', value: 3 },
          { var: 'lev.start', member: 'L03', value: 8 },
        ],
        phasingShiftMonths: -1,
      }),
    );
    expect(errors(b)).toEqual([]);
    expect(b.ok).toBe(true);
    expect(b.scenario.label).toBe('Cloud first');
    // L01 at 80% of the way from the floor (0) to C's values; L09 at 1 is C's own value, not written
    expect(value(b, 'lev.L01.cut[]')).toBeCloseTo(0.8 * baseValue(b, 'lev.L01.cut[]')!, 15);
    expect(value(b, 'lev.L01.rel[]')).toBeCloseTo(0.8 * baseValue(b, 'lev.L01.rel[]')!, 15);
    expect(changed(b)).not.toContain('lev.L09.n[]');
    expect(value(b, 'g.target_net[]')).toBe(150);
    // every start one month earlier, January stays January, the overrides win over the shift
    for (const lever of fx.seed.dimensionMembers.lever!.map((m) => m.id)) {
      const cell = `lev.start[${lever}]`;
      const was = baseValue(b, cell)!;
      const expected = lever === 'L03' ? 8 : lever === 'L09' ? 3 : Math.max(1, was - 1);
      expect(value(b, cell), cell).toBe(expected);
      expect(changed(b).includes(cell), cell).toBe(expected !== was);
    }
    // sorted by var_key then member_key; values only (C has no pins)
    const keys = b.changes.map((c) => `${c.key}\u0000${c.member_key}`);
    expect(keys).toEqual([...keys].sort());
    expect(b.changes.every((c) => c.target === 'variable' && c.op === 'set')).toBe(true);
    // the levers already in January are named in a VR04 warning on the phasing shift
    const phasing = b.issues.find((i) => i.path === RECIPE_PATHS.phasing);
    expect(phasing).toMatchObject({ rule: 'VR04', severity: 'warning' });
    expect(phasing!.cells).toEqual(
      ['L01', 'L02', 'L05', 'L17'].map((l) => `lev.start[${l}]`).filter((c) => baseValue(b, c) === 1),
    );
  });

  it('a later shift saturates at December and names every lever it holds there', async () => {
    const b = await build(recipe({ phasingShiftMonths: 12 }));
    expect(b.ok).toBe(true);
    for (const m of fx.seed.dimensionMembers.lever!) expect(value(b, `lev.start[${m.id}]`)).toBe(12);
    const phasing = b.issues.find((i) => i.path === RECIPE_PATHS.phasing)!;
    expect(phasing.cells).toHaveLength(fx.seed.dimensionMembers.lever!.length);
  });
});

describe('validation: registry bounds and VR rules reject bad recipes with field errors', () => {
  it('an intensity that takes an input past its registry max is a VR04 error on the lever, with the largest allowed intensity', async () => {
    const b = await build(recipe({ leverIntensities: { L01: 2 } }));
    expect(b.ok).toBe(false);
    expect(errors(b)).toEqual([
      expect.objectContaining({
        path: 'leverIntensities.L01',
        rule: 'VR04',
        cells: ['lev.L01.cut[]', 'lev.L01.rel[]'],
      }),
    ]);
    // C holds cut 0.25 and rel 0.18 against maxima of 0.3 and 0.25: the cut binds first, at 1.2
    expect(errors(b)[0]!.message).toMatch(/intensity at 1\.2 or less/);
  });

  it('a negative intensity is an error even on a lever the base holds at its floor', async () => {
    const b = await build(recipe({ baseScenarioId: presetId('rates'), leverIntensities: { L01: -0.5 } }));
    expect(errors(b)).toEqual([expect.objectContaining({ path: 'leverIntensities.L01', rule: 'VR04' })]);
  });

  it('an override past its registry bound is a VR04 error on that override, not a clamp', async () => {
    const b = await build(recipe({ inputOverrides: [{ var: 'lev.L02.cut', value: 0.4 }, { var: 'g.target_net', value: 5000 }] }));
    expect(errors(b)).toEqual([
      expect.objectContaining({ path: 'inputOverrides.1', rule: 'VR04', cells: ['g.target_net[]'] }),
    ]);
    expect(value(b, 'g.target_net[]')).toBe(5000); // previewed as asked, never silently changed
  });

  it("a base already past a bound keeps its value: the recipe may lower it, not raise it further; inherited breaches stay warnings", async () => {
    const empty = await build(recipe({ baseScenarioId: D }));
    expect(empty.ok).toBe(true);
    const inherited = empty.issues.filter((i) => i.rule === 'VR04');
    expect(inherited.length).toBeGreaterThan(0);
    expect(inherited.every((i) => i.severity === 'warning' && i.path === null)).toBe(true);
    const was = baseValue(empty, 'lev.L01.cut[]')!;
    expect(was).toBeGreaterThan(0.3); // D's cut is past the registry max of 0.3

    const lower = await build(recipe({ baseScenarioId: D, leverIntensities: { L01: 0.9 } }));
    expect(lower.ok).toBe(true);
    expect(lower.issues).toContainEqual(
      expect.objectContaining({ path: 'leverIntensities.L01', rule: 'VR04', severity: 'warning', cells: ['lev.L01.cut[]'] }),
    );
    const higher = await build(recipe({ baseScenarioId: D, leverIntensities: { L01: 1.05 } }));
    expect(errors(higher).map((i) => i.path)).toEqual(['leverIntensities.L01']);
  });

  it('a VR rule broken by overrides is an error on the first override that set one of its cells', async () => {
    const b = await build(
      recipe({
        inputOverrides: [
          { var: 'g.target_net', value: 120 },
          { var: 'lev.L09.split_sw', value: 0.8 },
          { var: 'lev.L09.split_cloud', value: 0.5 },
        ],
      }),
    );
    expect(errors(b)).toEqual([
      expect.objectContaining({
        path: 'inputOverrides.1',
        rule: 'VR06',
        cells: ['lev.L09.split_sw[]', 'lev.L09.split_cloud[]'],
      }),
    ]);
  });

  it('names the model or tenant does not have are errors without a rule, at their recipe path', async () => {
    const b = await build(
      recipe({
        leverIntensities: { L99: 1.1 },
        inputOverrides: [
          { var: 'no.such_input', value: 1 },
          { var: 'lev.start', value: 3 },
          { var: 'lev.start', member: 'L99', value: 3 },
          { var: 'g.target_net', value: 120 },
          { var: 'g.target_net', member: '', value: 121 },
        ],
        phasingShiftMonths: 1.5,
      }),
    );
    expect(errors(b).map((i) => [i.path, i.rule])).toEqual([
      ['leverIntensities.L99', null],
      ['phasingShiftMonths', null],
      ['inputOverrides.0', null],
      ['inputOverrides.1', null],
      ['inputOverrides.2', null],
      ['inputOverrides.4', null],
    ]);
    expect(errors(b)[5]!.message).toMatch(/already set by inputOverrides\.3/);
  });

  it('a base the tenant does not have is ScenarioNotFoundError', async () => {
    await expect(contextOf(aaStore(fx.seed), 'sc-nowhere')).rejects.toBeInstanceOf(ScenarioNotFoundError);
  });
});

describe('previewScenarioRecipe: key results, per VP, deltas against the base, output rules', () => {
  it('the empty recipe previews a zero delta; an intensity below 1 lowers net and one-time, and the VPs add up', async () => {
    const empty = previewScenarioRecipe(await build(recipe()), model, fx.bundle, fx.seed.dimensionMembers);
    expect(Object.keys(empty.results)).toEqual([...BUILDER_KEY_NODES]);
    expect(empty.results).toEqual(empty.base);
    for (const d of Object.values(empty.delta)) expect(d).toBe(0);

    const p = previewScenarioRecipe(
      await build(recipe({ leverIntensities: { L01: 0.5 } })),
      model,
      fx.bundle,
      fx.seed.dimensionMembers,
    );
    expect(p.delta['res.tot_iy']).toBeLessThan(0);
    expect(p.delta['res.net']).toBeCloseTo(p.results['res.net']! - p.base['res.net']!, 12);
    expect(p.perVp.map((v) => v.vp)).toEqual(fx.seed.dimensionMembers.vp!.map((m) => m.id));
    const vpNet = p.perVp.reduce((s, v) => s + v.delta['vp.net']!, 0);
    expect(vpNet).toBeCloseTo(p.delta['res.net']!, 9);
    expect(p.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('saveScenarioRecipe: one transaction, one changeset through the write path', () => {
  const save = (store: MemoryChangesetStore, r: ScenarioRecipe, extra = {}) =>
    saveScenarioRecipe(store, r, { actor: ACTOR, bundle: fx.bundle, newId, now: () => T0, ...extra });

  it('creates a user child of the base, named by the recipe, whose values are the preview\'s; the edits counter stays 0', async () => {
    const store = aaStore(fx.seed, { pins: true });
    const r = recipe({ name: 'Cloud first', leverIntensities: { L01: 0.8 }, phasingShiftMonths: -1 });
    const built = buildScenarioChangeset(r, await contextOf(store));
    const saved = await save(store, r);
    expect(saved.scenario).toMatchObject({ key: 'custom-C', label: 'Cloud first', kind: 'user', parent_id: C, locked: false, version: 1 });
    expect(saved.applied.changeset).toMatchObject({ origin: 'ui', scenario_id: saved.scenario.id, base_scenario_version: 0 });
    expect(saved.applied.changeset.changes).toHaveLength(built.changes.length);
    expect(saved.applied.editsCount).toBe(0);
    const s = store.inputs(saved.scenario.id);
    const resolved = resolveInputs(s.defaults, s.chain, s.overrides, { variables: fx.bundle.variables.map((v) => v.id) });
    expect(cells(resolved.values)).toEqual(cells(built.state.values));
    expect(resolved.overrides).toEqual(built.overrides);
    const audit = store.tables.audit.find((a) => a.action === 'scenario.create')!;
    expect(audit.after).toMatchObject({ mode: 'builder', from: [C], recipe: { name: 'Cloud first', phasingShiftMonths: -1 } });
    // a second save of the same base takes the next free key
    expect((await save(store, { ...r, name: 'Again' })).scenario.key).toBe('custom-C-2');
  });

  it('the saved scenario recomputes to exactly the previewed results (shared model cache)', async () => {
    const store = aaStore(fx.seed);
    const cache = new CountingModelCache();
    const r = recipe({ name: 'Lean', leverIntensities: { L01: 0.6, L08: 1.1 }, inputOverrides: [{ var: 'g.head_start', value: 2 }] });
    const ctx = await contextOf(store);
    const compiled = cache.getOrCompile(modelCacheKey(TENANT, MODEL_VERSION, ctx.members), () => compile(fx.bundle, ctx.members));
    const preview = previewScenarioRecipe(buildScenarioChangeset(r, ctx), compiled, fx.bundle, ctx.members);
    const recompute = recomputeHook({ tenantId: TENANT, modelVersionId: MODEL_VERSION, bundle: fx.bundle, cache, newId, now: () => T0 });
    const saved = await save(store, r, { recompute });
    const outputs = (saved.applied.recomputed as unknown as RecomputeResult).outputs;
    for (const id of BUILDER_KEY_NODES) expect(outputs[`${id}[]`], id).toBe(preview.results[id]);
    expect(cache.compiles).toBe(1);
  });

  it('a recipe with an error, a blank name or no change writes nothing', async () => {
    const store = aaStore(fx.seed);
    const before = structuredClone(store.tables);
    const bad = save(store, recipe({ name: 'Too far', leverIntensities: { L01: 2 } }));
    await expect(bad).rejects.toBeInstanceOf(RecipeRejectedError);
    await expect(bad).rejects.toMatchObject({ issues: [expect.objectContaining({ path: 'leverIntensities.L01', rule: 'VR04' })] });
    await expect(save(store, recipe({ name: '  ', leverIntensities: { L01: 0.8 } }))).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: 'name', rule: null })],
    });
    await expect(save(store, recipe({ name: 'Same as C' }))).rejects.toBeInstanceOf(ScenarioOperationError);
    await expect(save(store, recipe({ name: 'Nowhere', baseScenarioId: 'sc-nowhere' }))).rejects.toBeInstanceOf(ScenarioNotFoundError);
    expect(store.tables).toEqual(before);
  });

  it('VR rules of the evaluation (Recompute hook) still reject and roll the save back', async () => {
    const store = aaStore(fx.seed);
    const before = structuredClone(store.tables);
    const failing = () => Promise.reject(new ChangesetRejectedError([{ rule: 'VR05', severity: 'error', cells: [], message: 'no' }]));
    await expect(save(store, recipe({ name: 'X', leverIntensities: { L01: 0.8 } }), { recompute: failing })).rejects.toBeInstanceOf(ChangesetRejectedError);
    expect(store.tables).toEqual(before);
  });

  it('a retry with the same clientRequestId answers the first save and writes nothing more; a key of another request is refused', async () => {
    const store = aaStore(fx.seed);
    const r = recipe({ name: 'Once', leverIntensities: { L01: 0.8 } });
    const first = await save(store, r, { clientRequestId: 'rq-1' });
    const scenarios = store.tables.scenarios.size;
    const again = await save(store, r, { clientRequestId: 'rq-1' });
    expect(again.applied.replayed).toBe(true);
    expect(again.scenario.id).toBe(first.scenario.id);
    expect(again.applied.changesetId).toBe(first.applied.changesetId);
    expect(store.tables.scenarios.size).toBe(scenarios);

    await applyChangeset(
      store,
      { origin: 'ui', scenario_id: CUSTOM.id, base_scenario_version: 0, changes: [{ target: 'variable', key: 'g.target_net', member_key: '', op: 'set', new_value: 120 }] },
      { actor: ACTOR, bundle: fx.bundle, clientRequestId: 'rq-edit', newId, now: () => T0 },
    );
    await expect(save(store, r, { clientRequestId: 'rq-edit' })).rejects.toBeInstanceOf(ChangesetDraftError);
  });
});

describe('compareScenarios: 2–4 scenarios side by side, deltas against the first', () => {
  it('headline rows, then one row per VP for per-VP nodes; deltas against the first; null where a cell is missing', async () => {
    const ctxC = await contextOf(aaStore(fx.seed), C);
    const ctxD = await contextOf(aaStore(fx.seed), D);
    const evOf = (ctx: RecipeContext) => {
      const b = buildScenarioChangeset(recipe({ baseScenarioId: ctx.base.id }), ctx);
      return model.evaluate(
        new Map(b.state.values.map((r) => [r.member_key === '' ? r.var_key : `${r.var_key}[${r.member_key}]`, r.value])),
        new Map(),
      );
    };
    const evC = evOf(ctxC);
    const evD = evOf(ctxD);
    const missing = { has: (cell: string) => cell !== 'res.risk' && evC.has(cell), get: (cell: string) => evC.get(cell) };
    const rows = compareScenarios(
      [
        { scenarioId: C, values: evC },
        { scenarioId: D, values: evD },
        { scenarioId: 'gappy', values: missing },
      ],
      [...BUILDER_COMPARE_NODES, 'no.such_node'],
      { bundle: fx.bundle, members: fx.seed.dimensionMembers },
    );
    const vps = fx.seed.dimensionMembers.vp!;
    expect(rows.filter((r) => r.group === 'headline').map((r) => r.node)).toEqual([...BUILDER_KEY_NODES]);
    expect(rows.filter((r) => r.group === 'vp')).toHaveLength(4 * vps.length);
    const net = rows.find((r) => r.node === 'res.net')!;
    expect(net).toMatchObject({ member: '', unit: '$M', label: expect.stringMatching(/NET/) });
    expect(net.values).toEqual([evC.get('res.net'), evD.get('res.net'), evC.get('res.net')]);
    expect(net.deltas).toEqual([0, evD.get('res.net') - evC.get('res.net'), 0]);
    const risk = rows.find((r) => r.node === 'res.risk')!;
    expect(risk.values[2]).toBeNull();
    expect(risk.deltas[2]).toBeNull();
    const vpRow = rows.find((r) => r.node === 'vp.net' && r.member === vps[0]!.id)!;
    expect(vpRow.values[1]).toBe(evD.get(`vp.net[${vps[0]!.id}]`));
    expect(vpRow.label).toContain(String(vps[0]!.label));
  });

  it('a node with other dimensions cannot be compared', () => {
    expect(() =>
      compareScenarios([{ scenarioId: C, values: { has: () => false, get: () => 0 } }], ['lev.rr'], {
        bundle: fx.bundle,
        members: fx.seed.dimensionMembers,
      }),
    ).toThrow(/scalar or per-VP/);
  });
});
