import { useState } from 'react';
import type { TenantSlug } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { BundleImport, bundleFilename, errorText, saveJson } from '../../bundle';
import { useApiClient } from '../../data';
import { COPY } from './copy';

/** Export: the bundle tier 2 serves (`GET data/bundle`), saved as `<slug>-glidepath-bundle.json`. */
function ExportBundle({ tenant }: { tenant: TenantSlug }) {
  const api = useApiClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const bundle = await api.tenantBundleExport({ params: { tenant } });
      saveJson(JSON.stringify(bundle, null, 2), bundleFilename(tenant));
    } catch (e) {
      setError(errorText(e, COPY.exportFailed));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="gp-dt-bar">
        <button
          type="button"
          className="gp-dt-btn"
          data-variant="primary"
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={() => void run()}
        >
          {busy ? COPY.exporting : COPY.export}
        </button>
        <span className="gp-dt-note" data-testid="export-filename">
          {bundleFilename(tenant)}
        </span>
      </div>
      {error !== null ? (
        <p className="gp-dt-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Bundle: export and import for an owner; everyone else sees one line (tier 2 refuses their calls with 403). */
export function BundlePanel({ tenant, owner }: { tenant: TenantSlug; owner: boolean | undefined }) {
  return (
    <GlassPanel span={7} header={{ label: COPY.bundle }} loading={owner === undefined}>
      <div className="gp-dt-bundle">
        {owner === true ? (
          <>
            <ExportBundle tenant={tenant} />
            <hr className="gp-dt-rule" />
            <BundleImport tenant={tenant} />
          </>
        ) : owner === false ? (
          <p className="gp-dt-note">{COPY.ownerOnly}</p>
        ) : null}
      </div>
    </GlassPanel>
  );
}
