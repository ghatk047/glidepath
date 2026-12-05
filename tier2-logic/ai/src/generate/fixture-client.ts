import { ModelStepError } from '../errors';
import type { ModelClient, Step, StepRun } from '../step';
import { MODEL_STEP_KEYS, type ModelStepKey } from './catalog';
import { generateStepId } from './pipeline';
import type { Source } from '../sources';
import { GenerateFixture, type GenerateFixtureInput, type GenerateFixtureSource } from './schemas';

/**
 * A ModelClient that replays a recorded `tenant.generate` draft (GENERATE_FIXTURE=1, ONB-02): each generate step gets
 * the fixture's answer for it, parsed with the step's own schema, so the job runs every check, the validation and the
 * apply exactly as with a real model. No network, no key, no usage. Any other step is an error.
 */

/** The model name a fixture run reports. */
export const FIXTURE_MODEL = 'fixture';

const fixtureSource = (s: GenerateFixtureSource): Source => ({ url: s.url, title: s.title, via: ['fetch'], pageAge: null, retrievedAt: null, citedText: [] });

const byStepId = new Map<string, ModelStepKey>(MODEL_STEP_KEYS.map((k) => [generateStepId(k), k]));

export interface FixtureModelClient extends ModelClient {
  /** Step ids answered, in order. */
  readonly calls: readonly string[];
}

export function createFixtureModelClient(fixture: GenerateFixture | GenerateFixtureInput): FixtureModelClient {
  const recorded = GenerateFixture.parse(fixture);
  const calls: string[] = [];
  return {
    calls,
    run<I, O>(step: Step<I, O>): Promise<StepRun<O>> {
      calls.push(step.id);
      const key = byStepId.get(step.id);
      if (key === undefined) return Promise.reject(new ModelStepError(step.id, `the generate fixture has no answer for step ${step.id}`));
      return Promise.resolve({
        output: step.output.parse(recorded.steps[key]),
        // The research step reports the pages the draft's author opened, so cited facts keep their confidence.
        sources: key === 'profile' ? recorded.sources.map(fixtureSource) : [],
        model: FIXTURE_MODEL,
        fallback: false,
        usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
        audit: [],
      });
    },
  };
}
