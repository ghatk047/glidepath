import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  type BuilderPreview,
  type TenantSlug,
  type Violation,
} from '@glidepath/api-contract';
import { useApiClient } from '../../data';
import { toRecipe, type RecipeDraft } from './recipe';

export interface PreviewState {
  /** Tier 2's last preview of a recipe (kept while the next one runs). */
  preview: BuilderPreview | null;
  /** Violations of the last answer: the preview's own, or a 422 problem's. */
  violations: readonly Violation[];
  /** Override row ids in the order of the recipe the violations answer (`inputOverrides[i]`). */
  sentRowIds: readonly number[];
  /** Tier 2's one line when it refused the recipe or failed. */
  detail: string | null;
  /** A preview is waiting for its debounce or running. */
  pending: boolean;
}

const IDLE: PreviewState = { preview: null, violations: [], sentRowIds: [], detail: null, pending: false };

/**
 * Live preview: `POST builder/preview` with the recipe, `delayMs` after the last change. A newer recipe
 * aborts the request in flight, so a late answer never replaces a newer one. Off (`enabled` false) for a
 * role that may not POST (viewers and advisors get a 403), and until a base is picked.
 */
export function usePreview(
  tenant: TenantSlug,
  draft: RecipeDraft,
  enabled: boolean,
  delayMs: number,
): PreviewState {
  const api = useApiClient();
  const recipe = useMemo(() => toRecipe(draft), [draft]);
  const rowIds = useMemo(() => draft.overrides.map((o) => o.id), [draft.overrides]);
  // The recipe without its name: typing a name does not re-run the preview.
  const key = recipe === null ? null : JSON.stringify({ ...recipe, name: undefined });
  const [state, setState] = useState<PreviewState>(IDLE);
  const latest = useRef({ recipe, rowIds });
  latest.current = { recipe, rowIds };

  useEffect(() => {
    if (!enabled || key === null) {
      setState(IDLE);
      return;
    }
    setState((s) => (s.pending ? s : { ...s, pending: true }));
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const { recipe: sent, rowIds: sentRowIds } = latest.current;
      if (sent === null) return;
      api
        .builderPreview({
          params: { tenant },
          body: { recipe: { ...sent, name: undefined } },
          signal: ctrl.signal,
        })
        .then((preview) => {
          if (ctrl.signal.aborted) return;
          setState({ preview, violations: preview.violations, sentRowIds, detail: null, pending: false });
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return;
          setState((s) => ({
            preview: s.preview,
            violations: e instanceof ApiError ? (e.problem.violations ?? []) : [],
            sentRowIds,
            detail: lineOf(e),
            pending: false,
          }));
        });
    }, delayMs);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [api, tenant, key, enabled, delayMs]);

  return state;
}

export const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : String(e);
