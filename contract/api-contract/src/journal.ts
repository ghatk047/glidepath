import { z } from 'zod';
import { ChangesetAuthor } from './changeset';
import { JournalRunId, ScenarioId, TenantSlug, Timestamp, VarKey, Version } from './ids';
import { Scenario } from './core';

/**
 * Scenario memory and decision journal (MUS-03): every saved run of a scenario is kept with who, when, what changed
 * and what it did to the headline result; runs can be searched, compared and restored as a new draft. Generic: the
 * headline cells are whichever output cells tier 2 names, keyed by cell key (`res.net[]`).
 */

/** Why a run was kept: a person's save point, a solver result, an Excel import, a publish, a restore, or the automatic one per edit burst. */
export const JournalKind = z.enum(['save', 'solver', 'excel_import', 'publish', 'restore', 'auto']);
export type JournalKind = z.infer<typeof JournalKind>;

/** Headline output cells at that run: cell key -> value. */
export const JournalHeadline = z.record(z.string(), z.number());
export type JournalHeadline = z.infer<typeof JournalHeadline>;

/** One input that changed since the scenario's previous run. `from` / `to` are null where the cell did not exist. */
export const JournalChangedInput = z.object({
  var: VarKey,
  member: z.string(),
  label: z.string(),
  from: z.number().nullable(),
  to: z.number().nullable(),
  /** Who last changed it (display name); null when unknown. */
  by: z.string().nullable(),
});
export type JournalChangedInput = z.infer<typeof JournalChangedInput>;

export const JournalChangedSummary = z.object({
  /** Inputs that differ from the previous run. */
  count: z.number().int().nonnegative(),
  /** How many people made those edits. */
  people: z.number().int().nonnegative(),
  /** The largest moves, at most a handful. */
  top: z.array(JournalChangedInput),
  /** Headline cell deltas against the previous run of this scenario; null for its first run. */
  delta: JournalHeadline.nullable(),
});
export type JournalChangedSummary = z.infer<typeof JournalChangedSummary>;

export const JournalRun = z.object({
  id: JournalRunId,
  scenarioId: ScenarioId,
  scenarioLabel: z.string(),
  scenarioVersion: Version,
  inputHash: z.string(),
  kind: JournalKind,
  author: ChangesetAuthor.nullable(),
  createdAt: Timestamp,
  note: z.string().nullable(),
  headline: JournalHeadline,
  changed: JournalChangedSummary,
});
export type JournalRun = z.infer<typeof JournalRun>;

/** GET /journal: the tenant's timeline, newest first. `q` searches note, scenario label, author and changed input labels. */
export const JournalQuery = z.object({
  scenario: ScenarioId.optional(),
  user: z.string().min(1).optional(),
  kind: JournalKind.optional(),
  q: z.string().trim().min(1).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().optional(),
});
export type JournalQuery = z.infer<typeof JournalQuery>;

export const JournalResponse = z.object({
  runs: z.array(JournalRun),
  nextCursor: z.string().min(1).nullable(),
});
export type JournalResponse = z.infer<typeof JournalResponse>;

/** POST /scenarios/:id/runs: keep the scenario as it is now ("Save run"), with an optional note. */
export const SaveRunRequest = z.object({ note: z.string().trim().max(500).optional() });
export type SaveRunRequest = z.infer<typeof SaveRunRequest>;

export const JournalRunParams = z.object({ tenant: TenantSlug, runId: JournalRunId });
export type JournalRunParams = z.infer<typeof JournalRunParams>;

/** GET /journal/compare?a=&b= */
export const JournalCompareQuery = z.object({ a: JournalRunId, b: JournalRunId });
export type JournalCompareQuery = z.infer<typeof JournalCompareQuery>;

export const JournalInputDiff = z.object({
  var: VarKey,
  member: z.string(),
  /** The registry label of the variable. */
  label: z.string(),
  a: z.number().nullable(),
  b: z.number().nullable(),
});
export type JournalInputDiff = z.infer<typeof JournalInputDiff>;

export const JournalHeadlineDelta = z.object({
  cell: z.string(),
  label: z.string(),
  a: z.number().nullable(),
  b: z.number().nullable(),
  /** b minus a; null when either side has no value. */
  delta: z.number().nullable(),
});
export type JournalHeadlineDelta = z.infer<typeof JournalHeadlineDelta>;

export const JournalCompare = z.object({
  a: JournalRun,
  b: JournalRun,
  inputs: z.array(JournalInputDiff),
  headline: z.array(JournalHeadlineDelta),
});
export type JournalCompare = z.infer<typeof JournalCompare>;

/** POST /journal/:runId/restore: a new draft of mine at that run's inputs, and the `restore` run that records it. */
export const RestoreRunResponse = z.object({ scenario: Scenario, run: JournalRun });
export type RestoreRunResponse = z.infer<typeof RestoreRunResponse>;

/** GET /journal/insights */
export const JournalChallenged = z.object({
  var: VarKey,
  member: z.string(),
  label: z.string(),
  /** Times it was changed away from its default. */
  changes: z.number().int().positive(),
  /** How many people changed it. */
  people: z.number().int().positive(),
});
export type JournalChallenged = z.infer<typeof JournalChallenged>;

export const JournalUnusedLever = z.object({
  /** Lever id as the registry groups it (the id prefix shared by the lever's variables, e.g. `lev.L07`). */
  id: z.string().min(1),
  label: z.string(),
});
export type JournalUnusedLever = z.infer<typeof JournalUnusedLever>;

export const JournalDriftPoint = z.object({ at: Timestamp, value: z.number() });
export type JournalDriftPoint = z.infer<typeof JournalDriftPoint>;

export const JournalDrift = z.object({
  scenarioId: ScenarioId,
  scenarioLabel: z.string(),
  /** The headline cell plotted (the first headline cell). */
  cell: z.string(),
  points: z.array(JournalDriftPoint),
});
export type JournalDrift = z.infer<typeof JournalDrift>;

export const JournalInsights = z.object({
  challenged: z.array(JournalChallenged),
  unusedLevers: z.array(JournalUnusedLever),
  drift: z.array(JournalDrift),
});
export type JournalInsights = z.infer<typeof JournalInsights>;
