/**
 * Tenant slugs for onboarding (ONB-03). create_tenant takes 2-32 of a-z, 0-9 and `-`, not starting or ending with `-`.
 * A derived slug is the company name lower-cased with every other run of characters turned into one `-`; the caller
 * tries `slugCandidates` in order until one is free.
 */

export const SLUG_MAX = 32;
/** What a name with no letters or digits becomes. */
export const FALLBACK_SLUG = 'tenant';
/** Numbered attempts before a random suffix is used. */
export const SLUG_NUMBERED_ATTEMPTS = 25;

export const isValidSlug = (s: string): boolean => /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/.test(s);

/** `Delta Air Lines, Inc.` becomes `delta-air-lines-inc`; accents are dropped, anything else becomes `-`. */
export function slugBase(companyName: string): string {
  const folded = companyName
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cut = folded.slice(0, SLUG_MAX).replace(/-+$/, '');
  return cut.length >= 2 ? cut : FALLBACK_SLUG;
}

/** `base`, `base-2`, `base-3`, ... each cut so the whole slug stays within the limit, then `random()` suffixes forever. */
export function* slugCandidates(base: string, random: () => string): Generator<string> {
  yield base;
  for (let n = 2; n <= SLUG_NUMBERED_ATTEMPTS; n++) yield withSuffix(base, String(n));
  for (;;) yield withSuffix(base, random());
}

function withSuffix(base: string, suffix: string): string {
  const room = SLUG_MAX - suffix.length - 1;
  return `${base.slice(0, room).replace(/-+$/, '')}-${suffix}`;
}
