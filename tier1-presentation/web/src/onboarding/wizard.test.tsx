// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLIENT_TYPES, apiRoutes, problemTypes, type OnboardingRequest } from '@glidepath/api-contract';
import { coreRouteFixtures, onboardingRouteFixtures as ofx } from '@glidepath/api-contract/testing';
import { createAppRouter } from '../app/router';
import { createDataClient, createServerState } from '../data';
import { DRAFT_KEY, RESUME_KEY } from './storage';

/**
 * ONB-05 landing and ONB-06 wizard, through the real router (`createAppRouter`) with msw answering
 * as tier 2 would (the contract's onboarding fixtures). Enter is the form's submit (implicit
 * submission is the browser's; jsdom does not perform it), so `submit` stands for pressing Enter.
 */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const here = dirname(fileURLToPath(import.meta.url));

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  sessionStorage.clear();
  localStorage.clear();
});
afterAll(() => server.close());

const problem = (status: number, detail: string, type = 'about:blank') =>
  HttpResponse.json(
    { type, title: 'Problem', status, detail },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const url = (path: string) => `${BASE}${path}`;

const signIn = { requestLink: vi.fn<(email: string) => Promise<void>>(async () => undefined) };

function mount(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), {
    client: createDataClient({ baseUrl: BASE }),
    serverState: createServerState(),
    createSession: () => {
      throw new Error('no tenant session in these tests');
    },
    signIn,
    timing: { detectDelayMs: 5, brewPollMs: 20 },
  });
  render(<RouterProvider router={router} />);
  return router;
}

const signedOut = () => http.get(url(apiRoutes.me.path), () => problem(401, 'Sign in first.'));
const signedInNoTenant = () => [
  http.get(url(apiRoutes.me.path), () => HttpResponse.json({ ...fx.me.response, memberships: [] })),
  http.get(url(apiRoutes.tenants.path), () => HttpResponse.json({ tenants: [] })),
];

async function axeSerious(node: Element) {
  const result = await axe.run(node, { rules: { 'color-contrast': { enabled: false } } });
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.help}`);
}

const AXE_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------------------------
// ONB-05 landing
// ---------------------------------------------------------------------------------------------

describe('ONB-05 landing (/ and /welcome)', () => {
  it(
    'signed out, / is the landing: hero, Start, Sign in, three feature tiles, the glass visual; axe clean',
    async () => {
      server.use(signedOut());
      const router = mount('/');
      expect(await screen.findByRole('heading', { level: 1, name: 'Glidepath' })).toBeTruthy();
      expect(router.state.location.pathname).toBe('/');
      expect(document.querySelector('[data-companies]')).toBeNull();
      // The signed-out landing offers sign-in only; creating a company comes after sign-in.
      expect(screen.queryByRole('link', { name: /create your own company/i })).toBeNull();
      expect(screen.getAllByRole('button', { name: 'Sign in with your email' }).length).toBeGreaterThan(0);
      expect(screen.getByRole('link', { name: 'Read the tutorial first' }).getAttribute('href')).toBe('/docs/glidepath-tutorial.pdf');
      const tiles = screen.getByRole('list', { name: 'Features' });
      expect(within(tiles).getAllByRole('article')).toHaveLength(3);
      expect(screen.getByRole('img', { name: /gliding down to its target/i })).toBeTruthy();
      expect(document.querySelectorAll('.gp-gv-lever').length).toBeGreaterThan(0);
      expect(await axeSerious(document.body)).toEqual([]);
    },
    AXE_TIMEOUT_MS,
  );

  it('Sign in sends a magic link and says to check the mail', async () => {
    server.use(signedOut());
    mount('/welcome');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Sign in with your email' }))[0]!);
    const field = await screen.findByLabelText('Work e-mail');
    fireEvent.change(field, { target: { value: 'not-an-address' } });
    fireEvent.submit(field.closest('form')!);
    expect(screen.getByRole('alert').textContent).toMatch(/valid e-mail/);
    expect(signIn.requestLink).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'me@example.com' } });
    fireEvent.submit(field.closest('form')!);
    expect(await screen.findByText('Check your mail')).toBeTruthy();
    expect(signIn.requestLink).toHaveBeenCalledWith('me@example.com');
  });

  it('/welcome is the same landing', async () => {
    server.use(signedOut());
    const router = mount('/welcome');
    expect(await screen.findByRole('heading', { level: 1, name: 'Glidepath' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/welcome');
  });

  it('a signed-in viewer with no company stays on /: an empty company list and the Build your own option', async () => {
    server.use(...signedInNoTenant());
    const router = mount('/');
    const companies = await screen.findByRole('region', { name: 'Pick an existing company' });
    expect(within(companies).queryAllByRole('link')).toEqual([]);
    expect(companies.textContent).toMatch(/No companies yet/);
    const own = screen.getByRole('link', { name: /^Build your own/ });
    expect(own.getAttribute('href')).toBe('/start');
    expect(own.hasAttribute('data-create')).toBe(true);
    // UAT-03: the tutorial PDF the web tier serves, in a new tab
    const tutorial = screen.getByRole('link', { name: 'Read the tutorial first' });
    expect(tutorial.getAttribute('href')).toBe('/docs/glidepath-tutorial.pdf');
    expect(tutorial.getAttribute('target')).toBe('_blank');
    expect(tutorial.getAttribute('rel')).toMatch(/noopener/);
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Features' })).toBeNull();
    expect(router.state.location.pathname).toBe('/');
  });

  it(
    'a signed-in viewer picks from a vertical list of companies (monogram, name, industry, Brewing chip, open arrow) linking to /:tenant, beside Build your own; axe clean',
    async () => {
      const zz = fx.tenants.response.tenants[0]!;
      const nb = { ...ofx.onboardingCreate.response.tenant };
      server.use(
        http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
        http.get(url(apiRoutes.tenants.path), () =>
          HttpResponse.json({ tenants: [{ ...zz, industry: 'Passenger transport' }, nb, { ...zz, slug: 'united-airlines', name: 'United Example', monogram: 'UE' }] }),
        ),
        // UAT-5: a brewing card asks tier 2 for its status (its estimate is in the past by now: running over)
        http.get(url(apiRoutes.tenantStatus.path), ({ params }) =>
          params['tenant'] === nb.slug ? HttpResponse.json(ofx.tenantStatus.response) : HttpResponse.json({}, { status: 404 }),
        ),
      );
      const router = mount('/');
      const companies = await screen.findByRole('region', { name: 'Pick an existing company' });
      await waitFor(() => expect(within(companies).getAllByRole('link')).toHaveLength(3));
      const cards = within(companies).getAllByRole('link');
      expect(cards.map((a) => a.getAttribute('href'))).toEqual(['/zz', '/nb', '/united-airlines']);
      expect(within(companies).getByText('3 companies')).toBeTruthy();
      expect(cards.every((a) => a.querySelector('.gp-land-co-go'))).toBe(true);
      expect(cards[0]!.querySelector('[data-monogram]')!.textContent).toBe('ZZ');
      expect(cards[0]!.textContent).toMatch(/Fixture Air.*Passenger transport/);
      expect(cards[1]!.querySelector('[data-brewing]')!.textContent).toBe('Brewing');
      // UAT-5: a "being built" ring around the monogram and a live timer from tier 2's status
      expect(cards[1]!.querySelector('.gp-land-build')).toBeTruthy();
      expect(cards[0]!.querySelector('.gp-land-build')).toBeNull();
      const timer = await waitFor(() => {
        const t = cards[1]!.querySelector<HTMLElement>('[data-brew-timer]');
        expect(t).toBeTruthy();
        return t!;
      });
      expect(timer.dataset['brewTimer']).toBe('over');
      expect(timer.textContent).toMatch(/^\+(\d+:)?\d+:\d\d over the estimate$/);
      expect(cards[1]!.textContent).toMatch(/Being built/);
      expect(cards[0]!.querySelector('[data-brewing]')).toBeNull();
      expect(cards[2]!.querySelector('[data-monogram]')!.textContent).toBe('UE');
      // two ready companies: no "Open" button; Build your own is a separate option outside the list
      expect(screen.queryByRole('link', { name: /^Open / })).toBeNull();
      const own = screen.getByRole('link', { name: /^Build your own/ });
      expect(own.getAttribute('href')).toBe('/start');
      expect(companies.contains(own)).toBe(false);
      // not an administrator: no access link
      expect(screen.queryByRole('link', { name: 'Access' })).toBeNull();
      expect(router.state.location.pathname).toBe('/');
      expect(await axeSerious(document.body)).toEqual([]);
    },
    AXE_TIMEOUT_MS,
  );

  it('with exactly one ready company the primary button opens it; an administrator gets the Access link', async () => {
    const zz = fx.tenants.response.tenants[0]!;
    const nb = { ...ofx.onboardingCreate.response.tenant };
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json({ ...fx.me.response, admin: true })),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json({ tenants: [zz, nb] })),
      http.get(url(apiRoutes.tenantStatus.path), () => HttpResponse.json(ofx.tenantStatus.response)),
    );
    mount('/');
    const open = await screen.findByRole('link', { name: /^Open Fixture Air/ });
    expect(open.getAttribute('href')).toBe('/zz');
    expect(screen.getByRole('link', { name: 'Access' }).getAttribute('href')).toBe('/admin/access');
  });

  it('no airline names, logos, livery hex colours or raw px in the landing and onboarding sources (grep)', () => {
    const words = /\b(AA|American|Sabre|DXC|Hyderabad|Delta|United|Southwest|JetBlue|Alaska)\b/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const text = readFileSync(p, 'utf8');
          if (words.test(text)) offenders.push(`${p}: airline name`);
          if (/#[0-9a-f]{3,8}\b/i.test(text.replace(/url\(#[^)]*\)/g, '')))
            offenders.push(`${p}: hex colour`);
          if (/\d(px)\b/.test(text)) offenders.push(`${p}: raw px`);
          if (/<img\b|\.png|\.svg['"]|\.jpe?g/.test(text)) offenders.push(`${p}: image asset`);
        }
      }
    };
    walk(here);
    walk(resolve(here, '../landing'));
    expect(offenders).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// ONB-06 wizard
// ---------------------------------------------------------------------------------------------

const detectResponse = {
  ...ofx.onboardingDetect.response,
  suggested: { ...ofx.onboardingDetect.response.suggested, employees: 12000 },
};

function wizardHandlers(onCreate?: (body: OnboardingRequest) => Response | Promise<Response>) {
  const created: OnboardingRequest[] = [];
  server.use(
    http.get(url(apiRoutes.me.path), () =>
      HttpResponse.json({ ...fx.me.response, memberships: [] }),
    ),
    http.post(url(apiRoutes.onboardingDetect.path), () => HttpResponse.json(detectResponse)),
    http.post(url(apiRoutes.onboardingCreate.path), async ({ request }) => {
      const body = (await request.json()) as OnboardingRequest;
      created.push(body);
      return onCreate
        ? onCreate(body)
        : HttpResponse.json(ofx.onboardingCreate.response, { status: 201 });
    }),
    http.get(url(apiRoutes.tenantStatus.path), () => HttpResponse.json(ofx.tenantStatus.response)),
    http.get(url(apiRoutes.tenants.path), () =>
      HttpResponse.json({ tenants: [ofx.onboardingCreate.response.tenant] }),
    ),
    http.get(url(apiRoutes.onboardingEstimate.path), () =>
      HttpResponse.json(ofx.onboardingEstimate.response),
    ),
  );
  return created;
}

const question = () => screen.getByRole('heading', { level: 1 }).textContent;
const enter = () => fireEvent.submit(document.querySelector('form.gp-onb-form')!);
const next = () => fireEvent.click(screen.getByRole('button', { name: /^Next/ }));

/** Client → company (detect fills industry and footprint) → industry. */
async function throughCompany(name = 'Northbank') {
  await screen.findByText('What kind of enterprise is this?');
  fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
  await waitFor(() => expect(question()).toBe('What is the company called?'));
  fireEvent.change(screen.getByLabelText('Company name'), { target: { value: name } });
  await screen.findByText(/80% confidence/);
}

describe('ONB-06 wizard (/start)', () => {
  it(
    'one question per screen: client, company (detect), industry, footprint, team, review, then Create opens brewing',
    async () => {
      const created = wizardHandlers();
      const router = mount('/start');
      await throughCompany();
      // the progress rail marks the step; the tape gathers the answers
      expect(screen.getByRole('button', { name: /Company/, current: 'step' })).toBeTruthy();
      const tape = screen.getByRole('complementary', { name: 'Answers so far' });
      expect(within(tape).getByRole('button', { name: /Bank/ })).toBeTruthy();

      enter(); // Enter advances
      await waitFor(() => expect(question()).toBe('Which industry is it in?'));
      const industry = screen.getByLabelText(/^Industry/) as HTMLInputElement;
      expect(industry.value).toBe('Retail banking');
      expect(document.querySelector('[data-detected]')?.textContent).toMatch(/80%/);

      next();
      await waitFor(() => expect(question()).toBe('How big is its IT footprint?'));
      expect((screen.getByLabelText(/^Employees/) as HTMLInputElement).value).toBe('12000');
      expect(
        screen.getByRole('button', { name: 'North America' }).getAttribute('aria-pressed'),
      ).toBe('true');
      fireEvent.change(screen.getByLabelText(/^Estimated annual IT spend/), { target: { value: 'lots' } });
      expect((screen.getByRole('button', { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      fireEvent.change(screen.getByLabelText(/^Estimated annual IT spend/), { target: { value: '450' } });
      expect(screen.getByLabelText(/^Employees and contractors/)).toBeTruthy();
      // UAT-3: Multinational stands for every region: it replaces the individual ones, and a region replaces it
      fireEvent.click(screen.getByRole('button', { name: 'Multinational' }));
      expect(screen.getByRole('button', { name: 'Multinational' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: 'North America' }).getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(screen.getByRole('button', { name: 'Europe' }));
      expect(screen.getByRole('button', { name: 'Multinational' }).getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(screen.getByRole('button', { name: 'Europe' }));
      fireEvent.click(screen.getByRole('button', { name: 'North America' }));
      fireEvent.click(screen.getByRole('button', { name: 'hybrid' }));

      // UAT-03: a choice after the footprint: a few more questions, or straight to the review
      next();
      await waitFor(() => expect(question()).toBe('Answer a few more, or start building?'));
      expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull();
      expect(document.querySelector('.gp-onb-rail')?.getAttribute('data-steps')).toBe('7');
      fireEvent.click(screen.getByRole('button', { name: /Start building now/ }));
      await waitFor(() => expect(question()).toBe('Ready to brew'));
      // the team step stays on the rail
      fireEvent.click(document.querySelector('.gp-onb-rail [data-step="team"]')!);
      await waitFor(() => expect(question()).toBe('Who should join you?'));
      const field = screen.getByLabelText('Invite by e-mail');
      fireEvent.paste(field, {
        clipboardData: { getData: () => 'a@example.com, b@example.com\nnope' },
      });
      expect(screen.getByRole('list', { name: '2 invites' })).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toMatch(/nope is not an e-mail address/);
      fireEvent.change(field, { target: { value: 'c@example.com' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(screen.getByRole('list', { name: '3 invites' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Remove b@example.com' }));
      expect(screen.getByRole('list', { name: '2 invites' })).toBeTruthy();

      next();
      await waitFor(() => expect(question()).toBe('Ready to brew'));
      const review = document.querySelector('[data-review]') as HTMLElement;
      expect(
        within(review).getByRole('button', { name: /Change Company name: Northbank/ }),
      ).toBeTruthy();
      expect(
        within(review).getByRole('button', { name: /Change Team: a@example.com, c@example.com/ }),
      ).toBeTruthy();

      // NXT-06 / UAT-4: tier 2's brew estimate, one prominent block right above Create (the contract fixture: 10-24
      // min, claude-cli), with the note that the build needs no watching
      const estimate = (await screen.findByText('About 10–24 min')).closest('[data-estimate]') as HTMLElement;
      expect(estimate.getAttribute('data-estimate')).toBe('defaults');
      expect(estimate.textContent).toBe(
        'Estimated buildAbout 10–24 min~255k–530k tokens≈ $1.55–$3.24 at API pricescovered by WaffleBot' +
          'Building takes a while. You can leave and come back: we e-mail you when it is ready.',
      );
      expect(estimate.nextElementSibling?.querySelector('[data-onboarding-create]')).toBeTruthy();
      expect(estimate.getAttribute('title')).toMatch(/API prices as of 2026-12-05/);

      // every answer is editable from the review: jump back, change, come back via the rail
      fireEvent.click(within(review).getByRole('button', { name: /Change Industry/ }));
      await waitFor(() => expect(question()).toBe('Which industry is it in?'));
      fireEvent.change(screen.getByLabelText(/^Industry/), {
        target: { value: 'Retail and commercial banking' },
      });
      expect(screen.getByText('edited')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Review/ }));
      await waitFor(() => expect(question()).toBe('Ready to brew'));

      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/nb/brewing'));
      expect(created).toHaveLength(1);
      expect(created[0]).toEqual({
        clientType: 'bank',
        companyName: 'Northbank',
        industry: 'Retail and commercial banking',
        answers: {
          regions: ['North America'],
          employees: 12000,
          annualItSpend: 450,
          sourcingModel: 'hybrid',
        },
        invites: ['a@example.com', 'c@example.com'],
      });
      // the draft is forgotten once the tenant exists
      expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    },
    AXE_TIMEOUT_MS,
  );

  it(
    'UAT-03 the longer path: business, technology, goals and files; every answer and each file reaches Create',
    async () => {
      const created = wizardHandlers();
      const router = mount('/start');
      await throughCompany();
      enter();
      await waitFor(() => expect(question()).toBe('Which industry is it in?'));
      next();
      await waitFor(() => expect(question()).toBe('How big is its IT footprint?'));
      next();
      await waitFor(() => expect(question()).toBe('Answer a few more, or start building?'));
      expect(await axeSerious(document.body)).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: /Answer a few more questions/ }));

      // business: revenue band, HQ, counts, business units as chips (Enter adds a chip, not the next step)
      await waitFor(() => expect(question()).toBe('How is the business shaped?'));
      expect(document.querySelector('.gp-onb-rail')?.getAttribute('data-steps')).toBe('11');
      fireEvent.click(screen.getByRole('button', { name: '$10B–$50B' }));
      fireEvent.change(screen.getByLabelText('Headquarters country'), { target: { value: 'Norway' } });
      fireEvent.change(screen.getByLabelText(/^Countries of operation/), { target: { value: '0' } });
      expect((screen.getByRole('button', { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText(/^Countries of operation/), { target: { value: '30' } });
      fireEvent.change(screen.getByLabelText(/^Sites/), { target: { value: '85' } });
      const units = screen.getByLabelText('Business units or verticals');
      fireEvent.change(units, { target: { value: 'Upstream, Downstream' } });
      fireEvent.keyDown(units, { key: 'Enter' });
      fireEvent.change(units, { target: { value: 'Trading' } });
      fireEvent.keyDown(units, { key: 'Enter' });
      expect(question()).toBe('How is the business shaped?');
      fireEvent.click(screen.getByRole('button', { name: 'Remove Downstream' }));

      next();
      await waitFor(() => expect(question()).toBe('What runs its IT?'));
      const platforms = screen.getByLabelText('Key ERP and core platforms');
      fireEvent.change(platforms, { target: { value: 'Core ERP' } });
      fireEvent.keyDown(platforms, { key: 'Enter' });
      fireEvent.change(screen.getByLabelText('IT employees'), { target: { value: '1200' } });
      fireEvent.change(screen.getByLabelText('IT contractors'), { target: { value: '900' } });

      next();
      await waitFor(() => expect(question()).toBe('What are you aiming for?'));
      fireEvent.change(screen.getByLabelText('Recent IT initiatives and cost pressures'), { target: { value: 'ERP upgrade' } });
      fireEvent.change(screen.getByLabelText(/^Target savings/), { target: { value: '12' } });
      fireEvent.change(screen.getByLabelText(/^Time horizon/), { target: { value: '30' } });
      expect((screen.getByRole('button', { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText(/^Time horizon/), { target: { value: '3' } });

      next();
      await waitFor(() => expect(question()).toBe('Have files that help?'));
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(input.getAttribute('accept')).toBe('.xlsx,.csv');
      const csv = new File(['App,Cost\nCRM,340\n'], 'apps.csv', { type: 'text/csv' });
      const pdf = new File(['%PDF'], 'notes.pdf', { type: 'application/pdf' });
      fireEvent.change(input, { target: { files: [csv, pdf] } });
      expect(screen.getByRole('alert').textContent).toMatch(/notes.pdf is not an .xlsx or .csv file/);
      const row = document.querySelector('[data-file="apps.csv"]') as HTMLElement;
      fireEvent.change(within(row).getByRole('combobox'), { target: { value: 'application_inventory' } });
      expect(screen.getByText(/attach them again/)).toBeTruthy();

      next();
      await waitFor(() => expect(question()).toBe('Who should join you?'));
      next();
      await waitFor(() => expect(question()).toBe('Ready to brew'));
      const review = document.querySelector('[data-review]') as HTMLElement;
      expect(within(review).getByRole('button', { name: /Change Business units or verticals: Upstream, Trading/ })).toBeTruthy();
      expect(within(review).getByRole('button', { name: /Change Files: apps.csv/ })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/nb/brewing'));
      expect(created).toHaveLength(1);
      expect(created[0]!.answers).toMatchObject({
        revenueBand: '$10B–$50B',
        hqCountry: 'Norway',
        countries: 30,
        sites: 85,
        businessUnits: ['Upstream', 'Trading'],
        platforms: ['Core ERP'],
        itEmployees: 1200,
        itContractors: 900,
        initiatives: 'ERP upgrade',
        savingsAmbition: 0.12,
        horizonYears: 3,
      });
      expect(created[0]!.uploads).toEqual([
        { name: 'apps.csv', kind: 'application_inventory', contentBase64: btoa('App,Cost\nCRM,340\n') },
      ]);
    },
    AXE_TIMEOUT_MS,
  );

  it('UAT-03 files picked before a sign-in round trip: the review says which need attaching again', async () => {
    wizardHandlers();
    sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        step: 'review',
        clientType: 'bank',
        companyName: 'Northbank',
        industry: 'Retail banking',
        depth: 'more',
        fileNames: ['apps.xlsx', 'devices.csv'],
      }),
    );
    mount('/start');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/2 files need attaching again: apps.xlsx, devices.csv/);
    fireEvent.click(within(alert).getByRole('button', { name: 'Attach files' }));
    await waitFor(() => expect(question()).toBe('Have files that help?'));
    expect(await axeSerious(document.body)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(question()).toBe('What are you aiming for?'));
  }, AXE_TIMEOUT_MS);

  it('Back and Next keep every answer; the next step needs the required answer', async () => {
    wizardHandlers();
    mount('/start');
    await throughCompany();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(question()).toBe('What is the company called?'));
    expect((screen.getByLabelText('Company name') as HTMLInputElement).value).toBe('Northbank');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(question()).toBe('What kind of enterprise is this?'));
    expect(screen.getByRole('button', { name: 'Bank' }).getAttribute('aria-pressed')).toBe('true');
    next();
    await waitFor(() => expect(question()).toBe('What is the company called?'));
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: '  ' } });
    expect((screen.getByRole('button', { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    enter();
    expect(question()).toBe('What is the company called?');
    // later steps cannot be reached from the rail while a required answer is missing
    expect((screen.getByRole('button', { name: /Review/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('detect that finds nothing (or is refused) never blocks: no detected chip, industry typed by hand', async () => {
    wizardHandlers();
    server.use(
      http.post(url(apiRoutes.onboardingDetect.path), () => problem(401, 'Sign in first.')),
    );
    mount('/start');
    await screen.findByText('What kind of enterprise is this?');
    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    await waitFor(() => expect(question()).toBe('What is the company called?'));
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Zeta Works' } });
    await act(async () => new Promise((r) => setTimeout(r, 40)));
    expect(document.querySelector('[data-detected]')).toBeNull();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    expect((screen.getByLabelText(/^Industry/) as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('button', { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('company limit at Create: the message and a Contact admin mailto link, not a generic error', async () => {
    wizardHandlers(() =>
      HttpResponse.json(
        {
          type: problemTypes.tenantLimit,
          title: 'Company limit reached',
          status: 403,
          detail: 'You can create at most 1 company. If you need more, please contact the admin.',
          limit: 1,
          contactEmail: 'admin@example.com',
        },
        { status: 403, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    mount('/start');
    await throughCompany();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    next();
    await waitFor(() => expect(question()).toBe('How big is its IT footprint?'));
    next();
    await waitFor(() => expect(question()).toBe('Answer a few more, or start building?'));
    fireEvent.click(screen.getByRole('button', { name: /Start building now/ }));
    await waitFor(() => expect(question()).toBe('Ready to brew'));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('You can create at most 1 company.');
    const link = screen.getByRole('link', { name: 'Contact admin' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(
      'mailto:admin@example.com?subject=Glidepath%3A%20request%20for%20more%20companies',
    );
  });

  it('signed out at Create: sign-in link, the draft is kept, and the link back on / resumes on the review', async () => {
    const created = wizardHandlers(() => problem(401, 'Sign in first.'));
    server.use(signedOut());
    const router = mount('/start');
    await throughCompany();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    next();
    await waitFor(() => expect(question()).toBe('How big is its IT footprint?'));
    next();
    await waitFor(() => expect(question()).toBe('Answer a few more, or start building?'));
    fireEvent.click(screen.getByRole('button', { name: /Start building now/ }));
    await waitFor(() => expect(question()).toBe('Ready to brew'));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const field = await screen.findByLabelText('Work e-mail');
    expect(created).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/start');
    fireEvent.change(field, { target: { value: 'owner@example.com' } });
    fireEvent.submit(field.closest('form')!);
    expect(await screen.findByText('Check your mail')).toBeTruthy();
    expect(signIn.requestLink).toHaveBeenCalledWith('owner@example.com');
    // the link opens in a new tab: the draft waits in localStorage
    const waiting = JSON.parse(localStorage.getItem(RESUME_KEY) ?? 'null') as {
      companyName: string;
      awaitingSignIn: boolean;
    };
    expect(waiting).toMatchObject({ companyName: 'Northbank', awaitingSignIn: true });

    // the new tab: no session draft of its own, signed in now; `/` resumes on the review step
    cleanup();
    sessionStorage.clear();
    server.use(
      ...signedInNoTenant(),
      http.post(url(apiRoutes.onboardingCreate.path), () =>
        HttpResponse.json(ofx.onboardingCreate.response, { status: 201 }),
      ),
    );
    const tab = mount('/');
    await waitFor(() => expect(tab.state.location.pathname).toBe('/start'));
    await waitFor(() => expect(question()).toBe('Ready to brew'));
    const review = document.querySelector('[data-review]') as HTMLElement;
    expect(
      within(review).getByRole('button', { name: /Change Company name: Northbank/ }),
    ).toBeTruthy();
    const create = await screen.findByRole('button', { name: 'Create' });
    await waitFor(() => expect(localStorage.getItem(RESUME_KEY)).toBeNull());
    fireEvent.click(create);
    await waitFor(() => expect(tab.state.location.pathname).toBe('/nb/brewing'));
  });

  it('client types: every contract type as one compact tile on one pane, in the contract order (UAT-2)', async () => {
    wizardHandlers();
    mount('/start');
    await screen.findByText('What kind of enterprise is this?');
    const group = screen.getByRole('group', { name: 'What kind of enterprise is this?' });
    const tiles = within(group).getAllByRole('button');
    expect(tiles.map((t) => t.getAttribute('data-client-type'))).toEqual(CLIENT_TYPES.map((t) => t.id));
    expect(tiles.map((t) => t.textContent)).toEqual(CLIENT_TYPES.map((t) => t.label));
    expect(tiles.length).toBeGreaterThanOrEqual(50);
    for (const label of ['Information services', 'Real estate', 'EPC / engineering & construction', 'Utilities', 'Energy (oil & gas)', 'Hotels', 'Cruise lines', 'Car rental', 'Casinos & gaming', 'Mining', 'Healthcare', 'Telecom', 'Manufacturing', 'Airline', 'Bank', 'Insurer', 'Retail', 'Public sector', 'Other']) {
      expect(within(group).getByRole('button', { name: label })).toBeTruthy();
    }
    fireEvent.click(within(group).getByRole('button', { name: 'Cruise lines' }));
    await waitFor(() => expect(question()).toBe('What is the company called?'));
  });

  it('the estimate is informational: a fixture says no tokens; when it cannot be fetched nothing shows and Create still works', async () => {
    wizardHandlers();
    server.use(
      http.get(url(apiRoutes.onboardingEstimate.path), () =>
        HttpResponse.json({
          ...ofx.onboardingEstimate.response,
          basis: 'fixture',
          model: null,
          minutes: { low: 0, high: 1 },
          tokens: { low: 0, high: 0 },
          usd: { low: 0, high: 0 },
        }),
      ),
    );
    mount('/start');
    await throughCompany();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    fireEvent.click(screen.getByRole('button', { name: /Review/ }));
    await waitFor(() => expect(question()).toBe('Ready to brew'));
    const line = (await screen.findByText('About a minute')).closest('[data-estimate]') as HTMLElement;
    expect(line.textContent).toBe(
      'Estimated buildAbout a minuterecorded draft, no tokensBuilding takes a while. You can leave and come back: we e-mail you when it is ready.',
    );

    cleanup();
    sessionStorage.clear();
    const router = (() => {
      const created = wizardHandlers();
      server.use(http.get(url(apiRoutes.onboardingEstimate.path), () => problem(503, 'No brew estimate is configured.')));
      return { created, router: mount('/start') };
    })();
    await throughCompany();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    fireEvent.click(screen.getByRole('button', { name: /Review/ }));
    await waitFor(() => expect(question()).toBe('Ready to brew'));
    // the refused estimate leaves no line (give its request time to settle)
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('[data-estimate]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(router.router.state.location.pathname).toBe('/nb/brewing'));
    expect(router.created).toHaveLength(1);
  });

  it('a refused Create shows tier 2’s line and keeps the draft', async () => {
    wizardHandlers(() =>
      problem(503, 'Invites are sent by e-mail and this server has no outgoing mail set up.'),
    );
    mount('/start');
    await throughCompany();
    enter();
    await waitFor(() => expect(question()).toBe('Which industry is it in?'));
    fireEvent.click(screen.getByRole('button', { name: /Review/ }));
    await waitFor(() => expect(question()).toBe('Ready to brew'));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/no outgoing mail/);
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}')).toMatchObject({
      companyName: 'Northbank',
    });
  });

  it(
    'axe: no serious violations on the client and footprint steps',
    async () => {
      wizardHandlers();
      mount('/start');
      await screen.findByText('What kind of enterprise is this?');
      expect(await axeSerious(document.body)).toEqual([]);
      await throughCompany();
      enter();
      await waitFor(() => expect(question()).toBe('Which industry is it in?'));
      next();
      await waitFor(() => expect(question()).toBe('How big is its IT footprint?'));
      expect(await axeSerious(document.body)).toEqual([]);
    },
    AXE_TIMEOUT_MS,
  );
});
