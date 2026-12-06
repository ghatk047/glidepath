/**
 * STU-01: the registry of study kinds. Studies replace a lever's assumption with an evidence-based figure; each is a
 * solver problem plus the shared inventory it reads. This file is the one place a study is declared in tier 2: a later
 * item (DEV-17, LIC-20, TEL-16, SLB-15, LOC-24) adds its solver, its contract params, and fills the entry below (its
 * hand-off map, its basis node). Nothing here holds a business number.
 */
import type { InventoryKind } from '../inventory/types';
import { DEVICE_HANDOFF, LEASEBACK_HANDOFF, LICENCE_HANDOFF, LOCATION_HANDOFF, NETWORK_HANDOFF } from './catalogs';

export const STUDY_IDS = ['tel', 'dev', 'lic', 'slb', 'loc'] as const;
export type StudyId = (typeof STUDY_IDS)[number];

/** A lever input a study's figure is matched to (`target` is an engine cell such as `lev.rr[L13]`). */
export interface HandoffEntry {
  readonly id: string;
  readonly lever: string;
  readonly var: string;
  readonly target: string;
  /** The one-time-cost input of the same lever (`ot_pct` style), set from the study's one-time figure. */
  readonly ot?: string;
  readonly member?: string;
  /** `rate`: the figure is the study's saving over what it covered, clamped to the input's range. */
  readonly mode?: 'rate';
}

/** A cash input a study adds to directly (SLB-15: proceeds into `corp.slb`). */
export interface CashEntry {
  readonly var: string;
  readonly member: string;
}

export interface StudyKind {
  readonly id: StudyId;
  /** The solver problem that runs it (`problem` of `SolverSpec`). */
  readonly problem: string;
  readonly title: string;
  /** Kinds of data it reads, and the ones it cannot run without. */
  readonly reads: readonly InventoryKind[];
  readonly requires: readonly InventoryKind[];
  /** The model node its cost is compared with (`Covers 84% of Network spend`), when it has one. */
  readonly basis: { readonly node: string; readonly label: string } | null;
  /** False for SLB-15: leaseback is financing, it writes cash and never counts as study-backed savings. */
  readonly savings: boolean;
  readonly handoff: { readonly savings: readonly HandoffEntry[]; readonly cash: readonly CashEntry[] };
}

/** The five studies, in the order of the tiles. Hand-off maps are filled by each study's own item. */
export const STUDY_KINDS: readonly StudyKind[] = [
  { id: 'tel', problem: 'network_design', title: 'Network', reads: ['site', 'offer'], requires: ['site'], basis: { node: 'lv.net', label: 'Network spend' }, savings: true, handoff: { savings: [NETWORK_HANDOFF], cash: [] } },
  { id: 'dev', problem: 'device_lifecycle', title: 'Devices', reads: ['asset'], requires: ['asset'], basis: { node: 'lv.euc', label: 'End-user spend' }, savings: true, handoff: { savings: [DEVICE_HANDOFF.end_user], cash: [] } },
  { id: 'lic', problem: 'licence_mix', title: 'Licences', reads: ['licence', 'usage'], requires: ['licence', 'usage'], basis: { node: 'lev.L09.sw9', label: 'Software spend' }, savings: true, handoff: { savings: [LICENCE_HANDOFF], cash: [] } },
  { id: 'slb', problem: 'leaseback', title: 'Leaseback', reads: ['asset'], requires: ['asset'], basis: null, savings: false, handoff: { savings: [], cash: LEASEBACK_HANDOFF.cash } },
  { id: 'loc', problem: 'location_plan', title: 'Footprint', reads: [], requires: [], basis: null, savings: true, handoff: { savings: LOCATION_HANDOFF, cash: [] } },
];

export const studyOf = (id: string): StudyKind | undefined => STUDY_KINDS.find((s) => s.id === id);

/** The study a solver problem belongs to, or undefined (a problem that is not a study). */
export const studyOfProblem = (problem: string): StudyKind | undefined => STUDY_KINDS.find((s) => s.problem === problem);

/** `study:<id>:<runId>` or `solver:<problem>:<runId>`: the note of a run's changeset. */
export const runNote = (problem: string, runId: string): string => {
  const s = studyOfProblem(problem);
  return s === undefined ? `solver:${problem}:${runId}` : `study:${s.id}:${runId}`;
};

/** The study and run a changeset note names, or null (not a study write). */
export function parseStudyNote(note: string | undefined | null): { study: StudyId; runId: string } | null {
  const m = /^study:([a-z]+):(\S+)/.exec(note ?? '');
  if (m === null) return null;
  const study = STUDY_IDS.find((s) => s === m[1]);
  return study === undefined ? null : { study, runId: m[2]! };
}
