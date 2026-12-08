import {
  TenantBundle,
  TenantBundleImportRequest,
  TenantBundleImportResult,
  TenantDeleted,
  TenantDeleteRequest,
  TenantDeletionInfo,
  TenantParams,
  problemTypes,
  tenancyRoutes,
} from '@glidepath/api-contract';
import { TenancyError, deleteTenant, getTenantCreator, getTenantLifecycle, importTenantBundle, listScenarios, loadTenantBundleState, setTenantLifecycle } from '@glidepath/data-access';
import {
  BundleInvalidError,
  buildTenantBundle,
  bundleDigest,
  recomputeHook,
  type TenantBundleDoc,
} from '@glidepath/domain';
import type { Context, Hono } from 'hono';
import { requireRole } from '../../auth/guard';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { importMaxBytes } from '../excel/limits';
import { BundleError } from '../read/bundle';
import { checked, shortLabelOf } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { guarded } from '../write/errors';
import { afterCommit } from '../write/hub';
import { LruModelCache } from '../write/model-cache';
import { pinnedModel } from '../write/support';
import { isDeletable } from './protected';

/** The import cap when none is given: the Excel upload cap (`IMPORT_MAX_BYTES`, ADR-022). */
export const DEFAULT_BUNDLE_MAX_BYTES = importMaxBytes({});

export interface TenancyRoutesDeps {
  /** The spec bundle of the pinned model version: what an import's changesets are checked against. */
  specBundle: SpecBundleSource;
  /** Largest import body in bytes; default the Excel upload cap. */
  maxBundleBytes?: number;
  /** The export clock (tests). */
  now?: () => Date;
  /**
   * Told after the commit when a real import made a brewing (or failed) tenant ready, with the tenant and the importing
   * owner: the server enqueues the worker's warm (`tenant.warm`). A failure is logged; the import stands.
   */
  onReady?: (who: { readonly tenantId: string; readonly userId: string }) => Promise<unknown>;
}

/** `glidepath-<slug>-<yyyy-mm-dd>.json`: the slug is the URL's (a-z, 0-9, -), so the name needs no quoting tricks. */
export function bundleFileName(slug: string, at: Date): string {
  return `glidepath-${slug.replace(/[^a-z0-9-]/g, '')}-${at.toISOString().slice(0, 10)}.json`;
}

/** The request body as text, or null once it passes `limit` bytes (the declared length is checked first). */
async function readCapped(c: Context<AppEnv>, limit: number): Promise<string | null> {
  const declared = Number(c.req.header('content-length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  const body = c.req.raw.body;
  if (body === null) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * `/api/t/:tenant/data/bundle` (TEN-03, contract `tenancyRoutes`), owners only (the role guard lets editors write,
 * so both routes carry `requireRole('owner')`), behind the auth, tenant and brewing middleware:
 *
 * - `GET`: the tenant's bundle (`TenantBundle`) as a download (`content-disposition: attachment`). Only the tenant
 *   of the request's transaction is read (RLS); the digest is computed over the contract-parsed document, which is
 *   exactly what an import parses back.
 * - `POST`: `TenantBundleImportRequest`, at most `maxBundleBytes`: checks the bundle (format, version, digest, model
 *   version, references: 422 otherwise) and imports it as changesets with origin `api`, or with `dryRun` only
 *   counts. Answers `TenantBundleImportResult`.
 *
 * TEN-04: both answer an owner while the tenant is brewing or its brew failed (`tenantBrewingGuard`), so a fresh tenant
 * can be filled from a bundle instead of the LLM. A real import into such a tenant that leaves it with scenarios makes
 * it `ready` in the same transaction (no job id, no steps: nothing brews any more); the tenant row is locked first, so
 * a `tenant.generate` job reaching its apply meanwhile waits, then finds the tenant ready and skips (the worker never
 * applies over a ready tenant). A bundle that leaves it without a scenario keeps the lifecycle, with a warning.
 */
export function registerTenancyRoutes(app: Hono<AppEnv>, deps: TenancyRoutesDeps): void {
  const maxBytes = deps.maxBundleBytes ?? DEFAULT_BUNDLE_MAX_BYTES;
  const now = deps.now ?? (() => new Date());
  const cache = new LruModelCache();
  const ownerOnly = requireRole('owner');

  // TEN-05: delete a company. Any member, whatever the role and whether or not its setup finished (the guards let
  // `/deletion` through); never a protected one. Same-origin and CSRF checks apply as to every write.
  app.get(tenancyRoutes.tenantDeletionInfo.path, async (c) => {
    TenantParams.parse(c.req.param());
    const t = c.get('tenant');
    const info = await getTenantCreator(t.tx);
    if (info === null) throw ApiError.notFound('No such tenant, or you are not a member of it.');
    return c.json(checked('tenant deletion', TenantDeletionInfo, { ...info, deletable: isDeletable(t.slug) }) as never, 200, { 'cache-control': 'no-store' });
  });

  app.post(tenancyRoutes.tenantDelete.path, (c) =>
    guarded(c, async () => {
      TenantParams.parse(c.req.param());
      const t = c.get('tenant');
      const { confirm } = TenantDeleteRequest.parse(await c.req.json());
      if (!isDeletable(t.slug)) throw ApiError.forbidden('This company is protected and cannot be deleted.');
      if (confirm !== (t.slug as string)) throw ApiError.badRequest('The confirmation does not name this company.');
      try {
        await deleteTenant(t.tx);
      } catch (err) {
        if (err instanceof TenancyError && err.reason === 'protected') throw ApiError.forbidden('This company is protected and cannot be deleted.');
        if (err instanceof TenancyError) throw ApiError.notFound('No such tenant, or you are not a member of it.');
        throw err;
      }
      c.get('log').info('company deleted', { tenant: t.slug, userId: t.userId });
      return c.json(checked('tenant deleted', TenantDeleted, { deleted: true }) as never, 200, { 'cache-control': 'no-store' });
    }),
  );

  app.get(tenancyRoutes.tenantBundleExport.path, ownerOnly, async (c) => {
    TenantParams.parse(c.req.param());
    const t = c.get('tenant');
    const at = now();
    const state = await loadTenantBundleState(t.tx);
    if (state === null) throw ApiError.notFound('No such tenant, or you are not a member of it.');
    const built = buildTenantBundle(state, { exportedAt: at.toISOString(), shortLabelOf });
    const parsed = checked('tenant bundle', TenantBundle, built);
    const body: TenantBundle = { ...parsed, digest: bundleDigest(parsed as unknown as TenantBundleDoc) };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${bundleFileName(t.slug, at)}"`,
        'cache-control': 'private, no-store',
        vary: 'Cookie',
      },
    });
  });

  app.post(tenancyRoutes.tenantBundleImport.path, ownerOnly, (c) =>
    guarded(c, async () => {
      TenantParams.parse(c.req.param());
      const text = await readCapped(c, maxBytes);
      if (text === null) {
        throw new ApiError({
          status: 413,
          title: 'Payload too large',
          detail: `The bundle is larger than the ${maxBytes} byte limit. Export a smaller tenant or raise IMPORT_MAX_BYTES.`,
        });
      }
      const req = TenantBundleImportRequest.parse(JSON.parse(text));
      const t = c.get('tenant');
      const dryRun = req.dryRun === true;
      // The lifecycle as of now, the row locked for a real import (see above); the membership's copy may be stale.
      const before = dryRun ? null : await getTenantLifecycle(t.tx, { forUpdate: true });
      const pin = await pinnedModel(t.tx, t.tenantId);
      const spec = await deps.specBundle(pin.semver);
      if (!spec) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
      try {
        const out = await importTenantBundle(t.tx, {
          bundle: req.bundle as unknown as TenantBundleDoc,
          actor: t.userId,
          specBundle: spec,
          dryRun,
          recompute: recomputeHook({ tenantId: t.tenantId, modelVersionId: pin.id, bundle: spec, cache }),
          now,
        });
        if (out === null) throw ApiError.notFound('No such tenant, or you are not a member of it.');
        let result = out;
        if (before !== null && before.status !== 'ready') {
          if ((await listScenarios(t.tx)).length > 0) {
            await setTenantLifecycle(t.tx, { status: 'ready', steps: [], jobId: null, at: now() });
            const onReady = deps.onReady;
            if (onReady) {
              const who = { tenantId: t.tenantId, userId: t.userId };
              afterCommit(c, async () => {
                await onReady(who);
              });
            }
          } else {
            result = { ...out, warnings: [...out.warnings, `The tenant stays ${before.status}: the bundle gave it no scenario.`] };
          }
        }
        return c.json(checked('bundle import', TenantBundleImportResult, result) as never, 200, { 'cache-control': 'no-store' });
      } catch (err) {
        if (err instanceof BundleInvalidError) {
          throw new ApiError({ status: 422, title: 'Validation failed', detail: err.message, type: problemTypes.validation });
        }
        throw err;
      }
    }),
  );
}
