import type { AskCatalog } from '@glidepath/domain';
import { defineStep } from '../step';
import { ASK_SYSTEM_PROMPT, renderAskPrompt } from './prompt';
import { AskReply } from './schemas';

/** What the step reads. `tenantSlug` only keys the recorded fixtures (AI_ASK_FIXTURES); it is never put in a prompt. */
export interface AskStepInput {
  readonly question: string;
  readonly catalog: AskCatalog;
  readonly tenantSlug: string;
}

/** The step id of the audit objects (`ai/<job-id>/001-ask-response-1.json`). */
export const ASK_STEP_ID = 'ask';

/**
 * ASK-01 step `ask`: the light model (`CLAUDE_CLI_MODEL_LIGHT`), low effort, no tools. The Claude Code CLI runs it with
 * `--max-turns` and a wall clock the worker sets for this step (see `askCliConfig`).
 */
export const askStep = defineStep<AskStepInput, AskReply>({
  id: ASK_STEP_ID,
  effort: 'low',
  model: 'light',
  output: AskReply,
  system: [ASK_SYSTEM_PROMPT],
  prompt: (input) => renderAskPrompt({ question: input.question, catalog: input.catalog }),
});
