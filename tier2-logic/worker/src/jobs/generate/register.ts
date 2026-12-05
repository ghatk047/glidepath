import type { JsonValue } from '@glidepath/domain';
import { registerHandler } from '../../runtime';
import type { JobContext } from '../../runtime';
import { defaultGenerateDeps } from './deps';
import type { GenerateDeps } from './deps';
import { runGenerate } from './run';
import { GENERATE_QUEUE_SETTINGS, GenerateJobError, QUEUE_GENERATE } from './types';
import type { GeneratePayload } from './types';

let deps: GenerateDeps | undefined;
/** Production dependencies, created on the first job (no key, spec file or database is read at import time). */
const depsOf = (): GenerateDeps => (deps ??= defaultGenerateDeps());

const json = (v: unknown): JsonValue => JSON.parse(JSON.stringify(v)) as JsonValue;

registerHandler(
  QUEUE_GENERATE,
  async (ctx: JobContext) => {
    const p = ctx.payload as GeneratePayload;
    if (p.jobId !== undefined && typeof p.jobId !== 'string') throw new GenerateJobError('bad_payload', null, 'tenant.generate: jobId must be a string.');
    if (p.request !== undefined && (p.request === null || typeof p.request !== 'object'))
      throw new GenerateJobError('bad_payload', null, 'tenant.generate: request must be an object.');
    return json(await runGenerate(ctx, p, depsOf()));
  },
  GENERATE_QUEUE_SETTINGS,
);
