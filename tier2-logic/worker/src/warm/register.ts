/** Registers `tenant.warm` (the warm after a bundle import made a tenant ready). Imported by `handlers.ts`. */
import { registerHandler } from '../runtime';
import { QUEUE_WARM, WARM_QUEUE_SETTINGS, runWarmJob } from './ready';

registerHandler(QUEUE_WARM, (ctx) => runWarmJob(ctx), WARM_QUEUE_SETTINGS);
