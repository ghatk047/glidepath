/**
 * Which recorded draft GENERATE_FIXTURE=1 replays for an onboarding request: the fixture whose `match` list names the
 * company (by tenant name, then by slug), compared after `fixtureKey`. Exact keys only, never substrings, so
 * "United Healthcare" does not pick the United Airlines draft. No match: undefined (the caller falls back to the
 * fictional draft).
 */

/** Legal-form words dropped from the end of a company name before matching. */
const LEGAL_SUFFIXES = new Set(['plc', 'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'llc', 'group', 'holdings', 'holding', 'sa', 'ag', 'nv']);

/**
 * A company name or slug as a match key: lower case, accents and punctuation dropped (`B.P. p.l.c.` → `bp`), words
 * joined by one space, trailing legal-form words removed (`United Airlines Holdings, Inc.` → `united airlines`).
 */
export function fixtureKey(text: string): string {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.'’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '');
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1]!)) words.pop();
  return words.join(' ');
}

/** A recorded draft as far as selection reads it. */
export interface MatchableFixture {
  readonly match?: readonly string[] | undefined;
}

/**
 * The fixture for this tenant: a `match` key equal to the name's key, else to the slug's key (a derived slug's numeric
 * suffix dropped: `united-airlines-2` → `united airlines`); undefined when none.
 */
export function selectGenerateFixture<T extends MatchableFixture>(
  fixtures: readonly T[],
  tenant: { readonly name: string; readonly slug: string } | null | undefined,
): T | undefined {
  if (!tenant) return undefined;
  const keyed = fixtures.map((f) => ({ f, keys: new Set((f.match ?? []).map(fixtureKey).filter((k) => k !== '')) }));
  for (const wanted of [fixtureKey(tenant.name), fixtureKey(tenant.slug.replace(/-\d+$/, ''))]) {
    if (wanted === '') continue;
    const hit = keyed.find((k) => k.keys.has(wanted));
    if (hit) return hit.f;
  }
  return undefined;
}
