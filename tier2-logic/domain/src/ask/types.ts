/**
 * ASK-01 types: what the model may propose (`AskCall`), what tier 2 makes of each call (`ValidatedCall`), and what the
 * person is shown (`AnswerPart`). Plain data; the wire shapes live in the contract and the model's reply schema in `ai`.
 */
import type { JsonValue } from '../changeset';

/** Most calls one reply may hold; more is a failed job, not a truncated one. */
export const ASK_MAX_CALLS = 6;
/** Longest model summary read (characters). */
export const ASK_SUMMARY_MAX = 160;
/** The only problems the model may start. */
export const ASK_SOLVER_PROBLEMS = ['goal_seek', 'min_risk_mix', 'wave_plan', 'breakeven'] as const;
export type AskSolverProblem = (typeof ASK_SOLVER_PROBLEMS)[number];
export const ASK_OPS = ['set', 'add', 'scale'] as const;
export type AskOp = (typeof ASK_OPS)[number];
export const ASK_INTENTS = ['what_if', 'explain', 'solve', 'unsupported'] as const;
export type AskIntent = (typeof ASK_INTENTS)[number];

export interface SetInputCall {
  readonly tool: 'set_input';
  readonly var: string;
  readonly member?: string | undefined;
  readonly op: AskOp;
  readonly value: number;
  /** A quantity cell the value is a count of (`base.onshore_contr`): the input becomes `value / per`. */
  readonly per?: string | undefined;
  /** The unit of `value` when `per` is given; must equal the unit of `per`. */
  readonly unit?: string | undefined;
}
export interface RunSolverCall {
  readonly tool: 'run_solver';
  readonly problem: string;
  readonly params?: { readonly [key: string]: JsonValue } | undefined;
}
export interface ExplainCall {
  readonly tool: 'explain';
  readonly cell: string;
}
export type AskCall = SetInputCall | RunSolverCall | ExplainCall;

/** The model's whole reply. `summary` is untrusted prose: it is shown only when it passes the guard. */
export interface AskReplyData {
  readonly intent: AskIntent;
  readonly calls: readonly AskCall[];
  readonly summary: string;
}

/** One input change a `set_input` call resolved to. Numbers come from the registry and the engine, never from prose. */
export interface AskChange {
  readonly var: string;
  readonly member: string;
  readonly label: string;
  /** The member's label ('' for a scalar input): `Cloud migration`; labels joined by ` \u00b7 ` for two dims. */
  readonly memberLabel: string;
  readonly unit: string;
  readonly from: number | null;
  readonly to: number;
}

export interface ValidatedCall {
  readonly tool: AskCall['tool'];
  /** The call as the model sent it, for the audit and the rejected rows. */
  readonly args: { readonly [key: string]: JsonValue };
  readonly status: 'ok' | 'rejected';
  /** Tier-2 copy; set when rejected. */
  readonly reason?: string;
  readonly change?: AskChange;
  readonly solver?: { readonly problem: AskSolverProblem; readonly params: { readonly [key: string]: JsonValue } };
  /** The engine cell key of an explain call. */
  readonly cell?: string;
}

/**
 * The answer, as parts. `text` parts hold no digit (a test enforces it); every number is a `value` or `delta` part
 * from the engine's evaluation; a `label` part is a registry label, verbatim (it may hold digits: "Start month in 2027").
 */
export type AnswerPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'label'; readonly text: string }
  | { readonly kind: 'value'; readonly cell: string; readonly member?: string; readonly value: number; readonly unit: string }
  | { readonly kind: 'delta'; readonly cell: string; readonly member?: string; readonly from: number; readonly to: number; readonly unit: string };

/** Key results before and after the preview changes, by node id. */
export interface AskResultRow {
  readonly node: string;
  readonly label: string;
  readonly unit: string;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
}

export interface AskViolation {
  readonly rule: string;
  readonly severity: 'error' | 'warning' | string;
  readonly message: string;
}

export interface AskPreview {
  readonly changes: readonly AskChange[];
  readonly results: readonly AskResultRow[];
  readonly violations: readonly AskViolation[];
}

/** What `explain()` of the engine says about one cell, as far as the answer reads it. */
export interface ExplainFacts {
  /** The engine cell key. */
  readonly cell: string;
  readonly label: string;
  readonly unit: string;
  readonly value: number | null;
  readonly drivers: readonly { readonly cell: string; readonly label: string; readonly unit: string; readonly value: number | null }[];
}
