import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { InviteRequest } from '@glidepath/api-contract';
import { useApiClient } from '../data';
import { SignInError, signedIn, type SignInService } from './auth';
import { SIGN_IN } from './copy';

/** One address as the contract validates it (`z.email()`), so tier 1 and tier 2 agree. */
export const isEmail = (value: string): boolean =>
  InviteRequest.shape.emails.element.safeParse(value).success;

export interface SignInProps {
  service: SignInService;
  /** Line under the title (what happens after sign-in). */
  hint?: string;
  /** Called once the link was requested (keep state that must survive the new tab). */
  onSent?: (email: string) => void;
  /** Called when the viewer is signed in (checked when this tab regains focus after the link was sent). */
  onSignedIn?: () => void;
  /** Focus the address field on mount. */
  autoFocus?: boolean;
}

type State =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent'; email: string }
  | { kind: 'error'; detail: string };

/**
 * Sign-in by e-mail link, inline. After the link is sent this tab waits: when it regains focus it asks
 * `/api/me`, and continues once the link (opened in another tab) has signed the viewer in.
 */
export function SignIn({
  service,
  hint = SIGN_IN.hint,
  onSent,
  onSignedIn,
  autoFocus = false,
}: SignInProps) {
  const client = useApiClient();
  const id = useId();
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const cb = useRef(onSignedIn);
  cb.current = onSignedIn;
  const valid = isEmail(email.trim());

  useEffect(() => {
    if (state.kind !== 'sent') return;
    let done = false;
    const check = () => {
      if (done || document.visibilityState === 'hidden') return;
      signedIn(client)
        .then((yes) => {
          if (yes && !done) {
            done = true;
            cb.current?.();
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      done = true;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [state.kind, client]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setTouched(true);
    const to = email.trim();
    if (!isEmail(to)) return;
    setState({ kind: 'sending' });
    service
      .requestLink(to)
      .then(() => {
        onSent?.(to);
        setState({ kind: 'sent', email: to });
      })
      .catch((err: unknown) =>
        setState({
          kind: 'error',
          detail: err instanceof SignInError && err.message ? err.message : SIGN_IN.failed,
        }),
      );
  };

  if (state.kind === 'sent') {
    return (
      <div className="gp-signin" data-state="sent" role="status" data-signin="">
        <div className="gp-signin-sent">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2.5" />
            <path d="M3.5 6.5l8.5 6.5 8.5-6.5" />
          </svg>
          <h2>{SIGN_IN.sent}</h2>
        </div>
        <p className="gp-note-x">{SIGN_IN.sentHint(state.email)}</p>
        <div>
          <button
            type="button"
            className="gp-btn"
            data-variant="ghost"
            onClick={() => setState({ kind: 'idle' })}
          >
            {SIGN_IN.again}
          </button>
        </div>
      </div>
    );
  }

  const showInvalid = touched && !valid;
  return (
    <form className="gp-signin" onSubmit={submit} noValidate data-signin="">
      <h2>{SIGN_IN.title}</h2>
      <p className="gp-note-x">{hint}</p>
      <div className="gp-field">
        <label htmlFor={`${id}-email`}>{SIGN_IN.email}</label>
        <div className="gp-signin-row">
          <input
            id={`${id}-email`}
            className="gp-input"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoFocus={autoFocus}
            value={email}
            aria-invalid={showInvalid || undefined}
            aria-describedby={showInvalid || state.kind === 'error' ? `${id}-err` : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button
            type="submit"
            className="gp-btn"
            data-variant="primary"
            disabled={state.kind === 'sending'}
          >
            {state.kind === 'sending' ? SIGN_IN.sending : SIGN_IN.send}
          </button>
        </div>
      </div>
      {showInvalid || state.kind === 'error' ? (
        <p id={`${id}-err`} className="gp-alert-x" role="alert">
          {state.kind === 'error' ? state.detail : SIGN_IN.invalid}
        </p>
      ) : null}
    </form>
  );
}
