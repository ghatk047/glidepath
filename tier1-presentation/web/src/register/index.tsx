import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { ApiError, PROFILE_NAME_MAX, ProfileName } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { STALE_TIME_MS, dataKeys, useApiClient, useMe, useServerState } from '../data';
import { FeedbackLink } from '../feedback/FeedbackLink';
import { PublicFrame } from '../onboarding/Frame';
import { REGISTER } from './copy';
import { registerCss } from './styles';

/** The name field starts empty while the name is still the address (sign-in's placeholder). */
const initialName = (user: { name: string; email: string } | undefined): string =>
  user && user.name.trim().toLowerCase() !== user.email.trim().toLowerCase() ? user.name : '';

/**
 * `/register` (NXT-05): passwordless self-registration. A signed-in viewer who has not given a name yet sees
 * "Welcome to Glidepath", their address (read-only, from `GET /api/me`) and one "Your name" field. Continue sends
 * `PUT /api/me/profile`, puts tier 2's answer in the `me` cache and goes back to `/`, which resumes a pending invite
 * or wizard draft or shows the landing. Tier 2 validates the name (422); the field uses the contract's rule so the
 * button only sends what tier 2 accepts.
 */
export default function Register() {
  const me = useMe();
  const client = useApiClient();
  const serverState = useServerState();
  const navigate = useNavigate();
  const id = useId();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = name ?? initialName(me.data?.user);
  const check = ProfileName.safeParse(value);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!check.success || busy) return;
    setBusy(true);
    setError(null);
    client
      .meProfile({ body: { name: check.data } })
      .then(async (answer) => {
        // The answer is the new `GET /api/me`: cached so `/` does not send the viewer back here.
        await serverState.fetch(dataKeys.me(), async () => answer, { force: true, staleTime: STALE_TIME_MS.me });
        await navigate({ to: '/', replace: true });
      })
      .catch((err: unknown) => {
        setBusy(false);
        setError(err instanceof ApiError ? err.problem.detail : REGISTER.unreachable);
      });
  };

  const signedOut = me.isError;
  return (
    <PublicFrame label={REGISTER.label} className="gp-reg" actions={<FeedbackLink />}>
      <style href="glidepath-register" precedence="glidepath">
        {registerCss}
      </style>
      <GlassPanel level={2} as="section" className="gp-reg-card" aria-labelledby={`${id}-title`} data-register="">
        {signedOut ? (
          <div className="gp-reg-head">
            <h1 id={`${id}-title`}>{REGISTER.title}</h1>
            <p className="gp-note-x" role="alert">
              {REGISTER.signedOut}
            </p>
            <div>
              <Link to="/" className="gp-btn" data-variant="primary">
                {REGISTER.home}
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={me.isLoading || undefined}>
            <div className="gp-reg-head">
              <p className="gp-eyebrow-x">{REGISTER.eyebrow}</p>
              <h1 id={`${id}-title`}>{REGISTER.title}</h1>
              <p className="gp-note-x">{REGISTER.lead}</p>
            </div>
            <div className="gp-reg-email">
              <span>{REGISTER.email}</span>
              <output htmlFor={`${id}-name`} data-register-email="">
                {me.data?.user.email ?? ''}
              </output>
            </div>
            <div className="gp-field">
              <label htmlFor={`${id}-name`}>{REGISTER.name}</label>
              <input
                id={`${id}-name`}
                className="gp-input"
                value={value}
                onChange={(e) => setName(e.target.value)}
                placeholder={REGISTER.namePlaceholder}
                autoComplete="name"
                autoFocus
                maxLength={PROFILE_NAME_MAX}
                aria-invalid={name !== null && !check.success ? true : undefined}
                required
              />
            </div>
            <p className="gp-note-x" data-no-password="">
              {REGISTER.noPassword}
            </p>
            {error ? (
              <p className="gp-alert-x" role="alert">
                {error}
              </p>
            ) : null}
            <div className="gp-reg-actions">
              <button
                type="submit"
                className="gp-btn"
                data-variant="primary"
                data-size="l"
                disabled={!check.success || busy || !me.data}
                aria-busy={busy || undefined}
              >
                {busy ? REGISTER.saving : REGISTER.submit}
              </button>
            </div>
          </form>
        )}
      </GlassPanel>
    </PublicFrame>
  );
}
