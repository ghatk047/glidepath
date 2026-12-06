import { sha256Hex } from '@glidepath/spec';
import { canonicalJson } from '../bundle/build';
import type { JsonObject } from '../changeset';

/**
 * `sha256:` of the canonical member rows of one inventory dimension (sorted by key). A study run stores it, so a changed
 * inventory changes the run's cache key and the Studies home can tell a run is stale. Empty rows hash to the same value.
 */
export function inventoryHash(rows: readonly { readonly key: string; readonly label: string; readonly attrs: JsonObject }[]): string {
  const sorted = [...rows].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((r) => ({ key: r.key, label: r.label, attrs: r.attrs }));
  return `sha256:${sha256Hex(canonicalJson(sorted))}`;
}
