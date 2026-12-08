/**
 * TEN-05: companies nobody may delete. American Airlines is the seeded demo tenant and the template a new company copies
 * its settings from. The database refuses it too (`delete_tenant`, manual migration 0022).
 */
const PROTECTED_TENANTS: ReadonlySet<string> = new Set(['aa']);

export const isDeletable = (slug: string): boolean => !PROTECTED_TENANTS.has(slug.toLowerCase());
