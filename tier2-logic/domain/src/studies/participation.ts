/**
 * UAT-07: the participation toggle as tier 2 derives it (docs/architecture/13_study_data.md section 5). Nothing is stored:
 * the state comes from the scenario's `study:<id>:<run>` and `study-off:<id>:<run>` changesets. Pure.
 */
import type { Change } from '../changeset';
import { inventoryHash } from '../inventory/hash';
import { KIND_DIMENSION } from '../inventory/types';
import type { InventoryKind } from '../inventory/types';
import type { StudyId, StudyKind } from './registry';
import { writeHolds } from './view';
import type { RunFact, StudiesViewInput, StudyWrite } from './view';

/** One applied study (or study-off) changeset of a scenario with its variable changes, as the loader returns it. */
export interface StudyChangeRow {
  readonly changesetId: string;
  readonly at: string;
  readonly note: string;
  readonly changes: readonly { key: string; member: string; old_value: number | null; new_value: number | null }[];
}

export interface ParticipationView {
  on: boolean;
  state: 'off' | 'on' | 'out_of_date' | 'running' | 'moved';
  appliedRunId: string | null;
  runId: string | null;
}

/** The note of the changeset that takes a study out of the plan (`parseStudyNote` does not read it as a study write). */
export const offNote = (study: StudyId, runId: string): string => `study-off:${study}:${runId}`;

/** The inventory kind an upload on a study's card replaces (Footprint edits model inputs, not rows). */
const EDITABLE_KIND: Readonly<Partial<Record<StudyId, InventoryKind>>> = { tel: 'site', dev: 'asset', lic: 'licence', slb: 'asset' };

/** Relative tolerances: two input values are the same; a basis node (or heads total) has moved. */
const VALUE_TOL = 1e-9;
const BASIS_TOL = 1e-6;

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const sameValue = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : near(a, b, VALUE_TOL));

/**
 * The study writes made after the study was last switched off. `participationOf` takes `study:` writes only, so the caller
 * passes it `writesSinceOff(writes, rows)`: without it a card switched off reads as `moved` ("changed by hand").
 */
export function writesSinceOff(writes: readonly StudyWrite[], rows: readonly StudyChangeRow[]): StudyWrite[] {
  return writes.filter((w) => !rows.some((r) => r.note.startsWith(`study-off:${w.study}:`) && r.at >= w.at));
}

export function participationOf(input: {
  study: StudyKind;
  /** Study writes on the scenario since the last switch-off (`writesSinceOff`), newest first. */
  writes: readonly StudyWrite[];
  valueOf: StudiesViewInput['valueOf'];
  latestRun: RunFact | undefined;
  appliedRun: RunFact | undefined;
  hashes: Readonly<Record<string, string>>;
  basisNow: number | null;
  basisAtRun: number | null;
  headsNow?: number;
  headsAtRun?: number;
}): ParticipationView {
  const { study, appliedRun, latestRun, hashes } = input;
  const write = input.writes.find((w) => w.study === study.id);
  const holds = write !== undefined && writeHolds(write, input.valueOf);
  const appliedRunId = write?.runId ?? null;

  const since = appliedRun?.at ?? write?.at;
  if (latestRun !== undefined && (latestRun.status === 'queued' || latestRun.status === 'running') && latestRun.runId !== appliedRunId && (since === undefined || latestRun.at > since)) {
    return { on: holds, state: 'running', appliedRunId, runId: latestRun.runId };
  }
  if (write === undefined) return { on: false, state: 'off', appliedRunId: null, runId: null };
  if (!holds) return { on: false, state: 'moved', appliedRunId, runId: null };

  const editable = EDITABLE_KIND[study.id];
  const tenantRows = (kind: InventoryKind): boolean => {
    const h = hashes[KIND_DIMENSION[kind]];
    return h !== undefined && h !== inventoryHash([]);
  };
  const dataMoved =
    appliedRun !== undefined &&
    (appliedRun.sample
      ? editable !== undefined && tenantRows(editable)
      : // A kind the run did not pin (licences read with sample usage) counts only once it gets rows.
        study.reads.some((k) => {
          const pinned = appliedRun.hashes[KIND_DIMENSION[k]];
          return pinned === undefined ? tenantRows(k) : pinned !== hashes[KIND_DIMENSION[k]];
        }));
  const basisMoved = input.basisNow !== null && input.basisAtRun !== null && !near(input.basisNow, input.basisAtRun, BASIS_TOL);
  const headsMoved = input.headsNow !== undefined && input.headsAtRun !== undefined && !near(input.headsNow, input.headsAtRun, BASIS_TOL);
  return { on: true, state: dataMoved || basisMoved || headsMoved ? 'out_of_date' : 'on', appliedRunId, runId: null };
}

/**
 * The changes that switch a study off: every input back to what it held before the study first wrote it (section 5.4).
 * `rows` are oldest first. Only the writes since the last switch-off count. An input changed by hand since the newest
 * study write is left alone and warned. When nothing differs but inputs still hold study values (the study confirmed the
 * plan), the current values are set again, so the switch-off is on record and the card does not stay on.
 */
export function restoreChanges(
  rows: readonly StudyChangeRow[],
  studyId: StudyId,
  current: (key: string, member: string) => number | undefined,
): { changes: Change[]; warnings: string[]; runId: string | null } {
  const on = `study:${studyId}:`;
  let live: StudyChangeRow[] = [];
  for (const r of rows) {
    if (r.note.startsWith(`study-off:${studyId}:`)) live = [];
    else if (r.note.startsWith(on)) live.push(r);
  }
  const newest = live[live.length - 1];
  const runId = newest === undefined ? null : (newest.note.slice(on.length).split(/\s/)[0] ?? null);

  const inputs = new Map<string, StudyChangeRow['changes'][number][]>();
  for (const r of live) {
    for (const c of r.changes) {
      const id = JSON.stringify([c.key, c.member]);
      const list = inputs.get(id);
      if (list === undefined) inputs.set(id, [c]);
      else list.push(c);
    }
  }
  const set = (key: string, member: string, value: number | null): Change => ({ target: 'variable', key, member_key: member, op: value === null ? 'unset' : 'set', new_value: value });
  const changes: Change[] = [];
  const kept: Change[] = [];
  const warnings: string[] = [];
  for (const list of inputs.values()) {
    let i = list.length - 1;
    const { key, member, new_value } = list[i]!;
    const now = current(key, member) ?? null;
    if (!sameValue(now, new_value)) {
      warnings.push(`${member === '' ? key : `${key}[${member}]`} was changed by hand and is left as it is`);
      continue;
    }
    while (i > 0 && sameValue(list[i - 1]!.new_value, list[i]!.old_value)) i--;
    const before = list[i]!.old_value;
    if (!sameValue(before, now)) changes.push(set(key, member, before));
    else if (now !== null) kept.push(set(key, member, now));
  }
  return { changes: changes.length > 0 ? changes : kept, warnings, runId };
}
