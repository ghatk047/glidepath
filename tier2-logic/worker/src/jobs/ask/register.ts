import type { JsonValue } from '@glidepath/domain';
import { registerHandler } from '../../runtime';
import type { JobContext } from '../../runtime';
import { defaultAskDeps } from './deps';
import type { AskDeps } from './deps';
import { runAsk } from './run';
import { ASK_QUEUE_SETTINGS, AskJobError, QUEUE_ASK } from './types';
import type { AskPayload } from './types';

let deps: AskDeps | undefined;
/** Production dependencies, created on the first job (no spec file, key or database is read at import time). */
const depsOf = (): AskDeps => (deps ??= defaultAskDeps());

registerHandler(
  QUEUE_ASK,
  async (ctx: JobContext<AskPayload>) => {
    if (typeof ctx.payload.askId !== 'string') throw new AskJobError('bad_payload', 'Bad request', 'ai.ask: askId must be a string.');
    return JSON.parse(JSON.stringify(await runAsk(ctx, depsOf()))) as JsonValue;
  },
  ASK_QUEUE_SETTINGS,
);
