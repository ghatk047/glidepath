import { describe, expect, it } from 'vitest';
import { MeResponse } from './core';
import { coreRouteFixtures } from './fixtures/core';
import { peopleRouteFixtures } from './fixtures/m6';
import { AdminUsersResponse, PROFILE_NAME_MAX, ProfileRequest } from './people';
import { apiRoutes, peopleRoutes } from './routes';

describe('people.spec: registration and the administrators’ people list (NXT-05)', () => {
  it('lists PUT /api/me/profile and GET /api/admin/users, both in apiRoutes, one fixture each that round-trips', () => {
    expect(Object.values(peopleRoutes).map((r) => `${r.method} ${r.path} ${r.status}`)).toEqual([
      'PUT /api/me/profile 200',
      'GET /api/admin/users 200',
    ]);
    for (const id of Object.keys(peopleRoutes)) expect(apiRoutes).toHaveProperty(id);
    expect(Object.keys(peopleRouteFixtures).sort()).toEqual(Object.keys(peopleRoutes).sort());
    const p = peopleRouteFixtures.meProfile;
    expect(ProfileRequest.parse(p.body)).toEqual(p.body);
    expect(MeResponse.parse(p.response)).toEqual(p.response);
    const u = peopleRouteFixtures.adminUsersList.response;
    expect(AdminUsersResponse.parse(u)).toEqual(u);
  });

  it('a name: one line, trimmed, 1 to 120 characters', () => {
    expect(ProfileRequest.parse({ name: '  Ada Lovelace ' }).name).toBe('Ada Lovelace');
    expect(ProfileRequest.parse({ name: 'x'.repeat(PROFILE_NAME_MAX) }).name).toHaveLength(PROFILE_NAME_MAX);
    for (const name of ['', '   ', 'x'.repeat(PROFILE_NAME_MAX + 1), 'two\nlines', 'cr\rhere', 42]) {
      expect(ProfileRequest.safeParse({ name }).success, JSON.stringify(name)).toBe(false);
    }
  });

  it('MeResponse: registered, feedbackUrl and feedbackTenantLabels are optional; a feedback URL is http(s) only', () => {
    const base = coreRouteFixtures.me.response;
    const plain = MeResponse.parse(base);
    expect(plain.registered).toBeUndefined();
    expect(plain.feedbackUrl).toBeUndefined();
    expect(plain.feedbackTenantLabels).toBeUndefined();
    expect(MeResponse.parse({ ...base, registered: false }).registered).toBe(false);
    expect(MeResponse.parse({ ...base, feedbackUrl: 'https://forms.example.org/r/x' }).feedbackUrl).toBe('https://forms.example.org/r/x');
    expect(MeResponse.safeParse({ ...base, feedbackUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(MeResponse.safeParse({ ...base, feedbackUrl: 'not a url' }).success).toBe(false);
    expect(MeResponse.parse({ ...base, feedbackTenantLabels: { aa: 'A', '*': 'Other', '-': 'None' } }).feedbackTenantLabels).toEqual({
      aa: 'A',
      '*': 'Other',
      '-': 'None',
    });
  });

  it('a person: timestamps or null, a whole number of companies', () => {
    const row = peopleRouteFixtures.adminUsersList.response.users[0];
    expect(AdminUsersResponse.safeParse({ users: [{ ...row, companies: -1 }] }).success).toBe(false);
    expect(AdminUsersResponse.safeParse({ users: [{ ...row, lastSeenAt: 'yesterday' }] }).success).toBe(false);
  });
});
