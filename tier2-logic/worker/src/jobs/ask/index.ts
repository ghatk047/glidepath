/**
 * ASK-01 `ai.ask`: reads one plain-English question with the model (or the recorded replies), validates what it proposes
 * against the registry and previews it on the engine. Importing this module registers the handler; tests import `runAsk`
 * and pass their own deps.
 */
import './register';

export { runAsk, describeAskFailure, checkSolver } from './run';
export type { AskJobContext, AskJobResult } from './run';
export { ASK_FIXTURES, askModelFromEnv, defaultAskDeps } from './deps';
export type { AskDeps, AskModelSource, DefaultAskDepsOptions } from './deps';
export { ASK_QUEUE_SETTINGS, ASK_STAGES, AskJobError, QUEUE_ASK } from './types';
export type { AskPayload, AskStage } from './types';
