import { z } from 'zod';
import { Timestamp } from './ids';

/**
 * NXT-05: passwordless self-registration and the platform administrators' people list.
 *
 * Sign-in needs no password (a Cloudflare Access one-time PIN, or an e-mail link). A user whose name is still their
 * address is not registered: `GET /api/me` says `registered: false` and the SPA asks for a name before anything else.
 *
 * - `PUT /api/me/profile`  `ProfileRequest` → `MeResponse` (the first call registers the user; later ones rename)
 * - `GET /api/admin/users`                  → `AdminUsersResponse` (PLATFORM_ADMIN_EMAILS only, else 403)
 */

/** Longest name a user may give. The SQL backstop (manual migration 0011 `register_user`) says the same. */
export const PROFILE_NAME_MAX = 120;

/** A person's name: one line, trimmed, 1–120 characters. */
export const ProfileName = z
  .string()
  .trim()
  .min(1, 'Type your name')
  .max(PROFILE_NAME_MAX, `At most ${PROFILE_NAME_MAX} characters`)
  .regex(/^[^\r\n]*$/, 'One line only');
export type ProfileName = z.infer<typeof ProfileName>;

/** Body of `PUT /api/me/profile`. */
export const ProfileRequest = z.object({ name: ProfileName });
export type ProfileRequest = z.infer<typeof ProfileRequest>;

/** One person of the platform, as the administrators see them. */
export const AdminUser = z.object({
  email: z.string(),
  name: z.string(),
  /** Gave a name (registered); also true for people an owner or a seed created with a name. */
  registered: z.boolean(),
  /** When they registered on the register page; null before, or when created with a name. */
  registeredAt: Timestamp.nullable(),
  /** Last sign-in or visit (updated at most every 15 minutes); null: never seen since NXT-05. */
  lastSeenAt: Timestamp.nullable(),
  /** When the account was created; null for accounts that predate NXT-05. */
  createdAt: Timestamp.nullable(),
  /** The number of companies (tenants) they are a member of. */
  companies: z.number().int().nonnegative(),
});
export type AdminUser = z.infer<typeof AdminUser>;

/** Every person, most recently seen first. */
export const AdminUsersResponse = z.object({ users: z.array(AdminUser) });
export type AdminUsersResponse = z.infer<typeof AdminUsersResponse>;
