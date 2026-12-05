import type { Dispatch, ReactNode } from 'react';
import type {
  BundleResponse,
  InputsResponse,
  MembersResponse,
  Scenario,
  TenantSlug,
} from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { Stepper } from '@glidepath/ui/inputs/controls';
import { parseNumber } from '@glidepath/ui/inputs/editable';
import { Slider } from '@glidepath/ui/inputs/slider';
import { COPY } from './copy';
import { intensityText, monthsText } from './format';
import { Overrides } from './Overrides';
import { INTENSITY, PHASING } from './params';
import { ViolationNote } from './parts';
import type { RecipeAction, RecipeDraft } from './recipe';
import { toneOf, type PlacedViolations } from './violations';

/** Typed months: whole numbers only (the contract's shift is an integer). */
const parseMonths = (text: string): number | null => {
  const n = parseNumber(text);
  return n !== null && Number.isInteger(n) ? n : null;
};

/** Longest name the field takes (a scenario bar chip shows far less). */
const NAME_MAX = 80;
const BASE_TICK =[{ label: 'B', value: INTENSITY.base }] as const;

export interface RecipePanelProps {
  tenant: TenantSlug;
  draft: RecipeDraft;
  dispatch: Dispatch<RecipeAction>;
  /** Scenarios a recipe may start from (tier 2's list, archived left out). */
  bases: readonly Scenario[];
  levers: readonly { key: string; label: string }[];
  bundle: BundleResponse | undefined;
  members: MembersResponse | undefined;
  inputs: InputsResponse | undefined;
  placed: PlacedViolations;
  canWrite: boolean;
  modeSwitch: ReactNode;
}

/** Left: base, levers, phasing, input overrides. A `fieldset` disables every control for a read-only role. */
export function RecipePanel(p: RecipePanelProps) {
  const { draft, dispatch, placed } = p;
  return (
    <GlassPanel
      as="section"
      span={4}
      className="gp-bd-recipe"
      header={{ label: COPY.recipe, labelAs: 'h2', status: p.modeSwitch }}
      loading={p.bases.length === 0}
    >
      {!p.canWrite && (
        <p className="gp-bd-note" role="note">
          {COPY.readOnly}
        </p>
      )}
      <fieldset className="gp-bd-fields" disabled={!p.canWrite}>
        <legend className="gp-bd-sr">{COPY.recipe}</legend>
        <div className="gp-bd-top">
          <label className="gp-bd-field">
            <span className="gp-bd-eyebrow">{COPY.base}</span>
            <select
              className="gp-bd-input"
              value={draft.base ?? ''}
              onChange={(e) => dispatch({ type: 'base', base: e.target.value })}
            >
              {p.bases.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shortLabel}
                </option>
              ))}
            </select>
          </label>
          <label className="gp-bd-field" data-tone={toneOf(placed.name)}>
            <span className="gp-bd-eyebrow">{COPY.name}</span>
            <input
              className="gp-bd-input"
              value={draft.name}
              placeholder={COPY.namePlaceholder}
              maxLength={NAME_MAX}
              onChange={(e) => dispatch({ type: 'name', name: e.target.value })}
            />
          </label>
          <div className="gp-bd-field gp-bd-phase" data-tone={toneOf(placed.phasing)}>
            <span className="gp-bd-eyebrow" aria-hidden="true">
              {COPY.phasing}
            </span>
            <Stepper
              label={COPY.phasing}
              value={draft.shift}
              step={PHASING.step}
              min={PHASING.min}
              max={PHASING.max}
              format={monthsText}
              parse={parseMonths}
              onChange={(months) => dispatch({ type: 'shift', months })}
            />
          </div>
        </div>
        <ViolationNote list={placed.name} />
        <ViolationNote list={placed.phasing} />
        <div className="gp-bd-scroll">
          <section className="gp-bd-section" aria-label={COPY.levers}>
            <div className="gp-bd-row-head">
              <h3 className="gp-bd-eyebrow">{COPY.levers}</h3>
              <button type="button" className="gp-bd-link" onClick={() => dispatch({ type: 'reset' })}>
                {COPY.resetAll}
              </button>
            </div>
            <ul className="gp-bd-levers">
              {p.levers.map((l) => {
                const k = draft.levers[l.key] ?? INTENSITY.base;
                const moved = draft.levers[l.key] !== undefined;
                const list = placed.levers[l.key];
                return (
                  <li key={l.key} className="gp-bd-lever" data-lever={l.key} data-moved={moved || undefined} data-tone={toneOf(list)}>
                    <Slider
                      label={l.label}
                      value={k}
                      min={INTENSITY.min}
                      max={INTENSITY.max}
                      step={INTENSITY.step}
                      unit="x"
                      ghosts={BASE_TICK}
                      format={intensityText}
                      onPreview={(v) => dispatch({ type: 'lever', lever: l.key, k: v })}
                      onCommit={(v) => dispatch({ type: 'lever', lever: l.key, k: v })}
                    />
                    <button
                      type="button"
                      className="gp-bd-icon"
                      aria-label={COPY.reset(l.label)}
                      disabled={!moved}
                      onClick={() => dispatch({ type: 'lever', lever: l.key, k: INTENSITY.base })}
                    >
                      ↺
                    </button>
                    <ViolationNote list={list} />
                  </li>
                );
              })}
            </ul>
          </section>
          {draft.base !== null && (
            <Overrides
              tenant={p.tenant}
              base={draft.base}
              rows={draft.overrides}
              bundle={p.bundle}
              members={p.members}
              inputs={p.inputs}
              violations={placed.overrides}
              dispatch={dispatch}
            />
          )}
        </div>
      </fieldset>
    </GlassPanel>
  );
}
