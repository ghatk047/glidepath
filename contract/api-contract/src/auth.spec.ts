import { describe, expect, it } from 'vitest';
import { authRouteFixtures } from './fixtures/m6';
import { MagicLinkAccepted, MagicLinkRequest } from './auth';
import { apiRoutes, authRoutes } from './routes';

describe('auth.spec: the magic-link route (TEN-03 open sign-up)', () => {
  it('is POST /api/auth/magic-link, 202, in apiRoutes, with a fixture that round-trips', () => {
    expect(authRoutes.authMagicLink).toMatchObject({ method: 'POST', path: '/api/auth/magic-link', status: 202 });
    expect(apiRoutes).toHaveProperty('authMagicLink');
    expect(Object.keys(authRouteFixtures)).toEqual(Object.keys(authRoutes));
    expect(MagicLinkRequest.parse(authRouteFixtures.authMagicLink.body)).toEqual(authRouteFixtures.authMagicLink.body);
    expect(MagicLinkAccepted.parse(authRouteFixtures.authMagicLink.response)).toEqual({ status: 'accepted' });
  });

  it('trims the address and refuses one that is not an address', () => {
    expect(MagicLinkRequest.parse({ email: '  new.visitor@example.test ' }).email).toBe('new.visitor@example.test');
    expect(MagicLinkRequest.safeParse({ email: 'not an address' }).success).toBe(false);
    expect(MagicLinkRequest.safeParse({ email: `${'a'.repeat(250)}@example.test` }).success).toBe(false);
  });
});
