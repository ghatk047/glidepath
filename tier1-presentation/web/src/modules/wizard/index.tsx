import { useEffect, useMemo, type ReactNode } from 'react';
import { viewStore } from '../../app/view-store';
import { useBindContext } from '../../bind';
import { useApiClient } from '../../data';
import { JobsProvider, solverRunCanceller } from '../../jobs';
import { COPY } from './copy';
import { StepLevers } from './StepLevers';
import { StepPolicy } from './StepPolicy';
import { StepResult } from './StepResult';
import { StepTune } from './StepTune';
import { Stepper } from './Stepper';
import { useWizard, type WizardStep } from './store';
import { wizardCss } from './styles';
import { Tape } from './Tape';

function WizardStyles() {
  return (
    <style href="glidepath-wizard" precedence="glidepath">
      {wizardCss}
    </style>
  );
}

/** Job plumbing of the Result step's odds: `job` messages from the session, cancel by id. */
function WizardJobs({ children }: { children: ReactNode }) {
  const { tenant, session } = useBindContext();
  const api = useApiClient();
  const cancel = useMemo(() => solverRunCanceller(api, tenant), [api, tenant]);
  return (
    <JobsProvider session={session} cancel={cancel}>
      {children}
    </JobsProvider>
  );
}

const STEP_VIEW: Record<WizardStep, () => ReactNode> = {
  1: () => <StepLevers />,
  2: () => <StepTune />,
  3: () => <StepPolicy />,
  4: () => <StepResult />,
};

/** The last step is the plan's summary. */
const RESULT_STEP: WizardStep = 4;

/** Keyed by step so each step eases in; the step lives in the module store, not the URL. */
function Stage() {
  const step = useWizard((s) => s.step);
  return (
    <div className="gp-wz-stage" key={step}>
      {STEP_VIEW[step]()}
    </div>
  );
}

/**
 * UAT-03: the money headline (the running-total tape here, the scenario chips in the shell) shows only on the
 * final summary, the Result step; the shell reads `summary` from the view store.
 */
function useSummaryHeadline(): boolean {
  const step = useWizard((s) => s.step);
  const summary = step === RESULT_STEP;
  useEffect(() => {
    viewStore.getState().setSummary(summary);
  }, [summary]);
  useEffect(() => () => viewStore.getState().setSummary(false), []);
  return summary;
}

/**
 * Build · "Build a plan" (WIZ-05; UAT-07). Four steps: pick the levers, tune them (in the Lever studio, the one
 * editor of a lever's settings), set the policy, see the result. The step on screen is the module store's, so it
 * survives a fork (the URL's scenario changes on the first edit). The target and the solver live on Path.
 * Every number is a bound node or variable; nothing is computed here.
 */
export default function Wizard() {
  const summary = useSummaryHeadline();
  return (
    <main className="gp-module gp-wizard" data-module="wizard" aria-label={COPY.title}>
      <WizardStyles />
      <WizardJobs>
        <Stepper />
        {summary ? <Tape /> : null}
        <Stage />
      </WizardJobs>
    </main>
  );
}
