import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, ClientRequestId, type InventoryImport, type InventoryKind, type InventoryApplyResponse, type TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../data';

/** How often a queued or reading import is read again (ms). */
export const IMPORT_POLL_MS = 600;

const lineOf = (e: unknown): string => (e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer');

const toBase64 = async (file: File): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

export interface ImportSheet {
  job: InventoryImport | null;
  busy: boolean;
  error: string | null;
  saved: InventoryApplyResponse | null;
  upload(file: File, kind?: InventoryKind): Promise<void>;
  setMapping(mapping: Record<string, string>, kind?: InventoryKind): Promise<void>;
  save(): Promise<void>;
  discard(): Promise<void>;
  template(kind: InventoryKind): Promise<{ fileName: string; csv: string } | null>;
}

/** One shared-data import from drop to save: tier 2 reads, detects and checks; this only sends intent and follows the job. */
export function useImportSheet(tenant: TenantSlug, onSaved: (res: InventoryApplyResponse) => void): ImportSheet {
  const api = useApiClient();
  const [job, setJob] = useState<InventoryImport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<InventoryApplyResponse | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const id = job?.id ?? null;
  const running = job !== null && (job.status === 'queued' || job.status === 'reading');
  useEffect(() => {
    if (id === null || !running) return;
    const t = setTimeout(() => {
      api
        .inventoryImportGet({ params: { tenant, id } })
        .then((next) => alive.current && setJob(next))
        .catch((e: unknown) => alive.current && setError(lineOf(e)));
    }, IMPORT_POLL_MS);
    return () => clearTimeout(t);
  }, [api, tenant, id, running, job]);

  const guard = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(lineOf(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);

  return {
    job,
    busy,
    error,
    saved,
    upload: (file, kind) =>
      guard(async () => {
        setSaved(null);
        setJob(await api.inventoryImportCreate({ params: { tenant }, body: { name: file.name, contentBase64: await toBase64(file), ...(kind ? { kind } : {}) } }));
      }),
    setMapping: (mapping, kind) =>
      guard(async () => {
        if (id === null) return;
        setJob(await api.inventoryImportMapping({ params: { tenant, id }, body: { mapping, ...(kind ? { kind } : {}) } }));
      }),
    save: () =>
      guard(async () => {
        if (id === null) return;
        const res = await api.inventoryImportApply({ params: { tenant, id }, body: { clientRequestId: ClientRequestId.parse(globalThis.crypto.randomUUID()) } });
        setSaved(res);
        setJob(null);
        onSaved(res);
      }),
    discard: () =>
      guard(async () => {
        if (id === null) return;
        await api.inventoryImportDiscard({ params: { tenant, id } });
        setJob(null);
      }),
    template: async (kind) => {
      try {
        return await api.inventoryTemplate({ params: { tenant, kind } });
      } catch (e) {
        setError(lineOf(e));
        return null;
      }
    },
  };
}
