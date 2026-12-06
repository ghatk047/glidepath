import { z } from 'zod';
import { Problem } from './problem';
import { CellKey, ChangesetId, ClientRequestId, JobId, ScenarioId, TenantSlug, Timestamp, Version } from './ids';

/**
 * Ask the model (ASK-01): a plain-English question about the scenario in front of the person. The model only proposes tool
 * calls; tier 2 validates each against the registry, previews them on the engine and composes the answer from engine
 * numbers. Nothing is written until the person applies the preview, and an apply goes into their own draft.
 *
 * - `GET  /api/t/:tenant/ask/status`                      → `AskStatus` (configured? time and token estimate)
 * - `POST /api/t/:tenant/ask`            `AskRequest`      → `AskJob` (201, queued); 409 `ai_unavailable` when not set up
 * - `GET  /api/t/:tenant/ask?scenarioId=&limit=`           → `AskListResponse` (the caller's own, newest first)
 * - `GET  /api/t/:tenant/ask/:id`                          → `AskJob`
 * - `POST /api/t/:tenant/ask/:id/apply`  `AskApplyRequest` → `AskApplyResponse`; 409 on a version conflict
 * - `POST /api/t/:tenant/ask/:id/discard`                  → `AskJob`
 *
 * An ask is private to its author. The stage a running ask is in is read by polling `GET ask/:id` (`stage`).
 */

export const ASK_QUESTION_MAX = 500;
export const ASK_LIST_MAX = 10;

export const AskParams = z.object({ tenant: TenantSlug, id: JobId });

export const AskRequest = z.object({
  scenarioId: ScenarioId,
  question: z.string().trim().min(1).max(ASK_QUESTION_MAX),
});
export type AskRequest = z.infer<typeof AskRequest>;

export const AskListQuery = z.object({
  scenarioId: ScenarioId.optional(),
  limit: z.coerce.number().int().min(1).max(ASK_LIST_MAX).optional(),
});
export type AskListQuery = z.infer<typeof AskListQuery>;

const Range = z.object({ low: z.number().finite().min(0), high: z.number().finite().min(0) });

/** What an ask is expected to take. Shown as a chip; it never blocks a question. */
export const AskEstimate = z.object({
  seconds: Range,
  tokens: Range,
  /** `actuals` once the person has a few finished asks of their own, `fixture` for recorded replies. */
  basis: z.enum(['default', 'actuals', 'fixture']),
  runs: z.number().int().min(0),
});
export type AskEstimate = z.infer<typeof AskEstimate>;

export const AskStatus = z.object({
  available: z.boolean(),
  provider: z.enum(['claude-cli', 'openrouter']).nullable(),
  /** Why Ask is off, in words; null when available. */
  hint: z.string().nullable(),
  /** Recorded replies answer instead of a model (AI_ASK_FIXTURES). */
  fixture: z.boolean(),
  estimate: AskEstimate,
});
export type AskStatus = z.infer<typeof AskStatus>;

export const AskState = z.enum(['queued', 'running', 'ready', 'failed', 'applied', 'discarded']);
export type AskState = z.infer<typeof AskState>;

export const AskIntent = z.enum(['what_if', 'explain', 'solve', 'unsupported']);
export type AskIntent = z.infer<typeof AskIntent>;

/** The stage a running ask is in. */
export const AskStage = z.enum(['context', 'model', 'validate', 'preview', 'done', 'failed']);
export type AskStage = z.infer<typeof AskStage>;

/**
 * The answer, in parts. `text` holds no digit; every number is a `value` or `delta` part from the engine. A `label` is a
 * registry label, verbatim. Tier 1 formats the numbers with the unit's formatter and writes the rest as it is.
 */
export const AnswerPart = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({ kind: z.literal('label'), text: z.string() }),
  z.object({ kind: z.literal('value'), cell: CellKey, member: z.string().optional(), value: z.number(), unit: z.string() }),
  z.object({ kind: z.literal('delta'), cell: CellKey, member: z.string().optional(), from: z.number(), to: z.number(), unit: z.string() }),
]);
export type AnswerPart = z.infer<typeof AnswerPart>;

export const AskChange = z.object({
  var: z.string(),
  member: z.string(),
  label: z.string(),
  memberLabel: z.string(),
  unit: z.string(),
  from: z.number().nullable(),
  to: z.number(),
});
export type AskChange = z.infer<typeof AskChange>;

/** One proposed call after tier 2's check: `ok`, or `rejected` with the reason. */
export const AskCallRow = z.object({
  tool: z.enum(['set_input', 'run_solver', 'explain']),
  status: z.enum(['ok', 'rejected']),
  reason: z.string().optional(),
  /** What the call was about, a spec id verbatim (`lev.L03.pct`, `wave_plan`); names a rejected call. */
  target: z.string().optional(),
  change: AskChange.optional(),
  cell: z.string().optional(),
});
export type AskCallRow = z.infer<typeof AskCallRow>;

export const AskResultRow = z.object({
  node: z.string(),
  label: z.string(),
  unit: z.string(),
  before: z.number(),
  after: z.number(),
  delta: z.number(),
});
export type AskResultRow = z.infer<typeof AskResultRow>;

export const AskPreview = z.object({
  changes: z.array(AskChange),
  results: z.array(AskResultRow),
  violations: z.array(z.object({ rule: z.string(), severity: z.string(), message: z.string() })),
});
export type AskPreview = z.infer<typeof AskPreview>;

/** A solver run the ask proposes; it starts when the person applies. */
export const AskSolverProposal = z.object({ problem: z.enum(['goal_seek', 'min_risk_mix', 'wave_plan', 'breakeven']) });
export type AskSolverProposal = z.infer<typeof AskSolverProposal>;

/** The trace of one explain call, from the engine now: cell, value and its top drivers. */
export const AskTraceRow = z.object({
  cell: CellKey,
  label: z.string(),
  unit: z.string(),
  value: z.number().nullable(),
  drivers: z.array(z.object({ cell: CellKey, label: z.string(), unit: z.string(), value: z.number().nullable() })),
});
export type AskTraceRow = z.infer<typeof AskTraceRow>;

export const AskFailure = z.object({ title: z.string(), detail: z.string() });

export const AskJob = z.object({
  id: JobId,
  scenarioId: ScenarioId,
  scenarioVersion: Version,
  question: z.string(),
  status: AskState,
  stage: AskStage.nullable(),
  intent: AskIntent.nullable(),
  calls: z.array(AskCallRow),
  preview: AskPreview.nullable(),
  answer: z.array(AnswerPart),
  /** The model's one-line reading, only when it passed the prose guard. */
  summary: z.string().nullable(),
  solver: AskSolverProposal.nullable(),
  /** The engine's account of each explained cell. */
  trace: z.array(AskTraceRow),
  error: AskFailure.nullable(),
  /** `recorded` replies, or the provider that answered. */
  source: z.enum(['fixture', 'provider']).nullable(),
  /** Set once applied. */
  changesetId: ChangesetId.nullable(),
  runId: JobId.nullable(),
  /** Scenario the apply went into (the person's own draft). */
  appliedScenarioId: ScenarioId.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type AskJob = z.infer<typeof AskJob>;

export const AskListResponse = z.object({ asks: z.array(AskJob) });
export type AskListResponse = z.infer<typeof AskListResponse>;

export const AskApplyRequest = z.object({ clientRequestId: ClientRequestId });
export type AskApplyRequest = z.infer<typeof AskApplyRequest>;

export const AskApplyResponse = z.object({
  /** The changeset written to the draft; null when the ask only starts a solver run. */
  changesetId: ChangesetId.nullable(),
  /** The scenario now holding the change: the caller's own draft. */
  scenarioId: ScenarioId,
  runId: JobId.nullable(),
  /** The answer again, composed from the engine after the write. */
  answer: z.array(AnswerPart),
  job: AskJob,
});
export type AskApplyResponse = z.infer<typeof AskApplyResponse>;

/** 409 of an apply: the scenario moved since the question was asked. */
export const AskApplyConflict = Problem.extend({
  status: z.literal(409),
  conflict: z.literal(true),
  serverVersion: Version,
});
export type AskApplyConflict = z.infer<typeof AskApplyConflict>;
