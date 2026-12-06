import { GlassPanel } from '@glidepath/ui/glass';
import { Segmented } from '@glidepath/ui/inputs/controls';
import { RunIndicator } from '../../jobs';
import { COPY } from './copy';
import { FIELDS, type Draft, type FieldErrors, type FieldKey, type QuantProblem } from './params';

const RUN_LABEL: Readonly<Record<QuantProblem, string>> = {
  cvar_frontier: COPY.runFrontier,
  sobol: COPY.runSobol,
  robust_plan: COPY.runBadYear,
  confidence: COPY.runConfidence,
};

export interface RunBarProps {
  problem: QuantProblem;
  onProblem: (p: QuantProblem) => void;
  draft: Draft;
  onField: (key: FieldKey, value: string) => void;
  errors: FieldErrors;
  /** The values tier 2 used last (placeholders of the blank fields). */
  placeholders: Partial<Record<FieldKey, number>>;
  /** The scenario on screen, the run's base. */
  baseName: string | null;
  busy: boolean;
  jobId: string | null;
  error: string | null;
  canRun: boolean;
  onRun: () => void;
  /** RMO-11: the worst-case mode has no field to fill (its set is edited in the panel). */
  hideFields?: boolean;
}

/**
 * The run bar: problem switch, the problem's key parameters (blank = tier 2's default, the last values it used as
 * placeholders), Run, and the job's progress with its Cancel (`JobHeader` through `RunIndicator`). The run starts
 * on the scenario on screen.
 */
export function RunBar(props: RunBarProps) {
  const { problem, draft, errors, placeholders } = props;
  return (
    <GlassPanel span={12} padding="tight" className="gp-qt-bar-panel" aria-label={COPY.runBar} data-testid="quant-bar">
      <form
        className="gp-qt-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (props.canRun && !props.busy) props.onRun();
        }}
      >
        <Segmented<QuantProblem>
          label={COPY.problem}
          size="sm"
          value={problem}
          options={[
            { id: 'cvar_frontier', label: COPY.frontier },
            { id: 'sobol', label: COPY.sobol },
            { id: 'robust_plan', label: COPY.robustPlan },
            { id: 'confidence', label: COPY.confidence },
          ]}
          onChange={props.onProblem}
        />
        <div className="gp-qt-fields" title={COPY.fieldHint}>
          {(props.hideFields ? [] : FIELDS[problem]).map((f) => {
            const err = errors[f.key];
            const ph = placeholders[f.key];
            return (
              <label key={f.key} className="gp-qt-field" data-field={f.key} data-tone={err ? 'error' : undefined}>
                <span className="gp-qt-eyebrow" aria-hidden="true">
                  {f.label}
                </span>
                <input
                  className="gp-qt-input gp-qt-num"
                  type="text"
                  inputMode={f.integer ? 'numeric' : 'decimal'}
                  aria-label={f.name}
                  aria-invalid={err ? true : undefined}
                  title={err ?? COPY.fieldHint}
                  placeholder={ph === undefined ? COPY.auto : String(ph)}
                  value={draft[f.key] ?? ''}
                  onChange={(e) => props.onField(f.key, e.target.value)}
                />
              </label>
            );
          })}
        </div>
        <button type="submit" className="gp-qt-btn" data-primary disabled={!props.canRun || props.busy}>
          {RUN_LABEL[problem]}
        </button>
        {props.baseName && <span className="gp-qt-faint gp-qt-base">{COPY.base(props.baseName)}</span>}
        <span className="gp-qt-bar-status">
          <RunIndicator busy={props.busy} jobId={props.jobId} />
        </span>
        {(props.error || Object.values(errors).some(Boolean)) && (
          <p className="gp-qt-problem" role="alert">
            {props.error ?? Object.entries(errors).map(([k, m]) => `${FIELDS[problem].find((f) => f.key === k)?.label ?? k}: ${m}`).join(' · ')}
          </p>
        )}
      </form>
    </GlassPanel>
  );
}
