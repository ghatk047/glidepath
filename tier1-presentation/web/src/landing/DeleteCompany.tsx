import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, type Tenant, type TenantDeletionInfo } from '@glidepath/api-contract';
import { dataKeys, useApiClient, useServerState } from '../data';
import { LANDING } from './copy';

const lineOf = (e: unknown): string => (e instanceof ApiError ? e.problem.detail : LANDING.deleteFailed);

/**
 * TEN-05: the confirmation before a company is deleted. It warns what goes and names who created the company, both as
 * tier 2 answers them. Nothing is deleted until the second button.
 */
export function DeleteCompany({ tenant, onClose }: { tenant: Tenant; onClose: () => void }) {
  const api = useApiClient();
  const serverState = useServerState();
  const [info, setInfo] = useState<TenantDeletionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    api
      .tenantDeletionInfo({ params: { tenant: tenant.slug } })
      .then((r) => live && setInfo(r))
      .catch((e: unknown) => live && setProblem(lineOf(e)));
    return () => {
      live = false;
    };
  }, [api, tenant.slug]);

  useEffect(() => {
    cancel.current?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [busy, onClose]);

  const remove = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.tenantDelete({ params: { tenant: tenant.slug }, body: { confirm: tenant.slug } });
      await Promise.all([serverState.invalidate(dataKeys.tenants()), serverState.invalidate(dataKeys.me())]);
      onClose();
    } catch (e) {
      setProblem(lineOf(e));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="gp-land-scrim" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="gp-land-dialog" role="alertdialog" aria-modal="true" aria-labelledby="gp-del-title" aria-describedby="gp-del-text">
        <h2 id="gp-del-title" className="gp-land-h2">
          {LANDING.deleteTitle(tenant.name)}
        </h2>
        <div id="gp-del-text">
          <p>{LANDING.deleteWarning}</p>
          <p data-part="creator">
            {info === null ? LANDING.deleteLoading : LANDING.deleteCreator(info.createdByEmail ?? LANDING.unknownCreator)}
          </p>
        </div>
        {problem !== null && (
          <p className="gp-land-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="gp-land-dialog-actions">
          <button ref={cancel} type="button" className="gp-btn" disabled={busy} onClick={onClose}>
            {LANDING.cancel}
          </button>
          <button type="button" className="gp-btn" data-danger="" disabled={busy || info === null || !info.deletable} onClick={() => void remove()}>
            {busy ? LANDING.deleting : LANDING.deleteConfirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
