import { useState } from 'react';
import { ApiError, type ScenarioId, type StudyTile, type TenantSlug } from '@glidepath/api-contract';
import { useApiClient, useStudyData } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import { COPY, KIND_LABEL } from '../copy';
import { useFootprintSettings } from '../footprint/params';
import { DATA, STUDY_NAME } from './copy';
import { cellText, cellTitle } from './format';
import { GroupTable } from './GroupTable';
import { TieStrip } from './TieStrip';
import { saveWorkbook } from './download';

const DOWN = '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>';
const UP = '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>';

export interface DataStepProps {
  tenant: TenantSlug;
  scenarioId: string;
  tile: StudyTile;
  canWrite: boolean;
  onUpload: () => void;
  onAddData: () => void;
  /** Absent: nothing to adopt (the tenant already has its data, or the study has no settings). */
  onUseSample?: (() => void) | undefined;
  useSampleLabel?: string;
}

/**
 * Step 1 of a study: up to five totals, the tie to the model, and the data grouped by model or group. Excel out is
 * always there; upload is for editors. Every figure is tier 2's, only formatted here.
 */
export function DataStep({ tenant, scenarioId, tile, canWrite, onUpload, onAddData, onUseSample, useSampleLabel }: DataStepProps) {
  const api = useApiClient();
  const [footprint] = useFootprintSettings();
  const view = useStudyData(tenant, scenarioId as ScenarioId, tile.study, tile.study === 'loc' ? footprint.split : undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const v = view.data;

  const download = () => {
    setProblem(null);
    saveWorkbook(api, tenant, scenarioId as ScenarioId, tile.study).catch((e: unknown) => setProblem(e instanceof ApiError ? e.problem.detail : DATA.downloadFailed));
  };

  return (
    <div className="gp-sd" data-part="study-data">
      <div className="gp-sd-top">
        <ul className="gp-sd-tiles" aria-label={COPY.stepData}>
          {v?.tiles.map((t) => (
            <li key={t.id} data-tile={t.id} data-ties={t.ties || undefined}>
              <span>
                {t.label}
                {t.ties && <i aria-hidden="true"> ✓</i>}
              </span>
              <strong title={cellTitle(t.value, t.unit)}>{cellText(t.value, t.unit)}</strong>
            </li>
          ))}
        </ul>
        <div className="gp-sd-actions">
          <button type="button" className="gp-st-btn" data-part="excel" onClick={download}>
            <Icon paths={DOWN} /> {DATA.excel}
          </button>
          <button type="button" className="gp-st-btn" data-part="upload" disabled={!canWrite} onClick={onUpload}>
            <Icon paths={UP} /> {tile.study === 'loc' ? DATA.uploadHeads : DATA.upload}
          </button>
          {tile.data.length > 0 && (
            <details className="gp-sd-more">
              <summary className="gp-st-btn" aria-label={DATA.more}>
                ⋯
              </summary>
              <div>
                <button type="button" className="gp-st-btn" disabled={!canWrite} onClick={onAddData}>
                  <Icon paths='<path d="M12 5v14M5 12h14"/>' /> {COPY.addData}
                </button>
                {onUseSample !== undefined && (
                  <button type="button" className="gp-st-btn" data-part="use-sample" onClick={onUseSample}>
                    <Icon paths='<path d="M5 12l4 4 10-10"/>' /> {useSampleLabel ?? COPY.useSample}
                  </button>
                )}
              </div>
            </details>
          )}
        </div>
      </div>
      <p className="gp-sd-chips">
        {v !== undefined && v.shared.length > 0 && (
          <span className="gp-st-chip" data-part="shared">
            ⟲ {DATA.shared(v.shared.map((s) => STUDY_NAME[s]).join(', '))}
          </span>
        )}
        {tile.data
          .filter((d) => d.kind === 'offer' || d.kind === 'usage')
          .map((d) => (
            <span key={d.kind} className="gp-st-chip" data-kind={d.kind}>
              {KIND_LABEL[d.kind]} · {d.rows > 0 ? COPY.rows(cellText(d.rows, 'count')) : d.kind === 'offer' ? COPY.samplePrices : COPY.none}
            </span>
          ))}
        {v?.warnings.map((w) => (
          <span key={w} className="gp-st-chip" data-tone="warn">
            {w}
          </span>
        ))}
      </p>
      {view.isLoading && <p className="gp-st-reading">{DATA.loading}</p>}
      {view.isError && v === undefined && (
        <p className="gp-st-problem" role="alert">
          {DATA.failed}
        </p>
      )}
      {v !== undefined && (
        <>
          <TieStrip reconcile={v.reconcile} />
          <GroupTable key={v.study} view={v} />
        </>
      )}
      {problem !== null && (
        <p className="gp-st-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
