import { z } from 'zod';

/**
 * ASK-01: the reply the model must give (sent as the CLI's `--json-schema`). The calls mirror the domain's `AskCall`; tier 2
 * validates every one of them against the registry before anything is previewed. `summary` is untrusted prose: it is shown
 * only after the prose guard, never as part of the answer.
 */

export const ASK_MAX_CALLS = 6;
export const ASK_SUMMARY_MAX = 160;

const cellKey = z.string().min(1).max(200);

export const SetInputCall = z.strictObject({
  tool: z.literal('set_input'),
  var: z.string().min(1).max(100),
  member: z.string().max(100).optional(),
  op: z.enum(['set', 'add', 'scale']),
  value: z.number(),
  per: cellKey.optional(),
  unit: z.string().max(20).optional(),
});

/**
 * The parameters the model may give a solver, by name (a free-form object would be an empty object in the strict schema the
 * CLI takes). Tier 2 checks them against the contract's `SolverSpec` of the problem; fields the problem does not take are
 * rejected there. Cells are written `id[]` or `id[member]`.
 */
export const SolverParams = z.strictObject({
  /** goal_seek: the input to move and the result to aim at, with the target. */
  var: cellKey.optional(),
  output: cellKey.optional(),
  target: z.number().optional(),
  /** breakeven: the inputs to try. */
  inputs: z.array(cellKey).max(20).optional(),
  /** wave_plan: the window of start months, the levers to move, and the caps. */
  window: z.strictObject({ from: z.number().int(), to: z.number().int() }).optional(),
  levers: z.array(z.string().min(1).max(100)).max(40).optional(),
  quarterlyOneTimeCap: z.number().optional(),
  maxLaunchesPerQuarter: z.number().int().optional(),
});

export const RunSolverCall = z.strictObject({
  tool: z.literal('run_solver'),
  problem: z.enum(['goal_seek', 'min_risk_mix', 'wave_plan', 'breakeven']),
  params: SolverParams.optional(),
});

export const ExplainCall = z.strictObject({ tool: z.literal('explain'), cell: cellKey });

export const AskCall = z.discriminatedUnion('tool', [SetInputCall, RunSolverCall, ExplainCall]);

export const AskReply = z.strictObject({
  intent: z.enum(['what_if', 'explain', 'solve', 'unsupported']),
  calls: z.array(AskCall).max(ASK_MAX_CALLS),
  summary: z.string().max(ASK_SUMMARY_MAX),
});
export type AskReply = z.infer<typeof AskReply>;
