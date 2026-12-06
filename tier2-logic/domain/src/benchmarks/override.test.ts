import { beforeAll, describe, expect, it } from 'vitest';
import { applyChangeset, type ApplyOptions, type RecomputeInput } from '../apply';
import { ChangesetRejectedError } from '../apply-errors';
import type { ChangesetDraft, JsonObject, StructuralChange } from '../changeset';
import { membersHashOf } from '../ports';
import { ACTOR, T0, aaStore, sequentialIds } from '../test-support/seed-drafts';
import { loadSeedFixture, type SeedFixture } from '../test-support/seed-state';
import { BMK_OVERRIDE_DIM, DATA_DIMENSIONS, SOURCING_DIMENSIONS, benchmarkOverrideRowEntries, isDataDimension } from '../validation';
import { benchmarkOverrideChange, benchmarkOverrideOf, effectiveBenchmarkValue } from './override';

/** BMK-02: a tenant's benchmark override, a member of the data-only dimension `bmk_override`, through applyChangeset. */

let fx: SeedFixture;
beforeAll(async () => {
  fx = await loadSeedFixture();
});

const opts = <R = undefined>(extra: Partial<ApplyOptions<R>> = {}): ApplyOptions<R> => ({
  actor: ACTOR,
  bundle: fx.bundle,
  newId: sequentialIds(),
  now: () => T0,
  ...extra,
});

const ID = 'aws-ec2-m7i-xlarge-ondemand-linux';
const LABEL = 'AWS EC2 m7i.xlarge on-demand (Linux)';
const AT = '2026-12-04T10:00:00.000Z';

const draft = (base: number, ...changes: StructuralChange[]): ChangesetDraft => ({
  origin: 'ui',
  scenario_id: null,
  base_scenario_version: base,
  changes,
});

describe('benchmark override helpers (pure)', () => {
  it('bmk_override is a data-only dimension next to the sourcing ones, not one of them', () => {
    expect(DATA_DIMENSIONS).toEqual([...SOURCING_DIMENSIONS, 'bmk_override', 'lever_quality', 'lever_overlap', 'capacity_role', 'lever_demand', 'inv_site', 'inv_asset', 'inv_licence', 'inv_usage', 'inv_offer']);
    expect(isDataDimension(BMK_OVERRIDE_DIM)).toBe(true);
    expect((SOURCING_DIMENSIONS as readonly string[]).includes(BMK_OVERRIDE_DIM)).toBe(false);
    expect(isDataDimension('vp')).toBe(false);
  });

  it('insert when there is none, set on another value, delete on reset; null when nothing changes', () => {
    const inserted = benchmarkOverrideChange({ id: ID, label: LABEL, current: null, value: 0.18, by: ACTOR, at: AT });
    expect(inserted).toEqual({
      target: 'structural', key: 'bmk_override', member_key: ID, op: 'insert', old_value: null,
      new_value: { label: LABEL, attrs: { value: 0.18, by: ACTOR, at: AT }, sort: 0, active: true }, note: 'Benchmark override',
    });
    const stored = inserted!.new_value!;
    expect(benchmarkOverrideChange({ id: ID, label: LABEL, current: stored, value: 0.18, by: ACTOR, at: AT })).toBeNull();
    expect(benchmarkOverrideChange({ id: ID, label: LABEL, current: stored, value: 0.2, by: ACTOR, at: AT })).toMatchObject({
      op: 'set', old_value: stored, new_value: { attrs: { value: 0.2 } },
    });
    expect(benchmarkOverrideChange({ id: ID, label: LABEL, current: stored, value: null, by: ACTOR, at: AT })).toMatchObject({
      op: 'delete', old_value: stored, new_value: null,
    });
    expect(benchmarkOverrideChange({ id: ID, label: LABEL, current: null, value: null, by: ACTOR, at: AT })).toBeNull();
  });

  it('reads an override from attrs and picks the effective value', () => {
    expect(benchmarkOverrideOf({ value: 1.5, by: 'u', at: AT })).toEqual({ value: 1.5, by: 'u', at: AT });
    expect(benchmarkOverrideOf({ value: 'x', by: 'u', at: AT })).toBeNull();
    expect(benchmarkOverrideOf({ value: 1.5 })).toBeNull();
    expect(benchmarkOverrideOf({ value: 1.5, by: 'u', at: 'yesterday' })).toBeNull();
    expect(benchmarkOverrideOf(null)).toBeNull();
    expect(effectiveBenchmarkValue(2, null)).toBe(2);
    expect(effectiveBenchmarkValue(2, { value: 3 })).toBe(3);
  });

  it('a row without a finite value, an author or an ISO time is a VR04 error on its cell', () => {
    expect(benchmarkOverrideRowEntries('bmk_override', ID, { label: LABEL, attrs: { value: 1, by: ACTOR, at: AT } })).toEqual([]);
    expect(benchmarkOverrideRowEntries('bmk_override', ID, { label: LABEL, attrs: { value: 'high', by: ACTOR, at: AT } })).toEqual([
      expect.objectContaining({ rule: 'VR04', severity: 'error', cells: [`bmk_override[${ID}]`] }),
    ]);
    const [bare] = benchmarkOverrideRowEntries('bmk_override', ID, { label: LABEL, attrs: { value: 1 } });
    expect(bare?.message).toMatch(/by must name the user who set it; at must be an ISO 8601 timestamp/);
    expect(benchmarkOverrideRowEntries('bmk_override', ID, { label: LABEL, attrs: { value: 1, by: ACTOR, at: '2026-12-04' } })).toHaveLength(1);
    expect(benchmarkOverrideRowEntries('contract', 'c', { label: 'c', attrs: {} })).toEqual([]);
  });
});

describe('applyChangeset on bmk_override', () => {
  it('set, change and reset commit and are audited; the engine members and their hash are untouched', async () => {
    const store = aaStore(fx.seed);
    const seen: RecomputeInput[] = [];
    const recompute = async (input: RecomputeInput): Promise<undefined> => {
      seen.push(input);
      return undefined;
    };
    const stored = store.members();
    const newId = sequentialIds();
    const row = (): JsonObject | null => store.tables.dimensionMembers.get('bmk_override')?.get(ID) ?? null;

    const set = await applyChangeset(store, draft(0, benchmarkOverrideChange({ id: ID, label: LABEL, current: null, value: 0.18, by: ACTOR, at: AT })!), opts({ recompute, newId }));
    expect(set.changeset).toMatchObject({ status: 'applied', origin: 'ui' });
    expect(row()).toEqual({ label: LABEL, attrs: { value: 0.18, by: ACTOR, at: AT }, sort: 0, active: true });

    await applyChangeset(store, draft(1, benchmarkOverrideChange({ id: ID, label: LABEL, current: row(), value: 0.2, by: ACTOR, at: AT })!), opts({ recompute, newId }));
    expect((row()!.attrs as JsonObject).value).toBe(0.2);

    const reset = await applyChangeset(store, draft(2, benchmarkOverrideChange({ id: ID, label: LABEL, current: row(), value: null, by: ACTOR, at: AT })!), opts({ recompute, newId }));
    expect(reset.changeset.changes).toMatchObject([{ target: 'dimension_member', key: 'bmk_override', member_key: ID, op: 'delete' }]);
    expect(row()).toBeNull();
    expect(store.tables.audit).toHaveLength(3);

    expect(seen).toHaveLength(3);
    for (const s of seen) {
      expect(Object.keys(s.state.members).filter(isDataDimension)).toEqual([]);
      expect(membersHashOf(s.state.members)).toBe(membersHashOf(stored));
    }
  });

  it('a non-finite value is rejected with a violation and writes nothing', async () => {
    const store = aaStore(fx.seed);
    const before = structuredClone(store.tables);
    const bad: StructuralChange = {
      target: 'structural', key: 'bmk_override', member_key: ID, op: 'insert', new_value: { label: LABEL, attrs: { value: 'n/a', by: ACTOR, at: AT }, sort: 0, active: true },
    };
    await expect(applyChangeset(store, draft(0, bad), opts())).rejects.toBeInstanceOf(ChangesetRejectedError);
    expect(store.tables).toEqual(before);
  });
});
