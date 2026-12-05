import { useEffect, useId, useState, type ReactNode } from 'react';
import { CLIENT_TYPES, type OnboardingAnswers } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import {
  CLIENT_TYPE_LABEL,
  COPY,
  MULTINATIONAL,
  REGION_OPTIONS,
  SOURCING_OPTIONS,
  STEP_IDS,
  type StepId,
} from './copy';
import { EmailChips } from './EmailChips';
import { useWizardState, type AnswerKey, type WizardState, type WizardStore } from './store';

/**
 * The six questions of the wizard (ONB-06), one per screen. Each step reads and writes the draft store;
 * nothing here computes a business value: numbers are what the user typed or what detect suggested.
 */

/** Whether the step's own required answer is there (Next is enabled). */
export function stepComplete(
  s: Pick<WizardState, 'clientType' | 'companyName' | 'industry'>,
  step: StepId,
): boolean {
  if (step === 'client') return s.clientType !== null;
  if (step === 'company') return s.companyName.trim() !== '';
  if (step === 'industry') return s.industry.trim() !== '';
  return true;
}

/** The furthest step reachable: every required answer before it is given. */
export function reachable(
  s: Pick<WizardState, 'clientType' | 'companyName' | 'industry'>,
  step: StepId,
): boolean {
  const i = STEP_IDS.indexOf(step);
  return STEP_IDS.slice(0, i).every((p) => stepComplete(s, p));
}

function DetectedChip({ confidence, keywords }: { confidence: number; keywords: boolean }) {
  return (
    <span className="gp-chip-x" data-tone="accent" data-detected="">
      <span className="gp-dot-x" aria-hidden="true" />
      {`${keywords ? COPY.detectedKeywords : COPY.detected} · ${fmt.pct(confidence, { digits: 0 })} ${COPY.confidence}`}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// 1 · client type
// ---------------------------------------------------------------------------------------------

export function StepClient({
  store,
  labelledBy,
  onPicked,
}: {
  store: WizardStore;
  labelledBy: string;
  onPicked(): void;
}) {
  const current = useWizardState(store, (s) => s.clientType);
  // The contract's client types (tier 2 data), in its display order; compact tiles, one pane, no scrolling.
  return (
    <div className="gp-onb-tiles" role="group" aria-labelledby={labelledBy} data-client-types={CLIENT_TYPES.length}>
      {CLIENT_TYPES.map(({ id: t, label }, i) => (
        <button
          key={t}
          type="button"
          className="gp-onb-tile"
          aria-pressed={current === t}
          data-client-type={t}
          title={label}
          data-autofocus={current === t || (current === null && i === 0) ? '' : undefined}
          onClick={() => {
            store.getState().setClientType(t);
            onPicked();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// 2 · company name (detect runs at the wizard level, debounced)
// ---------------------------------------------------------------------------------------------

export function StepCompany({ store, detecting }: { store: WizardStore; detecting: boolean }) {
  const id = useId();
  const name = useWizardState(store, (s) => s.companyName);
  const detect = useWizardState(store, (s) => s.detect);
  const industry = useWizardState(store, (s) => s.industry);
  const live =
    detect !== null && detect.companyName.trim().toLowerCase() === name.trim().toLowerCase();
  return (
    <>
      <div className="gp-field">
        <label htmlFor={id}>{COPY.companyName}</label>
        <input
          id={id}
          className="gp-input"
          data-size="xl"
          autoComplete="organization"
          value={name}
          data-autofocus=""
          aria-describedby={`${id}-detect`}
          onChange={(e) => store.getState().setCompanyName(e.target.value)}
        />
      </div>
      <div id={`${id}-detect`} className="gp-onb-detect" aria-live="polite">
        {detecting ? <span className="gp-chip-x">{COPY.detecting}</span> : null}
        {!detecting && live ? (
          <>
            <span className="gp-chip-x" data-tone="pos">
              {industry || detect.industry}
            </span>
            <DetectedChip confidence={detect.confidence} keywords={detect.source === 'keywords'} />
          </>
        ) : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// 3 · industry
// ---------------------------------------------------------------------------------------------

export function StepIndustry({ store, detecting }: { store: WizardStore; detecting: boolean }) {
  const id = useId();
  const industry = useWizardState(store, (s) => s.industry);
  const detect = useWizardState(store, (s) => s.detect);
  const edited = useWizardState(store, (s) => s.industryEdited);
  const fromDetect = detect !== null && industry === detect.industry;
  return (
    <>
      <div className="gp-field">
        <label htmlFor={id}>
          {COPY.industry}
          {fromDetect && !edited ? (
            <DetectedChip confidence={detect.confidence} keywords={detect.source === 'keywords'} />
          ) : null}
          {edited && detect !== null && !fromDetect ? (
            <span className="gp-chip-x">{COPY.edited}</span>
          ) : null}
        </label>
        <input
          id={id}
          className="gp-input"
          data-size="xl"
          value={industry}
          data-autofocus=""
          aria-required="true"
          onChange={(e) => store.getState().setIndustry(e.target.value)}
        />
      </div>
      <div className="gp-onb-detect" aria-live="polite">
        {detecting && industry === '' ? <span className="gp-chip-x">{COPY.detecting}</span> : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// 4 · size & footprint (all optional)
// ---------------------------------------------------------------------------------------------

/** Parses what the user typed; `null` = not a valid entry (shown invalid, not stored). */
const parseNumber = (text: string, integer: boolean): number | undefined | null => {
  const t = text.trim().replace(/[,_\s]/g, '');
  if (t === '') return undefined;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) return null;
  return n;
};

function NumberField({
  store,
  field,
  label,
  integer,
  autoFocus,
  onValidity,
}: {
  store: WizardStore;
  field: 'employees' | 'annualItSpend';
  label: string;
  integer: boolean;
  autoFocus?: boolean;
  onValidity(field: string, ok: boolean): void;
}) {
  const id = useId();
  const value = useWizardState(store, (s) => s.answers[field]);
  const prefilled = useWizardState(store, (s) => s.prefilled.includes(field));
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const parsed = parseNumber(text, integer);
  // detect may fill the value while the field shows something else: follow it when untouched
  useEffect(() => {
    if (parseNumber(text, integer) !== value) setText(value === undefined ? '' : String(value));
    // only an outside change of the value (detect) re-syncs the text
  }, [value]);
  useEffect(() => onValidity(field, parsed !== null), [field, parsed, onValidity]);
  return (
    <div className="gp-field">
      <label htmlFor={id}>
        {label}
        {prefilled ? <DetectedTag /> : null}
      </label>
      <input
        id={id}
        className="gp-input"
        inputMode={integer ? 'numeric' : 'decimal'}
        value={text}
        data-autofocus={autoFocus ? '' : undefined}
        aria-invalid={parsed === null || undefined}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseNumber(e.target.value, integer);
          if (n !== null) store.getState().setAnswer(field, n);
        }}
      />
    </div>
  );
}

const DetectedTag = () => (
  <span className="gp-chip-x" data-tone="accent" data-detected="">
    {COPY.detected}
  </span>
);

function FieldGroup({
  label,
  prefilled,
  className,
  children,
}: {
  label: string;
  prefilled: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className={`gp-field ${className ?? ''}`.trim()} role="group" aria-labelledby={id}>
      <span id={id} className="gp-field-label">
        {label}
        {prefilled ? <DetectedTag /> : null}
      </span>
      {children}
    </div>
  );
}

export function StepSize({
  store,
  onValidity,
}: {
  store: WizardStore;
  onValidity(field: string, ok: boolean): void;
}) {
  const answers = useWizardState(store, (s) => s.answers);
  const prefilled = useWizardState(store, (s) => s.prefilled);
  const set = <K extends AnswerKey>(k: K, v: OnboardingAnswers[K] | undefined) =>
    store.getState().setAnswer(k, v);
  const regions = answers.regions ?? [];
  const regionChoices = [
    ...REGION_OPTIONS,
    ...regions.filter((r) => !(REGION_OPTIONS as readonly string[]).includes(r)),
  ];
  const cloudId = useId();
  return (
    <div className="gp-onb-grid">
      <NumberField
        store={store}
        field="employees"
        label={COPY.employees}
        integer
        autoFocus
        onValidity={onValidity}
      />
      <NumberField
        store={store}
        field="annualItSpend"
        label={COPY.itSpend}
        integer={false}
        onValidity={onValidity}
      />
      <div className="gp-field">
        <label htmlFor={cloudId}>
          {COPY.cloudShare}
          {prefilled.includes('cloudShare') ? <DetectedTag /> : null}
        </label>
        <div className="gp-onb-range">
          <input
            id={cloudId}
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={answers.cloudShare ?? 0}
            data-unset={answers.cloudShare === undefined || undefined}
            aria-valuetext={
              answers.cloudShare === undefined
                ? COPY.cloudUnset
                : fmt.pct(answers.cloudShare, { digits: 0 })
            }
            onChange={(e) => set('cloudShare', Number(e.target.value))}
          />
          <output htmlFor={cloudId}>
            {answers.cloudShare === undefined
              ? COPY.cloudUnset
              : fmt.pct(answers.cloudShare, { digits: 0 })}
          </output>
          {answers.cloudShare !== undefined ? (
            <button
              type="button"
              className="gp-btn"
              data-variant="ghost"
              onClick={() => set('cloudShare', undefined)}
            >
              {COPY.clear}
            </button>
          ) : null}
        </div>
      </div>
      <FieldGroup label={COPY.sourcing} prefilled={prefilled.includes('sourcingModel')}>
        <div className="gp-onb-pills">
          {[
            ...SOURCING_OPTIONS,
            ...(answers.sourcingModel &&
            !(SOURCING_OPTIONS as readonly string[]).includes(answers.sourcingModel)
              ? [answers.sourcingModel]
              : []),
          ].map((o) => (
            <button
              key={o}
              type="button"
              className="gp-onb-pill"
              aria-pressed={answers.sourcingModel === o}
              onClick={() => set('sourcingModel', answers.sourcingModel === o ? undefined : o)}
            >
              {o}
            </button>
          ))}
        </div>
      </FieldGroup>
      <FieldGroup
        label={COPY.regions}
        prefilled={prefilled.includes('regions')}
        className="gp-span2"
      >
        <div className="gp-onb-pills">
          {regionChoices.map((r) => {
            const on = regions.includes(r);
            return (
              <button
                key={r}
                type="button"
                className="gp-onb-pill"
                aria-pressed={on}
                data-region={r}
                onClick={() => {
                  // Multinational stands for every region: it replaces the individual ones, and picking a region
                  // replaces it.
                  const next = on
                    ? regions.filter((x) => x !== r)
                    : r === MULTINATIONAL
                      ? [r]
                      : [...regions.filter((x) => x !== MULTINATIONAL), r];
                  set('regions', next.length ? next : undefined);
                }}
              >
                {r}
              </button>
            );
          })}
        </div>
      </FieldGroup>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// 5 · team access
// ---------------------------------------------------------------------------------------------

export function StepTeam({
  store,
  pending,
  onPending,
  invalid,
  onInvalid,
}: {
  store: WizardStore;
  pending: string;
  onPending(t: string): void;
  invalid: readonly string[];
  onInvalid(v: string[]): void;
}) {
  const id = useId();
  const invites = useWizardState(store, (s) => s.invites);
  return (
    <>
      <div className="gp-field">
        <label htmlFor={id}>{COPY.invites}</label>
        <EmailChips
          id={id}
          emails={invites}
          onAdd={(e) => store.getState().addInvites(e)}
          onRemove={(e) => store.getState().removeInvite(e)}
          pending={pending}
          onPending={onPending}
          invalid={invalid}
          onInvalid={onInvalid}
          describedBy={invalid.length ? `${id}-bad` : undefined}
        />
      </div>
      {invalid.length ? (
        <div id={`${id}-bad`} className="gp-onb-bad" role="alert">
          {invalid.map((v) => (
            <span key={v} className="gp-chip-x" data-tone="warn" data-invalid={v}>
              {COPY.invalidEmail(v)}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// answers as text (review rows, rail previews and the tape)
// ---------------------------------------------------------------------------------------------

export interface AnswerLine {
  key: string;
  step: StepId;
  label: string;
  value: string | null;
  wide?: boolean;
}

export function answerLines(
  s: Pick<WizardState, 'clientType' | 'companyName' | 'industry' | 'answers' | 'invites'>,
): AnswerLine[] {
  const a = s.answers;
  return [
    {
      key: 'clientType',
      step: 'client',
      label: 'Client',
      value: s.clientType ? CLIENT_TYPE_LABEL[s.clientType] : null,
    },
    {
      key: 'companyName',
      step: 'company',
      label: COPY.companyName,
      value: s.companyName.trim() || null,
    },
    { key: 'industry', step: 'industry', label: COPY.industry, value: s.industry.trim() || null },
    {
      key: 'employees',
      step: 'size',
      label: COPY.employees,
      value: a.employees === undefined ? null : fmt.fte(a.employees),
    },
    {
      key: 'annualItSpend',
      step: 'size',
      label: COPY.itSpendShort,
      value: a.annualItSpend === undefined ? null : fmt.money(a.annualItSpend),
    },
    {
      key: 'cloudShare',
      step: 'size',
      label: COPY.cloudShare,
      value: a.cloudShare === undefined ? null : fmt.pct(a.cloudShare, { digits: 0 }),
    },
    { key: 'sourcingModel', step: 'size', label: COPY.sourcing, value: a.sourcingModel ?? null },
    {
      key: 'regions',
      step: 'size',
      label: COPY.regions,
      value: a.regions?.length ? a.regions.join(', ') : null,
      wide: true,
    },
    {
      key: 'invites',
      step: 'team',
      label: 'Team',
      value: s.invites.length ? s.invites.join(', ') : COPY.noInvites,
      wide: true,
    },
  ];
}

export function StepReview({ store }: { store: WizardStore }) {
  const state = useWizardState(store, (s) => s);
  const lines = answerLines(state);
  return (
    <ul className="gp-onb-review" data-review="">
      {lines
        .filter(
          (l) => l.value !== null || ['clientType', 'companyName', 'industry'].includes(l.key),
        )
        .map((l) => (
          <li key={l.key} className={l.wide ? 'gp-span2' : undefined}>
            <button
              type="button"
              className="gp-onb-row"
              data-answer={l.key}
              aria-label={`${COPY.edit(l.label)}: ${l.value ?? COPY.required}`}
              onClick={() => store.getState().go(l.step)}
            >
              <span className="gp-onb-row-k">{l.label}</span>
              <span className="gp-onb-row-v" data-empty={l.value === null || undefined}>
                {l.value ?? COPY.required}
              </span>
            </button>
          </li>
        ))}
    </ul>
  );
}
