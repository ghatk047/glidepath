import { z } from 'zod';

/**
 * Sign-in by e-mail link (API-02, added to the contract for TEN-03's open sign-up).
 *
 * - `POST /api/auth/magic-link`   `MagicLinkRequest` → 202 `MagicLinkAccepted`, the same answer for every
 *   address (no account oracle); a problem (503) when mail is not set up.
 *
 * The link itself (`GET /api/auth/callback?token=…`) is a navigation from the mail client that answers with a 303
 * redirect, never JSON, so it is not a contract route. With `AUTH_OPEN_SIGNUP` on, a link for an address that has
 * no account yet creates the account when it is followed (never when it is requested).
 */

/** Body of `POST /api/auth/magic-link`. */
export const MagicLinkRequest = z.object({ email: z.string().trim().max(254).pipe(z.email()) });
export type MagicLinkRequest = z.infer<typeof MagicLinkRequest>;

/** 202 body of `POST /api/auth/magic-link`: the same for every address. */
export const MagicLinkAccepted = z.object({ status: z.literal('accepted') });
export type MagicLinkAccepted = z.infer<typeof MagicLinkAccepted>;
