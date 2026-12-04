import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { ApiError } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { dataKeys, useApiClient, useServerState } from '../data';
import { isSignedOut, signedIn, type SignInService } from './auth';
import { INVITE } from './copy';
import { PublicFrame } from './Frame';
import { notReady, openingScenario } from './resolve';
import { SignIn } from './SignIn';
import { dropInviteToken, holdInviteToken } from './storage';

export interface InviteProps {
  token: string | undefined;
  signIn: SignInService;
}

type State =
  | { kind: 'working' }
  | { kind: 'sign-in' }
  | { kind: 'joined'; name: string }
  | { kind: 'error'; detail: string };

/**
 * `/invite?token=…` (the link in the invite mail): accepts the invite with `POST /api/invites/accept`
 * and opens the tenant, or its brewing screen while it is still being set up. Signed out, it asks for
 * a sign-in first and keeps the token for the tab the sign-in link opens. Refusals (403 another
 * address, 404 unknown, 409 used, 410 expired) get one friendly line each.
 */
export default function Invite({ token, signIn }: InviteProps) {
  const client = useApiClient();
  const serverState = useServerState();
  const navigate = useNavigate();
  const [state, setState] = useState<State>(
    token ? { kind: 'working' } : { kind: 'error', detail: INVITE.missing },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void (async () => {
      try {
        if (!(await signedIn(client))) {
          if (live) setState({ kind: 'sign-in' });
          return;
        }
        const result = await client.inviteAccept({ body: { token } });
        dropInviteToken();
        if (!live) return;
        setState({ kind: 'joined', name: result.membership.tenantName });
        await Promise.all([
          serverState.invalidate(dataKeys.tenants()),
          serverState.invalidate(dataKeys.me()),
        ]).catch(() => undefined);
        const slug = result.membership.tenantSlug;
        const row = (await client.tenants()).tenants.find((t) => t.slug === slug);
        if (notReady(row)) {
          await navigate({ to: '/$tenant/brewing', params: { tenant: slug }, replace: true });
          return;
        }
        const scenario = await openingScenario(client, slug);
        if (scenario)
          await navigate({
            to: '/$tenant/$scenario/$module',
            params: { tenant: slug, scenario, module: 'cockpit' },
            replace: true,
          });
        else await navigate({ to: '/', replace: true });
      } catch (e) {
        if (!live) return;
        if (isSignedOut(e)) return setState({ kind: 'sign-in' });
        dropInviteToken();
        if (e instanceof ApiError && INVITE.errors[e.status]) {
          return setState({ kind: 'error', detail: INVITE.errors[e.status]! });
        }
        setState({
          kind: 'error',
          detail: e instanceof ApiError ? e.problem.detail : INVITE.generic,
        });
      }
    })();
    return () => {
      live = false;
    };
  }, [token, client, serverState, navigate, attempt]);

  return (
    <PublicFrame label={INVITE.label} className="gp-inv">
      <GlassPanel
        level={2}
        as="section"
        className="gp-inv-card"
        aria-busy={state.kind === 'working' || undefined}
        data-invite={state.kind}
      >
        {state.kind === 'working' ? <h1>{INVITE.title}</h1> : null}
        {state.kind === 'joined' ? (
          <>
            <h1>{INVITE.joined(state.name)}</h1>
            <p className="gp-note-x" role="status">
              {INVITE.opening}
            </p>
          </>
        ) : null}
        {state.kind === 'sign-in' && token ? (
          <SignIn
            service={signIn}
            hint={INVITE.signIn}
            autoFocus
            onSent={() => holdInviteToken(token, true)}
            onSignedIn={() => {
              setState({ kind: 'working' });
              setAttempt((n) => n + 1);
            }}
          />
        ) : null}
        {state.kind === 'error' ? (
          <>
            <p className="gp-alert-x" role="alert">
              {state.detail}
            </p>
            <Link to="/" className="gp-btn">
              {INVITE.home}
            </Link>
          </>
        ) : null}
      </GlassPanel>
    </PublicFrame>
  );
}
