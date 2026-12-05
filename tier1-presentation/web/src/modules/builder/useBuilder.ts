import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  type BuilderCompare,
  type Scenario,
  type TenantSlug,
  type Violation,
} from '@glidepath/api-contract';
import { dataKeys, useApiClient, useServerState, useTenants } from '../../data';
import { toRecipe, type RecipeDraft } from './recipe';
import { lineOf } from './usePreview';

/** Owners and editors write; viewers and advisors are read-only (tier 2 answers their POSTs 403). */
export function useCanWrite(tenant: TenantSlug): boolean | undefined {
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  if (!row) return undefined;
  return row.role === 'owner' || row.role === 'editor';
}

export interface SaveOutcome {
  scenario?: Scenario;
  detail?: string;
  violations?: readonly Violation[];
  sentRowIds?: readonly number[];
}

export interface BuilderActions {
  saving: boolean;
  /** `POST builder/save` (201: the new `user` scenario), then the scenario list is refetched. */
  save(draft: RecipeDraft): Promise<SaveOutcome>;
  /** `PATCH scenarios/:id { archived: true }`, then the scenario list is refetched. */
  archive(id: string): Promise<string | null>;
}

export function useBuilderActions(tenant: TenantSlug, newRequestId: () => string): BuilderActions {
  const api = useApiClient();
  const serverState = useServerState();
  const [saving, setSaving] = useState(false);

  const save = useCallback(
    async (draft: RecipeDraft): Promise<SaveOutcome> => {
      const recipe = toRecipe(draft);
      if (recipe === null || recipe.name === undefined) return {};
      const sentRowIds = draft.overrides.map((o) => o.id);
      setSaving(true);
      try {
        const { scenario } = await api.builderSave({
          params: { tenant },
          body: { recipe: { ...recipe, name: recipe.name }, clientRequestId: newRequestId() as never },
        });
        await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
        return { scenario };
      } catch (e) {
        return {
          detail: lineOf(e),
          violations: e instanceof ApiError ? (e.problem.violations ?? []) : [],
          sentRowIds,
        };
      } finally {
        setSaving(false);
      }
    },
    [api, serverState, tenant, newRequestId],
  );

  const archive = useCallback(
    async (id: string): Promise<string | null> => {
      try {
        await api.scenarioPatch({ params: { tenant, id: id as never }, body: { archived: true } });
        await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
        return null;
      } catch (e) {
        return lineOf(e);
      }
    },
    [api, serverState, tenant],
  );

  return { saving, save, archive };
}

export interface CompareState {
  data: BuilderCompare | null;
  loading: boolean;
  detail: string | null;
}

/** `GET builder/compare?ids=` for 2–4 ids (a read: every role may compare). `null` ids: nothing asked. */
export function useCompare(tenant: TenantSlug, ids: readonly string[] | null): CompareState {
  const api = useApiClient();
  const [state, setState] = useState<CompareState>({ data: null, loading: false, detail: null });
  const key = ids === null ? null : ids.join(',');
  useEffect(() => {
    if (key === null) {
      setState({ data: null, loading: false, detail: null });
      return;
    }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, detail: null }));
    api
      .builderCompare({ params: { tenant }, query: { ids: key }, signal: ctrl.signal })
      .then((data) => !ctrl.signal.aborted && setState({ data, loading: false, detail: null }))
      .catch((e: unknown) => !ctrl.signal.aborted && setState({ data: null, loading: false, detail: lineOf(e) }));
    return () => ctrl.abort();
  }, [api, tenant, key]);
  return state;
}
