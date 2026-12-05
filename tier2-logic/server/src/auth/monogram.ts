/**
 * A tenant's monogram (rule 9: an IATA-style code in a neutral mark, never a logo or livery). The tenant record has no
 * IATA designator (its `ticker` is the listing symbol: AAL, UAL), so the monogram is:
 * - the slug, upper case, when it is already a 2–3 letter or digit code (`aa` → AA, `bp` → BP);
 * - else the name when it is one such code (`BP`);
 * - else the first letters of the name's words, up to three (`United Airlines` → UA);
 * - else the first two letters of the one word of the name (or of the slug).
 */
const CODE = /^[A-Za-z0-9]{2,3}$/;
const MAX = 3;
const SHORT = 2;

/** Letters and digits of `text` without accents, as words. */
const words = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== '');

export function tenantMonogram(tenant: { readonly slug: string; readonly name: string }): string {
  if (CODE.test(tenant.slug)) return tenant.slug.toUpperCase();
  const name = words(tenant.name);
  if (name.length === 1 && CODE.test(name[0]!)) return name[0]!.toUpperCase();
  if (name.length >= 2) return name.slice(0, MAX).map((w) => w[0]!).join('').toUpperCase();
  const one = name[0] ?? words(tenant.slug).join('');
  return (one === '' ? 'T' : one.slice(0, SHORT)).toUpperCase();
}
