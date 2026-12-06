import type { JsonValue } from '@glidepath/domain';
import { registerHandler } from '../../runtime';
import type { JobContext } from '../../runtime';
import { defaultInventoryDeps } from './deps';
import type { InventoryDeps } from './deps';
import { runInventoryImport } from './run';
import { INVENTORY_QUEUE_SETTINGS, InventoryJobError, QUEUE_INVENTORY } from './types';
import type { InventoryPayload } from './types';

let deps: InventoryDeps | undefined;
/** Production dependencies, created on the first job (no database is opened at import time). */
const depsOf = (): InventoryDeps => (deps ??= defaultInventoryDeps());

registerHandler(
  QUEUE_INVENTORY,
  async (ctx: JobContext<InventoryPayload>) => {
    if (typeof ctx.payload.importId !== 'string') throw new InventoryJobError('bad_payload', 'Bad request', 'excel.inventory: importId must be a string.');
    return JSON.parse(JSON.stringify(await runInventoryImport(ctx, depsOf()))) as JsonValue;
  },
  INVENTORY_QUEUE_SETTINGS,
);
