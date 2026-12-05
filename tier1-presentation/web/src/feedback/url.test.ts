import { describe, expect, it } from 'vitest';
import { coreRouteFixtures } from '@glidepath/api-contract/testing';
import { FEEDBACK_PARAMS, feedbackHref, feedbackTenantValue } from './url';

const me = coreRouteFixtures.me.response;
const FORM = 'https://forms.example.org/r/abc';
const LABELS = { zz: 'ZZ (Fixture)', nb: 'NB', '*': 'A company I built', '-': 'Landing page / tenant picker' };

describe('feedback link (NXT-05): the form URL with name, email, tenant and page', () => {
  it('no form, no link', () => {
    expect(feedbackHref(undefined, null, 'https://app.example.test/')).toBeNull();
    expect(feedbackHref(me, null, 'https://app.example.test/')).toBeNull();
    expect(feedbackHref({ ...me, feedbackUrl: 'javascript:alert(1)' }, null, 'x')).toBeNull();
  });

  it('sets exactly the four parameters, URL-encoded, keeping the form’s own query', () => {
    const page = 'https://app.example.test/zz/sc-preset-c/levers?lever=L01&x=a b';
    const href = feedbackHref(
      { ...me, user: { ...me.user, name: 'Zoë O’Neil & Co' }, feedbackUrl: `${FORM}?alignLeft=1` },
      { slug: 'zz', name: 'Fixture Air' },
      page,
    )!;
    const url = new URL(href);
    expect(`${url.origin}${url.pathname}`).toBe(FORM);
    expect([...url.searchParams.keys()]).toEqual(['alignLeft', ...Object.values(FEEDBACK_PARAMS)]);
    expect(url.searchParams.get('name')).toBe('Zoë O’Neil & Co');
    expect(url.searchParams.get('email')).toBe(me.user.email);
    expect(url.searchParams.get('tenant')).toBe('Fixture Air');
    expect(url.searchParams.get('page')).toBe(page);
    expect(href).not.toContain(' ');
    expect(href).not.toContain('+');
    expect(href).toContain('Zo%C3%AB%20O%E2%80%99Neil%20%26%20Co');
  });

  it('tenant: the label of its slug, else of * for another tenant, else its name; outside a tenant the - label or empty', () => {
    expect(feedbackTenantValue({ slug: 'zz', name: 'Fixture Air' }, LABELS)).toBe('ZZ (Fixture)');
    expect(feedbackTenantValue({ slug: 'nb' }, LABELS)).toBe('NB');
    expect(feedbackTenantValue({ slug: 'acme', name: 'Acme' }, LABELS)).toBe('A company I built');
    expect(feedbackTenantValue(null, LABELS)).toBe('Landing page / tenant picker');
    expect(feedbackTenantValue({ slug: 'acme', name: 'Acme' }, undefined)).toBe('Acme');
    expect(feedbackTenantValue({ slug: 'acme' }, {})).toBe('acme');
    expect(feedbackTenantValue(null, undefined)).toBe('');
    expect(feedbackTenantValue(null, { zz: 'x' })).toBe('');
    const href = feedbackHref({ ...me, feedbackUrl: FORM, feedbackTenantLabels: LABELS }, null, 'https://app.example.test/');
    expect(new URL(href!).searchParams.get('tenant')).toBe('Landing page / tenant picker');
    expect(href).toContain('tenant=Landing%20page%20%2F%20tenant%20picker');
    expect(feedbackHref({ ...me, user: { ...me.user, name: 'a+b' }, feedbackUrl: FORM }, null, 'x')).toContain('name=a%2Bb');
  });
});
