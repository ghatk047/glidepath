import { useState } from 'react';
import type { ScenarioId, TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../data';
import { useToast } from './toast';

/**
 * MUS-03: the small "Save run" control of the top bar. Keeps a named run of this scenario in the decision journal
 * (tier 2 records it, with the headline numbers as they are now); the optional note says why.
 */
export function SaveRun({ tenant, scenarioId, disabled }: { tenant: TenantSlug; scenarioId: ScenarioId; disabled?: boolean }) {
  const api = useApiClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const text = note.trim();
      await api.runSave({ params: { tenant, id: scenarioId }, body: text === '' ? {} : { note: text } });
      toast('Run saved to the journal');
      setNote('');
      setOpen(false);
    } catch {
      toast('Could not save the run');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" className="gp-save-run" disabled={disabled} onClick={() => setOpen(true)}>
        Save run
      </button>
    );
  }
  return (
    <form
      className="gp-save-run-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        autoFocus
        aria-label="Run note"
        placeholder="Note (optional)"
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
      />
      <button type="submit" className="gp-save-run" disabled={busy}>
        Save
      </button>
    </form>
  );
}
