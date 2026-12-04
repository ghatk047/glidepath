import { createStore, useStore } from 'zustand';
import {
  ClientType,
  type DetectSource,
  type IndustryDetectResponse,
  type OnboardingAnswers,
  type OnboardingRequest,
} from '@glidepath/api-contract';
import { STEP_IDS, type StepId } from './copy';
import { DRAFT_KEY, RESUME_KEY, readItem, removeItem, writeItem } from './storage';

/**
 * The wizard's draft (ONB-06): the answers as the user gave them, the step on screen and what detect
 * suggested. Back / Next only move `step`, so answers survive. Persisted to `sessionStorage` on every
 * change; mirrored to `localStorage` while a sign-in link is out (`awaitingSignIn`).
 */

export type AnswerKey = keyof OnboardingAnswers;

export interface DetectInfo {
  /** The company name the answer was for. */
  companyName: string;
  industry: string;
  confidence: number;
  source: DetectSource;
}

export interface Draft {
  step: StepId;
  clientType: ClientType | null;
  companyName: string;
  industry: string;
  /** The user typed the industry: detect no longer overwrites it. */
  industryEdited: boolean;
  detect: DetectInfo | null;
  answers: OnboardingAnswers;
  /** Answers the user set: detect never overwrites them. */
  touched: AnswerKey[];
  /** Answers currently holding detect's suggestion (shown as detected). */
  prefilled: AnswerKey[];
  invites: string[];
  /** A sign-in link was requested at Create: resume on the review step after sign-in. */
  awaitingSignIn: boolean;
}

export const emptyDraft = (): Draft => ({
  step: 'client',
  clientType: null,
  companyName: '',
  industry: '',
  industryEdited: false,
  detect: null,
  answers: {},
  touched: [],
  prefilled: [],
  invites: [],
  awaitingSignIn: false,
});

/** Answers detect may prefill. `sizeBand` is not asked on the footprint step, so a suggested one is not carried (tier 2 drafts what is missing). */
const ANSWER_KEYS: readonly AnswerKey[] = [
  'employees',
  'annualItSpend',
  'regions',
  'cloudShare',
  'sourcingModel',
];

function parseDraft(raw: string | null): Draft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Draft>;
    if (typeof v !== 'object' || v === null) return null;
    const base = emptyDraft();
    return {
      ...base,
      ...v,
      step: STEP_IDS.includes(v.step as StepId) ? (v.step as StepId) : base.step,
      clientType: ClientType.safeParse(v.clientType).success ? (v.clientType as ClientType) : null,
      answers: typeof v.answers === 'object' && v.answers !== null ? v.answers : {},
      touched: Array.isArray(v.touched) ? v.touched : [],
      prefilled: Array.isArray(v.prefilled) ? v.prefilled : [],
      invites: Array.isArray(v.invites) ? v.invites.filter((e) => typeof e === 'string') : [],
    };
  } catch {
    return null;
  }
}

/** The saved draft of this tab, else the one a sign-in link left in another tab. */
export function loadDraft(): Draft | null {
  return parseDraft(readItem('session', DRAFT_KEY)) ?? parseDraft(readItem('local', RESUME_KEY));
}

/** A draft waiting for its sign-in (`/` sends the user back to /start for it). */
export function hasPendingDraft(): boolean {
  return loadDraft()?.awaitingSignIn === true;
}

export interface WizardActions {
  go(step: StepId): void;
  next(): void;
  back(): void;
  setClientType(t: ClientType): void;
  setCompanyName(name: string): void;
  setIndustry(industry: string): void;
  setAnswer<K extends AnswerKey>(key: K, value: OnboardingAnswers[K] | undefined): void;
  applyDetect(r: IndustryDetectResponse): void;
  addInvites(emails: readonly string[]): void;
  removeInvite(email: string): void;
  setAwaitingSignIn(on: boolean): void;
  /** Request body of `POST /api/onboarding` from the draft (tier 2 validates it). */
  request(): OnboardingRequest;
  reset(): void;
}

export type WizardState = Draft & WizardActions;

const without = <T>(list: readonly T[], item: T): T[] => list.filter((x) => x !== item);

export function createWizardStore(initial: Draft = loadDraft() ?? emptyDraft()) {
  const store = createStore<WizardState>()((set, get) => ({
    ...initial,
    go: (step) => set({ step }),
    next: () => {
      const i = STEP_IDS.indexOf(get().step);
      const to = STEP_IDS[i + 1];
      if (to) set({ step: to });
    },
    back: () => {
      const i = STEP_IDS.indexOf(get().step);
      const to = STEP_IDS[i - 1];
      if (to) set({ step: to });
    },
    setClientType: (clientType) => set({ clientType }),
    setCompanyName: (companyName) => set({ companyName }),
    setIndustry: (industry) => set({ industry, industryEdited: true }),
    setAnswer: (key, value) =>
      set((s) => {
        const answers = { ...s.answers };
        if (value === undefined) delete answers[key];
        else (answers as Record<string, unknown>)[key] = value;
        return {
          answers,
          touched: s.touched.includes(key) ? s.touched : [...s.touched, key],
          prefilled: without(s.prefilled, key),
        };
      }),
    applyDetect: (r) =>
      set((s) => {
        if (r.source === 'none') {
          // nothing matched this name: drop what an earlier detect prefilled (never the user's own answers)
          const answers = { ...s.answers };
          for (const key of s.prefilled) delete answers[key];
          const fromDetect =
            !s.industryEdited && s.detect !== null && s.industry === s.detect.industry;
          return { detect: null, answers, prefilled: [], industry: fromDetect ? '' : s.industry };
        }
        const answers = { ...s.answers };
        const prefilled: AnswerKey[] = [];
        for (const key of ANSWER_KEYS) {
          if (s.touched.includes(key)) continue;
          const v = r.suggested[key];
          if (v === undefined || v === null) delete answers[key];
          else {
            (answers as Record<string, unknown>)[key] = v;
            prefilled.push(key);
          }
        }
        return {
          detect: {
            companyName: r.companyName,
            industry: r.industry,
            confidence: r.confidence,
            source: r.source,
          },
          industry: s.industryEdited ? s.industry : r.industry,
          answers,
          prefilled,
        };
      }),
    addInvites: (emails) =>
      set((s) => {
        const seen = new Set(s.invites.map((e) => e.toLowerCase()));
        const added = emails.filter((e) => {
          const k = e.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        return { invites: [...s.invites, ...added] };
      }),
    removeInvite: (email) => set((s) => ({ invites: without(s.invites, email) })),
    setAwaitingSignIn: (awaitingSignIn) => set({ awaitingSignIn }),
    request: () => {
      const s = get();
      return {
        clientType: s.clientType ?? 'other',
        companyName: s.companyName.trim(),
        industry: s.industry.trim(),
        answers: s.answers,
        invites: s.invites,
      };
    },
    reset: () => set(emptyDraft()),
  }));

  // Persist the draft (data fields only) on every change.
  store.subscribe((s) => {
    const draft: Draft = {
      step: s.step,
      clientType: s.clientType,
      companyName: s.companyName,
      industry: s.industry,
      industryEdited: s.industryEdited,
      detect: s.detect,
      answers: s.answers,
      touched: s.touched,
      prefilled: s.prefilled,
      invites: s.invites,
      awaitingSignIn: s.awaitingSignIn,
    };
    const json = JSON.stringify(draft);
    writeItem('session', DRAFT_KEY, json);
    if (s.awaitingSignIn) writeItem('local', RESUME_KEY, json);
    else removeItem('local', RESUME_KEY);
  });
  return store;
}

export type WizardStore = ReturnType<typeof createWizardStore>;

/** Forget the draft everywhere (after Create). */
export function clearDraft(): void {
  removeItem('session', DRAFT_KEY);
  removeItem('local', RESUME_KEY);
}

export const useWizardState = <T>(store: WizardStore, pick: (s: WizardState) => T): T =>
  useStore(store, pick);
