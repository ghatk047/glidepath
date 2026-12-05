import { ApiError, type ApiClient, type FetchLike } from '@glidepath/api-contract';
import { withCsrfHeader } from '../data';

/**
 * Sign-in by e-mail link. `POST /api/auth/magic-link` is tier 2's (API-02) but not in
 * `@glidepath/api-contract` yet, so its two wire shapes are repeated here: body `{ email }`, answer
 * 202 `{ status: 'accepted' }` (the same for every address), or a problem (503 when mail is not set up).
 * The link lands on `/`, which resumes a pending draft or invite.
 */
export const MAGIC_LINK_PATH = '/api/auth/magic-link';

export interface SignInService {
  /** Ask tier 2 to e-mail a sign-in link. Rejects with the problem's one line. */
  requestLink(email: string): Promise<void>;
}

export class SignInError extends Error {
  override readonly name = 'SignInError';
}

export function createSignInService(baseUrl = '', fetchImpl?: FetchLike): SignInService {
  const browser: FetchLike = (url, init) =>
    globalThis.fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body as BodyInit | undefined,
    });
  const send = withCsrfHeader(fetchImpl ?? browser);
  return {
    async requestLink(email) {
      const res = await send(`${baseUrl}${MAGIC_LINK_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.status >= 200 && res.status < 300) return;
      let detail = '';
      try {
        const body = JSON.parse(await res.text()) as { detail?: unknown };
        if (typeof body.detail === 'string') detail = body.detail;
      } catch {
        // not problem JSON (a proxy page): the caller shows its own line
      }
      throw new SignInError(detail);
    },
  };
}

/** The viewer is signed out: tier 2 answered 401 to a call that needs a session. */
export const isSignedOut = (e: unknown): boolean => e instanceof ApiError && e.status === 401;

/** Whether the viewer is signed in, from `GET /api/me` (401 = no). Other failures reject. */
export async function signedIn(client: Pick<ApiClient, 'me'>): Promise<boolean> {
  try {
    await client.me();
    return true;
  } catch (e) {
    if (isSignedOut(e)) return false;
    throw e;
  }
}
