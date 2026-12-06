import { PostgresObjectStore, createDb } from '@glidepath/data-access';
import type { Db, DbHandle, ObjectStore } from '@glidepath/data-access';

/** What the job takes from outside the database: the tenant's object store and the clock. */
export interface InventoryDeps {
  objects(who: { readonly tenantId: string; readonly userId: string }): ObjectStore;
  now(): Date;
  log(message: string, fields?: Record<string, unknown>): void;
}

export interface DefaultInventoryDepsOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** App-role URL; default `DATABASE_URL`. */
  readonly databaseUrl?: string;
}

/** Production wiring. Nothing is opened until the first job needs it. */
export function defaultInventoryDeps(options: DefaultInventoryDepsOptions = {}): InventoryDeps {
  const env = options.env ?? process.env;
  let handle: DbHandle | undefined;
  const database = (): Db => {
    const url = options.databaseUrl ?? env.DATABASE_URL;
    if (!url) throw new Error('excel.inventory: DATABASE_URL is not set');
    handle ??= createDb(url);
    return handle.db;
  };
  return {
    objects: ({ tenantId, userId }) => new PostgresObjectStore(database(), tenantId, userId),
    now: () => new Date(),
    log: (msg, fields = {}) => {
      process.stderr.write(`${JSON.stringify({ level: 'info', svc: 'worker', job: 'excel.inventory', msg, ...fields })}\n`);
    },
  };
}
