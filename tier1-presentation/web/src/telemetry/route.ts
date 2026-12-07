import { TelemetryRoute, TelemetryTenant } from '@glidepath/api-contract';
import type { TrackedView } from './tracker';

/**
 * Which page a router match is, at the level of an app menu item, tab or screen: a module id for the in-company
 * screens, a screen name for the rest. Never a field, a lever, a scenario or a query. `null`: not tracked (the usage
 * page itself, a not-found screen, a route that only redirects).
 */
const SCREENS: Readonly<Record<string, string>> = {
  '/': 'landing',
  '/welcome': 'landing',
  '/register': 'register',
  // not `wizard`: that is a module id
  '/start': 'setup-wizard',
  '/invite': 'invite',
  '/admin/access': 'admin-access',
  '/$tenant': 'company-home',
  '/$tenant/brewing': 'brewing',
};

export interface MatchLike {
  readonly routeId: string;
  readonly params: unknown;
}

/** The tracked view of the leaf match of the router state, or null. */
export function viewOf(match: MatchLike | undefined): TrackedView | null {
  if (!match) return null;
  const params = (match.params ?? {}) as Record<string, unknown>;
  const slug = TelemetryTenant.safeParse(params['tenant']);
  const tenant = slug.success ? slug.data : null;
  const key = match.routeId === '/$tenant/$scenario/$module' ? params['module'] : SCREENS[match.routeId];
  const route = TelemetryRoute.safeParse(key);
  return route.success ? { route: route.data, tenant: match.routeId.startsWith('/$tenant') ? tenant : null } : null;
}
