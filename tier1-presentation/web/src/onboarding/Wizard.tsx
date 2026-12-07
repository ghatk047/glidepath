import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ApiError, problemTypes } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { dataKeys, useApiClient, useServerState } from '../data';
import { isSignedOut, signedIn, type SignInService } from './auth';
import { COPY, FILES, STEP_HINT, STEP_LABEL, STEP_QUESTION, type StepId } from './copy';
import { uploadsOf } from './files';
import { ReviewEstimate } from './Estimate';
import { PublicFrame } from './Frame';
import { SignIn } from './SignIn';
import {
  StepBusiness,
  StepClient,
  StepCompany,
  StepDepth,
  StepFiles,
  StepGoals,
  StepIndustry,
  StepReview,
  StepSize,
  StepTeam,
  StepTech,
  answerLines,
  reachable,
  stepComplete,
} from './Steps';
import { clearDraft, createWizardStore, useWizardState, visibleSteps, type WizardStore } from './store';
import { splitEmails } from './EmailChips';
import { isEmail } from './SignIn';

/** How long the company name rests before detect is asked (ms). A UI timing, not a business value. */
export const DETECT_DEBOUNCE_MS = 450;

export interface WizardProps {
  signIn: SignInService;
  /** The draft store; default restores the saved draft (sessionStorage). Tests pass their own. */
  store?: WizardStore;
  detectDelayMs?: number;
}

/**
 * Debounced industry detect: when the company name rests, ask tier 2 for the industry and suggested
 * answers. Never blocks: a failure (signed out, offline) or `source: 'none'` simply detects nothing.
 * A newer name aborts the call in flight.
 */
function useDetect(store: WizardStore, delay: number): boolean {
  const client = useApiClient();
  const name = useWizardState(store, (s) => s.companyName.trim());
  const clientType = useWizardState(store, (s) => s.clientType);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = store.getState().detect;
    if (name.length < 2 || d?.companyName.trim().toLowerCase() === name.toLowerCase()) {
      setBusy(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setBusy(true);
      client
        .onboardingDetect({
          body: { companyName: name, ...(clientType ? { clientType } : {}) },
          signal: ctrl.signal,
        })
        .then((r) => {
          if (!ctrl.signal.aborted) store.getState().applyDetect({ ...r, companyName: name });
        })
        .catch(() => undefined)
        .finally(() => {
          if (!ctrl.signal.aborted) setBusy(false);
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [client, store, name, clientType, delay]);
  return busy;
}

const detailOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : String(e);

/**
 * `/start` (ONB-06): a TurboTax-style setup. One question per screen with a progress rail and a running
 * tape of the answers; Back / Next keep every answer; Enter advances; the review step edits any answer
 * by jumping back to it. Create needs a session: signed out, it sends a sign-in link and resumes on the
 * review step (the draft is kept). Create posts `POST /api/onboarding` and opens the brewing screen.
 */
export default function Wizard({
  signIn,
  store: given,
  detectDelayMs = DETECT_DEBOUNCE_MS,
}: WizardProps) {
  const [store] = useState(() => given ?? createWizardStore());
  const client = useApiClient();
  const serverState = useServerState();
  const navigate = useNavigate();
  const state = useWizardState(store, (s) => s);
  const step = state.step;
  const detecting = useDetect(store, detectDelayMs);
  const qid = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);

  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>({});
  const onValidity = useCallback(
    (field: string, ok: boolean) =>
      setInvalidFields((m) => (m[field] === !ok ? m : { ...m, [field]: !ok })),
    [],
  );
  const [pendingEmail, setPendingEmail] = useState('');
  const [badEmails, setBadEmails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the address tier 2 names when this login may create no more companies (its tenantLimit problem)
  const [contact, setContact] = useState<string | null>(null);
  const [needSignIn, setNeedSignIn] = useState(false);

  // A draft that waited for a sign-in: back on the review step, signed in or asking again.
  useEffect(() => {
    if (!store.getState().awaitingSignIn) return;
    store.getState().go('review');
    let live = true;
    signedIn(client)
      .then((yes) => {
        if (!live) return;
        if (yes) store.getState().setAwaitingSignIn(false);
        else setNeedSignIn(true);
      })
      .catch(() => live && setNeedSignIn(true));
    return () => {
      live = false;
    };
  }, [store, client]);

  // Focus the step's first control when the step changes.
  useEffect(() => {
    const el = formRef.current?.querySelector<HTMLElement>('[data-autofocus]');
    el?.focus();
  }, [step]);

  // UAT-03: the deeper steps join the rail only on the longer path
  const steps = visibleSteps(state.depth);
  const index = Math.max(0, steps.indexOf(step));
  const fieldsOk = !Object.values(invalidFields).some(Boolean);
  const canNext =
    (step === 'review' ? reachable(state, 'review') : stepComplete(state, step)) &&
    fieldsOk &&
    (step !== 'depth' || state.depth !== null);

  const create = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setContact(null);
    // UAT-03: the picked files go with the request (base64); tier 2 checks size and type
    uploadsOf(store.getState().files)
      .then((uploads) =>
        client.onboardingCreate({ body: { ...store.getState().request(), ...(uploads.length ? { uploads } : {}) } }),
      )
      .then(async (result) => {
        clearDraft();
        await Promise.all([
          serverState.invalidate(dataKeys.tenants()),
          serverState.invalidate(dataKeys.me()),
        ]).catch(() => undefined);
        await navigate({ to: '/$tenant/brewing', params: { tenant: result.tenant.slug } });
      })
      .catch((e: unknown) => {
        setBusy(false);
        if (isSignedOut(e)) setNeedSignIn(true);
        else {
          setError(detailOf(e));
          if (e instanceof ApiError && e.problem.type === problemTypes.tenantLimit) setContact(e.problem.contactEmail ?? null);
        }
      });
  };

  const advance = () => {
    if (step === 'team' && pendingEmail.trim() !== '') {
      const parts = splitEmails(pendingEmail);
      const bad = parts.filter((p) => !isEmail(p));
      store.getState().addInvites(parts.filter(isEmail));
      setPendingEmail('');
      setBadEmails(bad);
      if (bad.length) return;
    }
    if (!canNext) return;
    if (step === 'review') create();
    else if (step === 'depth' && state.depth) store.getState().chooseDepth(state.depth);
    else store.getState().next();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    advance();
  };

  const lines = answerLines(state);
  const tape = lines.filter(
    (l) => l.value !== null && !(l.key === 'invites' && state.invites.length === 0),
  );
  const preview = (s: StepId): string | null => {
    if (s === 'size')
      return (
        lines
          .filter((l) => l.step === 'size' && l.value !== null)
          .map((l) => l.value)
          .join(' · ') || null
      );
    if (s === 'team') return state.invites.length ? COPY.inviteCount(state.invites.length) : null;
    if (s === 'files') return state.files.length ? FILES.files(state.files.length) : null;
    if (s === 'depth') return state.depth === 'more' ? COPY.depthMore : state.depth === 'now' ? COPY.depthNow : null;
    const own = lines.filter((l) => l.step === s && l.value !== null);
    return s === 'business' || s === 'tech' || s === 'goals' ? (own.length ? COPY.answered(own.length) : null) : (own[0]?.value ?? null);
  };

  return (
    <PublicFrame label={COPY.wizardLabel} className="gp-onb" glass={{ frameSampling: false }}>
      <ol
        className="gp-onb-rail"
        aria-label={COPY.railLabel}
        style={{ '--at': index / (steps.length - 1) } as CSSProperties}
        data-steps={steps.length}
      >
        {steps.map((s, i) => {
          const can = reachable(state, s);
          const value = preview(s);
          return (
            <li key={s}>
              <button
                type="button"
                className="gp-onb-step"
                data-step={s}
                data-state={i < index ? 'done' : i === index ? 'current' : 'todo'}
                aria-current={s === step ? 'step' : undefined}
                disabled={!can}
                onClick={() => store.getState().go(s)}
              >
                <span className="gp-onb-dot" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="gp-onb-step-text">
                  <span>{STEP_LABEL[s]}</span>
                  {value && s !== step ? <span className="gp-onb-step-val">{value}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="gp-onb-stage">
        <GlassPanel
          level={2}
          as="section"
          className="gp-onb-card"
          aria-labelledby={qid}
          data-onboarding-step={step}
        >
          <form key={step} ref={formRef} className="gp-onb-form" onSubmit={onSubmit} noValidate>
            <div className="gp-onb-head">
              <p className="gp-eyebrow-x">{`${index + 1} / ${steps.length} · ${STEP_LABEL[step]}`}</p>
              <h1 id={qid} className="gp-onb-q">
                {STEP_QUESTION[step]}
              </h1>
              <p className="gp-note-x">{STEP_HINT[step]}</p>
            </div>
            <div className="gp-onb-body">
              {step === 'client' ? (
                <StepClient
                  store={store}
                  labelledBy={qid}
                  onPicked={() => store.getState().next()}
                />
              ) : null}
              {step === 'company' ? <StepCompany store={store} detecting={detecting} /> : null}
              {step === 'industry' ? <StepIndustry store={store} detecting={detecting} /> : null}
              {step === 'size' ? <StepSize store={store} onValidity={onValidity} /> : null}
              {step === 'depth' ? <StepDepth store={store} labelledBy={qid} /> : null}
              {step === 'business' ? <StepBusiness store={store} onValidity={onValidity} /> : null}
              {step === 'tech' ? <StepTech store={store} onValidity={onValidity} /> : null}
              {step === 'goals' ? <StepGoals store={store} onValidity={onValidity} /> : null}
              {step === 'files' ? <StepFiles store={store} /> : null}
              {step === 'team' ? (
                <StepTeam
                  store={store}
                  pending={pendingEmail}
                  onPending={setPendingEmail}
                  invalid={badEmails}
                  onInvalid={setBadEmails}
                />
              ) : null}
              {step === 'review' ? <StepReview store={store} /> : null}
            </div>
            {step === 'review' ? <ReviewEstimate /> : null}
            {error ? (
              <p className="gp-alert-x" role="alert">
                {error}
                {contact ? (
                  <>
                    {' '}
                    <a data-contact-admin="" href={`mailto:${contact}?subject=${encodeURIComponent(COPY.contactSubject)}`}>
                      {COPY.contactAdmin}
                    </a>
                  </>
                ) : null}
              </p>
            ) : null}
            <div className="gp-onb-foot">
              <button
                type="button"
                className="gp-btn"
                data-variant="ghost"
                disabled={index === 0}
                onClick={() => store.getState().back()}
              >
                {COPY.back}
              </button>
              <div className="gp-onb-foot-r">
                {step === 'review' ? (
                  needSignIn ? null : (
                    <button
                      ref={createRef}
                      type="submit"
                      className="gp-btn"
                      data-variant="primary"
                      data-size="l"
                      data-onboarding-create=""
                      disabled={busy || !canNext}
                      aria-busy={busy || undefined}
                    >
                      {busy ? COPY.creating : COPY.create}
                    </button>
                  )
                ) : step === 'depth' && state.depth === null ? null : (
                  <button
                    type="submit"
                    className="gp-btn"
                    data-variant="primary"
                    disabled={!canNext}
                  >
                    {COPY.next}
                    <span className="gp-kbd-x" aria-hidden="true">
                      ↵
                    </span>
                  </button>
                )}
              </div>
            </div>
          </form>
          {step === 'review' && needSignIn ? (
            <SignIn
              service={signIn}
              autoFocus
              onSent={() => store.getState().setAwaitingSignIn(true)}
              onSignedIn={() => {
                store.getState().setAwaitingSignIn(false);
                setNeedSignIn(false);
                requestAnimationFrame(() => createRef.current?.focus());
              }}
            />
          ) : null}
        </GlassPanel>
      </div>

      <GlassPanel
        level={1}
        as="aside"
        padding="tight"
        className="gp-onb-tape"
        aria-label={COPY.tapeLabel}
        data-onboarding-tape=""
      >
        <span className="gp-onb-tape-k">{COPY.tapeLabel}</span>
        {tape.length ? (
          <ol>
            {tape.map((l) => (
              <li key={l.key}>
                <button
                  type="button"
                  data-tape={l.key}
                  aria-label={`${COPY.edit(l.label)}: ${l.value}`}
                  onClick={() => store.getState().go(l.step)}
                >
                  {l.key === 'invites' ? COPY.inviteCount(state.invites.length) : l.value}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <span className="gp-note-x">{COPY.tapeEmpty}</span>
        )}
      </GlassPanel>
    </PublicFrame>
  );
}
