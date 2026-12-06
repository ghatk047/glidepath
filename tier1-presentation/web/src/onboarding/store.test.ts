// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { onboardingRouteFixtures as ofx } from '@glidepath/api-contract/testing';
import { splitEmails } from './EmailChips';
import { clearDraft, createWizardStore, emptyDraft, hasPendingDraft, loadDraft, visibleSteps } from './store';
import { ONBOARDING_UPLOAD_MAX_FILES } from '@glidepath/api-contract';
import { DRAFT_KEY, RESUME_KEY } from './storage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const detect = {
  ...ofx.onboardingDetect.response,
  suggested: { employees: 12000, regions: ['North America'] },
};

describe('ONB-06 draft store', () => {
  it('persists every change to sessionStorage and restores it', () => {
    const store = createWizardStore(emptyDraft());
    store.getState().setClientType('bank');
    store.getState().setCompanyName('Northbank');
    store.getState().next();
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({
      clientType: 'bank',
      companyName: 'Northbank',
      step: 'company',
    });
    expect(loadDraft()).toMatchObject({ companyName: 'Northbank', step: 'company' });
    expect(localStorage.getItem(RESUME_KEY)).toBeNull();
  });

  it('mirrors the draft to localStorage only while a sign-in link is out', () => {
    const store = createWizardStore(emptyDraft());
    store.getState().setCompanyName('Northbank');
    store.getState().setAwaitingSignIn(true);
    expect(localStorage.getItem(RESUME_KEY)).not.toBeNull();
    sessionStorage.clear();
    expect(hasPendingDraft()).toBe(true);
    store.getState().setAwaitingSignIn(false);
    expect(localStorage.getItem(RESUME_KEY)).toBeNull();
    clearDraft();
    expect(loadDraft()).toBeNull();
  });

  it('detect fills the industry and untouched answers, never what the user set', () => {
    const store = createWizardStore(emptyDraft());
    store.getState().setAnswer('employees', 500);
    store.getState().applyDetect(detect);
    const s = store.getState();
    expect(s.industry).toBe('Retail banking');
    expect(s.answers).toEqual({ employees: 500, regions: ['North America'] });
    expect(s.prefilled).toEqual(['regions']);
    expect(s.detect).toMatchObject({ confidence: 0.8, source: 'keywords' });

    store.getState().setIndustry('Private banking');
    store.getState().applyDetect({ ...detect, industry: 'Insurance' });
    expect(store.getState().industry).toBe('Private banking');
  });

  it('a detect with source none clears what an earlier detect prefilled', () => {
    const store = createWizardStore(emptyDraft());
    store.getState().applyDetect(detect);
    store
      .getState()
      .applyDetect({ ...detect, source: 'none', industry: 'Other', confidence: 0, suggested: {} });
    const s = store.getState();
    expect(s.detect).toBeNull();
    expect(s.industry).toBe('');
    expect(s.answers).toEqual({});
  });

  it('builds the create request verbatim from the answers; invites deduplicated', () => {
    const store = createWizardStore(emptyDraft());
    store.getState().setClientType('retail');
    store.getState().setCompanyName('  Corner Shops ');
    store.getState().setIndustry('Grocery retail');
    store.getState().addInvites(['a@example.com', 'A@example.com', 'b@example.com']);
    store.getState().setAnswer('cloudShare', 0.35);
    expect(store.getState().request()).toEqual({
      clientType: 'retail',
      companyName: 'Corner Shops',
      industry: 'Grocery retail',
      answers: { cloudShare: 0.35 },
      invites: ['a@example.com', 'b@example.com'],
    });
  });

  it('splits a pasted list of addresses', () => {
    expect(splitEmails('a@x.com, b@y.com;c@z.com\n<d@w.com>  ')).toEqual([
      'a@x.com',
      'b@y.com',
      'c@z.com',
      'd@w.com',
    ]);
  });

  it('UAT-03 depth: the deeper steps join the path only when chosen; files stay in memory, capped, and never in the saved draft', () => {
    expect(visibleSteps(null)).toEqual(['client', 'company', 'industry', 'size', 'depth', 'team', 'review']);
    expect(visibleSteps('now')).toEqual(visibleSteps(null));
    expect(visibleSteps('more')).toEqual(['client', 'company', 'industry', 'size', 'depth', 'business', 'tech', 'goals', 'files', 'team', 'review']);
    const store = createWizardStore({ ...emptyDraft(), step: 'size' });
    store.getState().next();
    expect(store.getState().step).toBe('depth');
    store.getState().chooseDepth('more');
    expect(store.getState().step).toBe('business');
    store.getState().back();
    expect(store.getState().step).toBe('depth');
    store.getState().chooseDepth('now');
    expect(store.getState().step).toBe('review');
    store.getState().back();
    expect(store.getState().step).toBe('team');
    const f = (n: number) => new File(['x'], `f${n}.csv`);
    const left = store.getState().addFiles(Array.from({ length: ONBOARDING_UPLOAD_MAX_FILES + 2 }, (_, i) => f(i)));
    expect(store.getState().files).toHaveLength(ONBOARDING_UPLOAD_MAX_FILES);
    expect(left).toHaveLength(2);
    store.getState().removeFile(store.getState().files[0]!.id);
    expect(store.getState().files).toHaveLength(ONBOARDING_UPLOAD_MAX_FILES - 1);
    // the saved draft keeps the names (to ask for them again after a sign-in), never the files
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).not.toHaveProperty('files');
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ depth: 'now' });
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!).fileNames).toHaveLength(ONBOARDING_UPLOAD_MAX_FILES - 1);
    // a review row of a deeper answer puts the draft back on the longer path, so Next and Back follow it
    store.getState().go('business');
    expect(store.getState().depth).toBe('more');
    store.getState().next();
    expect(store.getState().step).toBe('tech');
    store.getState().back();
    store.getState().back();
    expect(store.getState().step).toBe('depth');
    // a restored draft on a deeper step without the longer path lands on the choice
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...emptyDraft(), step: 'tech', depth: 'now' }));
    expect(loadDraft()?.step).toBe('depth');
  });
});
