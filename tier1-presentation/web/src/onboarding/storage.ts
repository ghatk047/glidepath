/**
 * Browser storage for the onboarding draft and a pending invite token. The draft lives in
 * `sessionStorage` (this tab). While a sign-in link is out, a copy also sits in `localStorage`, because
 * the link opens in a new tab and `/` must be able to resume there; it is removed on resume or create.
 * Every access is guarded: storage can be missing or throw (private windows, tests).
 */

export const DRAFT_KEY = 'glidepath.onboarding.draft';
export const RESUME_KEY = 'glidepath.onboarding.resume';
export const INVITE_KEY = 'glidepath.invite.pending';

type Area = 'session' | 'local';

const area = (which: Area): Storage | null => {
  try {
    const s = which === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    return s ?? null;
  } catch {
    return null;
  }
};

export function readItem(which: Area, key: string): string | null {
  try {
    return area(which)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeItem(which: Area, key: string, value: string): void {
  try {
    area(which)?.setItem(key, value);
  } catch {
    // full or blocked storage: the draft just does not survive a reload
  }
}

export function removeItem(which: Area, key: string): void {
  try {
    area(which)?.removeItem(key);
  } catch {
    // nothing to remove
  }
}

/** The invite token waiting for a sign-in (this tab first, then the tab the sign-in link left from). */
export function pendingInviteToken(): string | null {
  return readItem('session', INVITE_KEY) ?? readItem('local', INVITE_KEY);
}

export function holdInviteToken(token: string, acrossTabs: boolean): void {
  writeItem('session', INVITE_KEY, token);
  if (acrossTabs) writeItem('local', INVITE_KEY, token);
}

export function dropInviteToken(): void {
  removeItem('session', INVITE_KEY);
  removeItem('local', INVITE_KEY);
}
