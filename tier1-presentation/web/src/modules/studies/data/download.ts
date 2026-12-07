import type { ApiClient, ScenarioId, StudyId, TenantSlug } from '@glidepath/api-contract';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Saves the study's workbook (tier 2 builds it; this only turns the base64 into a file). */
export async function saveWorkbook(api: ApiClient, tenant: TenantSlug, scenarioId: ScenarioId, study: StudyId): Promise<void> {
  const file = await api.studyWorkbook({ params: { tenant, study }, query: { scenarioId } });
  const bytes = Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.fileName;
  a.click();
  URL.revokeObjectURL(url);
}
