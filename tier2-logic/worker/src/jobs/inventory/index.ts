/**
 * INV-01 `excel.inventory`: reads one dropped spreadsheet, recognises what it is, matches its columns and aggregates it
 * to members for the save. Importing this module registers the handler; tests import `runInventoryImport` and pass deps.
 */
import './register';

export { describeInventoryFailure, runInventoryImport } from './run';
export type { InventoryJobContext, InventoryJobResult } from './run';
export { defaultInventoryDeps } from './deps';
export type { DefaultInventoryDepsOptions, InventoryDeps } from './deps';
export { INVENTORY_QUEUE_SETTINGS, INVENTORY_STAGES, InventoryJobError, QUEUE_INVENTORY, membersKey } from './types';
export type { InventoryPayload, InventoryStageName } from './types';
