import type { Model, ModelColumn, ModelIndex, ModelTable } from './model';
import { buildModel } from './model';
import type { SpecSchema } from './spec';

/**
 * Manual overlay (ADR-023): the columns and tables that hand-written migrations
 * in tier3-data/migrations/manual/ add on top of docs/spec/schema.json.
 *
 * The overlay feeds the typed tier-2 schema only (tier2-logic/data-access
 * scripts/gen-drizzle.ts, via `buildFullModel`). It never reaches the generated
 * SQL (`generateMigrations` uses `buildModel`): the manual SQL files stay the
 * single source of the DDL, and `manual-overlay.pg.test.ts` fails when this file
 * and that SQL disagree (columns, types, nullability, defaults, keys, indexes).
 *
 * Only structure that Drizzle models goes here: columns, primary/unique/foreign
 * keys, indexes. CHECK constraints, triggers, RLS policies and grants stay in SQL.
 */

/** Column types an overlay may use (Postgres spelling; `pgTypeName` maps them to `format_type` output). */
export const OVERLAY_TYPES = [
  'uuid',
  'text',
  'boolean',
  'integer',
  'bigint',
  'real',
  'bytea',
  'char(64)',
  'citext',
  'timestamptz',
  'text[]',
  'jsonb',
  'numeric',
  'date',
] as const;
export type OverlayType = (typeof OVERLAY_TYPES)[number];

/** Column defaults an overlay may use: the SQL text as Postgres reports it in the catalog. */
export type OverlayDefault =
  | 'true'
  | 'false'
  | '0'
  | 'now()'
  | 'gen_random_uuid()'
  | "'ready'::text"
  | "'published'::text"
  | "'shared'::text"
  | "'{}'::jsonb"
  | "'editor'::tenant_membership_role";

/** A column of an enum type of schema.json (e.g. `tenant_membership_role`), by the enum's name. */
export interface OverlayEnumType {
  enum: string;
}

export interface OverlayColumn {
  name: string;
  type: OverlayType | OverlayEnumType;
  notNull: boolean;
  default?: OverlayDefault;
}

export interface OverlayFk {
  name: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: 'cascade';
}

/** Columns appended to a table of schema.json (in this order, after its spec columns). */
export interface OverlayAddedColumns {
  table: string;
  /** The manual migration that adds them, relative to tier3-data/migrations/. */
  source: string;
  columns: OverlayColumn[];
}

/** A table that exists only in manual migrations. */
export interface OverlayTable {
  name: string;
  source: string;
  /** `global`: no tenant_id, no RLS. `tenant`: tenant_id NOT NULL, ENABLE + FORCE RLS. */
  scope: 'global' | 'tenant';
  columns: OverlayColumn[];
  primaryKey: string[];
  uniques?: { name: string; columns: string[] }[];
  fks?: OverlayFk[];
  indexes?: ModelIndex[];
}

/** Unique keys and foreign keys added to a table of schema.json (DATA-12 same-tenant references). */
export interface OverlayAddedKeys {
  table: string;
  source: string;
  uniques?: { name: string; columns: string[] }[];
  /** Deferrability and ON DELETE NO ACTION are SQL-only (Drizzle does not model deferrable keys). */
  fks?: OverlayFk[];
}

export interface ManualOverlay {
  addedColumns: OverlayAddedColumns[];
  tables: OverlayTable[];
  /** Applied after `addedColumns` and `tables`, in order: a unique key must precede the FKs that target it. */
  addedKeys?: OverlayAddedKeys[];
  /**
   * Manual migrations that change no table, column or key (only functions and their grants), named so every manual
   * file is still accounted for; the catalog diff covers tables, so these need no model entry.
   */
  routinesOnly?: { source: string; routines: string[] }[];
}

const M1 = 'manual/0001_solver_run_progress_scenario_archived.sql';
const M2 = 'manual/0002_auth_tables.sql';
const M3 = 'manual/0003_stored_object.sql';
const M4 = 'manual/0004_same_tenant_references.sql';
const M5 = 'manual/0005_scenario_sort_order.sql';
const M6 = 'manual/0006_access_provision_user.sql';
const M7 = 'manual/0007_scenario_is_default.sql';
const M8 = 'manual/0008_tenant_lifecycle.sql';
const M9 = 'manual/0009_market_benchmark.sql';
const M10 = 'manual/0010_access_domain_rule.sql';
const M11 = 'manual/0011_user_registration.sql';
const M12 = 'manual/0012_generate_run_actuals.sql';
const M13 = 'manual/0013_market_benchmark_taxonomy.sql';
const M14 = 'manual/0014_tenant_model_version.sql';
const M15 = 'manual/0015_scenario_owner_visibility.sql';
const M16 = 'manual/0016_scenario_run.sql';
const M17 = 'manual/0017_ask_job.sql';
const M18 = 'manual/0018_inventory_import.sql';
const M19 = 'manual/0019_solver_run_problem_idx.sql';
const M20 = 'manual/0020_tenant_creation_quota.sql';
const M21 = 'manual/0021_page_view.sql';

/** Composite (tenant_id, column) -> target (tenant_id, id): a tenant row can only reference its own tenant's rows. */
const sameTenant = (table: string, column: string, refTable: string): OverlayFk => ({
  name: `${table}_${column}_fkey`,
  columns: ['tenant_id', column],
  refTable,
  refColumns: ['tenant_id', 'id'],
});

export const MANUAL_OVERLAY: ManualOverlay = {
  addedColumns: [
    {
      table: 'solver_run',
      source: M1,
      columns: [
        { name: 'progress', type: 'real', notNull: true, default: '0' },
        { name: 'progress_note', type: 'text', notNull: false },
        { name: 'cancel_requested', type: 'boolean', notNull: true, default: 'false' },
        { name: 'updated_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
    },
    {
      table: 'scenario',
      source: M1,
      columns: [{ name: 'archived', type: 'boolean', notNull: true, default: 'false' }],
    },
    {
      table: 'scenario',
      source: M5,
      columns: [{ name: 'sort_order', type: 'integer', notNull: false }],
    },
    {
      table: 'scenario',
      source: M7,
      columns: [{ name: 'is_default', type: 'boolean', notNull: true, default: 'false' }],
    },
    {
      table: 'scenario',
      source: M15,
      columns: [
        { name: 'owner_id', type: 'uuid', notNull: false },
        { name: 'visibility', type: 'text', notNull: true, default: "'shared'::text" },
      ],
    },
    {
      table: 'tenant',
      source: M8,
      columns: [
        { name: 'lifecycle', type: 'text', notNull: true, default: "'ready'::text" },
        { name: 'lifecycle_detail', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'client_type', type: 'text', notNull: false },
        { name: 'industry', type: 'text', notNull: false },
        { name: 'created_by', type: 'uuid', notNull: false },
      ],
    },
    {
      table: 'app_user',
      source: M11,
      columns: [
        { name: 'registered_at', type: 'timestamptz', notNull: false },
        { name: 'last_seen_at', type: 'timestamptz', notNull: false },
        { name: 'created_at', type: 'timestamptz', notNull: false, default: 'now()' },
      ],
    },
    {
      table: 'market_benchmark',
      source: M13,
      columns: [
        { name: 'facets', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'method', type: 'text', notNull: true, default: "'published'::text" },
        { name: 'derivation', type: 'text', notNull: false },
      ],
    },
  ],
  tables: [
    {
      name: 'auth_token',
      source: M2,
      scope: 'global',
      columns: [
        { name: 'id', type: 'uuid', notNull: true, default: 'gen_random_uuid()' },
        { name: 'token_hash', type: 'text', notNull: true },
        { name: 'email', type: 'citext', notNull: true },
        { name: 'user_id', type: 'uuid', notNull: false },
        { name: 'expires_at', type: 'timestamptz', notNull: true },
        { name: 'consumed_at', type: 'timestamptz', notNull: false },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
      primaryKey: ['id'],
      uniques: [{ name: 'auth_token_token_hash_key', columns: ['token_hash'] }],
      fks: [
        {
          name: 'auth_token_user_id_fkey',
          columns: ['user_id'],
          refTable: 'app_user',
          refColumns: ['id'],
          onDelete: 'cascade',
        },
      ],
      indexes: [{ name: 'auth_token_expires_at_idx', columns: ['expires_at'], unique: false }],
    },
    {
      name: 'auth_session',
      source: M2,
      scope: 'global',
      columns: [
        { name: 'id', type: 'uuid', notNull: true, default: 'gen_random_uuid()' },
        { name: 'user_id', type: 'uuid', notNull: true },
        { name: 'expires_at', type: 'timestamptz', notNull: true },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
      primaryKey: ['id'],
      fks: [
        {
          name: 'auth_session_user_id_fkey',
          columns: ['user_id'],
          refTable: 'app_user',
          refColumns: ['id'],
          onDelete: 'cascade',
        },
      ],
      indexes: [
        { name: 'auth_session_user_id_idx', columns: ['user_id'], unique: false },
        { name: 'auth_session_expires_at_idx', columns: ['expires_at'], unique: false },
      ],
    },
    {
      name: 'passkey',
      source: M2,
      scope: 'global',
      columns: [
        { name: 'credential_id', type: 'text', notNull: true },
        { name: 'user_id', type: 'uuid', notNull: true },
        { name: 'public_key', type: 'bytea', notNull: true },
        { name: 'sign_count', type: 'bigint', notNull: true, default: '0' },
        { name: 'transports', type: 'text[]', notNull: false },
        { name: 'label', type: 'text', notNull: false },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'last_used_at', type: 'timestamptz', notNull: false },
      ],
      primaryKey: ['credential_id'],
      fks: [
        {
          name: 'passkey_user_id_fkey',
          columns: ['user_id'],
          refTable: 'app_user',
          refColumns: ['id'],
          onDelete: 'cascade',
        },
      ],
      indexes: [{ name: 'passkey_user_id_idx', columns: ['user_id'], unique: false }],
    },
    {
      name: 'stored_object',
      source: M3,
      scope: 'tenant',
      columns: [
        { name: 'tenant_id', type: 'uuid', notNull: true },
        { name: 'bucket', type: 'text', notNull: true },
        { name: 'key', type: 'text', notNull: true },
        { name: 'content_type', type: 'text', notNull: true },
        { name: 'bytes', type: 'bytea', notNull: true },
        { name: 'sha256', type: 'char(64)', notNull: true },
        { name: 'size', type: 'bigint', notNull: true },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'expires_at', type: 'timestamptz', notNull: false },
      ],
      primaryKey: ['tenant_id', 'bucket', 'key'],
      fks: [{ name: 'stored_object_tenant_id_fkey', columns: ['tenant_id'], refTable: 'tenant', refColumns: ['id'] }],
      indexes: [
        { name: 'stored_object_expires_idx', columns: ['expires_at'], unique: false, where: 'expires_at IS NOT NULL' },
      ],
    },
    {
      name: 'tenant_invite',
      source: M8,
      scope: 'tenant',
      columns: [
        { name: 'id', type: 'uuid', notNull: true, default: 'gen_random_uuid()' },
        { name: 'tenant_id', type: 'uuid', notNull: true },
        { name: 'email', type: 'citext', notNull: true },
        { name: 'role', type: { enum: 'tenant_membership_role' }, notNull: true },
        { name: 'token_hash', type: 'text', notNull: true },
        { name: 'invited_by', type: 'uuid', notNull: false },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'expires_at', type: 'timestamptz', notNull: true },
        { name: 'accepted_at', type: 'timestamptz', notNull: false },
        { name: 'accepted_by', type: 'uuid', notNull: false },
      ],
      primaryKey: ['id'],
      uniques: [{ name: 'tenant_invite_token_hash_key', columns: ['token_hash'] }],
      fks: [
        { name: 'tenant_invite_tenant_id_fkey', columns: ['tenant_id'], refTable: 'tenant', refColumns: ['id'] },
        { name: 'tenant_invite_invited_by_fkey', columns: ['invited_by'], refTable: 'app_user', refColumns: ['id'] },
        { name: 'tenant_invite_accepted_by_fkey', columns: ['accepted_by'], refTable: 'app_user', refColumns: ['id'] },
      ],
      indexes: [{ name: 'tenant_invite_tenant_id_created_at_idx', columns: ['tenant_id', 'created_at'], unique: false }],
    },
    {
      name: 'market_benchmark',
      source: M9,
      scope: 'global',
      columns: [
        { name: 'id', type: 'text', notNull: true },
        { name: 'category', type: 'text', notNull: true },
        { name: 'name', type: 'text', notNull: true },
        { name: 'value', type: 'numeric', notNull: true },
        { name: 'unit', type: 'text', notNull: true },
        { name: 'region', type: 'text', notNull: true },
        { name: 'source_title', type: 'text', notNull: true },
        { name: 'source_url', type: 'text', notNull: true },
        { name: 'as_of', type: 'date', notNull: true },
        { name: 'confidence', type: 'text', notNull: true },
        { name: 'note', type: 'text', notNull: false },
        { name: 'updated_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
      primaryKey: ['id'],
      indexes: [{ name: 'market_benchmark_category_idx', columns: ['category'], unique: false }],
    },
    {
      name: 'scenario_run',
      source: M16,
      scope: 'tenant',
      columns: [
        { name: 'tenant_id', type: 'uuid', notNull: true },
        { name: 'id', type: 'uuid', notNull: true, default: 'gen_random_uuid()' },
        { name: 'scenario_id', type: 'uuid', notNull: true },
        { name: 'scenario_version', type: 'integer', notNull: true },
        { name: 'input_hash', type: 'text', notNull: true },
        { name: 'kind', type: 'text', notNull: true },
        { name: 'created_by', type: 'uuid', notNull: true },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'note', type: 'text', notNull: false },
        { name: 'headline', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'changed_summary', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'inputs', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'node_overrides', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
      ],
      primaryKey: ['id'],
      fks: [
        { name: 'scenario_run_tenant_id_fkey', columns: ['tenant_id'], refTable: 'tenant', refColumns: ['id'] },
        {
          name: 'scenario_run_scenario_id_fkey',
          columns: ['tenant_id', 'scenario_id'],
          refTable: 'scenario',
          refColumns: ['tenant_id', 'id'],
        },
        { name: 'scenario_run_created_by_fkey', columns: ['created_by'], refTable: 'app_user', refColumns: ['id'] },
      ],
      indexes: [
        { name: 'scenario_run_tenant_id_created_at_idx', columns: ['tenant_id', 'created_at'], unique: false },
        {
          name: 'scenario_run_tenant_id_scenario_id_created_at_idx',
          columns: ['tenant_id', 'scenario_id', 'created_at'],
          unique: false,
        },
      ],
    },
    {
      name: 'ask_job',
      source: M17,
      scope: 'tenant',
      columns: [
        { name: 'tenant_id', type: 'uuid', notNull: true },
        { name: 'id', type: 'uuid', notNull: true, default: 'gen_random_uuid()' },
        { name: 'scenario_id', type: 'uuid', notNull: true },
        { name: 'scenario_version', type: 'integer', notNull: true },
        { name: 'created_by', type: 'uuid', notNull: true },
        { name: 'question', type: 'text', notNull: true },
        { name: 'status', type: 'text', notNull: true },
        { name: 'intent', type: 'text', notNull: false },
        { name: 'result', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'error', type: 'jsonb', notNull: false },
        { name: 'usage', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'changeset_id', type: 'uuid', notNull: false },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'updated_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
      primaryKey: ['id'],
      fks: [
        { name: 'ask_job_tenant_id_fkey', columns: ['tenant_id'], refTable: 'tenant', refColumns: ['id'] },
        { name: 'ask_job_scenario_id_fkey', columns: ['tenant_id', 'scenario_id'], refTable: 'scenario', refColumns: ['tenant_id', 'id'] },
        { name: 'ask_job_changeset_id_fkey', columns: ['tenant_id', 'changeset_id'], refTable: 'changeset', refColumns: ['tenant_id', 'id'] },
        { name: 'ask_job_created_by_fkey', columns: ['created_by'], refTable: 'app_user', refColumns: ['id'] },
      ],
      indexes: [{ name: 'ask_job_tenant_id_created_by_created_at_idx', columns: ['tenant_id', 'created_by', 'created_at'], unique: false }],
    },
    {
      name: 'inventory_import',
      source: M18,
      scope: 'tenant',
      columns: [
        { name: 'tenant_id', type: 'uuid', notNull: true },
        { name: 'id', type: 'uuid', notNull: true, default: 'gen_random_uuid()' },
        { name: 'created_by', type: 'uuid', notNull: true },
        { name: 'kind', type: 'text', notNull: false },
        { name: 'file_name', type: 'text', notNull: true },
        { name: 'object_key', type: 'text', notNull: false },
        { name: 'status', type: 'text', notNull: true },
        { name: 'mapping', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'preview', type: 'jsonb', notNull: true, default: "'{}'::jsonb" },
        { name: 'error', type: 'jsonb', notNull: false },
        { name: 'changeset_id', type: 'uuid', notNull: false },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'updated_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
      primaryKey: ['id'],
      fks: [
        { name: 'inventory_import_tenant_id_fkey', columns: ['tenant_id'], refTable: 'tenant', refColumns: ['id'] },
        { name: 'inventory_import_changeset_id_fkey', columns: ['tenant_id', 'changeset_id'], refTable: 'changeset', refColumns: ['tenant_id', 'id'] },
        { name: 'inventory_import_created_by_fkey', columns: ['created_by'], refTable: 'app_user', refColumns: ['id'] },
      ],
      indexes: [{ name: 'inventory_import_tenant_id_created_at_idx', columns: ['tenant_id', 'created_at'], unique: false }],
    },
    {
      name: 'access_domain_rule',
      source: M10,
      scope: 'global',
      columns: [
        { name: 'domain', type: 'citext', notNull: true },
        { name: 'tenant_slug', type: 'text', notNull: true },
        { name: 'role', type: { enum: 'tenant_membership_role' }, notNull: true, default: "'editor'::tenant_membership_role" },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'created_by', type: 'uuid', notNull: false },
      ],
      primaryKey: ['domain', 'tenant_slug'],
      fks: [{ name: 'access_domain_rule_created_by_fkey', columns: ['created_by'], refTable: 'app_user', refColumns: ['id'] }],
    },
    {
      name: 'page_view',
      source: M21,
      scope: 'global',
      columns: [
        { name: 'id', type: 'uuid', notNull: true },
        { name: 'user_id', type: 'uuid', notNull: true },
        { name: 'session_id', type: 'text', notNull: true },
        { name: 'tenant_slug', type: 'text', notNull: false },
        { name: 'route', type: 'text', notNull: true },
        { name: 'started_at', type: 'timestamptz', notNull: true },
        { name: 'seconds', type: 'integer', notNull: true, default: '0' },
        { name: 'created_at', type: 'timestamptz', notNull: true, default: 'now()' },
        { name: 'updated_at', type: 'timestamptz', notNull: true, default: 'now()' },
      ],
      primaryKey: ['id'],
      fks: [{ name: 'page_view_user_id_fkey', columns: ['user_id'], refTable: 'app_user', refColumns: ['id'], onDelete: 'cascade' }],
      indexes: [
        { name: 'page_view_user_started_idx', columns: ['user_id', 'started_at'], unique: false },
        { name: 'page_view_started_idx', columns: ['started_at'], unique: false },
      ],
    },
  ],
  addedKeys: [
    {
      table: 'scenario',
      source: M4,
      uniques: [{ name: 'scenario_tenant_id_id_key', columns: ['tenant_id', 'id'] }],
      fks: [sameTenant('scenario', 'parent_id', 'scenario')],
    },
    {
      table: 'changeset',
      source: M4,
      uniques: [{ name: 'changeset_tenant_id_id_key', columns: ['tenant_id', 'id'] }],
      fks: [sameTenant('changeset', 'scenario_id', 'scenario'), sameTenant('changeset', 'reverts_id', 'changeset')],
    },
    { table: 'variable_value', source: M4, fks: [sameTenant('variable_value', 'changeset_id', 'changeset')] },
    {
      table: 'scenario_value',
      source: M4,
      fks: [sameTenant('scenario_value', 'scenario_id', 'scenario'), sameTenant('scenario_value', 'changeset_id', 'changeset')],
    },
    { table: 'node_override', source: M4, fks: [sameTenant('node_override', 'scenario_id', 'scenario')] },
    { table: 'market_snapshot', source: M4, fks: [sameTenant('market_snapshot', 'applied_changeset_id', 'changeset')] },
    { table: 'import_job', source: M4, fks: [sameTenant('import_job', 'changeset_id', 'changeset')] },
    { table: 'calc_run', source: M4, fks: [sameTenant('calc_run', 'scenario_id', 'scenario')] },
    {
      table: 'solver_run',
      source: M4,
      fks: [sameTenant('solver_run', 'scenario_id', 'scenario'), sameTenant('solver_run', 'result_scenario_id', 'scenario')],
    },
    { table: 'ai_reconfig_job', source: M4, fks: [sameTenant('ai_reconfig_job', 'changeset_id', 'changeset')] },
    {
      table: 'tenant',
      source: M8,
      fks: [{ name: 'tenant_created_by_fkey', columns: ['created_by'], refTable: 'app_user', refColumns: ['id'] }],
    },
  ],
  routinesOnly: [
    { source: M6, routines: ['access_provision_user(citext, text)'] },
    // NXT-06: the brew estimate's actuals (a function and an owner-only policy on tenant; no table, column or key)
    { source: M12, routines: ['generate_run_actuals(text, integer)'] },
    // UAT-03: create_tenant and upgrade_tenants_model_version (functions and an owner-only policy; no table, column or key)
    // STU-01: an expression index on solver_run (no table, column or key; the catalog diff leaves expression indexes out)
    { source: M19, routines: [] },
    // Per-login company cap: count_tenants_created_by and an owner-only policy on tenant (no table, column or key)
    { source: M20, routines: ['count_tenants_created_by(uuid)'] },
    { source: M14, routines: ['create_tenant(text, text, text, text, uuid)', 'upgrade_tenants_model_version(text)'] },
  ],
};

const OVERLAY_DEFAULTS: readonly string[] = [
  'true',
  'false',
  '0',
  'now()',
  'gen_random_uuid()',
  "'ready'::text",
  "'published'::text",
  "'shared'::text",
  "'{}'::jsonb",
  "'editor'::tenant_membership_role",
];

/** What `format_type()` reports for a column type of the model or the overlay. */
export function pgTypeName(sqlType: string): string {
  if (sqlType === 'timestamptz') return 'timestamp with time zone';
  if (sqlType === 'bigserial') return 'bigint';
  const ch = /^char\((\d+)\)$/.exec(sqlType);
  if (ch) return `character(${ch[1]})`;
  return sqlType;
}

function overlayColumn(c: OverlayColumn, where: string, enums: Model['enums'], source?: string): ModelColumn {
  let col: ModelColumn;
  if (typeof c.type === 'object') {
    const name = c.type.enum;
    const e = enums.find((x) => x.name === name);
    if (!e) throw new Error(`${where}: unknown enum "${name}" (an overlay column may use the enums of schema.json only)`);
    col = { name: c.name, sqlType: e.name, enumType: e, notNull: c.notNull, description: '' };
  } else {
    if (!(OVERLAY_TYPES as readonly string[]).includes(c.type)) throw new Error(`${where}: unsupported overlay type "${c.type}"`);
    col = { name: c.name, sqlType: c.type, notNull: c.notNull, description: '' };
  }
  if (c.default !== undefined && !OVERLAY_DEFAULTS.includes(c.default)) throw new Error(`${where}: unsupported overlay default "${c.default}"`);
  if (source) col.manualSource = source;
  if (c.default !== undefined) col.defaultSql = c.default;
  return col;
}

function assertColumns(where: string, have: ModelColumn[], names: string[]): void {
  for (const n of names) if (!have.some((c) => c.name === n)) throw new Error(`${where}: column "${n}" does not exist`);
}

/**
 * schema.json model plus the manual overlay: the shape of the database after
 * every migration (generated and manual). Pure. Fails on any overlay entry that
 * clashes with schema.json or refers to something that does not exist.
 */
export function buildFullModel(schema: SpecSchema, overlay: ManualOverlay = MANUAL_OVERLAY): Model {
  const base = buildModel(schema);
  const tables: ModelTable[] = base.tables.map((t) => ({ ...t, columns: [...t.columns] }));
  const byName = new Map(tables.map((t) => [t.name, t]));

  // Columns added to schema.json tables go first; columns a later manual migration adds to a manual table go after
  // that table exists (below).
  const overlayTableNames = new Set(overlay.tables.map((o) => o.name));
  const addColumns = (add: OverlayAddedColumns): void => {
    const t = byName.get(add.table);
    if (!t) throw new Error(`overlay: columns added to unknown table "${add.table}"`);
    for (const c of add.columns) {
      if (t.columns.some((x) => x.name === c.name)) throw new Error(`overlay: ${add.table}.${c.name} already exists`);
      t.columns.push(overlayColumn(c, `${add.table}.${c.name}`, base.enums, add.source));
    }
  };
  for (const add of overlay.addedColumns) if (!overlayTableNames.has(add.table)) addColumns(add);

  for (const o of overlay.tables) {
    if (byName.has(o.name)) throw new Error(`overlay: table "${o.name}" already exists`);
    const columns = o.columns.map((c) => overlayColumn(c, `${o.name}.${c.name}`, base.enums));
    const names = columns.map((c) => c.name);
    if (new Set(names).size !== names.length) throw new Error(`overlay: ${o.name} has duplicate columns`);
    assertColumns(`overlay: ${o.name} pk`, columns, o.primaryKey);
    for (const k of o.primaryKey) {
      if (!columns.find((c) => c.name === k)!.notNull) throw new Error(`overlay: ${o.name} pk column "${k}" is nullable`);
    }
    if (o.scope === 'tenant') {
      const tid = columns.find((c) => c.name === 'tenant_id');
      if (!tid || tid.sqlType !== 'uuid' || !tid.notNull) throw new Error(`overlay: tenant table ${o.name} needs tenant_id uuid NOT NULL`);
    } else if (names.includes('tenant_id')) {
      throw new Error(`overlay: global table ${o.name} must not have tenant_id`);
    }
    const uniques = o.uniques ?? [];
    for (const u of uniques) assertColumns(`overlay: ${o.name} unique ${u.name}`, columns, u.columns);
    const indexes = o.indexes ?? [];
    for (const i of indexes) assertColumns(`overlay: ${o.name} index ${i.name}`, columns, i.columns);
    const fks = (o.fks ?? []).map((f) => {
      assertColumns(`overlay: ${o.name} fk ${f.name}`, columns, f.columns);
      const target = byName.get(f.refTable);
      if (!target) throw new Error(`overlay: ${o.name} fk ${f.name} targets unknown table "${f.refTable}" (overlay tables must follow their targets)`);
      assertColumns(`overlay: ${o.name} fk ${f.name} target ${f.refTable}`, target.columns, f.refColumns);
      const ref = { name: f.name, columns: f.columns, refTable: f.refTable, refColumns: f.refColumns };
      return f.onDelete ? { ...ref, onDelete: f.onDelete } : ref;
    });
    const t: ModelTable = {
      name: o.name,
      scope: o.scope,
      description: '',
      columns,
      primaryKey: o.primaryKey,
      uniques,
      fks,
      indexes,
      manualSource: o.source,
      unenforcedRefs: [],
    };
    tables.push(t);
    byName.set(t.name, t);
  }

  for (const add of overlay.addedColumns) if (overlayTableNames.has(add.table)) addColumns(add);

  for (const add of overlay.addedKeys ?? []) {
    const t = byName.get(add.table);
    if (!t) throw new Error(`overlay: keys added to unknown table "${add.table}"`);
    const names = new Set([...t.uniques.map((u) => u.name), ...t.fks.map((f) => f.name), `${t.name}_pkey`]);
    const claim = (name: string): void => {
      if (names.has(name)) throw new Error(`overlay: ${t.name} already has a key named "${name}"`);
      names.add(name);
    };
    for (const u of add.uniques ?? []) {
      assertColumns(`overlay: ${t.name} unique ${u.name}`, t.columns, u.columns);
      claim(u.name);
      t.uniques = [...t.uniques, { name: u.name, columns: u.columns }];
    }
    for (const f of add.fks ?? []) {
      assertColumns(`overlay: ${t.name} fk ${f.name}`, t.columns, f.columns);
      const target = byName.get(f.refTable);
      if (!target) throw new Error(`overlay: ${t.name} fk ${f.name} targets unknown table "${f.refTable}"`);
      assertColumns(`overlay: ${t.name} fk ${f.name} target ${f.refTable}`, target.columns, f.refColumns);
      const isKey = sameList(target.primaryKey, f.refColumns) || target.uniques.some((u) => sameList(u.columns, f.refColumns));
      if (!isKey) throw new Error(`overlay: ${t.name} fk ${f.name} targets ${f.refTable}(${f.refColumns.join(', ')}), not a primary or unique key`);
      claim(f.name);
      const ref = { name: f.name, columns: f.columns, refTable: f.refTable, refColumns: f.refColumns };
      t.fks = [...t.fks, f.onDelete ? { ...ref, onDelete: f.onDelete } : ref];
    }
  }

  return { ...base, tables: dependencyOrder(tables) };
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Referenced tables first (self-references aside), otherwise the given order: the order schema.ts declares them in. */
function dependencyOrder(tables: ModelTable[]): ModelTable[] {
  const out: ModelTable[] = [];
  const done = new Set<string>();
  const remaining = [...tables];
  while (remaining.length) {
    const i = remaining.findIndex((t) => t.fks.every((f) => f.refTable === t.name || done.has(f.refTable)));
    if (i < 0) throw new Error(`overlay: foreign key cycle among ${remaining.map((t) => t.name).join(', ')}`);
    const [t] = remaining.splice(i, 1);
    out.push(t!);
    done.add(t!.name);
  }
  return out;
}
