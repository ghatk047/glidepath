import type { JobPayload } from '../../runtime';

/**
 * Queue of INV-01: read one dropped file, recognise what it is, match its columns and aggregate it (contract: the import
 * routes). Named in the `excel` family: it is a spreadsheet job on the same object store.
 */
export const QUEUE_INVENTORY = 'excel.inventory';

/** pg-boss settings: a file is checked in seconds; never re-run silently (the person drops it again). */
export const INVENTORY_QUEUE_SETTINGS = { retryLimit: 0, expireInSeconds: 10 * 60 } as const;

export interface InventoryPayload extends JobPayload {
  /** `inventory_import.id`; the route creates the row (status `queued`, committed) before it sends the job. */
  readonly importId: string;
}

/** The stages `preview.stage` shows while the job runs. */
export const INVENTORY_STAGES = ['read', 'detect', 'check'] as const;
export type InventoryStageName = (typeof INVENTORY_STAGES)[number];

/** A failure with the title and detail the person is shown (one line each). */
export class InventoryJobError extends Error {
  override readonly name = 'InventoryJobError';
  constructor(
    readonly code: string,
    readonly title: string,
    readonly detail: string,
  ) {
    super(detail);
  }
}

/** Where the checked members of an import wait for the save: aggregates only (never a person-level row). */
export const membersKey = (importId: string): string => `inventory/${importId}/members.json`;
