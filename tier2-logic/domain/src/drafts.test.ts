import { beforeAll, describe, expect, it } from 'vitest';
import { applyChangeset, draftName, plainLabel, firstName, forksOnWrite, type ApplyOptions } from './apply';
import { revert } from './history';
import { ScenarioOperationError, ScenarioPermissionError } from './apply-errors';
import type { ChangesetDraft, ChangesetOrigin, ScenarioId } from './changeset';
import type { ScenarioRow } from './ports';
import { makeDraft, publishDraft } from './scenario';
import {
  ACTOR,
  CUSTOM,
  OTHER_USER,
  T0,
  aaStore,
  presetId,
  sequentialIds,
} from './test-support/seed-drafts';
import { loadSeedFixture, type SeedFixture } from './test-support/seed-state';

/** MUS-02: personal drafts. A write forks into the writer's own draft unless it already is their draft. */

let fx: SeedFixture;
beforeAll(async () => {
  fx = await loadSeedFixture();
});

const C = presetId('C');
const SHARED: ScenarioRow = {
  ...CUSTOM,
  id: 'sc-shared',
  key: 'board',
  label: 'Board case',
  owner_id: ACTOR,
  visibility: 'shared',
};

const store = () => {
  const s = aaStore(fx.seed);
  s.tables.scenarios.set(SHARED.id, SHARED);
  return s;
};

const edit = (
  s: ReturnType<typeof store>,
  scenario: ScenarioId,
  value: number,
  origin: ChangesetOrigin = 'ui',
): ChangesetDraft => ({
  origin,
  scenario_id: scenario,
  base_scenario_version: s.tables.scenarios.get(scenario)?.version ?? 0,
  changes: [
    { target: 'variable', key: 'g.target_net', member_key: '', op: 'set', new_value: value },
  ],
});

const as = (actor: string, name: string | undefined, newId: () => string): ApplyOptions => ({
  actor,
  ...(name === undefined ? {} : { actorName: name }),
  bundle: fx.bundle,
  newId,
  now: () => T0,
});

describe('forksOnWrite', () => {
  const row = (r: Partial<ScenarioRow>) => ({
    locked: false,
    visibility: undefined,
    owner_id: null,
    ...r,
  });
  it('forks a locked scenario for everyone but the seed', () => {
    expect(forksOnWrite(row({ locked: true }), 'ui', ACTOR)).toBe(true);
    expect(forksOnWrite(row({ locked: true }), 'solver', ACTOR)).toBe(true);
    expect(forksOnWrite(row({ locked: true }), 'seed', ACTOR)).toBe(false);
  });
  it("forks a shared scenario and another person's draft; writes your own draft in place", () => {
    expect(forksOnWrite(row({ visibility: 'shared', owner_id: ACTOR }), 'ui', ACTOR)).toBe(true);
    expect(
      forksOnWrite(row({ visibility: 'draft', owner_id: OTHER_USER }), 'excel_import', ACTOR),
    ).toBe(true);
    expect(forksOnWrite(row({ visibility: 'draft', owner_id: ACTOR }), 'ui', ACTOR)).toBe(false);
  });
  it('system origins and legacy rows (no visibility) write in place', () => {
    for (const o of ['solver', 'market_refresh', 'seed'] as const) {
      expect(forksOnWrite(row({ visibility: 'shared' }), o, ACTOR)).toBe(false);
    }
    expect(forksOnWrite(row({}), 'ui', ACTOR)).toBe(false);
  });
});

describe('draft names', () => {
  it('uses the first name and numbers later drafts of the same source', () => {
    const src = { key: 'B', label: 'Balanced' };
    expect(firstName('  Ada  Lovelace ')).toBe('Ada');
    expect(draftName('Ada Lovelace', src, 1)).toEqual({
      key: 'draft-ada-B',
      label: 'Ada · from Balanced',
    });
    expect(draftName('Ada Lovelace', src, 3)).toEqual({
      key: 'draft-ada-B-3',
      label: 'Ada · from Balanced 3',
    });
    expect(draftName('Zoë-Ann K', src, 1).key).toBe('draft-zo-ann-B');
  });

  it("names a preset by its plain name: no key prefix, no closing remark", () => {
    const c = { key: 'C', label: 'C. Balanced (recommended)' };
    expect(plainLabel(c)).toBe('Balanced');
    expect(draftName('Demo User', c, 1).label).toBe('Demo · from Balanced');
    expect(draftName('Demo User', c, 2).label).toBe('Demo · from Balanced 2');
    expect(plainLabel({ key: 'X', label: 'Board case' })).toBe('Board case');
    expect(plainLabel({ key: 'X', label: '(draft)' })).toBe('(draft)');
  });
});

describe("applyChangeset forks into the writer's draft", () => {
  it("a write to a shared scenario forks into the writer's draft and the shared one is untouched", async () => {
    const s = store();
    const r = await applyChangeset(
      s,
      edit(s, SHARED.id, 140),
      as(OTHER_USER, 'Ben Smith', sequentialIds()),
    );
    expect(r.forkedFrom).toBe(SHARED.id);
    expect(r.scenarioId).not.toBe(SHARED.id);
    expect(s.tables.scenarios.get(r.scenarioId!)).toMatchObject({
      key: 'draft-ben-board',
      label: 'Ben · from Board case',
      parent_id: SHARED.id,
      owner_id: OTHER_USER,
      visibility: 'draft',
      created_by: OTHER_USER,
    });
    expect(s.tables.scenarios.get(SHARED.id)).toEqual(SHARED);
  });

  it("the owner of a draft writes it in place; someone else's write forks it", async () => {
    const s = store();
    const ids = sequentialIds();
    const mine = await applyChangeset(s, edit(s, SHARED.id, 140), as(ACTOR, 'Ada Lovelace', ids));
    const draft = mine.scenarioId!;
    const again = await applyChangeset(s, edit(s, draft, 141), as(ACTOR, 'Ada Lovelace', ids));
    expect(again.scenarioId).toBe(draft);
    expect(again.forkedFrom).toBeUndefined();
    expect(again).toMatchObject({ version: 2, editsCount: 2 });

    const theirs = await applyChangeset(s, edit(s, draft, 150), as(OTHER_USER, 'Ben Smith', ids));
    expect(theirs.forkedFrom).toBe(draft);
    expect(theirs.scenarioId).not.toBe(draft);
    expect(s.tables.scenarios.get(theirs.scenarioId!)).toMatchObject({
      owner_id: OTHER_USER,
      parent_id: draft,
    });
    expect(s.tables.scenarios.get(draft)?.version).toBe(2);
  });

  it("reuses the writer's existing draft from the same source instead of making another", async () => {
    const s = store();
    const ids = sequentialIds();
    const first = await applyChangeset(
      s,
      edit(s, SHARED.id, 140),
      as(OTHER_USER, 'Ben Smith', ids),
    );
    const second = await applyChangeset(
      s,
      edit(s, SHARED.id, 145),
      as(OTHER_USER, 'Ben Smith', ids),
    );
    expect(second.scenarioId).toBe(first.scenarioId);
    expect(second.forkedFrom).toBe(SHARED.id);
    expect(second).toMatchObject({ version: 2, editsCount: 2 });
    expect([...s.tables.scenarios.values()].filter((x) => x.owner_id === OTHER_USER)).toHaveLength(
      1,
    );
  });

  it('two people tuning the same shared scenario never touch each other', async () => {
    const s = store();
    const ids = sequentialIds();
    const a = await applyChangeset(s, edit(s, SHARED.id, 140), as(ACTOR, 'Ada', ids));
    const b = await applyChangeset(s, edit(s, SHARED.id, 160), as(OTHER_USER, 'Ben', ids));
    expect(a.scenarioId).not.toBe(b.scenarioId);
    expect(s.tables.scenarios.get(SHARED.id)?.version).toBe(0);
  });

  it('numbers a second draft from the same source when the first name is taken', async () => {
    const s = store();
    const ids = sequentialIds();
    // Two people with the same first name.
    const a = await applyChangeset(s, edit(s, SHARED.id, 140), as(ACTOR, 'Sam Ash', ids));
    const b = await applyChangeset(s, edit(s, SHARED.id, 150), as(OTHER_USER, 'Sam Bell', ids));
    expect(s.tables.scenarios.get(a.scenarioId!)?.key).toBe('draft-sam-board');
    expect(s.tables.scenarios.get(b.scenarioId!)).toMatchObject({
      key: 'draft-sam-board-2',
      label: 'Sam · from Board case 2',
    });
  });

  it("a locked preset forks into the writer's draft named from their first name", async () => {
    const s = store();
    const r = await applyChangeset(s, edit(s, C, 130), as(ACTOR, 'Ada Lovelace', sequentialIds()));
    expect(s.tables.scenarios.get(r.scenarioId!)).toMatchObject({
      key: 'draft-ada-C',
      owner_id: ACTOR,
      visibility: 'draft',
    });
  });

  it('solver and market writes keep writing a shared scenario in place', async () => {
    const s = store();
    const r = await applyChangeset(
      s,
      edit(s, SHARED.id, 140, 'solver'),
      as(OTHER_USER, 'Ben', sequentialIds()),
    );
    expect(r.scenarioId).toBe(SHARED.id);
    expect(r.forkedFrom).toBeUndefined();
  });

  it("an undo on someone else's draft is refused, not forked; the owner undoes in place", async () => {
    const s = store();
    const ids = sequentialIds();
    const done = await applyChangeset(s, edit(s, SHARED.id, 140), as(ACTOR, 'Ada', ids));
    await expect(revert(s, done.changesetId, as(OTHER_USER, 'Ben', ids))).rejects.toThrow(
      /not your draft/,
    );
    // The owner undoes their own edit in place.
    const undone = await revert(s, done.changesetId, as(ACTOR, 'Ada', ids));
    expect(undone.scenarioId).toBe(done.scenarioId);
  });
});

describe('makeDraft and publishDraft', () => {
  const o = (
    actor: string,
    name: string,
    role: 'owner' | 'editor' | 'viewer',
    ids = sequentialIds(),
  ) => ({
    actor,
    actorName: name,
    role,
    newId: ids,
    now: () => T0,
  });

  it('makes my draft from any scenario, and returns the same one next time', async () => {
    const s = store();
    const ids = sequentialIds();
    const first = await makeDraft(s, SHARED.id, o(OTHER_USER, 'Ben Smith', 'editor', ids));
    expect(first.created).toBe(true);
    expect(first.scenario).toMatchObject({
      key: 'draft-ben-board',
      visibility: 'draft',
      owner_id: OTHER_USER,
      parent_id: SHARED.id,
    });
    const again = await makeDraft(s, SHARED.id, o(OTHER_USER, 'Ben Smith', 'editor', ids));
    expect(again).toMatchObject({ created: false });
    expect(again.scenario.id).toBe(first.scenario.id);
    // My own draft is already mine.
    const own = await makeDraft(s, first.scenario.id, o(OTHER_USER, 'Ben Smith', 'editor', ids));
    expect(own).toMatchObject({ created: false });
    expect(own.scenario.id).toBe(first.scenario.id);
    expect(s.tables.audit.filter((a) => a.action === 'scenario.fork')).toHaveLength(1);
  });

  it('viewers cannot make a draft', async () => {
    await expect(makeDraft(store(), C, o(OTHER_USER, 'Ben', 'viewer'))).rejects.toBeInstanceOf(
      ScenarioPermissionError,
    );
  });

  it('the owner publishes a draft (optionally renamed); it is audited; shared scenarios cannot be published again', async () => {
    const s = store();
    const { scenario } = await makeDraft(s, SHARED.id, o(OTHER_USER, 'Ben Smith', 'editor'));
    const published = await publishDraft(s, scenario.id, {
      ...o(OTHER_USER, 'Ben Smith', 'editor'),
      label: "Ben's plan",
    });
    expect(published).toMatchObject({ visibility: 'shared', label: "Ben's plan" });
    expect(s.tables.scenarios.get(scenario.id)).toMatchObject({
      visibility: 'shared',
      label: "Ben's plan",
    });
    expect(s.tables.audit.at(-1)).toMatchObject({
      action: 'scenario.publish',
      entity_key: scenario.id,
    });
    await expect(
      publishDraft(s, scenario.id, o(OTHER_USER, 'Ben', 'editor')),
    ).rejects.toBeInstanceOf(ScenarioOperationError);
  });

  it('only the owner or a tenant owner publishes', async () => {
    const s = store();
    const { scenario } = await makeDraft(s, SHARED.id, o(OTHER_USER, 'Ben', 'editor'));
    await expect(publishDraft(s, scenario.id, o(ACTOR, 'Ada', 'editor'))).rejects.toBeInstanceOf(
      ScenarioPermissionError,
    );
    await expect(
      publishDraft(s, scenario.id, o(OTHER_USER, 'Ben', 'viewer')),
    ).rejects.toBeInstanceOf(ScenarioPermissionError);
    const ok = await publishDraft(s, scenario.id, o(ACTOR, 'Ada', 'owner'));
    expect(ok.visibility).toBe('shared');
  });

  it('a preset is not a draft', async () => {
    await expect(publishDraft(store(), C, o(ACTOR, 'Ada', 'owner'))).rejects.toBeInstanceOf(
      ScenarioOperationError,
    );
  });
});
