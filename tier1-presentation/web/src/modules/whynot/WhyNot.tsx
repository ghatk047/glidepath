import { useId, useState } from 'react';
import type { ForcedDecision, ScenarioId, TenantSlug, VariableDef } from '@glidepath/api-contract';
import { Slider } from '@glidepath/ui/inputs/slider';
import { Toggle } from '@glidepath/ui/inputs/controls';
import { useBindContext } from '../../bind';
import { COPY, LEVEL_STEP } from './copy';
import { WhyNotStyles } from './styles';
import { useWhyNot, type WhyNotAsk } from './useWhyNot';

/** What the user would rather have, picked on a row: one input (its registry range) or a lever (0 = off .. 1 = at its cap). */
export type WhyNotTarget =
  | { readonly kind: 'cell'; readonly cell: string; readonly label: string; readonly def: VariableDef; readonly now: number }
  | { readonly kind: 'lever'; readonly lever: string; readonly label: string };

export interface WhyNotProps {
  readonly plan: WhyNotAsk;
  readonly target: WhyNotTarget;
}

const isSwitch = (d: VariableDef): boolean => d.type === 'bool' || (d.min === 0 && d.max === 1 && d.step === 1);

function Picker({ target, value, onChange }: { target: WhyNotTarget; value: number; onChange(v: number): void }) {
  if (target.kind === 'lever') {
    return (
      <Slider label={target.label} value={value} min={0} max={1} step={LEVEL_STEP} unit="%" onPreview={onChange} onCommit={onChange} />
    );
  }
  const d = target.def;
  if (isSwitch(d)) {
    return (
      <label className="gp-wn-switch">
        <span>{target.label}</span>
        <Toggle label={target.label} value={value >= 1} onChange={(on) => onChange(on ? 1 : 0)} />
      </label>
    );
  }
  return (
    <Slider
      label={target.label}
      value={value}
      min={d.min ?? 0}
      max={d.max ?? Math.max(1, target.now)}
      step={d.step ?? 1}
      unit={d.unit}
      percentScale={d.percentScale}
      onPreview={onChange}
      onCommit={onChange}
    />
  );
}

function Card({ plan, target, tenant, scenarioId, onClose }: WhyNotProps & { tenant: TenantSlug; scenarioId: ScenarioId; onClose(): void }) {
  const why = useWhyNot(tenant, scenarioId, plan);
  const start = target.kind === 'cell' ? (target.def.min ?? 0) : 0;
  const [value, setValue] = useState(start);
  const forced: ForcedDecision =
    target.kind === 'cell'
      ? { kind: 'cell', cell: target.cell as never, value }
      : { kind: 'lever', lever: target.lever as never, level: value };
  const d = why.detail;
  const title = useId();
  return (
    <div className="gp-wn-card" role="dialog" aria-labelledby={title} data-testid="why-not-card" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <span id={title} className="gp-wn-sr">
        {COPY.title}
      </span>
      <Picker target={target} value={value} onChange={setValue} />
      <div className="gp-wn-actions">
        <button type="button" className="gp-wn-btn" data-primary="" disabled={why.busy} onClick={() => void why.ask(forced)}>
          {why.busy ? COPY.running : COPY.run}
        </button>
        <button type="button" className="gp-wn-btn" onClick={onClose}>
          {COPY.close}
        </button>
      </div>
      {why.error && (
        <p className="gp-wn-problem" role="alert">
          {why.error}
        </p>
      )}
      {d && (
        <div className="gp-wn-result" data-possible={d.possible} aria-live="polite">
          <p className="gp-wn-line" data-testid="why-not-sentence">
            {d.sentence}
          </p>
          {d.possible && d.rows.length > 0 && (
            <table className="gp-wn-table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="gp-wn-sr">Figure</span>
                  </th>
                  <th scope="col">{COPY.now}</th>
                  <th scope="col">{COPY.alt}</th>
                  <th scope="col">{COPY.change}</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id} data-row={r.id}>
                    <th scope="row">{r.label}</th>
                    <td>{r.originalText}</td>
                    <td>{r.alternativeText}</td>
                    <td data-delta={r.delta ?? undefined}>{r.deltaText}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="gp-wn-actions">
            <button type="button" className="gp-wn-btn" data-primary="" disabled={!d.possible || why.saving} onClick={why.save}>
              {why.saving ? COPY.saving : COPY.use}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A subtle "Why not?" on a decision row of a solver result: opens a picker (on/off or a slider over the registry
 * range), tier 2 re-solves with that decision forced and answers in one line with the figures that change.
 */
export function WhyNot({ plan, target }: WhyNotProps) {
  const { tenant, scenarioId } = useBindContext();
  const [open, setOpen] = useState(false);
  return (
    <span className="gp-wn">
      <WhyNotStyles />
      <button type="button" className="gp-wn-open" aria-expanded={open} aria-haspopup="dialog" aria-label={`${COPY.open} ${target.label}`} onClick={() => setOpen((o) => !o)}>
        {COPY.open}
      </button>
      {open && <Card plan={plan} target={target} tenant={tenant} scenarioId={scenarioId} onClose={() => setOpen(false)} />}
    </span>
  );
}
