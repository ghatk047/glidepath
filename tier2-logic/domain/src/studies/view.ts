/**
 * STU-01: the Studies home as a pure view. For each study: its data kinds, whether it can run, the latest run on the
 * scenario (with `stale` when the scenario or the data moved since), whether it is in the plan, and how much of the plan
 * is study-backed. Numbers (run-rate, totals) are the engine's, handed in; this file only arranges them.
 */
import type { InventoryKind } from '../inventory/types';
import { KIND_DIMENSION } from '../inventory/types';
import type { StudyId, StudyKind } from './registry';

export interface Headline {
  readonly value: number;
  readonly unit: string;
  readonly label: string;
}

/** What the view needs of one stored solver run. */
export interface RunFact {
  readonly runId: string;
  readonly at: string;
  readonly status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  readonly scenarioVersion: number;
  readonly sample: boolean;
  /** The hash of each inventory dimension the run was solved on (`params.data.hashes`). */
  readonly hashes: Readonly<Record<string, string>>;
  readonly headline: Headline | null;
}

/** One study write found in the scenario's history: the vars a `study:<id>:<run>` changeset set, newest first. */
export interface StudyWrite {
  readonly study: StudyId;
  readonly runId: string;
  readonly at: string;
  readonly writes: readonly { readonly var: string; readonly member: string; readonly value: number }[];
}

export interface StudyTileView {
  readonly study: StudyId;
  readonly problem: string;
  readonly title: string;
  /** False until the study's solver exists (its problem is in the contract). */
  readonly available: boolean;
  readonly data: readonly { readonly kind: InventoryKind; readonly rows: number; readonly at: string | null }[];
  /** Every required kind has rows. */
  readonly ready: boolean;
  readonly run: (Omit<RunFact, 'hashes' | 'scenarioVersion'> & { readonly stale: boolean }) | null;
  readonly inPlan: boolean;
}

export interface BackedView {
  readonly amount: number;
  readonly of: number;
  readonly levers: readonly { readonly lever: string; readonly study: StudyId; readonly runId: string }[];
}

export interface StudiesViewData {
  readonly tiles: readonly StudyTileView[];
  readonly backed: BackedView;
}

export interface StudiesViewInput {
  readonly studies: readonly StudyKind[];
  /** Solver problems this server can run. */
  readonly problems: ReadonlySet<string>;
  readonly inventory: ReadonlyMap<InventoryKind, { readonly rows: number; readonly at: string | null }>;
  /** The newest run on the scenario by problem. */
  readonly runs: ReadonlyMap<string, RunFact>;
  readonly scenarioVersion: number;
  /** The hash of each inventory dimension now. */
  readonly hashes: Readonly<Record<string, string>>;
  /** Study writes on the scenario, newest first. */
  readonly writes: readonly StudyWrite[];
  /** The scenario's value of an input, `undefined` when it holds none. */
  readonly valueOf: (variable: string, member: string) => number | undefined;
  /** `lev.rr[lever]` and `res.tot_rr` of the scenario, from the engine. */
  readonly runRate: (lever: string) => number;
  readonly totalRunRate: number;
}

const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** A study write still in place: every input it set still holds the value it was given. */
export const writeHolds = (w: StudyWrite, valueOf: StudiesViewInput['valueOf']): boolean =>
  w.writes.length > 0 && w.writes.every((x) => {
    const v = valueOf(x.var, x.member);
    return v !== undefined && same(v, x.value);
  });

export function buildStudiesView(input: StudiesViewInput): StudiesViewData {
  const tiles: StudyTileView[] = input.studies.map((s) => {
    const data = s.reads.map((kind) => {
      const have = input.inventory.get(kind);
      return { kind, rows: have?.rows ?? 0, at: have?.at ?? null };
    });
    const ready = s.requires.every((k) => (input.inventory.get(k)?.rows ?? 0) > 0);
    const r = input.runs.get(s.problem);
    const stale =
      r !== undefined &&
      (r.scenarioVersion !== input.scenarioVersion || (!r.sample && s.reads.some((k) => r.hashes[KIND_DIMENSION[k]] !== input.hashes[KIND_DIMENSION[k]])));
    const latest = input.writes.find((w) => w.study === s.id);
    return {
      study: s.id,
      problem: s.problem,
      title: s.title,
      available: input.problems.has(s.problem),
      data,
      ready,
      run: r === undefined ? null : { runId: r.runId, at: r.at, status: r.status, sample: r.sample, headline: r.headline, stale },
      inPlan: latest !== undefined && writeHolds(latest, input.valueOf),
    };
  });
  // Study-backed savings: the levers a study write (still in place) sets, once each, newest write first. Cash studies never count.
  const seen = new Set<string>();
  const levers: { lever: string; study: StudyId; runId: string }[] = [];
  for (const w of input.writes) {
    const kind = input.studies.find((s) => s.id === w.study);
    if (kind === undefined || !kind.savings || !writeHolds(w, input.valueOf)) continue;
    for (const e of kind.handoff.savings) {
      if (seen.has(e.lever) || !w.writes.some((x) => x.var === e.var && x.member === (e.member ?? ''))) continue;
      seen.add(e.lever);
      levers.push({ lever: e.lever, study: w.study, runId: w.runId });
    }
  }
  const amount = levers.reduce((n, l) => n + input.runRate(l.lever), 0);
  return { tiles, backed: { amount, of: input.totalRunRate, levers } };
}
