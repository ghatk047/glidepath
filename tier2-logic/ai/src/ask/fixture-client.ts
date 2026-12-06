import { ModelStepError } from '../errors';
import type { ModelClient, Step, StepRun } from '../step';
import { ASK_STEP_ID, type AskStepInput } from './step';
import { AskReply } from './schemas';

/**
 * A ModelClient that replays recorded asks (AI_ASK_FIXTURES=1: demos and tests). A recorded reply is found by the tenant's
 * slug and the normalised question, and parsed with the step's own schema, so the job runs every check, the validation and
 * the preview exactly as with a real model. There is never a fallback to another tenant's reply: a question with no
 * recording is answered `unsupported`. No network, no key, no tokens.
 */

export const ASK_FIXTURE_MODEL = 'fixture';

export interface AskFixture {
  /** The tenant's slug the reply was recorded for. */
  readonly tenant: string;
  readonly question: string;
  readonly reply: unknown;
}

/** The match key of a question: lower case, accents and punctuation dropped, words joined by one space. */
export function normaliseQuestion(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '')
    .join(' ');
}

const UNSUPPORTED: AskReply = { intent: 'unsupported', calls: [], summary: '' };

export interface AskFixtureClient extends ModelClient {
  /** The tenant slug and normalised question of each run, in order. */
  readonly seen: readonly { readonly tenant: string; readonly question: string; readonly matched: boolean }[];
}

export function createAskFixtureClient(fixtures: readonly AskFixture[]): AskFixtureClient {
  const index = new Map(fixtures.map((f) => [`${f.tenant}\u0000${normaliseQuestion(f.question)}`, f.reply]));
  const seen: { tenant: string; question: string; matched: boolean }[] = [];
  return {
    seen,
    run<I, O>(step: Step<I, O>, input: I): Promise<StepRun<O>> {
      if (step.id !== ASK_STEP_ID) return Promise.reject(new ModelStepError(step.id, `the ask fixtures have no answer for step ${step.id}`));
      const { tenantSlug, question } = input as unknown as AskStepInput;
      const key = normaliseQuestion(question);
      const found = index.get(`${tenantSlug}\u0000${key}`);
      seen.push({ tenant: tenantSlug, question: key, matched: found !== undefined });
      return Promise.resolve({
        output: step.output.parse(found === undefined ? UNSUPPORTED : found),
        sources: [],
        model: ASK_FIXTURE_MODEL,
        fallback: false,
        usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
        audit: [],
      });
    },
  };
}
