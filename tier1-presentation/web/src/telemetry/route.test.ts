// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { createAppRouter } from '../app/router';
import { viewOf } from './route';

async function leaf(url: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [url] }));
  for (let i = 0; i < 5; i++) {
    await router.load();
    if (router.state.matches.length) break;
  }
  return router.state.matches.at(-1);
}

describe('viewOf: which page a router match is', () => {
  it.each([
    ['/zz/C/levers?lever=x', { route: 'levers', tenant: 'zz' }],
    ['/zz/C/cockpit', { route: 'cockpit', tenant: 'zz' }],
    ['/zz/C/path?group=g', { route: 'path', tenant: 'zz' }],
    ['/zz/C/wizard', { route: 'wizard', tenant: 'zz' }],
    ['/', { route: 'landing', tenant: null }],
    ['/welcome', { route: 'landing', tenant: null }],
    ['/start', { route: 'setup-wizard', tenant: null }],
    ['/register', { route: 'register', tenant: null }],
    ['/admin/access', { route: 'admin-access', tenant: null }],
    ['/zz/brewing', { route: 'brewing', tenant: 'zz' }],
  ])('%s', async (url, expected) => {
    expect(viewOf(await leaf(url))).toEqual(expected);
  });

  it('the usage page itself is not tracked, nor is a missing match', async () => {
    expect(viewOf(undefined)).toBeNull();
    expect(viewOf({ routeId: '/admin/usage', params: {} })).toBeNull();
    expect(viewOf({ routeId: '/$tenant/$scenario/$module', params: { tenant: 'zz', module: 'No Good' } })).toBeNull();
  });
});
