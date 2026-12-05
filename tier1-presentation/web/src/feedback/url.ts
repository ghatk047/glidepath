/**
 * The Feedback link (NXT-05): tier 2 names the form (`GET /api/me` `feedbackUrl`) and, optionally, what its `tenant`
 * field says per tenant (`feedbackTenantLabels`: by slug, `*` any other tenant, `-` no tenant). This only puts the
 * viewer's own values into the link as query parameters (`name`, `email`, `tenant`, `page`), so the form opens
 * prefilled with no sign-in of its own. Presentation only: no rule of the product is decided here.
 */

/** Query parameter names the form's hidden fields read. */
export const FEEDBACK_PARAMS = { name: 'name', email: 'email', tenant: 'tenant', page: 'page' } as const;

/** Label keys of `feedbackTenantLabels` for any other tenant and for no tenant. */
export const OTHER_TENANT = '*';
export const NO_TENANT = '-';

/** The tenant the viewer is in: its slug and name; null outside any tenant (landing, register, admin). */
export interface FeedbackTenant {
  slug: string;
  name?: string | undefined;
}

/** What the form's `tenant` field says: the label for the slug, else for `*` / `-`, else the tenant's name (or empty). */
export function feedbackTenantValue(
  tenant: FeedbackTenant | null,
  labels: Readonly<Record<string, string>> | undefined,
): string {
  if (tenant === null) return labels?.[NO_TENANT] ?? '';
  return labels?.[tenant.slug] ?? labels?.[OTHER_TENANT] ?? tenant.name ?? tenant.slug;
}

/** The `GET /api/me` fields the link uses. */
export interface FeedbackViewer {
  user: { name: string; email: string };
  feedbackUrl?: string | undefined;
  feedbackTenantLabels?: Readonly<Record<string, string>> | undefined;
}

/** The form's link for this viewer, tenant and page; null when no form is set up (no Feedback button). */
export function feedbackHref(
  me: FeedbackViewer | undefined,
  tenant: FeedbackTenant | null,
  page: string,
): string | null {
  if (!me?.feedbackUrl) return null;
  let url: URL;
  try {
    url = new URL(me.feedbackUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.searchParams.set(FEEDBACK_PARAMS.name, me.user.name);
  url.searchParams.set(FEEDBACK_PARAMS.email, me.user.email);
  url.searchParams.set(FEEDBACK_PARAMS.tenant, feedbackTenantValue(tenant, me.feedbackTenantLabels));
  url.searchParams.set(FEEDBACK_PARAMS.page, page);
  // Spaces as %20, not `+`: the form matches `tenant` against its dropdown options exactly.
  url.search = url.searchParams.toString().replace(/\+/g, '%20');
  return url.toString();
}
