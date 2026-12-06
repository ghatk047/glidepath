import { createDb, migrate, type MarketBenchmarkLoadReport, type MigrateResult } from '@glidepath/data-access';
import { seedMarketBenchmarks } from './benchmarks';
import { findTier3Data, readSeedInputs } from './files';
import { loadModelDefs, type ModelDefsReport } from './model-defs';
import { seedTenant, type TenantSeedReport } from './tenant';
import { join } from 'node:path';
import { seedIds } from './ids';
import { recordParity, type ParityRecord } from './parity';
import { importAiCache, type ImportAiCacheReport } from '../jobs/ai/cache';
import { defaultSolverDeps } from '../jobs/solver/deps';
import type { SolverJobDeps } from '../jobs/solver/types';
import { warmTenant, type WarmReport } from '../warm';
import { upgradeTenantsToModelVersion, type UpgradeReport } from './upgrade';

export interface MigrateRunOptions {
  /** DATABASE_URL_MIGRATE: the owner role. */
  readonly databaseUrl: string;
  /** Tenant seed folder to load (`aa`); none: migrations only. The market benchmarks are loaded with it. */
  readonly seed?: string;
  /** `--benchmarks` (BMK-02): load the global market benchmark snapshot, also without a tenant seed. */
  readonly benchmarks?: boolean;
  /** `--ai-cache <dir>`: a rehearsal bundle (AI-06) imported as an ai_reconfig_job in review, after the seed. */
  readonly aiCache?: string;
  /** `--ai-cache-tenant`: slug of the tenant that owns the imported job; default the bundle's `homeTenant`. */
  readonly aiCacheTenant?: string;
  /** `--parity <dir>`: the report folder of `pnpm parity:golden`, recorded as the latest parity of `parityTenant` (API-14). */
  readonly parity?: string;
  /** `--parity-tenant`: slug of the tenant the reports are for; default the seed tenant. */
  readonly parityTenant?: string;
  /** WARM=1 (demo profile, JOB-04): after the seed, pre-run the demo's solver jobs into the result cache. */
  readonly warm?: boolean;
  /** Solver dependencies of the warm step (tests pass their own); default: the spec bundle from SPEC_DIR. */
  readonly warmDeps?: SolverJobDeps;
  /**
   * UPGRADE_TENANTS=1 (UAT-03): after the model definitions of the seed's spec version are loaded, re-pin every tenant
   * and its scenarios to that version (manual migration 0014), so a spec bump reaches tenants created before it.
   */
  readonly upgradeTenants?: boolean;
  /** DEMO_USER_EMAIL */
  readonly demoUserEmail?: string;
  /** DEMO_USER_NAME */
  readonly demoUserName?: string;
  /** Directory holding migrations/ and seed/; default: found above this module (TIER3_DATA_DIR). */
  readonly tier3Data?: string;
  readonly log?: (message: string) => void;
}

export interface MigrateRunReport {
  readonly migrations: MigrateResult;
  readonly modelDefs: ModelDefsReport | null;
  readonly tenant: TenantSeedReport | null;
  /** The market benchmark snapshot (BMK-02), when a seed or `--benchmarks` was given and tier3-data holds one. */
  readonly benchmarks: MarketBenchmarkLoadReport | null;
  /** The imported AI cache bundle, when `--ai-cache` was given. */
  readonly aiCache: ImportAiCacheReport | null;
  /** The recorded parity, when `--parity` was given (and a tenant seeded). */
  readonly parity?: ParityRecord;
  /** The cache warm, when `warm` was set (and a tenant seeded). */
  readonly warm?: WarmReport;
  /** The tenants re-pinned to the seed's model version, when `upgradeTenants` was set (and a tenant seeded). */
  readonly upgrade?: UpgradeReport;
  /** Everything this run wrote: migration files, definition rows, tenant rows and changesets. 0 on a rerun. */
  readonly changes: number;
}

const benchmarkChanges = (r: MarketBenchmarkLoadReport | null): number => (r === null ? 0 : r.inserted + r.updated);

/**
 * What `node dist/migrate.js --seed aa` does: data-access `migrate()`, the global market benchmarks (BMK-02), the
 * global model definitions, then the tenant seed through applyChangeset (origin `seed`). Safe to run again.
 */
export async function runMigrate(o: MigrateRunOptions): Promise<MigrateRunReport> {
  const log = o.log ?? (() => undefined);
  const tier3Data = o.tier3Data ?? findTier3Data();
  const migrations = await migrate(o.databaseUrl, { dir: join(tier3Data, 'migrations'), log });
  log(`migrate: migrations: ${migrations.applied.length} applied, ${migrations.skipped.length} already applied`);
  const benchmarks = o.seed !== undefined || o.benchmarks === true ? await seedMarketBenchmarks(o.databaseUrl, tier3Data, log) : null;
  const base = migrations.applied.length + benchmarkChanges(benchmarks);
  if (o.seed === undefined && o.aiCache === undefined && o.parity === undefined)
    return { migrations, modelDefs: null, tenant: null, benchmarks, aiCache: null, changes: base };
  if (o.seed === undefined) {
    // Cache bundle without a seed: the home tenant must exist already.
    const handle = createDb(o.databaseUrl, { poolMax: 2 });
    try {
      const aiCache =
        o.aiCache === undefined
          ? null
          : await importAiCache(handle.db, { dir: o.aiCache, ...(o.aiCacheTenant === undefined ? {} : { homeTenant: o.aiCacheTenant }), log });
      let parity: ParityRecord | undefined;
      if (o.parity !== undefined) {
        if (o.parityTenant === undefined) throw new Error('migrate: --parity without --seed needs --parity-tenant <slug>');
        parity = await recordParity(handle.db, { dir: o.parity, tenant: o.parityTenant, log });
      }
      return {
        migrations,
        modelDefs: null,
        tenant: null,
        benchmarks,
        aiCache,
        ...(parity === undefined ? {} : { parity }),
        changes: base + (aiCache?.created ? 1 : 0),
      };
    } finally {
      await handle.close();
    }
  }

  const inputs = await readSeedInputs(tier3Data, o.seed);
  const handle = createDb(o.databaseUrl, { poolMax: 2 });
  try {
    const modelDefs = await loadModelDefs(handle.db, inputs.global, inputs.tenant);
    log(`migrate: model definitions: ${modelDefs.total} rows inserted`);
    let upgrade: UpgradeReport | undefined;
    if (o.upgradeTenants) {
      upgrade = await upgradeTenantsToModelVersion(handle.db, inputs.global.bundle.specVersion);
      log(
        `migrate: upgrade: ${upgrade.tenants.length} tenant(s) moved to model ${upgrade.semver}` +
          (upgrade.tenants.length ? ` (${upgrade.tenants.map((t) => `${t.slug} from ${t.fromSemver}`).join(', ')})` : ''),
      );
    }
    const tenant = await seedTenant(handle.db, {
      slug: inputs.slug,
      seed: inputs.tenant,
      sourcing: inputs.sourcing,
      bundle: inputs.global.bundle,
      modelVersionId: modelDefs.modelVersionId,
      ...(o.demoUserEmail === undefined ? {} : { demoUserEmail: o.demoUserEmail }),
      ...(o.demoUserName === undefined ? {} : { demoUserName: o.demoUserName }),
    });
    log(`migrate: tenant ${inputs.slug}: ${tenant.total} rows/changesets written`);
    const aiCache =
      o.aiCache === undefined
        ? null
        : await importAiCache(handle.db, { dir: o.aiCache, ...(o.aiCacheTenant === undefined ? {} : { homeTenant: o.aiCacheTenant }), log });
    const parity =
      o.parity === undefined ? undefined : await recordParity(handle.db, { dir: o.parity, tenant: o.parityTenant ?? inputs.slug, log });
    let warm: WarmReport | undefined;
    if (o.warm) {
      warm = await warmTenant({
        db: handle.db,
        tenantId: tenant.tenantId,
        userId: seedIds.seedActor(),
        deps: o.warmDeps ?? defaultSolverDeps(),
        log,
      });
      log(`migrate: warm: ${warm.ran} ran, ${warm.hits} cached, ${warm.skipped} skipped, ${warm.failed} failed`);
    }
    return {
      migrations,
      modelDefs,
      tenant,
      benchmarks,
      aiCache,
      ...(parity === undefined ? {} : { parity }),
      ...(warm === undefined ? {} : { warm }),
      ...(upgrade === undefined ? {} : { upgrade }),
      changes: base + modelDefs.total + (upgrade?.tenants.length ?? 0) + tenant.total + (aiCache?.created ? 1 : 0),
    };
  } finally {
    await handle.close();
  }
}
