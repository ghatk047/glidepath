import type { LocationPlanParams, ScenarioId, StudyDataLines, StudyDataView, StudyId, TenantSlug } from '@glidepath/api-contract';
import { STALE_TIME_MS } from './client';
import { dataKeys } from './keys';
import { useApiClient } from './provider';
import { useServerQuery, type QueryResult } from './use-query';

/** UAT-10: one study's grouped data, totals and tie to the model, as tier 2 says them. `split` is Footprint's only. */
export const useStudyData = (
  tenant: TenantSlug,
  scenarioId: ScenarioId,
  study: StudyId,
  split?: LocationPlanParams['split'],
): QueryResult<StudyDataView> => {
  const client = useApiClient();
  return useServerQuery(
    dataKeys.studyData(tenant, scenarioId, study, split),
    () => client.studyDataView({ params: { tenant, study }, query: { scenarioId, ...(split === undefined ? {} : { split: JSON.stringify(split) }) } }),
    STALE_TIME_MS.studies,
  );
};

/** UAT-11: one page of a study's lines, searched by tier 2. */
export const useStudyLines = (tenant: TenantSlug, scenarioId: ScenarioId, study: StudyId, q: string, page: number): QueryResult<StudyDataLines> => {
  const client = useApiClient();
  return useServerQuery(
    [...dataKeys.studyData(tenant, scenarioId, study), 'lines', q, page],
    () => client.studyDataLines({ params: { tenant, study }, query: { scenarioId, page, ...(q === '' ? {} : { q }) } }),
    STALE_TIME_MS.studies,
  );
};
