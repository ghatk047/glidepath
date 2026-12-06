import { describe, expect, it } from 'vitest';
import {
  BundleResponse,
  ConflictChange,
  MemberKey,
  ScenarioId,
  UserId,
} from '@glidepath/api-contract';
import { specFixtures } from '@glidepath/api-contract/testing';
import { conflictLines, conflictTitle, mergedToast, othersChangeToast } from './changes';

const bundle = BundleResponse.parse(specFixtures.bundle);
const v = bundle.variables[0]!;
const joe = { id: UserId.parse('u-joe'), name: 'Joe' };
const NONE = MemberKey.parse('');
const change = (key: string, i = 0) =>
  ConflictChange.parse({
    changesetId: 'cs-1',
    seq: i,
    target: 'variable' as const,
    key,
    member: NONE,
    op: 'update' as const,
    oldValue: 1,
    newValue: 2,
  });

describe('MUS-01 wording from tier 2 answers', () => {
  it('names who changed what when a stale save merged', () => {
    expect(mergedToast({ authors: [joe], changes: [change(v.id)] }, bundle)).toBe(
      `Joe changed ${v.label}. Merged.`,
    );
    expect(mergedToast({ authors: [], changes: [] }, undefined)).toBe(
      'Someone changed this scenario. Merged.',
    );
    const many = mergedToast(
      { authors: [joe], changes: bundle.variables.slice(0, 3).map((x, i) => change(x.id, i)) },
      bundle,
    );
    expect(many).toBe(`Joe changed ${bundle.variables[0]!.label} and 2 more. Merged.`);
  });

  it('names the author of a commit on the screen, and the baseline for shared changes', () => {
    expect(othersChangeToast({ author: joe, changeCount: 3 })).toBe('Joe changed 3 inputs');
    expect(othersChangeToast({ author: joe, changeCount: 1 })).toBe('Joe changed 1 input');
    expect(othersChangeToast({ author: joe, tenantDefaults: true, changeCount: 2 })).toBe(
      'Joe updated the baseline',
    );
    expect(othersChangeToast({ author: joe })).toBe('Joe changed this scenario');
    expect(othersChangeToast({ author: null, changeCount: 2 })).toBeNull(); // system changesets: no toast
  });

  it('lists each overlapping cell with who, their value and mine; no cells when tier 2 could not classify', () => {
    const conflict = {
      scenarioId: ScenarioId.parse('sc-1'),
      serverVersion: 4,
      authors: [joe],
      overlaps: [
        {
          target: 'variable' as const,
          key: v.id,
          member: NONE,
          mine: 2,
          theirs: 1,
          by: joe,
          at: '2026-12-04T10:42:00.000Z',
        },
      ],
    };
    const lines = conflictLines(conflict, bundle);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.text.startsWith(`Joe set ${v.label} to `)).toBe(true);
    expect(lines[0]!.text).toMatch(/ at .+\. Yours: .+\.$/);
    expect(conflictTitle(conflict)).toBe('Joe changed the same numbers. Your edit is on hold.');
    const unknown = { ...conflict, overlaps: null };
    expect(conflictLines(unknown, bundle)).toEqual([]);
    expect(conflictTitle(unknown)).toBe(
      'Joe saved changes to this scenario first. Your edit is on hold.',
    );
  });
});
