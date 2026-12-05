import { useCallback, useId, useRef, useState } from 'react';
import {
  ClientRequestId,
  TenantBundle,
  type TenantBundleImportResult,
  type TenantSlug,
} from '@glidepath/api-contract';
import { dataKeys, useApiClient, useServerState } from '../data';
import { BUNDLE, KINDS } from './copy';
import { errorText, readText } from './download';
import { bundleCss } from './styles';

function BundleStyles() {
  return (
    <style href="glidepath-web-bundle" precedence="glidepath">
      {bundleCss}
    </style>
  );
}

type Stage =
  | { kind: 'idle' }
  | { kind: 'checking'; name: string }
  | { kind: 'preview'; name: string; bundle: TenantBundle; result: TenantBundleImportResult }
  | { kind: 'applying'; name: string; bundle: TenantBundle; result: TenantBundleImportResult }
  | { kind: 'done'; name: string; result: TenantBundleImportResult };

/** The three row counts of the result (`added`, `updated`, `unchanged`) by kind, as tier 2 sent them. */
function CountsTable({ result }: { result: TenantBundleImportResult }) {
  return (
    <table className="gp-bnd-table" aria-label={BUNDLE.counts}>
      <thead>
        <tr>
          <th scope="col">{BUNDLE.kind}</th>
          <th scope="col">{BUNDLE.columns.added}</th>
          <th scope="col">{BUNDLE.columns.updated}</th>
          <th scope="col">{BUNDLE.columns.unchanged}</th>
        </tr>
      </thead>
      <tbody>
        {KINDS.map(({ key, label }) => (
          <tr key={key} data-kind={key}>
            <th scope="row">{label}</th>
            {(['added', 'updated', 'unchanged'] as const).map((col) => (
              <td key={col} data-col={col} data-nonzero={result[col][key] > 0}>
                {result[col][key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Whether tier 2 reported any added or updated row (for the "nothing would change" line). */
const changes = (r: TenantBundleImportResult): boolean =>
  KINDS.some(({ key }) => r.added[key] > 0 || r.updated[key] > 0);

export interface BundleImportProps {
  tenant: TenantSlug;
  /** Called once a real (not dry-run) import succeeded. */
  onImported?(result: TenantBundleImportResult): void;
}

/**
 * Bundle import (TEN-05), owner only (the caller decides who sees it): pick a bundle `.json`, tier 2 dry-runs
 * it and the counts per kind and its warnings show, Confirm applies it as one changeset and the tenant's cached
 * server state is refreshed. Shared by the Data module and the brewing screen. Nothing here reads the bundle's
 * rows or compares values: the file is checked against the contract's shape, tier 2 checks the rest (digest,
 * size, role) and its problem text is shown as sent.
 */
export function BundleImport({ tenant, onImported }: BundleImportProps) {
  const api = useApiClient();
  const serverState = useServerState();
  const input = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [error, setError] = useState<string | null>(null);
  // One id per picked file, so a repeated Confirm (double click, retry) is one import for tier 2.
  const requestId = useRef<string>('');

  const pick = useCallback(
    async (file: File) => {
      setError(null);
      setStage({ kind: 'checking', name: file.name });
      let bundle: TenantBundle;
      try {
        const parsed = TenantBundle.safeParse(JSON.parse(await readText(file)));
        if (!parsed.success) {
          setStage({ kind: 'idle' });
          return setError(BUNDLE.notBundle);
        }
        bundle = parsed.data;
      } catch (e) {
        setStage({ kind: 'idle' });
        return setError(e instanceof SyntaxError ? BUNDLE.notBundle : BUNDLE.unreadable);
      }
      requestId.current = globalThis.crypto.randomUUID();
      try {
        const result = await api.tenantBundleImport({
          params: { tenant },
          body: { bundle, dryRun: true },
        });
        setStage({ kind: 'preview', name: file.name, bundle, result });
      } catch (e) {
        setStage({ kind: 'idle' });
        setError(errorText(e, BUNDLE.failed));
      }
    },
    [api, tenant],
  );

  const confirm = async () => {
    if (stage.kind !== 'preview') return;
    const { name, bundle, result: previewed } = stage;
    setError(null);
    setStage({ kind: 'applying', name, bundle, result: previewed });
    try {
      const result = await api.tenantBundleImport({
        params: { tenant },
        body: { bundle, clientRequestId: ClientRequestId.parse(requestId.current) },
      });
      setStage({ kind: 'done', name, result });
      // Everything cached for this tenant may have changed (scenarios, values, members), and its lifecycle.
      await Promise.all([
        serverState.invalidate(['t', tenant]),
        serverState.invalidate(dataKeys.tenants()),
        serverState.invalidate(dataKeys.me()),
      ]).catch(() => undefined);
      onImported?.(result);
    } catch (e) {
      setStage({ kind: 'preview', name, bundle, result: previewed });
      setError(errorText(e, BUNDLE.failed));
    }
  };

  const reset = () => {
    setStage({ kind: 'idle' });
    setError(null);
  };

  const busy = stage.kind === 'checking' || stage.kind === 'applying';
  const result = stage.kind === 'preview' || stage.kind === 'applying' || stage.kind === 'done' ? stage.result : null;

  return (
    <div className="gp-bnd" role="group" aria-label={BUNDLE.region} data-stage={stage.kind}>
      <BundleStyles />
      <input
        ref={input}
        type="file"
        className="gp-bnd-hidden"
        tabIndex={-1}
        accept=".json,application/json"
        aria-label={BUNDLE.fileLabel}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void pick(file);
        }}
      />
      <div className="gp-bnd-file">
        <button
          type="button"
          className="gp-bnd-btn"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {stage.kind === 'idle' ? BUNDLE.choose : BUNDLE.replace}
        </button>
        {stage.kind !== 'idle' ? (
          <span className="gp-bnd-name" data-testid="bundle-file-name">
            {stage.name}
          </span>
        ) : (
          <span className="gp-bnd-note" id={noteId}>
            {BUNDLE.hint}
          </span>
        )}
        {stage.kind === 'checking' ? (
          <span className="gp-bnd-note" role="status">
            {BUNDLE.checking}
          </span>
        ) : null}
      </div>

      {result ? (
        <>
          <p className="gp-bnd-eyebrow">{stage.kind === 'done' ? BUNDLE.result : BUNDLE.dryRun}</p>
          <CountsTable result={result} />
          {stage.kind !== 'done' && !changes(result) ? (
            <p className="gp-bnd-note">{BUNDLE.noChanges}</p>
          ) : null}
          {stage.kind === 'done' && !changes(result) ? (
            <p className="gp-bnd-note">{BUNDLE.importedNone}</p>
          ) : null}
          {result.warnings.length > 0 ? (
            <>
              <p className="gp-bnd-eyebrow">{BUNDLE.warnings}</p>
              <ul className="gp-bnd-warn" aria-label={BUNDLE.warnings}>
                {result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : null}

      {stage.kind === 'preview' || stage.kind === 'applying' ? (
        <div className="gp-bnd-actions">
          <button
            type="button"
            className="gp-bnd-btn"
            data-variant="primary"
            disabled={stage.kind === 'applying'}
            aria-busy={stage.kind === 'applying' || undefined}
            onClick={() => void confirm()}
          >
            {stage.kind === 'applying' ? BUNDLE.importing : BUNDLE.confirm}
          </button>
          <button type="button" className="gp-bnd-btn" disabled={stage.kind === 'applying'} onClick={reset}>
            {BUNDLE.cancel}
          </button>
        </div>
      ) : null}
      {stage.kind === 'done' ? (
        <p className="gp-bnd-done" role="status">
          {BUNDLE.imported}
        </p>
      ) : null}
      {error !== null ? (
        <p className="gp-bnd-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
