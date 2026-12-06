import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  CLIENT_TYPES,
  HORIZON_YEARS_MAX,
  ONBOARDING_UPLOAD_KIND_LABEL,
  ONBOARDING_UPLOAD_KINDS,
  ONBOARDING_UPLOAD_MAX_FILES,
  type OnboardingAnswers,
  type OnboardingUploadKind,
} from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import {
  CLIENT_TYPE_LABEL,
  COPY,
  DEPTH,
  FILES,
  MULTINATIONAL,
  REGION_OPTIONS,
  REVENUE_BAND_OPTIONS,
  SOURCING_OPTIONS,
  type StepId,
} from './copy';
import { EmailChips } from './EmailChips';
import {
  useWizardState,
  visibleSteps,
  type AnswerKey,
  type Depth,
  type WizardState,
  type WizardStore,
} from './store';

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

/** The furthest step reachable: every required answer before it on this draft's path is given. */
export function reachable(
  s: Pick<WizardState, 'clientType' | 'companyName' | 'industry'> & { depth?: Depth | null },
  step: StepId,
): boolean {
  const steps = visibleSteps(s.depth ?? null);
  const i = steps.indexOf(step);
  return i >= 0 && steps.slice(0, i).every((p) => stepComplete(s, p));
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
    <div
      className="gp-onb-tiles"
      role="group"
      aria-labelledby={labelledBy}
      data-client-types={CLIENT_TYPES.length}
    >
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

type NumberAnswer =
  | 'employees'
  | 'annualItSpend'
  | 'countries'
  | 'sites'
  | 'itEmployees'
  | 'itContractors'
  | 'horizonYears';

/** `null` when the entry is outside `min..max` (a form check; tier 2 validates the request again). */
const bounded = (
  n: number | undefined | null,
  min = 0,
  max = Infinity,
): number | undefined | null => (n === undefined || n === null ? n : n < min || n > max ? null : n);

function NumberField({
  store,
  field,
  label,
  integer,
  autoFocus,
  min,
  max,
  onValidity,
}: {
  store: WizardStore;
  field: NumberAnswer;
  label: string;
  integer: boolean;
  autoFocus?: boolean;
  /** Smallest valid entry (default 0). */
  min?: number;
  /** Largest valid entry. */
  max?: number;
  onValidity(field: string, ok: boolean): void;
}) {
  const id = useId();
  const value = useWizardState(store, (s) => s.answers[field]);
  const prefilled = useWizardState(store, (s) => s.prefilled.includes(field));
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const parsed = bounded(parseNumber(text, integer), min, max);
  // detect may fill the value while the field shows something else: follow it when untouched
  useEffect(() => {
    if (parseNumber(text, integer) !== value) setText(value === undefined ? '' : String(value));
    // only an outside change of the value (detect) re-syncs the text
  }, [value]);
  useEffect(() => onValidity(field, parsed !== null), [field, parsed, onValidity]);
  // a field that leaves the screen no longer blocks Next
  useEffect(() => () => onValidity(field, true), [field, onValidity]);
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
          const n = bounded(parseNumber(e.target.value, integer), min, max);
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
// depth: a few more questions, or straight to the review (UAT-03)
// ---------------------------------------------------------------------------------------------

export function StepDepth({ store, labelledBy }: { store: WizardStore; labelledBy: string }) {
  const depth = useWizardState(store, (s) => s.depth);
  const choices: { id: Depth; title: string; line: string }[] = [
    { id: 'more', title: DEPTH.more, line: DEPTH.moreLine },
    { id: 'now', title: DEPTH.now, line: DEPTH.nowLine },
  ];
  return (
    <div className="gp-onb-depth" role="group" aria-labelledby={labelledBy}>
      {choices.map((c, i) => (
        <button
          key={c.id}
          type="button"
          className="gp-onb-choice"
          data-depth={c.id}
          aria-pressed={depth === c.id}
          data-autofocus={depth === c.id || (depth === null && i === 0) ? '' : undefined}
          onClick={() => store.getState().chooseDepth(c.id)}
        >
          <span className="gp-onb-choice-t">{c.title}</span>
          <span className="gp-onb-choice-l">{c.line}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// the deeper questions: business, technology, goals (all optional)
// ---------------------------------------------------------------------------------------------

type ChipAnswer = 'businessUnits' | 'platforms' | 'cloudProviders' | 'outsourcingPartners';

/** Free-text chips: type a label, Enter or comma adds it; each chip removes itself. */
function ChipsField({
  store,
  field,
  label,
  hint,
  autoFocus,
  className,
}: {
  store: WizardStore;
  field: ChipAnswer;
  label: string;
  hint?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const id = useId();
  const chips = useWizardState(store, (s) => s.answers[field]) ?? [];
  const [text, setText] = useState('');
  const add = () => {
    const parts = text
      .split(/[,;\n]/)
      .map((p) => p.trim())
      .filter((p) => p !== '' && !chips.some((c) => c.toLowerCase() === p.toLowerCase()));
    setText('');
    if (parts.length) store.getState().setAnswer(field, [...chips, ...parts]);
  };
  return (
    <div className={`gp-field ${className ?? ''}`.trim()}>
      <label htmlFor={id}>{label}</label>
      <div className="gp-onb-mails" data-chips={field}>
        <ul>
          {chips.map((c) => (
            <li key={c} className="gp-onb-mail">
              {c}
              <button
                type="button"
                aria-label={COPY.removeChip(c)}
                onClick={() => {
                  const next = chips.filter((x) => x !== c);
                  store.getState().setAnswer(field, next.length ? next : undefined);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <input
          id={id}
          value={text}
          placeholder={hint ?? COPY.chipPlaceholder}
          data-autofocus={autoFocus ? '' : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              if (text.trim() === '') return;
              // Enter adds the chip instead of moving to the next step
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && text === '' && chips.length) {
              const next = chips.slice(0, -1);
              store.getState().setAnswer(field, next.length ? next : undefined);
            }
          }}
        />
      </div>
    </div>
  );
}

function TextField({
  store,
  field,
  label,
}: {
  store: WizardStore;
  field: 'hqCountry';
  label: string;
}) {
  const id = useId();
  const value = useWizardState(store, (s) => s.answers[field]) ?? '';
  return (
    <div className="gp-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="gp-input"
        value={value}
        autoComplete="country-name"
        onChange={(e) =>
          store
            .getState()
            .setAnswer(field, e.target.value.trim() === '' ? undefined : e.target.value)
        }
      />
    </div>
  );
}

export function StepBusiness({
  store,
  onValidity,
}: {
  store: WizardStore;
  onValidity(field: string, ok: boolean): void;
}) {
  const band = useWizardState(store, (s) => s.answers.revenueBand);
  const set = (v: string | undefined) => store.getState().setAnswer('revenueBand', v);
  return (
    <div className="gp-onb-grid">
      <FieldGroup label={COPY.revenueBand} prefilled={false} className="gp-span2">
        <div className="gp-onb-pills">
          {REVENUE_BAND_OPTIONS.map((o, i) => (
            <button
              key={o}
              type="button"
              className="gp-onb-pill"
              aria-pressed={band === o}
              data-revenue-band={o}
              data-autofocus={i === 0 ? '' : undefined}
              onClick={() => set(band === o ? undefined : o)}
            >
              {o}
            </button>
          ))}
        </div>
      </FieldGroup>
      <TextField store={store} field="hqCountry" label={COPY.hqCountry} />
      <NumberField
        store={store}
        field="countries"
        label={COPY.countries}
        integer
        min={1}
        onValidity={onValidity}
      />
      <NumberField
        store={store}
        field="sites"
        label={COPY.sites}
        integer
        min={1}
        onValidity={onValidity}
      />
      <div />
      <ChipsField
        store={store}
        field="businessUnits"
        label={COPY.businessUnits}
        hint={COPY.businessUnitsHint}
        className="gp-span2"
      />
    </div>
  );
}

export function StepTech({
  store,
  onValidity,
}: {
  store: WizardStore;
  onValidity(field: string, ok: boolean): void;
}) {
  return (
    <div className="gp-onb-grid">
      <ChipsField
        store={store}
        field="platforms"
        label={COPY.platforms}
        autoFocus
        className="gp-span2"
      />
      <ChipsField store={store} field="cloudProviders" label={COPY.cloudProviders} />
      <ChipsField store={store} field="outsourcingPartners" label={COPY.outsourcingPartners} />
      <NumberField
        store={store}
        field="itEmployees"
        label={COPY.itEmployees}
        integer
        onValidity={onValidity}
      />
      <NumberField
        store={store}
        field="itContractors"
        label={COPY.itContractors}
        integer
        onValidity={onValidity}
      />
    </div>
  );
}

/** Target savings typed as a percent, kept as a fraction (contract `savingsAmbition`). */
function PercentField({
  store,
  onValidity,
}: {
  store: WizardStore;
  onValidity(field: string, ok: boolean): void;
}) {
  const id = useId();
  const value = useWizardState(store, (s) => s.answers.savingsAmbition);
  const [text, setText] = useState(
    value === undefined ? '' : String(Math.round(value * 1000) / 10),
  );
  const pct = bounded(parseNumber(text, false), 0, 100);
  useEffect(() => onValidity('savingsAmbition', pct !== null), [pct, onValidity]);
  useEffect(() => () => onValidity('savingsAmbition', true), [onValidity]);
  return (
    <div className="gp-field">
      <label htmlFor={id}>{COPY.savingsAmbition}</label>
      <input
        id={id}
        className="gp-input"
        inputMode="decimal"
        value={text}
        aria-invalid={pct === null || undefined}
        onChange={(e) => {
          setText(e.target.value);
          const n = bounded(parseNumber(e.target.value, false), 0, 100);
          if (n !== null)
            store.getState().setAnswer('savingsAmbition', n === undefined ? undefined : n / 100);
        }}
      />
    </div>
  );
}

export function StepGoals({
  store,
  onValidity,
}: {
  store: WizardStore;
  onValidity(field: string, ok: boolean): void;
}) {
  const id = useId();
  const initiatives = useWizardState(store, (s) => s.answers.initiatives) ?? '';
  return (
    <div className="gp-onb-grid">
      <div className="gp-field gp-span2">
        <label htmlFor={id}>{COPY.initiatives}</label>
        <textarea
          id={id}
          className="gp-input gp-onb-text"
          rows={4}
          maxLength={2000}
          value={initiatives}
          data-autofocus=""
          onChange={(e) =>
            store
              .getState()
              .setAnswer('initiatives', e.target.value.trim() === '' ? undefined : e.target.value)
          }
        />
      </div>
      <PercentField store={store} onValidity={onValidity} />
      <NumberField
        store={store}
        field="horizonYears"
        label={COPY.horizonYears}
        integer
        min={1}
        max={HORIZON_YEARS_MAX}
        onValidity={onValidity}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// files (UAT-03): spreadsheets that help the draft; tier 2 checks size and type
// ---------------------------------------------------------------------------------------------

const ACCEPT = '.xlsx,.csv';
const isTabular = (name: string): boolean => /\.(xlsx|csv)$/i.test(name);

export function StepFiles({
  store,
  maxBytes,
}: {
  store: WizardStore;
  maxBytes?: number | undefined;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const files = useWizardState(store, (s) => s.files);
  const [problems, setProblems] = useState<string[]>([]);
  const pick = (list: FileList | null) => {
    const all = [...(list ?? [])];
    const wrong = all.filter((f) => !isTabular(f.name));
    const left = store.getState().addFiles(all.filter((f) => isTabular(f.name)));
    setProblems([
      ...wrong.map((f) => FILES.wrongType(f.name)),
      ...(left.length ? [FILES.full(ONBOARDING_UPLOAD_MAX_FILES)] : []),
    ]);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="gp-onb-files" data-files={files.length}>
      <div className="gp-onb-files-pick">
        <input
          ref={input}
          id={id}
          type="file"
          accept={ACCEPT}
          multiple
          className="gp-onb-file-input"
          tabIndex={-1}
          aria-label={FILES.choose}
          onChange={(e) => pick(e.target.files)}
        />
        <button
          type="button"
          className="gp-btn"
          data-autofocus=""
          disabled={files.length >= ONBOARDING_UPLOAD_MAX_FILES}
          onClick={() => input.current?.click()}
        >
          {FILES.choose}
        </button>
        <span className="gp-note-x">
          {`${FILES.drop} ${FILES.files(ONBOARDING_UPLOAD_MAX_FILES)}${maxBytes ? ` · ${fmt.bytes(maxBytes)}` : ''}`}
        </span>
      </div>
      {files.length ? (
        <ul className="gp-onb-file-list">
          {files.map((f) => (
            <li key={f.id} className="gp-onb-file" data-file={f.file.name}>
              <span className="gp-onb-file-name" title={f.file.name}>
                {f.file.name}
              </span>
              <span className="gp-onb-file-size">{fmt.bytes(f.file.size)}</span>
              <label className="gp-onb-file-kind">
                <span>{FILES.kind}</span>
                <select
                  className="gp-input"
                  value={f.kind}
                  onChange={(e) =>
                    store.getState().setFileKind(f.id, e.target.value as OnboardingUploadKind)
                  }
                >
                  {ONBOARDING_UPLOAD_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {ONBOARDING_UPLOAD_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="gp-btn"
                data-variant="ghost"
                aria-label={FILES.remove(f.file.name)}
                onClick={() => store.getState().removeFile(f.id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="gp-note-x">{FILES.none}</p>
      )}
      {problems.length ? (
        <div className="gp-onb-bad" role="alert">
          {problems.map((p) => (
            <span key={p} className="gp-chip-x" data-tone="warn">
              {p}
            </span>
          ))}
        </div>
      ) : null}
      <p className="gp-note-x" data-files-note="">
        {FILES.reattach}
      </p>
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

const joined = (items: readonly string[] | undefined): string | null =>
  items?.length ? items.join(', ') : null;
const STEP_FILES_LABEL = 'Files';

export function answerLines(
  s: Pick<WizardState, 'clientType' | 'companyName' | 'industry' | 'answers' | 'invites'> & {
    files?: WizardState['files'];
  },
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
    { key: 'revenueBand', step: 'business', label: COPY.revenueBand, value: a.revenueBand ?? null },
    {
      key: 'hqCountry',
      step: 'business',
      label: COPY.hqCountry,
      value: a.hqCountry?.trim() || null,
    },
    {
      key: 'countries',
      step: 'business',
      label: COPY.countries,
      value: a.countries === undefined ? null : fmt.fte(a.countries),
    },
    {
      key: 'sites',
      step: 'business',
      label: COPY.sitesShort,
      value: a.sites === undefined ? null : fmt.fte(a.sites),
    },
    {
      key: 'businessUnits',
      step: 'business',
      label: COPY.businessUnits,
      value: joined(a.businessUnits),
      wide: true,
    },
    {
      key: 'platforms',
      step: 'tech',
      label: COPY.platforms,
      value: joined(a.platforms),
      wide: true,
    },
    {
      key: 'cloudProviders',
      step: 'tech',
      label: COPY.cloudProviders,
      value: joined(a.cloudProviders),
    },
    {
      key: 'outsourcingPartners',
      step: 'tech',
      label: COPY.outsourcingPartners,
      value: joined(a.outsourcingPartners),
    },
    {
      key: 'itEmployees',
      step: 'tech',
      label: COPY.itEmployees,
      value: a.itEmployees === undefined ? null : fmt.fte(a.itEmployees),
    },
    {
      key: 'itContractors',
      step: 'tech',
      label: COPY.itContractors,
      value: a.itContractors === undefined ? null : fmt.fte(a.itContractors),
    },
    {
      key: 'initiatives',
      step: 'goals',
      label: COPY.initiatives,
      value: a.initiatives?.trim() || null,
      wide: true,
    },
    {
      key: 'savingsAmbition',
      step: 'goals',
      label: COPY.savingsShort,
      value: a.savingsAmbition === undefined ? null : fmt.pct(a.savingsAmbition, { digits: 0 }),
    },
    {
      key: 'horizonYears',
      step: 'goals',
      label: COPY.horizonShort,
      value: a.horizonYears === undefined ? null : COPY.years(a.horizonYears),
    },
    {
      key: 'files',
      step: 'files',
      label: STEP_FILES_LABEL,
      value: s.files?.length ? s.files.map((f) => f.file.name).join(', ') : null,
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
  // files picked before a sign-in round trip are gone (memory only): say so and offer the files step
  const attached = new Set(state.files.map((f) => f.file.name));
  const missing = state.fileNames.filter((n) => !attached.has(n));
  return (
    <>
      {missing.length ? (
        <div className="gp-onb-missing" role="alert" data-files-missing={missing.length}>
          <span>{FILES.missing(missing)}</span>
          <button
            type="button"
            className="gp-btn"
            data-variant="ghost"
            onClick={() => store.getState().go('files')}
          >
            {FILES.attach}
          </button>
        </div>
      ) : null}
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
    </>
  );
}
