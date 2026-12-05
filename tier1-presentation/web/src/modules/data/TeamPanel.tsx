import { useCallback, useEffect, useState } from 'react';
import type { Invite, MembershipRole, TenantSlug } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { useApiClient } from '../../data';
import { errorText } from '../../bundle';
import { EmailChips } from '../../onboarding/EmailChips';
import { isEmail } from '../../onboarding/SignIn';
import { COPY, INVITE_ROLES, INVITE_STATE_LABEL, ROLE_LABEL } from './copy';

type Load = { kind: 'loading' } | { kind: 'ok'; invites: Invite[] } | { kind: 'failed' };

/** The tenant's invites (`GET invites`), reloaded after an owner adds some. */
function useInvites(tenant: TenantSlug) {
  const api = useApiClient();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .invitesList({ params: { tenant } })
      .then((r) => live && setLoad({ kind: 'ok', invites: r.invites }))
      .catch(() => live && setLoad({ kind: 'failed' }));
    return () => {
      live = false;
    };
  }, [api, tenant, tick]);
  return { load, reload: useCallback(() => setTick((n) => n + 1), []) };
}

/** Add invites (owner): e-mail chips, a role, one mail per address (`POST invites`). */
function AddInvites({ tenant, onSent }: { tenant: TenantSlug; onSent(): void }) {
  const api = useApiClient();
  const [emails, setEmails] = useState<string[]>([]);
  const [pending, setPending] = useState('');
  const [invalid, setInvalid] = useState<string[]>([]);
  const [role, setRole] = useState<MembershipRole>('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = pending.trim();
  const all = [...new Set([...emails, ...(isEmail(typed) ? [typed] : [])])];

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.invitesCreate({ params: { tenant }, body: { emails: all, role } });
      setEmails([]);
      setPending('');
      setInvalid([]);
      onSent();
    } catch (e) {
      setError(errorText(e, COPY.inviteFailed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gp-dt-add" data-testid="add-invites">
      <label className="gp-dt-eyebrow" htmlFor="gp-dt-invite">
        {COPY.inviteLabel}
      </label>
      <EmailChips
        id="gp-dt-invite"
        emails={emails}
        onAdd={(more) => setEmails((prev) => [...new Set([...prev, ...more])])}
        onRemove={(email) => setEmails((prev) => prev.filter((e) => e !== email))}
        pending={pending}
        onPending={setPending}
        invalid={invalid}
        onInvalid={setInvalid}
      />
      {invalid.length > 0 ? (
        <p className="gp-dt-error" role="alert">
          {invalid.join(', ')}
        </p>
      ) : null}
      <div className="gp-dt-add-row">
        <label className="gp-dt-sr" htmlFor="gp-dt-role">
          {COPY.role}
        </label>
        <select
          id="gp-dt-role"
          className="gp-dt-select"
          value={role}
          onChange={(e) => setRole(e.target.value as MembershipRole)}
        >
          {INVITE_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="gp-dt-btn"
          data-variant="primary"
          disabled={busy || all.length === 0}
          aria-busy={busy || undefined}
          onClick={() => void send()}
        >
          {busy ? COPY.sending : COPY.send}
        </button>
      </div>
      {error !== null ? (
        <p className="gp-dt-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Team: the invites (pending, accepted), and for an owner a form to add more. */
export function TeamPanel({ tenant, owner }: { tenant: TenantSlug; owner: boolean }) {
  const { load, reload } = useInvites(tenant);
  return (
    <GlassPanel span={5} header={{ label: COPY.team }} loading={load.kind === 'loading'}>
      <div className="gp-dt-team">
        {load.kind === 'failed' ? (
          <p className="gp-dt-error" role="alert">
            {COPY.invitesFailed}
          </p>
        ) : load.kind === 'ok' && load.invites.length === 0 ? (
          <p className="gp-dt-note">{COPY.noInvites}</p>
        ) : load.kind === 'ok' ? (
          <ul className="gp-dt-invites" aria-label={COPY.invites} data-testid="invites">
            {load.invites.map((i) => (
              <li key={i.id} data-state={i.state}>
                <span className="gp-dt-email">{i.email}</span>
                <span className="gp-dt-role">{ROLE_LABEL[i.role]}</span>
                <span
                  className="gp-dt-chip"
                  data-tone={i.state === 'accepted' ? 'pos' : i.state === 'expired' ? 'warn' : undefined}
                >
                  {INVITE_STATE_LABEL[i.state]}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {owner ? <AddInvites tenant={tenant} onSent={reload} /> : null}
      </div>
    </GlassPanel>
  );
}
