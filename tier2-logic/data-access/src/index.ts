export const packageName = '@glidepath/data-access';

export { createDb } from './db';
export type { Db, DbHandle } from './db';
export { migrate, listMigrations, defaultMigrationsDir, TRACKING_TABLE } from './migrate';
export type { MigrateOptions, MigrateResult, MigrationFile } from './migrate';
export {
  poolConfig,
  connectionConfig,
  resolveDbOptions,
  dbOptionsFromEnv,
  DEFAULT_POOL_MAX,
} from './config';
export type { DbOptions, ResolvedDbOptions } from './config';
export * from './objects';
export { withTenant, withUser } from './tenant';
export type { TenantTx, UserTx } from './tenant';
export { TenantScopeError } from './scope';
// Read repositories (DATA-05): only inside withTenant / withUser.
export * from './repos';
export { DEFAULT_HISTORY_LIMIT, MAX_HISTORY_LIMIT, InvalidCursorError } from './repos/changesets';
export type { ChangesetPage, ChangesetRecord, HistoryOptions } from './repos/changesets';
export type { ResolvedFrom, ResolvedInputRecord, ResolvedInputsRecord } from './repos/inputs';
export type {
  DimensionMemberRow,
  DimensionMembersRead,
  MembersCacheStats,
  MembersSnapshot,
} from './repos/members';
// SRC-02: members of the data-only tenant dimensions (contract, benchmark, sourcing_param); inside withTenant.
export { loadDimensionMembers, loadSourcingMembers } from './repos/members';
// The process's members cache (DATA-13): bookkeeping only, no tenant data.
export { clearMembersCache, invalidateMembersCache, membersCacheStats } from './repos/members';
export type {
  AppUserRow,
  MembershipRole,
  TenantMemberRow,
  TenantRow,
  UserMembership,
} from './repos/memberships';
export type {
  DimensionDefRow,
  LeverTemplateRow,
  ModelDefs,
  ModelVersionRow,
  NodeDefRow,
  VariableDefRow,
} from './repos/model';
export type { ScenarioRecord } from './repos/scenarios';
// MUS-03: the decision journal (scenario_run, manual migration 0016); inside withTenant.
export {
  DEFAULT_JOURNAL_LIMIT,
  JOURNAL_KIND_VALUES,
  MAX_JOURNAL_LIMIT,
  getScenarioRuns,
  insertScenarioRun,
  lastEditAt,
  latestScenarioRun,
  listRunsForDrift,
  listScenarioRuns,
  loadCellAuthors,
  loadVariableChanges,
  updateScenarioRun,
} from './repos/journal';
export { createJournalPort } from './journal-port';
export type {
  CellAuthor,
  JournalFilter,
  JournalKindValue,
  JournalPage,
  LatestRunFilter,
  NewScenarioRun,
  ScenarioRunRecord,
  VariableChangeRow,
} from './repos/journal';
// TEN-02: tenant creation and lifecycle, invites (manual migration 0008); inside withUser / withTenant.
export {
  TenancyError,
  acceptInvite,
  countTenantsCreatedBy,
  createInvite,
  createTenant,
  deleteTenant,
  generateRunActuals,
  getTenantCreator,
  getTenantLifecycle,
  listInvites,
  listMyTenantLifecycles,
  setTenantLifecycle,
} from './tenancy';
export type {
  CreatedInvite,
  GenerateRunActuals,
  GenerateRunRecord,
  InviteAcceptRecord,
  InviteRecord,
  InviteState,
  NewInvite,
  NewTenant,
  TenancyErrorReason,
  TenantLifecycle,
  TenantLifecycleError,
  TenantLifecycleInfo,
  TenantLifecycleRecord,
  TenantLifecycleUpdate,
  TenantStepPlan,
  TenantStepRecord,
  TenantStepState,
  TenantSummaryRecord,
} from './tenancy';
// BMK-02: the global market benchmark snapshot (manual migration 0009) and tenant overrides (dimension bmk_override).
export {
  BenchmarkNotFoundError,
  getBenchmark,
  listBenchmarks,
  loadMarketBenchmarks,
  setBenchmarkOverride,
} from './benchmarks';
export type {
  BenchmarkOverrideRecord,
  MarketBenchmarkLoadReport,
  MarketBenchmarkRecord,
  MarketBenchmarkSeedRow,
  SetBenchmarkOverrideInput,
  SetBenchmarkOverrideResult,
} from './benchmarks';
// Write repositories (DATA-06): the domain's ChangesetStore over Postgres, and the job repositories.
export * from './write';
export * from './jobs';
/** Raw SQL fragments for callers that hold a transaction or Db but may not import drizzle (G13). */
export { sql } from 'drizzle-orm';
export * as schema from './schema';
// TEN-03: the tenant bundle (export state, import); inside withTenant.
export { importTenantBundle, loadTenantBundleState } from './tenant-bundle';
export type { ImportTenantBundleOptions, TenantBundleImportRecord } from './tenant-bundle';
// SQW-01: a tenant's savings-quality shares per lever (data-only dimension `lever_quality`); inside withTenant.
export { loadLeverQuality, setLeverQuality } from './lever-quality';
export type { SetLeverQualityInput } from './lever-quality';
// LIX-01: a tenant's overlap dial per pair of levers (data-only dimension `lever_overlap`); inside withTenant.
export { loadLeverOverlap, setLeverOverlap } from './lever-overlap';
export type { SetLeverOverlapInput } from './lever-overlap';
// ASK-01: the user's own "Ask the model" questions (ask_job, manual migration 0017); inside withTenant.
export { ASK_INTENT_VALUES, ASK_QUESTION_MAX, ASK_STATUS_VALUES, createAskJob, getAskJob, listAskJobs, updateAskJob } from './ask-jobs';
export type { AskIntentValue, AskJobFilter, AskJobPatch, AskJobRecord, AskStatusValue, NewAskJob } from './ask-jobs';
// INV-01: the shared inventory (dimensions inv_*) and its import rows (inventory_import, manual migration 0018); inside withTenant.
export { INVENTORY_KIND_VALUES, INVENTORY_STATUS_VALUES, createInventoryImport, getInventoryImport, listInventoryImports, updateInventoryImport } from './inventory-imports';
export type { InventoryImportPatch, InventoryImportRecord, InventoryKindValue, InventoryStatusValue, NewInventoryImport } from './inventory-imports';
export { countInventoryMembers, loadInventoryHashes, loadInventoryMembers, loadInventorySummary, replaceInventory } from './inventory';
export type { InventoryKindSummary, ReplaceInventoryInput } from './inventory';
// STU-01: the Studies home's reads (latest run per study problem, study changesets); inside withTenant.
export { latestRunsByProblem, listStudyChangeRows, listStudyChangesets } from './studies';
export type { StudyChangesetRow } from './studies';
// CAP-01: a tenant's change-capacity calendar and lever demand (data-only dimensions `capacity_role`, `lever_demand`); inside withTenant.
export { loadCapacityRoles, loadLeverDemand, setCapacityRole, setLeverDemand } from './capacity';
export type { SetCapacityRoleInput, SetLeverDemandInput } from './capacity';
