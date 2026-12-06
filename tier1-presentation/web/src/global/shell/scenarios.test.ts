import { describe, expect, it } from 'vitest';
import type { Scenario } from '@glidepath/api-contract';
import { scenarioBarModel } from './scenarios';

const base = {
  modelVersionId: 'mv-1',
  version: 1,
  editsCount: 0,
  locked: false,
  archived: false,
  createdBy: null,
  createdAt: '2026-11-23T10:00:00.000Z',
  parentId: null,
  ownerId: null,
  ownerName: null,
  visibility: 'shared',
} as const;
const sc = (o: { id: string; key: string; kind: Scenario['kind'] } & Record<string, unknown>): Scenario =>
  ({ ...base, label: o.id, shortLabel: o.id, ...o }) as unknown as Scenario;

const list = [
  sc({ id: 'B', key: 'B', kind: 'preset', locked: true }),
  sc({ id: 'shared', key: 'shared', kind: 'user', ownerId: 'u-ben', ownerName: 'Ben Smith' }),
  sc({ id: 'mine', key: 'mine', kind: 'user', visibility: 'draft', ownerId: 'u-ada', ownerName: 'Ada Lovelace' }),
  sc({ id: 'theirs', key: 'theirs', kind: 'user', visibility: 'draft', ownerId: 'u-ben', ownerName: 'Ben Smith' }),
  sc({ id: 'path', key: 'path', kind: 'solver' }),
];

describe('scenarioBarModel (MUS-02)', () => {
  it('groups presets, my drafts, shared, others\' drafts and paths, with owner initials', () => {
    const m = scenarioBarModel(list, 'B', 'u-ada');
    expect(m.scenarios.map((s) => s.id)).toEqual(['B']);
    expect(m.drafts).toEqual([{ id: 'mine', name: 'mine' }]); // mine: no initials
    expect(m.customs).toEqual([{ id: 'shared', name: 'shared', owner: 'BS' }]);
    expect(m.others).toEqual([{ id: 'theirs', name: 'theirs', owner: 'BS' }]);
    expect(m.paths).toEqual([{ id: 'path', name: 'path' }]);
  });

  it('adds who is on a scenario now', () => {
    const m = scenarioBarModel(list, 'B', 'u-ada', new Map([['shared', ['BS', 'CD']]]));
    expect(m.customs[0]).toMatchObject({ here: ['BS', 'CD'] });
  });

  it('without a known viewer every draft is someone else\'s', () => {
    const m = scenarioBarModel(list, 'B');
    expect(m.drafts).toEqual([]);
    expect(m.others.map((s) => s.id)).toEqual(['mine', 'theirs']);
  });
});
