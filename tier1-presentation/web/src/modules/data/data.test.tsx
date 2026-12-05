// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ScenarioId,
  TenantSlug,
  apiRoutes,
  type InviteRequest,
  type MembershipRole,
  type TenantBundleImportRequest,
  type TenantBundleImportResult,
} from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  onboardingRouteFixtures,
  presetSnapshot,
  specFixtures,
  tenancyRouteFixtures,
} from '@glidepath/api-contract/testing';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import Data from './index';

/**
 * TEN-05: the Data module (identity, isolation, team, export, import) with msw answering as tier 2. Wire bodies are
 * the contract's tenancy and onboarding fixtures; every expected string is read from them, not typed in.
 */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const PRESET_C = ScenarioId.parse(presetSnapshot('C').scenarioId);
const BUNDLE = tenancyRouteFixtures.tenantBundleExport.response;
const DRY = tenancyRouteFixtures.tenantBundleImport.response as TenantBundleImportResult;
const APPLIED: TenantBundleImportResult = { ...DRY, dryRun: false, changesetId: 'cs-imp-1' as never };
const INVITES = onboardingRouteFixtures.invitesList.response.invites;
const ROW = fx.tenants.response.tenants[0]!;
const FILENAME = `${tenant}-glidepath-bundle.json`;

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const problem = (status: number, title: string, detail: string) =>
  HttpResponse.json(
    { type: 'about:blank', title, status, detail },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

interface ServeOpts {
  role?: MembershipRole;
  /** Refuse the dry run (and any import) with this problem. */
  refuse?: { status: number; detail: string };
  /** Refuse the export. */
  refuseExport?: { status: number; detail: string };
}
interface Served {
  imports: TenantBundleImportRequest[];
  invitePosts: InviteRequest[];
  exports: number;
  scenarioGets: number;
}

function serve(opts: ServeOpts = {}): Served {
  const served: Served = { imports: [], invitePosts: [], exports: 0, scenarioGets: 0 };
  let invites = [...INVITES];
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({
        tenants: [
          {
            ...ROW,
            slug: tenant,
            role: opts.role ?? 'owner',
            lifecycle: 'ready',
            clientType: 'airline',
            industry: 'Passenger airline',
          },
        ],
      }),
    ),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(specFixtures.members)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => {
      served.scenarioGets += 1;
      return HttpResponse.json({ scenarios: specFixtures.scenarios.scenarios });
    }),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), version: 0, inputs: [], overrides: [] }),
    ),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) =>
      HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) }),
    ),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null }),
    ),
    http.get(`${BASE}${apiRoutes.invitesList.path}`, () => HttpResponse.json({ invites })),
    http.post(`${BASE}${apiRoutes.invitesCreate.path}`, async ({ request }) => {
      const body = (await request.json()) as InviteRequest;
      served.invitePosts.push(body);
      const added = body.emails.map((email, n) => ({
        ...INVITES[0]!,
        id: `inv-new-${n}`,
        email,
        role: body.role ?? 'editor',
        state: 'pending' as const,
        acceptedAt: null,
      }));
      invites = [...invites, ...added] as typeof invites;
      return HttpResponse.json({ invites: added }, { status: 201 });
    }),
    http.get(`${BASE}${apiRoutes.tenantBundleExport.path}`, () => {
      served.exports += 1;
      if (opts.refuseExport) return problem(opts.refuseExport.status, 'Refused', opts.refuseExport.detail);
      return HttpResponse.json(BUNDLE);
    }),
    http.post(`${BASE}${apiRoutes.tenantBundleImport.path}`, async ({ request }) => {
      const body = (await request.json()) as TenantBundleImportRequest;
      served.imports.push(body);
      if (opts.refuse) return problem(opts.refuse.status, 'Refused', opts.refuse.detail);
      return HttpResponse.json(body.dryRun ? DRY : APPLIED);
    }),
  );
  return served;
}

async function mount(opts: ServeOpts = {}) {
  const served = serve(opts);
  const mock = createMockSession({ views: [] });
  const frames: (() => void)[] = [];
  const session = createSessionClient({
    tenant,
    scenario: PRESET_C,
    origin: 'ws://localhost:8080',
    connect: mock.connect,
    requestFrame: (cb) => void frames.push(cb),
    random: () => 0,
  });
  function Screen() {
    return (
      <GlobalLayout tenant={tenant} scenarioId={PRESET_C} module="data" session={session} glass={{ frameSampling: false }}>
        <Data />
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({ getParentRoute: () => rootRoute, path: '$tenant/$scenario/$module', component: Screen });
  const router = createRouter({
    routeTree: rootRoute.addChildren([moduleRoute]),
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/data`] }),
  });
  render(
    <DataProvider client={createDataClient({ baseUrl: BASE })} serverState={createServerState()}>
      <RouterProvider router={router as never} />
    </DataProvider>,
  );
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
      await mock.flush();
    });
    act(() => {
      for (const cb of frames.splice(0)) cb();
    });
  };
  const until = async (check: () => void, ms = 3000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      await settle();
      try {
        check();
        return;
      } catch (e) {
        if (Date.now() > deadline) throw e;
      }
    }
  };
  const main = () => screen.getByRole('main', { name: 'Tenant data' });
  return { served, settle, until, main };
}

type Mounted = Awaited<ReturnType<typeof mount>>;
/** Identity and the invites are in. */
const ready = (t: Mounted) =>
  t.until(() => {
    expect(within(t.main()).getByTestId('invites')).toBeTruthy();
    expect(t.main().querySelector('[data-fact="name"]')!.textContent).toBe(ROW.name);
  });

const bundleFile = (text: string = JSON.stringify(BUNDLE), name = 'picked.json') =>
  new File([text], name, { type: 'application/json' });
const pickFile = (t: Mounted, file: File) =>
  fireEvent.change(within(t.main()).getByLabelText('Bundle file'), { target: { files: [file] } });

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsText(blob);
  });
}

const rule = (r: axe.AxeResults) =>
  r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
const axeRules = { 'color-contrast': { enabled: false } }; // jsdom has no layout or computed colours

describe('TEN-05: identity, isolation, team', () => {
  it('shows the tenant as tier 2 describes it, the isolation lines and the invites', async () => {
    const t = await mount();
    await ready(t);
    const main = t.main();
    const fact = (id: string) => main.querySelector(`[data-fact="${id}"]`)!.textContent;
    expect(fact('name')).toBe(ROW.name);
    expect(fact('client')).toBe('Airline');
    expect(fact('industry')).toBe('Passenger airline');
    expect(fact('lifecycle')).toBe('Ready');
    expect(fact('model')).toBe(specFixtures.bundle.modelVersion.semver);
    expect(within(main).getByTestId('monogram').textContent).toBe(tenant.toUpperCase());
    expect(within(main).getByText('Data is row-level isolated per tenant.')).toBeTruthy();
    expect(within(main).getByText('Exports hold no user data.')).toBeTruthy();
    const list = within(main).getByTestId('invites');
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(INVITES.length);
    for (const [i, invite] of INVITES.entries()) {
      expect(rows[i]!.textContent).toContain(invite.email);
      expect(rows[i]!.getAttribute('data-state')).toBe(invite.state);
    }
    expect(within(rows[0]!).getByText('Pending')).toBeTruthy();
    expect(within(rows[1]!).getByText('Accepted')).toBeTruthy();
  });

  it('an owner adds invites: chips and a role go to the invites route and the list reloads', async () => {
    const t = await mount();
    await ready(t);
    const add = within(t.main()).getByTestId('add-invites');
    const send = within(add).getByRole('button', { name: 'Send invites' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const field = within(add).getByLabelText('Invite by e-mail');
    fireEvent.change(field, { target: { value: 'new.one@example.com, new.two@example.com ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(add).getByLabelText('Role'), { target: { value: 'viewer' } });
    await t.until(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    await t.until(() => expect(t.served.invitePosts).toHaveLength(1));
    expect(t.served.invitePosts[0]).toEqual({
      emails: ['new.one@example.com', 'new.two@example.com'],
      role: 'viewer',
    });
    await t.until(() => {
      const rows = within(within(t.main()).getByTestId('invites')).getAllByRole('listitem');
      expect(rows).toHaveLength(INVITES.length + 2);
      expect(rows.at(-1)!.textContent).toContain('new.two@example.com');
    });
  });
});

describe('TEN-05: export', () => {
  it('downloads the bundle tier 2 serves as <slug>-glidepath-bundle.json', async () => {
    const created: Blob[] = [];
    URL.createObjectURL = (b: Blob | MediaSource) => {
      created.push(b as Blob);
      return 'blob:bundle';
    };
    URL.revokeObjectURL = () => undefined;
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    const t = await mount();
    await ready(t);
    expect(within(t.main()).getByTestId('export-filename').textContent).toBe(FILENAME);
    fireEvent.click(within(t.main()).getByRole('button', { name: 'Export bundle' }));
    await t.until(() => expect(downloads).toEqual([FILENAME]));
    expect(t.served.exports).toBe(1);
    expect(created).toHaveLength(1);
    expect(created[0]!.type).toBe('application/json');
    const saved = JSON.parse(await readBlob(created[0]!)) as typeof BUNDLE;
    expect(saved.format).toBe(BUNDLE.format);
    expect(saved.digest).toBe(BUNDLE.digest);
    expect(saved.tenant.slug).toBe(BUNDLE.tenant.slug);
    expect(saved.scenarios).toHaveLength(BUNDLE.scenarios.length);
  });

  it('an export refusal shows tier 2’s problem text and downloads nothing', async () => {
    URL.createObjectURL = () => 'blob:never';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const t = await mount({ refuseExport: { status: 403, detail: 'Only an owner can export this tenant.' } });
    await ready(t);
    fireEvent.click(within(t.main()).getByRole('button', { name: 'Export bundle' }));
    await t.until(() =>
      expect(within(t.main()).getByRole('alert').textContent).toBe('Only an owner can export this tenant.'),
    );
    expect(click).not.toHaveBeenCalled();
  });
});

describe('TEN-05: import', () => {
  it('picks a file, dry-runs it, shows counts and warnings, and Confirm applies it and refreshes the scenarios', async () => {
    const t = await mount();
    await ready(t);
    pickFile(t, bundleFile());
    const table = await waitFor(() => within(t.main()).getByRole('table', { name: 'Rows by kind' }));
    expect(within(t.main()).getByTestId('bundle-file-name').textContent).toBe('picked.json');

    // one row per kind; the three counts of each are tier 2's
    const cell = (kind: string, col: string) =>
      table.querySelector(`tr[data-kind="${kind}"] td[data-col="${col}"]`)!.textContent;
    for (const kind of Object.keys(DRY.added) as (keyof typeof DRY.added)[]) {
      expect(cell(kind, 'added')).toBe(String(DRY.added[kind]));
      expect(cell(kind, 'updated')).toBe(String(DRY.updated[kind]));
      expect(cell(kind, 'unchanged')).toBe(String(DRY.unchanged[kind]));
    }
    const warnings = within(t.main()).getByRole('list', { name: 'Warnings' });
    expect(within(warnings).getAllByRole('listitem').map((li) => li.textContent)).toEqual(DRY.warnings);

    // only the dry run has gone out
    expect(t.served.imports).toHaveLength(1);
    expect(t.served.imports[0]!.dryRun).toBe(true);
    expect(t.served.imports[0]!.bundle.digest).toBe(BUNDLE.digest);
    const before = t.served.scenarioGets;

    fireEvent.click(within(t.main()).getByRole('button', { name: 'Confirm import' }));
    await t.until(() => expect(within(t.main()).getByText('Result')).toBeTruthy());
    expect(t.served.imports).toHaveLength(2);
    const real = t.served.imports[1]!;
    expect(real.dryRun).toBeUndefined();
    expect(real.bundle.digest).toBe(BUNDLE.digest);
    expect(typeof real.clientRequestId).toBe('string');
    expect(within(t.main()).getByText('Imported')).toBeTruthy();
    expect(within(t.main()).queryByRole('button', { name: 'Confirm import' })).toBeNull();
    await t.until(() => expect(t.served.scenarioGets).toBeGreaterThan(before));
  });

  it('Cancel drops the dry run without importing', async () => {
    const t = await mount();
    await ready(t);
    pickFile(t, bundleFile());
    await waitFor(() => within(t.main()).getByRole('table', { name: 'Rows by kind' }));
    fireEvent.click(within(t.main()).getByRole('button', { name: 'Cancel' }));
    expect(within(t.main()).queryByRole('table', { name: 'Rows by kind' })).toBeNull();
    expect(t.served.imports).toHaveLength(1);
  });

  it.each([
    [413, 'The bundle is larger than the import limit.'],
    [422, 'The bundle digest does not match its content.'],
    [403, 'Only an owner can import into this tenant.'],
  ] as const)('a %i refusal shows tier 2’s problem text', async (status, detail) => {
    const t = await mount({ refuse: { status, detail } });
    await ready(t);
    pickFile(t, bundleFile());
    await t.until(() => expect(within(t.main()).getByRole('alert').textContent).toBe(detail));
    expect(within(t.main()).queryByRole('button', { name: 'Confirm import' })).toBeNull();
    expect(within(t.main()).queryByRole('table', { name: 'Rows by kind' })).toBeNull();
  });

  it('a file that is not a bundle is turned away here, nothing is sent', async () => {
    const t = await mount();
    await ready(t);
    pickFile(t, bundleFile('not json at all', 'notes.json'));
    await t.until(() =>
      expect(within(t.main()).getByRole('alert').textContent).toBe('This file is not a Glidepath bundle.'),
    );
    cleanup();
    const u = await mount();
    await ready(u);
    pickFile(u, bundleFile(JSON.stringify({ format: 'something else' }), 'other.json'));
    await u.until(() =>
      expect(within(u.main()).getByRole('alert').textContent).toBe('This file is not a Glidepath bundle.'),
    );
    expect(t.served.imports).toHaveLength(0);
    expect(u.served.imports).toHaveLength(0);
  });
});

describe('TEN-05: other roles', () => {
  it.each(['editor', 'viewer', 'advisor'] as const)('%s reads the panels and has no export, import or invite form', async (role) => {
    const t = await mount({ role });
    await t.until(() => {
      expect(within(t.main()).getByTestId('invites')).toBeTruthy();
      expect(within(t.main()).getByText('Only an owner can export or import a bundle.')).toBeTruthy();
    });
    const main = t.main();
    expect(main.querySelector('[data-fact="name"]')!.textContent).toBe(ROW.name);
    expect(within(main).queryByRole('button', { name: 'Export bundle' })).toBeNull();
    expect(within(main).queryByLabelText('Bundle file')).toBeNull();
    expect(within(main).queryByTestId('add-invites')).toBeNull();
    expect(within(main).queryByRole('button', { name: 'Send invites' })).toBeNull();
    expect(t.served.imports).toHaveLength(0);
    expect(t.served.exports).toBe(0);
  });
});

describe('G12: accessibility', () => {
  it('has no serious or critical axe violations (owner with a dry run, and a viewer)', async () => {
    const t = await mount();
    await ready(t);
    expect(rule(await axe.run(t.main(), { rules: axeRules }))).toEqual([]);
    pickFile(t, bundleFile());
    await waitFor(() => within(t.main()).getByRole('table', { name: 'Rows by kind' }));
    expect(rule(await axe.run(t.main(), { rules: axeRules }))).toEqual([]);
    cleanup();
    const v = await mount({ role: 'viewer' });
    await v.until(() => expect(within(v.main()).getByText('Only an owner can export or import a bundle.')).toBeTruthy());
    expect(rule(await axe.run(v.main(), { rules: axeRules }))).toEqual([]);
  }, 20_000);
});
