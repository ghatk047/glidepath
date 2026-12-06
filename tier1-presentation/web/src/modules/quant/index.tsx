import { useCallback, useMemo, useState } from 'react';
import { DimKey, type Scenario } from '@glidepath/api-contract';
import { Grid } from '@glidepath/ui/glass';
import { useBindContext, useNode } from '../../bind';
import { useApiClient, useMembers, useScenarios, useTenants } from '../../data';
import { presetLetter } from '../../global/shell';
import { useToast } from '../../global/shell/toast';
import { JobsProvider, solverRunCanceller } from '../../jobs';
import { BadYearPanel } from './BadYearPanel';
import { ConfidencePanel, confidenceOf } from './ConfidencePanel';
import { COPY } from './copy';
import { FrontierPanel, type LeverName } from './FrontierPanel';
import { effective, toSpec, type Draft, type FieldKey, type PriorEdits, type QuantProblem } from './params';
import { RunBar } from './RunBar';
import { SobolPanel } from './SobolPanel';
import { quantCss } from './styles';
import { TapePanel } from './TapePanel';
import { useQuantRun } from './useQuantRun';
import { useTrace } from './useTrace';

function QuantStyles() {
  return (
    <style href="glidepath-web-quant" precedence="glidepath">
      {quantCss}
    </style>
  );
}

export interface QuantProps {
  /** Arrival clock for the tape's display timing (tests pass a fake). Default `Date.now`. */
  now?: () => number;
  /** Idempotency key of a "Save as scenario" (default `crypto.randomUUID()`). */
  newRequestId?: () => string;
}

const LEVER_DIM = DimKey.parse('lever');
const randomId = () => crypto.randomUUID();
const wallClock = () => Date.now();

/** Owners and editors write (tier 2 answers others' saves 403); undefined while the role loads. */
function useCanWrite(tenant: string): boolean | undefined {
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  if (!row) return undefined;
  return row.role === 'owner' || row.role === 'editor';
}

/**
 * Quant lab (QNT-05, module `quant`): the two quant worker problems on the scenario on screen, run through
 * `POST /solver-runs` (QNT-04) and drawn as tier 2 answers them. A run bar (problem, key parameters, Run, Cancel), the
 * live run tape of the solver's trace, the CVaR efficient frontier (a point saves as a custom scenario through
 * `builder/save`) and the Sobol indices with confidence intervals. The last result of each problem comes from the
 * side-effect-free look-up, so the screen opens with what tier 2 already holds. No business arithmetic here.
 */
function QuantScreen({ now = wallClock, newRequestId = randomId }: QuantProps) {
  const { tenant, scenarioId } = useBindContext();
  const toast = useToast();
  const scenarios = useScenarios(tenant);
  const members = useMembers(tenant);
  const canWrite = useCanWrite(tenant);

  const [problem, setProblemNow] = useState<QuantProblem>('cvar_frontier');
  // The CNF-01 problems look up their last result once the user opens them (and keep it).
  const [opened, setOpened] = useState<ReadonlySet<QuantProblem>>(new Set());
  const setProblem = useCallback((p: QuantProblem) => {
    setProblemNow(p);
    setOpened((o) => (o.has(p) ? o : new Set(o).add(p)));
  }, []);
  const [drafts, setDrafts] = useState<Record<QuantProblem, Draft>>({ cvar_frontier: {}, sobol: {}, robust_plan: {}, confidence: {} });
  const [priorEdits, setPriorEdits] = useState<PriorEdits>({});
  const frontier = useQuantRun(tenant, scenarioId, 'cvar_frontier', COPY.failed);
  const sobol = useQuantRun(tenant, scenarioId, 'sobol', COPY.failed);
  const badYear = useQuantRun(tenant, scenarioId, 'robust_plan', COPY.failed, opened.has('robust_plan'));
  const confidence = useQuantRun(tenant, scenarioId, 'confidence', COPY.failed, opened.has('confidence'));
  const runners = { cvar_frontier: frontier, sobol, robust_plan: badYear, confidence };
  const runner = runners[problem];
  const frontierTape = useTrace(frontier.live ? (frontier.run?.id ?? null) : null, now);
  const sobolTape = useTrace(sobol.live ? (sobol.run?.id ?? null) : null, now);
  const badYearTape = useTrace(badYear.live ? (badYear.run?.id ?? null) : null, now);
  const confidenceTape = useTrace(confidence.live ? (confidence.run?.id ?? null) : null, now);
  const tape = { cvar_frontier: frontierTape, sobol: sobolTape, robust_plan: badYearTape, confidence: confidenceTape }[problem];

  // The bar a blank field stands for: the scenario's gross bar (tier 2's `res.bar`), shown as the placeholder.
  const bar = useNode('res.bar').value;
  const draft = drafts[problem];
  const outcome = toSpec(problem, draft, COPY.notNumber, priorEdits);
  const placeholders = {
    ...(typeof bar === 'number' ? { bar: Math.round(bar * 10) / 10 } : {}),
    ...effective(runner.shown?.result.detail),
  };
  const defaultPriors = confidence.priors ?? confidenceOf(confidence.shown)?.priors ?? [];
  const onEdit = useCallback(
    (id: string, range: { min: number; mode: number; max: number } | null) =>
      setPriorEdits((prev) => {
        const rest = Object.fromEntries(Object.entries(prev).filter(([k]) => k !== id));
        return range === null ? rest : { ...rest, [id]: range };
      }),
    [],
  );
  const onField = useCallback(
    (key: FieldKey, value: string) => setDrafts((d) => ({ ...d, [problem]: { ...d[problem], [key]: value } })),
    [problem],
  );
  const run = () => {
    if (outcome.ok) void runner.start(outcome.spec);
  };

  const list = scenarios.data?.scenarios ?? [];
  const current = list.find((s) => s.id === scenarioId);
  const baseName = current ? (current.kind === 'preset' ? presetLetter(current.key) : current.shortLabel) : null;

  const levers = useMemo<LeverName[]>(
    () => (members.data?.dimensions[LEVER_DIM] ?? []).map((m) => ({ key: m.key, label: m.label })),
    [members.data],
  );
  const onSaved = useCallback((s: Scenario) => toast(COPY.saved(s.shortLabel)), [toast]);

  return (
    <main className="gp-module gp-quant" data-module="quant" aria-label={COPY.screen}>
      <QuantStyles />
      <Grid>
        <RunBar
          problem={problem}
          onProblem={setProblem}
          draft={draft}
          onField={onField}
          errors={outcome.ok ? {} : outcome.errors}
          placeholders={placeholders}
          baseName={baseName}
          busy={runner.busy}
          jobId={runner.jobId}
          error={runner.error}
          canRun={outcome.ok}
          onRun={run}
        />
        <TapePanel
          problem={problem}
          tape={tape}
          run={runner.run}
          active={runner.jobId !== null}
          cached={runner.cached}
          live={runner.live}
        />
        {problem === 'cvar_frontier' || problem === 'sobol' ? (
          <>
            <FrontierPanel
              tenant={tenant}
              run={frontier.shown}
              current={frontier.current}
              busy={frontier.busy}
              looked={frontier.looked}
              levers={levers}
              canWrite={canWrite}
              newRequestId={newRequestId}
              onSaved={onSaved}
            />
            <SobolPanel run={sobol.shown} current={sobol.current} busy={sobol.busy} looked={sobol.looked} />
          </>
        ) : problem === 'robust_plan' ? (
          <BadYearPanel
            tenant={tenant}
            run={badYear.shown}
            current={badYear.current}
            busy={badYear.busy}
            looked={badYear.looked}
            levers={levers}
            canWrite={canWrite}
            newRequestId={newRequestId}
            onSaved={onSaved}
          />
        ) : (
          <ConfidencePanel
            run={confidence.shown}
            current={confidence.current}
            busy={confidence.busy}
            looked={confidence.looked}
            defaults={defaultPriors}
            edits={priorEdits}
            onEdit={onEdit}
          />
        )}
      </Grid>
    </main>
  );
}

/** The screen with its job context: the session's `job` messages and `DELETE /solver-runs/:id` for Cancel. */
export function Quant(props: QuantProps) {
  const { tenant, session } = useBindContext();
  const api = useApiClient();
  const cancel = useMemo(() => solverRunCanceller(api, tenant), [api, tenant]);
  return (
    <JobsProvider session={session} cancel={cancel}>
      <QuantScreen {...props} />
    </JobsProvider>
  );
}

export default function QuantModule() {
  return <Quant />;
}
