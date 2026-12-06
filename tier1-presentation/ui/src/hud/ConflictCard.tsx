import type { ReactNode } from 'react';
import { GlassPanel } from '../glass';
import { HudStyles } from './HudStyles';

export interface ConflictItem {
  id: string;
  /** One line: "Joe set Net target to $120M at 10:42. Yours: $130M." (written by the shell from tier 2's answer). */
  text: ReactNode;
}

export interface ConflictCardProps {
  title: ReactNode;
  items: readonly ConflictItem[];
  /** Re-send my edits on the server's version, knowingly overwriting theirs. */
  onKeepMine: () => void;
  /** Drop my pending edits and show what they saved. */
  onTakeTheirs: () => void;
  keepLabel?: string;
  takeLabel?: string;
}

/**
 * Conflict card (MUS-01): the save was stale and tier 2 found cells someone else changed
 * meanwhile. Nothing is sent until the person picks a side; the choice is explicit.
 */
export function ConflictCard({
  title,
  items,
  onKeepMine,
  onTakeTheirs,
  keepLabel = 'Keep mine',
  takeLabel = 'Take theirs',
}: ConflictCardProps) {
  return (
    <>
      <HudStyles />
      <GlassPanel
        as="div"
        level={3}
        padding="tight"
        className="gp-conflict"
        role="alertdialog"
        aria-label="Edit conflict"
        expandable={false}
      >
        <p className="gp-conflict-title">{title}</p>
        {items.length > 0 ? (
          <ul className="gp-conflict-list">
            {items.map((i) => (
              <li key={i.id}>{i.text}</li>
            ))}
          </ul>
        ) : null}
        <div className="gp-conflict-actions">
          <button
            type="button"
            className="gp-conflict-btn"
            data-kind="primary"
            onClick={onKeepMine}
          >
            {keepLabel}
          </button>
          <button type="button" className="gp-conflict-btn" onClick={onTakeTheirs}>
            {takeLabel}
          </button>
        </div>
      </GlassPanel>
    </>
  );
}
