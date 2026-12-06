import { sql, type Db } from '@glidepath/data-access';

/** One tenant re-pinned by `upgrade_tenants_model_version` (manual migration 0014). */
export interface UpgradedTenant {
  readonly tenantId: string;
  readonly slug: string;
  readonly fromSemver: string;
  readonly scenarios: number;
}

export interface UpgradeReport {
  readonly semver: string;
  readonly tenants: readonly UpgradedTenant[];
}

/**
 * UAT-03: move every tenant (and its scenarios) to the published model version `semver`, through the owner-only SQL
 * function of manual migration 0014. Runs on the owner connection of the migrate entry (DATABASE_URL_MIGRATE) after the
 * model definitions of that version are loaded. Idempotent: tenants already on it are left out of the report. Tenant
 * values are untouched; the server serves one spec version (SPEC_DIR), so this keeps every tenant readable after a bump.
 */
export async function upgradeTenantsToModelVersion(db: Db, semver: string): Promise<UpgradeReport> {
  const { rows } = await db.execute<{ tenant_id: string; slug: string; from_semver: string; scenarios: number }>(
    sql`select tenant_id, slug, from_semver, scenarios from upgrade_tenants_model_version(${semver})`,
  );
  return {
    semver,
    tenants: rows.map((r) => ({ tenantId: r.tenant_id, slug: r.slug, fromSemver: r.from_semver, scenarios: Number(r.scenarios) })),
  };
}
