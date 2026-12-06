import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyChangeset, type ApplyOptions } from './apply';
import type { Change, ChangesetDraft } from './changeset';
import { classifyConflict } from './conflict';
import { CUSTOM, OTHER_USER, T0, aaStore, sequentialIds } from './test-support/seed-drafts';
import { loadSeedFixture, type SeedFixture } from './test-support/seed-state';

let fx: SeedFixture;
beforeAll(async () => {
  fx = await loadSeedFixture();
});
let newId: () => string;
beforeEach(() => {
  newId = sequentialIds('cs');
});

const joe = (): ApplyOptions => ({ actor: OTHER_USER, bundle: fx.bundle, newId, now: () => T0 });
const set = (key: string, new_value: number): Change => ({ target: 'variable', key, member_key: '', op: 'set', new_value });
const draft = (...changes: Change[]): ChangesetDraft => ({
  origin: 'ui',
  scenario_id: CUSTOM.id,
  base_scenario_version: 0,
  changes,
});

describe('classifyConflict: stale save is a safe merge or an overlap (MUS-01)', () => {
  it('pending cells nobody else touched are no overlap: the client may re-send', async () => {
    const store = aaStore(fx.seed);
    await applyChangeset(store, draft(set('g.target_net', 120)), joe());
    const since = await store.transaction((tx) => tx.changesSince(CUSTOM.id, 0));
    const c = classifyConflict(draft(set('g.head_start', 5)), since);
    expect(c.overlaps).toEqual([]);
    expect(c.authors).toEqual([OTHER_USER]);
  });

  it('the same cell changed to another value is an overlap naming who, when and both values', async () => {
    const store = aaStore(fx.seed);
    await applyChangeset(store, draft(set('g.target_net', 120)), joe());
    const since = await store.transaction((tx) => tx.changesSince(CUSTOM.id, 0));
    const c = classifyConflict(draft(set('g.target_net', 130), set('g.head_start', 5)), since);
    expect(c.overlaps).toEqual([
      { target: 'variable', key: 'g.target_net', member_key: '', mine: 130, theirs: 120, by: OTHER_USER, at: T0 },
    ]);
  });

  it('the same cell set to the same value is no overlap', async () => {
    const store = aaStore(fx.seed);
    await applyChangeset(store, draft(set('g.target_net', 120)), joe());
    const since = await store.transaction((tx) => tx.changesSince(CUSTOM.id, 0));
    expect(classifyConflict(draft(set('g.target_net', 120)), since).overlaps).toEqual([]);
  });
});
