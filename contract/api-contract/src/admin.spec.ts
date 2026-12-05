import { describe, expect, it } from 'vitest';
import { DomainAccessKey, DomainAccessResponse, DomainAccessRule } from './admin';
import { MeResponse } from './core';
import { coreRouteFixtures } from './fixtures/core';
import { adminRouteFixtures, onboardingRouteFixtures } from './fixtures/m6';
import { TenantStatusResponse } from './onboarding';
import { adminRoutes, apiRoutes } from './routes';

describe('admin.spec: e-mail domain access rules (platform administrators)', () => {
  it('lists GET, PUT and DELETE /api/admin/domain-access, all in apiRoutes, one fixture each that round-trips', () => {
    expect(Object.values(adminRoutes).map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /api/admin/domain-access',
      'PUT /api/admin/domain-access',
      'DELETE /api/admin/domain-access',
    ]);
    for (const id of Object.keys(adminRoutes)) expect(apiRoutes).toHaveProperty(id);
    expect(Object.keys(adminRouteFixtures).sort()).toEqual(Object.keys(adminRoutes).sort());
    for (const fx of Object.values(adminRouteFixtures)) expect(DomainAccessResponse.parse(fx.response)).toEqual(fx.response);
    expect(DomainAccessRule.parse(adminRouteFixtures.adminDomainAccessPut.body)).toEqual(adminRouteFixtures.adminDomainAccessPut.body);
    expect(DomainAccessKey.parse(adminRouteFixtures.adminDomainAccessDelete.query)).toEqual(adminRouteFixtures.adminDomainAccessDelete.query);
  });

  it('a rule: a lower-cased domain name, a tenant slug or *, a role that is never owner', () => {
    expect(DomainAccessRule.parse({ domain: ' BP.com ', tenant: 'bp', role: 'editor' })).toEqual({ domain: 'bp.com', tenant: 'bp', role: 'editor' });
    expect(DomainAccessRule.parse({ domain: 'gmail.com', tenant: '*', role: 'viewer' }).tenant).toBe('*');
    for (const bad of [
      { domain: 'localhost', tenant: '*', role: 'editor' },
      { domain: 'a@b.com', tenant: '*', role: 'editor' },
      { domain: 'bp.com', tenant: 'Bad_Slug', role: 'editor' },
      { domain: 'bp.com', tenant: '**', role: 'editor' },
      { domain: 'bp.com', tenant: 'bp', role: 'owner' },
    ]) {
      expect(DomainAccessRule.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('MeResponse: `admin` is optional, so answers without it still parse', () => {
    expect(MeResponse.parse(coreRouteFixtures.me.response).admin).toBeUndefined();
    expect(MeResponse.parse({ ...coreRouteFixtures.me.response, admin: true }).admin).toBe(true);
  });

  it('TenantStatusResponse carries estimatedReadyAt (a timestamp or null)', () => {
    const s = onboardingRouteFixtures.tenantStatus.response;
    expect(TenantStatusResponse.parse(s).estimatedReadyAt).toBe('2026-12-04T10:12:00.000Z');
    expect(TenantStatusResponse.parse({ ...s, estimatedReadyAt: null }).estimatedReadyAt).toBeNull();
    const without: Record<string, unknown> = { ...s };
    delete without.estimatedReadyAt;
    expect(TenantStatusResponse.safeParse(without).success).toBe(false);
  });
});
