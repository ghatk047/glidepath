/**
 * Conflict classification (MUS-01): a stale save (`ChangesetConflictError`) is either a safe merge (the
 * pending edits touch other cells than the changes made since) or an overlap (a pending cell that someone
 * else changed to another value). `classifyConflict` runs `rebase` and reports the overlaps; the server
 * sends it in the 409 body so tier 1 never re-sends over someone's change unasked. Pure.
 */
import type { Change, ChangeTarget, Changeset, ChangesetDraft, JsonValue, Timestamp, UserId } from './changeset';
import { rebase } from './rebase';

/** One pending cell that someone else changed meanwhile to a value other than the pending one. */
export interface ConflictOverlapData {
  readonly target: ChangeTarget;
  readonly key: string;
  readonly member_key: string;
  /** The pending change's value (`null` when it clears the cell). */
  readonly mine: JsonValue;
  /** The cell's value after their last change to it (`null` when they cleared or deleted it). */
  readonly theirs: JsonValue;
  /** Author and time of their last change to the cell. */
  readonly by: UserId;
  readonly at: Timestamp;
}

export interface ConflictClassification {
  /** Pending cells to decide on, in pending order; empty: re-sending on the server's version is a safe merge. */
  readonly overlaps: readonly ConflictOverlapData[];
  /** Everyone who committed `changesSince`, once each, oldest first. */
  readonly authors: readonly UserId[];
}

const mineOf = (c: Change): JsonValue => (c.new_value === undefined ? null : c.new_value);

export function classifyConflict(pending: ChangesetDraft, changesSince: readonly Changeset[]): ConflictClassification {
  const authors: UserId[] = [];
  for (const cs of changesSince) if (!authors.includes(cs.created_by)) authors.push(cs.created_by);
  const overlaps = rebase(pending, changesSince)
    .conflicts.filter((c) => c.resolution === 'mine')
    .map((c): ConflictOverlapData => {
      const last = c.theirs[c.theirs.length - 1]!;
      return {
        target: c.target,
        key: c.change.key,
        member_key: c.change.member_key,
        mine: mineOf(c.change),
        theirs: last.new_value,
        by: last.created_by,
        at: last.created_at,
      };
    });
  return { overlaps, authors };
}
