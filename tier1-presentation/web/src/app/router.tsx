import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Link,
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { ScenarioId, TenantSlug, type ApiClient, type MeResponse } from '@glidepath/api-contract';
import { Tooltip } from '@glidepath/ui/overlays/drawer';
import { DataProvider, createDataClient, createServerState, type ServerState } from '../data';
import { GlobalOverlays, overlayController } from '../global/overlays';
import { GlobalLayout } from '../global/shell';
import { createSignInService, isSignedOut, type SignInService } from '../onboarding/auth';
import { isTenantBrewing, openingScenario } from '../onboarding/resolve';
import { pendingInviteToken } from '../onboarding/storage';
import { hasPendingDraft } from '../onboarding/store';
import { BrewingWatch } from '../onboarding/watch';
import { createSessionClient, type SessionClient } from '../session';
import { MODULE_IDS, isModuleId, loadModule, type ModuleId } from './modules';
import { parseViewSearch } from './search';
import { viewStore } from './view-store';

/**
 * Routes (07 §1, IA §1): `/:tenant/:scenario/:module` with `?lever ?group ?key ?node`.
 * Tenant, scenario and module live only in the URL, so a link is a shareable view.
 */

/** The screens outside a tenant (ONB-05/06/07), each its own chunk like the modules. */
const LazyLanding = lazy(() => import('../landing'));
const LazyWizard = lazy(() => import('../onboarding/Wizard'));
const LazyBrewing = lazy(() => import('../onboarding/Brewing'));
const LazyInvite = lazy(() => import('../onboarding/Invite'));

const lazyModules = Object.fromEntries(
  MODULE_IDS.map((id) => [id, lazy(() => loadModule(id))]),
) as Record<ModuleId, ReturnType<typeof lazy>>;

/**
 * What the screens talk to: the REST client and server-state cache (WEB-02) and the factory of
 * the one WS session per tenant (WEB-03). Tests pass doubles; the app uses the defaults.
 */
export interface AppServices {
  client: ApiClient;
  serverState: ServerState;
  createSession(tenant: string, scenario: string): SessionClient;
  /** Sign-in by e-mail link (not in the contract yet; see onboarding/auth.ts). Default: same-origin fetch. */
  signIn?: SignInService;
  /** UI timings of the onboarding screens (tests shorten them); defaults are the screens' own. */
  timing?: { brewPollMs?: number; detectDelayMs?: number };
}

export const defaultAppServices = (): AppServices => ({
  client: createDataClient(),
  serverState: createServerState(),
  createSession: (tenant, scenario) => createSessionClient({ tenant, scenario }),
  signIn: createSignInService(),
});

const fallbackSignIn = createSignInService();
const signInOf = (services: AppServices): SignInService => services.signIn ?? fallbackSignIn;

interface RouterContext {
  services: AppServices;
}

/**
 * The screen's one session client: created for the tenant (on the URL's scenario at that time),
 * closed on unmount or a tenant change. Scenario switches go through `open` (GlobalLayout).
 */
function useTenantSession(
  create: AppServices['createSession'],
  tenant: string,
  scenario: string,
): SessionClient | null {
  const [state, setState] = useState<{ tenant: string; session: SessionClient } | null>(null);
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;
  useEffect(() => {
    const session = create(tenant, scenarioRef.current);
    setState({ tenant, session });
    return () => session.close();
  }, [create, tenant]);
  return state?.tenant === tenant ? state.session : null;
}

function Root() {
  const { services } = rootRoute.useRouteContext();
  return (
    <DataProvider client={services.client} serverState={services.serverState}>
      <Outlet />
      {/* The one shared tooltip (charts and `data-tip` elements drive it; modules never mount it). */}
      <Tooltip />
    </DataProvider>
  );
}

function ModuleScreen() {
  const { services } = rootRoute.useRouteContext();
  const { tenant, scenario, module } = moduleRoute.useParams();
  const search = moduleRoute.useSearch();
  const { lever, group, key, node } = search;
  useEffect(() => {
    viewStore.getState().syncSelection({ lever, group, key, node });
  }, [lever, group, key, node]);
  const session = useTenantSession(services.createSession, tenant, scenario);
  const Screen = lazyModules[module];
  const loading = <div className="gp-module-loading" aria-busy="true" />;
  // ONB-07: a tenant that is still brewing (or failed) shows its brewing screen instead.
  const watch = <BrewingWatch tenant={tenant} />;
  if (!session)
    return (
      <>
        {watch}
        {loading}
      </>
    );
  const tenantSlug = TenantSlug.parse(tenant);
  const scenarioId = ScenarioId.parse(scenario);
  return (
    <>
      {watch}
      <GlobalLayout
        tenant={tenantSlug}
        scenarioId={scenarioId}
        module={module}
        session={session}
        onTrace={overlayController.openTrace}
      >
        <Suspense fallback={loading}>
          <Screen />
        </Suspense>
        {/* ⌘K palette, edit popover and trace drawer: inside the layout for its providers. */}
        <GlobalOverlays tenant={tenantSlug} scenarioId={scenarioId} />
      </GlobalLayout>
    </>
  );
}

const publicLoading = <div className="gp-module-loading" aria-busy="true" />;

function WelcomeScreen() {
  const { services } = rootRoute.useRouteContext();
  return (
    <Suspense fallback={publicLoading}>
      <LazyLanding signIn={signInOf(services)} />
    </Suspense>
  );
}

function StartScreen() {
  const { services } = rootRoute.useRouteContext();
  return (
    <Suspense fallback={publicLoading}>
      <LazyWizard signIn={signInOf(services)} detectDelayMs={services.timing?.detectDelayMs} />
    </Suspense>
  );
}

function BrewingScreen() {
  const { services } = rootRoute.useRouteContext();
  const { tenant } = brewingRoute.useParams();
  return (
    <Suspense fallback={publicLoading}>
      <LazyBrewing key={tenant} tenant={tenant} pollMs={services.timing?.brewPollMs} />
    </Suspense>
  );
}

function InviteScreen() {
  const { services } = rootRoute.useRouteContext();
  const { token } = inviteRoute.useSearch();
  return (
    <Suspense fallback={publicLoading}>
      <LazyInvite token={token} signIn={signInOf(services)} />
    </Suspense>
  );
}

function NotFound() {
  return <p role="alert">Page not found.</p>;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Root,
  notFoundComponent: NotFound,
  validateSearch: parseViewSearch,
});

/**
 * `/` has no tenant in the URL (WEB-12): tier 2 names the viewer's tenants (`/api/me`, first membership) and the
 * tenant's default scenario (`defaultScenarioId`, else the first listed that is not archived), and `/` redirects to
 * its Cockpit. With no tenant or scenario, or when tier 2 cannot be reached, it says so.
 */
type HomeState = 'no-tenant' | 'no-scenario' | 'unreachable';

const HOME_TEXT: Record<HomeState, string> = {
  'no-tenant': 'No company is set up on your account yet.',
  'no-scenario': 'This airline has no scenario yet.',
  unreachable: 'Glidepath cannot reach its server. Reload to try again.',
};

function Home() {
  const state = indexRoute.useLoaderData();
  return (
    <>
      <p role="alert" className="gp-home-note">
        {HOME_TEXT[state]}
      </p>
      {/* ONB-05: a signed-in viewer with no tenant is offered the setup wizard. */}
      {state === 'no-tenant' ? (
        <p className="gp-home-cta">
          <Link to="/start" className="gp-home-start" data-home-start="">
            Set up a company
          </Link>
        </p>
      ) : null}
    </>
  );
}

/** A sign-in link lands on `/`: resume the invite or the wizard draft that was waiting for it. */
function resumeTarget() {
  const token = pendingInviteToken();
  if (token) return redirect({ to: '/invite', search: { token }, replace: true });
  if (hasPendingDraft()) return redirect({ to: '/start', replace: true });
  return null;
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  loader: async ({ context }): Promise<HomeState> => {
    const { client } = context.services;
    let me: MeResponse;
    try {
      me = await client.me();
    } catch (e) {
      // ONB-05: signed out, `/` is the landing (or the invite / draft a sign-in link resumes).
      if (isSignedOut(e)) throw resumeTarget() ?? redirect({ to: '/welcome', replace: true });
      return 'unreachable';
    }
    const resume = resumeTarget();
    if (resume) throw resume;
    if (me.memberships.length === 0) return 'no-tenant';
    // The first tenant that opens; a brewing one is skipped (ONB-07) and shown only when none opens.
    let brewing: string | null = null;
    let target: { tenant: string; scenario: string } | HomeState | null = null;
    for (const { tenantSlug: tenant } of me.memberships) {
      try {
        const scenario = await openingScenario(client, tenant);
        target = scenario ? { tenant, scenario } : 'no-scenario';
      } catch (e) {
        if (isTenantBrewing(e)) {
          brewing ??= tenant;
          continue;
        }
        target = 'unreachable';
      }
      break;
    }
    if (target === null && brewing !== null)
      throw redirect({ to: '/$tenant/brewing', params: { tenant: brewing }, replace: true });
    target ??= 'unreachable';
    if (typeof target === 'string') return target;
    throw redirect({
      to: '/$tenant/$scenario/$module',
      params: { ...target, module: 'cockpit' },
      replace: true,
    });
  },
  component: Home,
});

const scenarioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '$tenant/$scenario',
});

const scenarioIndexRoute = createRoute({
  getParentRoute: () => scenarioRoute,
  path: '/',
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/$tenant/$scenario/$module',
      params: { ...params, module: 'cockpit' },
      search,
      replace: true,
    });
  },
});

const moduleRoute = createRoute({
  getParentRoute: () => scenarioRoute,
  path: '$module',
  params: {
    parse: ({ module }) => {
      if (!isModuleId(module)) throw notFound();
      return { module };
    },
    stringify: ({ module }) => ({ module }),
  },
  component: ModuleScreen,
});

/** ONB-05: the public landing. */
const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'welcome',
  component: WelcomeScreen,
});

/** ONB-06: the setup wizard (signed out until Create). */
const startRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'start',
  component: StartScreen,
});

/** The invite mail's link: `/invite?token=…` (its own search: the root keeps only the view params). */
const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'invite',
  validateSearch: (search: Record<string, unknown>): { token?: string } => {
    const token = search['token'];
    return typeof token === 'string' && token !== '' ? { token } : {};
  },
  component: InviteScreen,
});

/** ONB-07: a tenant whose model data is being brewed. A static segment, so it outranks `$tenant/$scenario`. */
const brewingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '$tenant/brewing',
  component: BrewingScreen,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  welcomeRoute,
  startRoute,
  inviteRoute,
  brewingRoute,
  scenarioRoute.addChildren([scenarioIndexRoute, moduleRoute]),
]);

export function createAppRouter(
  history?: RouterHistory,
  services: AppServices = defaultAppServices(),
) {
  return createRouter({
    routeTree,
    history,
    context: { services },
    // Only lever, group, key and node survive in the URL; anything else is dropped.
    search: { strict: true },
    defaultPreload: 'intent',
    scrollRestoration: true,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
