/**
 * ONB-02 `tenant.generate`: brews a new tenant's model data with the LLM (or the recorded fixture) while the tenant
 * shows `brewing`. Importing this module registers the handler; tests import `runGenerate` and pass their own deps.
 */
import './register';

export { runGenerate, REQUEST_KEY, generateReviewKey, safeReason } from './run';
export { applyGenerated, generatedChangesets } from './apply';
export type { GenerateApplyOptions, GenerateApplyResult } from './apply';
export {
  defaultGenerateDeps,
  fixtureEnabled,
  GENERATE_FIXTURE,
  GENERATE_FIXTURES,
  generateFixtureFor,
  generateModelFromEnv,
  mailerFromEnv,
  MAX_STEP_DELAY_MS,
  stepDelayMs,
} from './deps';
export type { DefaultGenerateDepsOptions, GenerateDeps, GenerateModelJob, GenerateModelSource, GenerateSpec, TenantReadyMailer } from './deps';
export { GENERATE_QUEUE_SETTINGS, GenerateJobError, QUEUE_GENERATE } from './types';
export type { GenerateJobContext, GenerateJobResult, GeneratePayload, GenerateRequestPayload } from './types';
