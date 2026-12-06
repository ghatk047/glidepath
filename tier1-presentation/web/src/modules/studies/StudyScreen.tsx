import { useState } from 'react';
import type { StudyTile, TenantSlug } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { StepFlow, type FlowStep } from '@glidepath/ui/flow';
import { useAddToPlan } from '../../commit';
import { setDeviceSource } from './devices/params';
import { hasLicences, hasUsage, setLicenceSource } from './licences/params';
import { setLeasebackSource } from './leaseback/params';
import { setNetworkSource } from './network/params';
import { Icon } from '../../global/shell/modules';
import { COPY, KIND_LABEL, STATE_LABEL } from './copy';
import { headlineText } from './format';
import { PlanStep } from './PlanStep';
import { studyKind } from './registry';
import { tileState } from './state';

export type StepId = 'data' | 'settings' | 'result' | 'plan';
export const isStepId = (s: string | null | undefined): s is StepId => s === 'data' || s === 'settings' || s === 'result' || s === 'plan';
const ORDER: readonly StepId[] = ['data', 'settings', 'result', 'plan'];
const LABEL: Readonly<Record<StepId, string>> = { data: COPY.stepData, settings: COPY.stepSettings, result: COPY.stepResult, plan: COPY.stepPlan };

export interface StudyScreenProps {
  tenant: TenantSlug;
  scenarioId: string;
  tile: StudyTile;
  canWrite: boolean;
  onBack: () => void;
  onAddData: () => void;
  /** A deep link's step (`?study=lic&step=result`); absent: Result when there is a run, else Data. */
  initialStep?: StepId | undefined;
}

/**
 * One study as the shared four steps: Data, Settings, Result, Plan. What a step shows for a study is its registry
 * entry's (`Settings`, `Result`); a study whose solver is not in this build shows the designed empty step and keeps
 * Result and Add to plan locked. Nothing is computed here: the headline, the stale mark and the write are tier 2's.
 */
export function StudyScreen({ tenant, scenarioId, tile, canWrite, onBack, onAddData, initialStep }: StudyScreenProps) {
  const kind = studyKind(tile.study);
  const [step, setStep] = useState<StepId>(initialStep ?? (tile.available && tile.run?.status === 'done' ? 'result' : 'data'));
  const plan = useAddToPlan(tenant);
  const [added, setAdded] = useState<{ net: { from: number; to: number } | null; scenarioId: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = tile.run;
  const hasResult = tile.available && run?.status === 'done';
  const locked: Readonly<Record<StepId, boolean>> = { data: false, settings: !tile.available, result: !hasResult, plan: !hasResult };
  const steps: FlowStep[] = ORDER.map((id) => ({ id, label: id === 'data' && kind.dataLabel !== undefined ? kind.dataLabel : LABEL[id], disabled: locked[id] }));
  const at = ORDER.indexOf(step);
  const next = ORDER.slice(at + 1).find((id) => !locked[id]);
  const state = added !== null ? 'plan' : tileState(tile);

  const add = async () => {
    if (!run) return;
    setProblem(null);
    const out = await plan.add(run.runId);
    if (out.ok) setAdded({ net: out.response.net.from !== null && out.response.net.to !== null ? { from: out.response.net.from, to: out.response.net.to } : null, scenarioId: out.response.scenarioId });
    else setProblem(out.conflict ? COPY.moved : out.detail);
  };

  const Body = step === 'settings' ? kind.Settings : step === 'result' ? kind.Result : undefined;
  const stepProps = { tile, scenarioId, go: setStep, canWrite, applied: added === null ? null : { scenarioId: added.scenarioId } };
  const sampleOnly = !tile.ready && tile.available && kind.Settings !== undefined;
  // Licences with no usage uploaded: the tenant's own licences against an illustrative usage picture.
  const usageOnly = tile.study === 'lic' && hasLicences(tile) && !hasUsage(tile);
  const useSample = () => {
    if (tile.study === 'dev') setDeviceSource('sample');
    if (tile.study === 'lic') setLicenceSource(usageOnly ? 'tenant' : 'sample', usageOnly);
    if (tile.study === 'tel') setNetworkSource('sample');
    if (tile.study === 'slb') setLeasebackSource('sample');
    setStep('settings');
  };

  return (
    <div className="gp-st-screen" data-study={tile.study} data-step={step}>
      <header className="gp-st-bar">
        <button type="button" className="gp-st-icon-btn" aria-label={COPY.back} onClick={onBack}>
          <Icon paths='<path d="M15 5l-7 7 7 7"/>' />
        </button>
        <span className="gp-st-icon" aria-hidden="true">
          <Icon paths={kind.icon} />
        </span>
        <h2>{tile.title}</h2>
        {STATE_LABEL[state] !== '' && (
          <span className="gp-st-chip" data-tone={state === 'plan' ? 'pos' : state === 'stale' ? 'warn' : undefined} data-part="state">
            {STATE_LABEL[state]}
          </span>
        )}
      </header>
      <StepFlow
        label={COPY.steps}
        steps={steps}
        current={step}
        onStep={(id) => setStep(id as StepId)}
        footer={
          <>
            {step !== 'plan' && (
              <button type="button" className="gp-st-btn" disabled={at === 0} onClick={() => setStep(ORDER[at - 1]!)}>
                {COPY.back}
              </button>
            )}
            {step === 'plan' && added === null && (
              <button type="button" className="gp-st-btn" data-part="not-now" onClick={onBack}>
                {COPY.notNow}
              </button>
            )}
            {step === 'plan' && added === null && (
              <button type="button" className="gp-st-btn" data-primary data-part="update" disabled={!canWrite || !hasResult || plan.busy || run?.stale === true} onClick={() => void add()}>
                {COPY.update}
              </button>
            )}
            {step === 'plan' && added !== null && (kind.AfterPlan !== undefined ? <kind.AfterPlan {...stepProps} /> : (
              <button type="button" className="gp-st-btn" data-primary disabled>
                {COPY.inPlan}
              </button>
            ))}
            {step !== 'plan' && !(step === 'settings' && kind.Settings !== undefined) && !(step === 'result' && !hasResult) && (
              <button type="button" className="gp-st-btn" data-primary disabled={next === undefined} onClick={() => next && setStep(next)}>
                {COPY.next}
              </button>
            )}
          </>
        }
      >
        <div className="gp-st-step" data-part={step}>
          {step === 'data' && tile.data.length > 0 && (
            <ul className="gp-st-data" aria-label={COPY.stepData}>
              {tile.data.map((d) => (
                <li key={d.kind} data-kind={d.kind} data-empty={d.rows === 0 || undefined}>
                  <span>{KIND_LABEL[d.kind]}</span>
                  <strong>{d.rows === 0 ? (tile.study === 'tel' && d.kind === 'offer' ? COPY.samplePrices : COPY.none) : COPY.rows(fmt.fte(d.rows))}</strong>
                </li>
              ))}
              <li className="gp-st-data-add">
                <button type="button" className="gp-st-btn" disabled={!canWrite} onClick={onAddData}>
                  <Icon paths='<path d="M12 5v14M5 12h14"/>' /> {COPY.addData}
                </button>
                {sampleOnly && (
                  <button type="button" className="gp-st-btn" data-part="use-sample" onClick={useSample}>
                    <Icon paths='<path d="M5 12l4 4 10-10"/>' /> {usageOnly ? COPY.useSampleUsage : COPY.useSample}
                  </button>
                )}
              </li>
            </ul>
          )}
          {step === 'data' && kind.Data !== undefined && <kind.Data {...stepProps} />}
          {Body !== undefined && <Body {...stepProps} />}
          {step === 'settings' && Body === undefined && <p className="gp-st-empty">{COPY.settingsEmpty}</p>}
          {step === 'result' && Body === undefined && run?.headline && (
            <p className="gp-st-hero" data-part="hero">
              <strong>{headlineText(run.headline)}</strong>
              <span>{run.headline.label}</span>
            </p>
          )}
          {step === 'plan' && hasResult && <PlanStep tile={tile} scenarioId={scenarioId} go={setStep} canWrite={canWrite} applied={stepProps.applied} net={added?.net ?? null} PlanExtra={kind.PlanExtra} />}
          {added !== null && step === 'plan' && added.net !== null && tile.study !== 'slb' && (
            <p className="gp-st-note" data-part="net" role="status">
              {COPY.updated(fmt.money(added.net.to), fmt.signed(added.net.to - added.net.from))}
            </p>
          )}
          {!tile.available && step === 'data' && (
            <p className="gp-st-soon" data-part="soon" title={COPY.soonHint}>
              <Icon paths='<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' /> {COPY.soon}
            </p>
          )}
          {problem && (
            <p className="gp-st-problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      </StepFlow>
    </div>
  );
}
