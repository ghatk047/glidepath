import type { ReactNode } from 'react';
import { useFlowStyles } from './styles';

export interface FlowStep {
  id: string;
  /** Short label (one or two words). */
  label: string;
  /** A step that cannot be reached yet. */
  disabled?: boolean;
}

export interface StepFlowProps {
  /** Accessible name of the step list. */
  label: string;
  steps: readonly FlowStep[];
  /** id of the current step. */
  current: string;
  /** A step was chosen (only steps up to the furthest reachable one can be). */
  onStep: (id: string) => void;
  /** The step's body. */
  children: ReactNode;
  /** The actions row under the body (back, next, add to plan). */
  footer?: ReactNode;
}

const CHECK = <path d="M5 12.5l4.5 4.5L19 7.5" />;

/**
 * StepFlow: the shared shell of a short wizard (STU-01: Data, Settings, Result, Add to plan). Presentational: the
 * current step and what is reachable arrive as props. Steps before the current one show a tick; the list is a
 * labelled `ol` and the current step carries `aria-current="step"`.
 */
export function StepFlow({ label, steps, current, onStep, children, footer }: StepFlowProps) {
  useFlowStyles();
  const at = steps.findIndex((s) => s.id === current);
  return (
    <section className="gp-flow" data-flow>
      <ol className="gp-flow-steps" aria-label={label}>
        {steps.map((s, i) => {
          const state = i === at ? 'current' : i < at ? 'done' : 'todo';
          return (
            <li key={s.id} className="gp-flow-step" data-step={s.id} data-state={state}>
              <button
                type="button"
                className="gp-flow-dot"
                aria-current={state === 'current' ? 'step' : undefined}
                aria-label={s.label}
                disabled={s.disabled === true}
                onClick={() => onStep(s.id)}
              >
                {state === 'done' ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    {CHECK}
                  </svg>
                ) : (
                  i + 1
                )}
              </button>
              <span className="gp-flow-label">{s.label}</span>
              {i < steps.length - 1 && <span className="gp-flow-bar" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
      <div className="gp-flow-body">{children}</div>
      {footer !== undefined && <div className="gp-flow-foot">{footer}</div>}
    </section>
  );
}
