import type { Scenario } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { COPY } from './copy';

/** Right: the tenant's saved custom scenarios (`kind: user`), and Save for the recipe on screen. */
export function SavedPanel({
  saved,
  loading,
  canWrite,
  canSave,
  saving,
  detail,
  onSave,
  onOpen,
  onDuplicate,
  onArchive,
}: {
  saved: readonly Scenario[];
  loading: boolean;
  canWrite: boolean;
  /** A base and a name are set. */
  canSave: boolean;
  saving: boolean;
  /** Tier 2's one line for the last refused save or archive. */
  detail: string | null;
  onSave: () => void;
  onOpen: (s: Scenario) => void;
  onDuplicate: (s: Scenario) => void;
  onArchive: (s: Scenario) => void;
}) {
  return (
    <GlassPanel as="section" span={3} className="gp-bd-saved" header={{ label: COPY.saved, labelAs: 'h2' }} loading={loading}>
      <div className="gp-bd-saved-list">
        {saved.length === 0 ? (
          <p className="gp-bd-muted">{COPY.noSaved}</p>
        ) : (
          <ul className="gp-bd-scenarios" aria-label={COPY.saved}>
            {saved.map((s) => (
              <li key={s.id} className="gp-bd-scn" data-scenario={s.id}>
                <button type="button" className="gp-bd-scn-name" title={s.label} aria-label={COPY.open(s.shortLabel)} onClick={() => onOpen(s)}>
                  {s.shortLabel}
                </button>
                <button
                  type="button"
                  className="gp-bd-icon"
                  aria-label={COPY.duplicate(s.shortLabel)}
                  title={COPY.duplicate(s.shortLabel)}
                  disabled={!canWrite}
                  onClick={() => onDuplicate(s)}
                >
                  ⧉
                </button>
                <button
                  type="button"
                  className="gp-bd-icon"
                  aria-label={COPY.archive(s.shortLabel)}
                  title={COPY.archive(s.shortLabel)}
                  disabled={!canWrite || s.locked}
                  onClick={() => onArchive(s)}
                >
                  ⌫
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="gp-bd-save">
        {detail && (
          <p className="gp-bd-detail" role="alert">
            {detail}
          </p>
        )}
        {canWrite && !canSave && <p className="gp-bd-muted">{COPY.needName}</p>}
        <button type="button" className="gp-bd-primary" disabled={!canWrite || !canSave || saving} onClick={onSave}>
          {saving ? COPY.saving : COPY.save}
        </button>
      </div>
    </GlassPanel>
  );
}
