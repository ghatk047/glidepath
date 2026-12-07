import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, ClientRequestId, type ScenarioId, type StudyId, type StudyImport, type StudyImportApplyResponse, type TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../../data';
import { IMPORT_POLL_MS } from '../useImportSheet';

const lineOf = (e: unknown): string => (e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer');

const toBase64 = async (file: File): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** One study upload from drop to apply: tier 2 reads the file and works out the delta; this only follows the job. */
export function useStudyImport(tenant: TenantSlug, scenarioId: string, study: StudyId) {
  const api = useApiClient();
  const [job, setJob] = useState<StudyImport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const id = job?.id ?? null;
  useEffect(() => {
    if (id === null || job?.status !== 'checking') return;
    const t = setTimeout(() => {
      api
        .studyImportGet({ params: { tenant, study, id }, query: { scenarioId: scenarioId as ScenarioId } })
        .then((next) => alive.current && setJob(next))
        .catch((e: unknown) => alive.current && setError(lineOf(e)));
    }, IMPORT_POLL_MS);
    return () => clearTimeout(t);
  }, [api, tenant, study, scenarioId, id, job]);

  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(lineOf(e));
      return null;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);

  return {
    job,
    busy,
    error,
    upload: (file: File) =>
      guard(async () => {
        const next = await api.studyImportCreate({ params: { tenant, study }, body: { scenarioId: scenarioId as ScenarioId, name: file.name, contentBase64: await toBase64(file) } });
        setJob(next);
        // an answer that is already `ready` carries no delta yet: read it
        if (next.status === 'ready' && next.delta === null) setJob(await api.studyImportGet({ params: { tenant, study, id: next.id }, query: { scenarioId: scenarioId as ScenarioId } }));
      }),
    apply: (): Promise<StudyImportApplyResponse | null> =>
      guard(async () => {
        if (id === null) throw new Error('Nothing to apply');
        return api.studyImportApply({ params: { tenant, study, id }, body: { scenarioId: scenarioId as ScenarioId, clientRequestId: ClientRequestId.parse(globalThis.crypto.randomUUID()) } });
      }),
    discard: () =>
      guard(async () => {
        if (id === null) return;
        await api.studyImportDiscard({ params: { tenant, study, id } });
        setJob(null);
      }),
  };
}
