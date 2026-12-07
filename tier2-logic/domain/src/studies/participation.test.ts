import { describe, expect, it } from 'vitest';
import { inventoryHash } from '../inventory/hash';
import { offNote, parseStudyNote, participationOf, restoreChanges, studyOf, writesSinceOff } from './index';
import type { RunFact, StudyChangeRow, StudyWrite } from './index';

const EMPTY = inventoryHash([]);
const at = (n: number): string => `2026-12-0${n}T00:00:00.000Z`;
const run = (over: Partial<RunFact> = {}): RunFact => ({ runId: 'r1', at: at(1), status: 'done', scenarioVersion: 1, sample: false, hashes: { inv_asset: 'h1' }, headline: null, ...over });
const write: StudyWrite = { study: 'dev', runId: 'r1', at: at(2), writes: [{ var: 'lev.L14.pct', member: '', value: 0.2 }] };
const BASE: Parameters<typeof participationOf>[0] = {
  study: studyOf('dev')!,
  writes: [write],
  valueOf: () => 0.2,
  latestRun: run(),
  appliedRun: run(),
  hashes: { inv_asset: 'h1' },
  basisNow: 20,
  basisAtRun: 20,
};
// `object`, not `Partial`: the input has a `valueOf` field, which every object literal already has from its prototype.
const input = (over: object = {}): Parameters<typeof participationOf>[0] => ({ ...BASE, ...over });

describe('participationOf (UAT-07)', () => {
  it('off with no study write', () => {
    expect(participationOf(input({ writes: [], appliedRun: undefined }))).toEqual({ on: false, state: 'off', appliedRunId: null, runId: null });
  });
  it('on while the write holds and the data is current', () => {
    expect(participationOf(input())).toEqual({ on: true, state: 'on', appliedRunId: 'r1', runId: null });
  });
  it('moved when an input was changed by hand', () => {
    expect(participationOf(input({ valueOf: () => 0.3 }))).toEqual({ on: false, state: 'moved', appliedRunId: 'r1', runId: null });
  });
  it('running when a newer queued run exists, keeping on as it was', () => {
    const next = run({ runId: 'r2', at: at(3), status: 'queued' });
    expect(participationOf(input({ latestRun: next }))).toEqual({ on: true, state: 'running', appliedRunId: 'r1', runId: 'r2' });
    expect(participationOf(input({ writes: [], appliedRun: undefined, latestRun: next }))).toEqual({ on: false, state: 'running', appliedRunId: null, runId: 'r2' });
  });
  it('out of date: tenant data, source, basis or heads moved', () => {
    expect(participationOf(input({ hashes: { inv_asset: 'h2' } })).state).toBe('out_of_date');
    expect(participationOf(input({ basisNow: 20.001 })).state).toBe('out_of_date');
    expect(participationOf(input({ basisNow: 20 * (1 + 1e-9) })).state).toBe('on');
    expect(participationOf(input({ headsNow: 101, headsAtRun: 100 })).state).toBe('out_of_date');
  });
  it('a sample run is exempt from the hash check, until tenant rows exist', () => {
    const sample = run({ sample: true, hashes: {} });
    expect(participationOf(input({ appliedRun: sample, hashes: { inv_asset: EMPTY } })).state).toBe('on');
    expect(participationOf(input({ appliedRun: sample, hashes: {} })).state).toBe('on');
    expect(participationOf(input({ appliedRun: sample, hashes: { inv_asset: 'h9' } })).state).toBe('out_of_date');
  });
  it('a kind the run did not pin counts only once it has rows', () => {
    const lic = input({ study: studyOf('lic')!, writes: [{ ...write, study: 'lic' }], appliedRun: run({ hashes: { inv_licence: 'l1' } }) });
    expect(participationOf({ ...lic, hashes: { inv_licence: 'l1', inv_usage: EMPTY } }).state).toBe('on');
    expect(participationOf({ ...lic, hashes: { inv_licence: 'l1', inv_usage: 'u1' } }).state).toBe('out_of_date');
  });
  it('after a switch-off the earlier writes no longer count', () => {
    const rows: StudyChangeRow[] = [{ changesetId: 'c2', at: at(3), note: offNote('dev', 'r1'), changes: [] }];
    expect(writesSinceOff([write], rows)).toEqual([]);
    expect(writesSinceOff([{ ...write, at: at(4) }], rows)).toHaveLength(1);
    expect(writesSinceOff([{ ...write, study: 'tel' }], rows)).toHaveLength(1);
  });
  it('a study-off note is not a study write', () => {
    expect(offNote('dev', 'r1')).toBe('study-off:dev:r1');
    expect(parseStudyNote(offNote('dev', 'r1'))).toBeNull();
  });
});

describe('restoreChanges (UAT-07)', () => {
  const KEY = 'lev.L14.pct';
  const row = (n: number, note: string, old_value: number | null, new_value: number | null): StudyChangeRow => ({
    changesetId: `c${n}`,
    at: at(n),
    note,
    changes: [{ key: KEY, member: '', old_value, new_value }],
  });
  const restore = (rows: StudyChangeRow[], now: number) => restoreChanges(rows, 'dev', () => now);
  const set = (value: number) => ({ target: 'variable', key: KEY, member_key: '', op: 'set', new_value: value });

  it('single write', () => {
    expect(restore([row(1, 'study:dev:r1', 0.1, 0.2)], 0.2)).toEqual({ changes: [set(0.1)], warnings: [], runId: 'r1' });
  });
  it('stacked writes restore the earliest old value of the unbroken chain', () => {
    expect(restore([row(1, 'study:dev:r1', 0.1, 0.2), row(2, 'study:dev:r2', 0.2, 0.3)], 0.3)).toEqual({ changes: [set(0.1)], warnings: [], runId: 'r2' });
  });
  it('study, hand edit, on again, off restores the hand-edited value', () => {
    expect(restore([row(1, 'study:dev:r1', 0.1, 0.2), row(2, 'study:dev:r2', 0.25, 0.3)], 0.3).changes).toEqual([set(0.25)]);
  });
  it('off, on, off', () => {
    const rows = [row(1, 'study:dev:r1', 0.1, 0.2), row(2, 'study-off:dev:r1', 0.2, 0.1)];
    expect(restore(rows, 0.1)).toEqual({ changes: [], warnings: [], runId: null });
    expect(restore([...rows, row(3, 'study:dev:r3', 0.1, 0.4)], 0.4)).toEqual({ changes: [set(0.1)], warnings: [], runId: 'r3' });
  });
  it('an inherited value is unset', () => {
    expect(restore([row(1, 'study:dev:r1', null, 0.2)], 0.2).changes).toEqual([{ target: 'variable', key: KEY, member_key: '', op: 'unset', new_value: null }]);
  });
  it('a value changed by hand since the newest write is left and warned', () => {
    const out = restore([row(1, 'study:dev:r1', 0.1, 0.2)], 0.9);
    expect(out.changes).toEqual([]);
    expect(out.warnings).toEqual([`${KEY} was changed by hand and is left as it is`]);
  });
  it('a study that confirmed the plan still records the switch-off', () => {
    expect(restore([row(1, 'study:dev:r1', 0.2, 0.2)], 0.2).changes).toEqual([set(0.2)]);
  });
  it("ignores another study's rows", () => {
    expect(restore([row(1, 'study:tel:r1', 0.1, 0.2)], 0.2)).toEqual({ changes: [], warnings: [], runId: null });
  });
});
