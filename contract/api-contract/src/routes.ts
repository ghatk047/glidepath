import { z } from 'zod';
import { AdminTelemetry, TelemetryAccepted, TelemetryQuery, TelemetryViewReport } from './telemetry';
import { DomainAccessKey, DomainAccessResponse, DomainAccessRule } from './admin';
import { AdminUsersResponse, ProfileRequest } from './people';
import { MagicLinkAccepted, MagicLinkRequest } from './auth';
import {
  AskApplyConflict,
  AskApplyRequest,
  AskApplyResponse,
  AskJob,
  AskListQuery,
  AskListResponse,
  AskParams,
  AskRequest,
  AskStatus,
} from './ask';
import {
  InventoryApplyRequest,
  InventoryApplyResponse,
  InventoryImport,
  InventoryImportParams,
  InventoryImportRequest,
  InventoryKindParams,
  InventoryMappingRequest,
  InventoryParams,
  InventoryTemplate,
  InventoryView,
} from './inventory';
import { FootprintToday, FootprintTodayRequest, SolverApplyConflict, SolverApplyRequest, SolverApplyResponse, SolverRunApplyParams, StudiesParams, StudiesQuery, StudiesView } from './studies';
import {
  StudyDataParams,
  StudyDataView,
  StudyDataViewQuery, StudyDataEditRequest, StudyDataLines, StudyDataLinesQuery,
  StudyImport,
  StudyImportApplyRequest,
  StudyImportApplyResponse,
  StudyImportParams,
  StudyImportRequest,
  StudyParticipationRequest,
  StudyParticipationResponse,
  StudyScenarioQuery,
  StudyWorkbook,
} from './study-data';
import { ChangesetId, TenantSlug } from './ids';
import {
  ChangesetConflict,
  ChangesetHistoryQuery,
  ChangesetHistoryResponse,
  ChangesetRequest,
  ChangesetResult,
  RevertRequest,
  RevertResult,
} from './changeset';
import {
  BundleResponse,
  CalcResponse,
  CreateScenarioRequest,
  ExplainParams,
  ExplainQuery,
  ExplainResponse,
  InputsResponse,
  MeResponse,
  MembersResponse,
  MakeDraftResponse,
  PatchScenarioRequest,
  PublishScenarioRequest,
  Scenario,
  ScenarioParams,
  ScenariosResponse,
  SearchQuery,
  SearchResponse,
  TenantParams,
  TenantsResponse,
} from './core';
import { RobustSet, RobustSetQuery } from './quant';
import {
  QuickSolverRunRequest,
  SolverLookup,
  SolverLookupQuery,
  SolverRun,
  SolverRunParams,
  SolverRunRequest,
} from './solvers';
import {
  ExportRequest,
  ExportResult,
  FileDownload,
  FileParams,
  Bytes,
  ImportApplyRequest,
  ImportApplyResult,
  ImportJob,
  ImportParams,
  ImportUploadQuery,
} from './excel';
import {
  ReconfigApplyRequest,
  ReconfigApplyResult,
  ReconfigJob,
  ReconfigList,
  ReconfigParams,
  ReconfigRequest,
} from './ai';
import { MarketRefreshRequest, MarketRefreshResult } from './market';
import {
  BenchmarkGap,
  ConsolidationRequest,
  ConsolidationResult,
  RenewalCalendar,
  RenewalPlan,
  RenewalPlanRequest,
  StrategyCatalog,
  StrategyCatalogQuery,
  StrategyCompareRequest,
  StrategyComparison,
  StrategyRecipeRequest,
  StrategyRecipeResult,
  SourcingMembers,
  SourcingMembersQuery,
  SourcingParams,
  SourcingParamsQuery,
  SourcingQuery,
  VendorSpend,
} from './sourcing';
import { BusinessCase, PlanQuery } from './plan';
import {
  CapacityDemandRequest,
  CapacityLeverParams,
  CapacityQuery,
  CapacityRoleParams,
  CapacityRoleRequest,
  CapacityView,
} from './capacity';
import { InteractionOverrideRequest, InteractionParams, InteractionsQuery, LeverInteractions } from './interactions';
import { QualityOverrideRequest, QualityParams, QualityQuery, SavingsQuality } from './quality';
import {
  JournalCompare,
  JournalCompareQuery,
  JournalInsights,
  JournalQuery,
  JournalResponse,
  JournalRun,
  JournalRunParams,
  RestoreRunResponse,
  SaveRunRequest,
} from './journal';
import {
  GenerateEstimate,
  IndustryDetectRequest,
  IndustryDetectResponse,
  InviteAcceptRequest,
  InviteAcceptResult,
  InviteRequest,
  InvitesResponse,
  OnboardingRequest,
  OnboardingResult,
  TenantStatusResponse,
} from './onboarding';
import { TenantBundle, TenantBundleImportRequest, TenantBundleImportResult, TenantDeleteRequest, TenantDeleted, TenantDeletionInfo } from './tenancy';
import {
  BuilderCompare,
  BuilderCompareQuery,
  BuilderPreview,
  BuilderPreviewRequest,
  BuilderSaveRequest,
  BuilderSaveResult,
} from './builder';
import {
  BenchmarkOverrideRequest,
  BenchmarkParams,
  BenchmarksQuery,
  BenchmarksResponse,
  MarketBenchmark,
} from './benchmarks';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * One REST route. Every non-2xx answer is a `Problem` (application/problem+json);
 * `errors` lists routes whose problem carries extra members.
 */
export interface RouteDef {
  method: HttpMethod;
  path: string;
  /** Status of a successful answer (202: accepted for later, e.g. a sign-in mail). */
  status: 200 | 201 | 202;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: z.ZodType;
  errors?: Partial<Record<number, z.ZodType>>;
  /**
   * `bytes` (CON-03): the request body is a raw file upload (`application/octet-stream`),
   * `body` is `Bytes`. Absent = JSON.
   */
  requestType?: 'json' | 'bytes';
  /**
   * `bytes` (CON-03): the success body is a byte stream (the file, with its own content type),
   * `response` is `FileDownload`, built from the bytes and headers. Absent = JSON.
   */
  responseType?: 'json' | 'bytes';
}

const RevertParams = z.object({ tenant: TenantSlug, id: ChangesetId });

/** Core routes of 04 §3 (CON-01). Solver, export, import, AI and market routes: `jobRoutes`. */
export const coreRoutes = {
  me: { method: 'GET', path: '/api/me', status: 200, response: MeResponse },
  tenants: { method: 'GET', path: '/api/tenants', status: 200, response: TenantsResponse },
  bundle: {
    method: 'GET',
    path: '/api/t/:tenant/bundle',
    status: 200,
    params: TenantParams,
    response: BundleResponse,
  },
  members: {
    method: 'GET',
    path: '/api/t/:tenant/members',
    status: 200,
    params: TenantParams,
    response: MembersResponse,
  },
  scenarios: {
    method: 'GET',
    path: '/api/t/:tenant/scenarios',
    status: 200,
    params: TenantParams,
    response: ScenariosResponse,
  },
  scenarioCreate: {
    method: 'POST',
    path: '/api/t/:tenant/scenarios',
    status: 201,
    params: TenantParams,
    body: CreateScenarioRequest,
    response: Scenario,
  },
  scenarioPatch: {
    method: 'PATCH',
    path: '/api/t/:tenant/scenarios/:id',
    status: 200,
    params: ScenarioParams,
    body: PatchScenarioRequest,
    response: Scenario,
  },
  scenarioPublish: {
    method: 'POST',
    path: '/api/t/:tenant/scenarios/:id/publish',
    status: 200,
    params: ScenarioParams,
    body: PublishScenarioRequest,
    response: Scenario,
  },
  scenarioDraft: {
    method: 'POST',
    path: '/api/t/:tenant/scenarios/:id/draft',
    status: 200,
    params: ScenarioParams,
    response: MakeDraftResponse,
  },
  scenarioInputs: {
    method: 'GET',
    path: '/api/t/:tenant/scenarios/:id/inputs',
    status: 200,
    params: ScenarioParams,
    response: InputsResponse,
  },
  changesetApply: {
    method: 'POST',
    path: '/api/t/:tenant/changesets',
    status: 200,
    params: TenantParams,
    body: ChangesetRequest,
    response: ChangesetResult,
    errors: { 409: ChangesetConflict },
  },
  changesetRevert: {
    method: 'POST',
    path: '/api/t/:tenant/changesets/:id/revert',
    status: 200,
    params: RevertParams,
    body: RevertRequest,
    response: RevertResult,
    errors: { 409: ChangesetConflict },
  },
  changesetHistory: {
    method: 'GET',
    path: '/api/t/:tenant/scenarios/:id/changesets',
    status: 200,
    params: ScenarioParams,
    query: ChangesetHistoryQuery,
    response: ChangesetHistoryResponse,
  },
  scenarioCalc: {
    method: 'GET',
    path: '/api/t/:tenant/scenarios/:id/calc',
    status: 200,
    params: ScenarioParams,
    response: CalcResponse,
  },
  nodeExplain: {
    method: 'GET',
    path: '/api/t/:tenant/nodes/:cell/explain',
    status: 200,
    params: ExplainParams,
    query: ExplainQuery,
    response: ExplainResponse,
  },
  search: {
    method: 'GET',
    path: '/api/t/:tenant/search',
    status: 200,
    params: TenantParams,
    query: SearchQuery,
    response: SearchResponse,
  },
} as const satisfies Record<string, RouteDef>;

export type CoreRouteId = keyof typeof coreRoutes;
export type CoreRoute<Id extends CoreRouteId> = (typeof coreRoutes)[Id];

/**
 * Job, solver, Excel, AI and market routes of 04 §3 (CON-03), plus the file download of 04 §5.
 * Starting a job answers 201 with the job resource; progress then comes as WS `job` messages
 * (and from the `GET` route).
 */
export const jobRoutes = {
  solverRunStart: {
    method: 'POST',
    path: '/api/t/:tenant/solver-runs',
    status: 201,
    params: TenantParams,
    body: SolverRunRequest,
    response: SolverRun,
  },
  solverRunQuick: {
    method: 'POST',
    path: '/api/t/:tenant/solver-runs/quick',
    status: 200,
    params: TenantParams,
    body: QuickSolverRunRequest,
    response: SolverRun,
  },
  /**
   * Side-effect-free read of the newest finished run for `(scenario, problem, params)` (API-13).
   * Declared before `solverRunGet`: `lookup` is not a run id.
   */
  solverRunLookup: {
    method: 'GET',
    path: '/api/t/:tenant/solver-runs/lookup',
    status: 200,
    params: TenantParams,
    query: SolverLookupQuery,
    response: SolverLookup,
  },
  /** RMO-11: the worst-case families this tenant's model has, with their default reach and Γ. */
  quantRobustSet: {
    method: 'GET',
    path: '/api/t/:tenant/quant/robust-set',
    status: 200,
    params: TenantParams,
    query: RobustSetQuery,
    response: RobustSet,
  },
  solverRunGet: {
    method: 'GET',
    path: '/api/t/:tenant/solver-runs/:id',
    status: 200,
    params: SolverRunParams,
    response: SolverRun,
  },
  solverRunCancel: {
    method: 'DELETE',
    path: '/api/t/:tenant/solver-runs/:id',
    status: 200,
    params: SolverRunParams,
    response: SolverRun,
  },
  exportCreate: {
    method: 'POST',
    path: '/api/t/:tenant/exports',
    status: 201,
    params: TenantParams,
    body: ExportRequest,
    response: ExportResult,
  },
  fileDownload: {
    method: 'GET',
    path: '/api/t/:tenant/files/:id',
    status: 200,
    params: FileParams,
    response: FileDownload,
    responseType: 'bytes',
  },
  importCreate: {
    method: 'POST',
    path: '/api/t/:tenant/imports',
    status: 201,
    params: TenantParams,
    query: ImportUploadQuery,
    body: Bytes,
    requestType: 'bytes',
    response: ImportJob,
  },
  importGet: {
    method: 'GET',
    path: '/api/t/:tenant/imports/:id',
    status: 200,
    params: ImportParams,
    response: ImportJob,
  },
  importApply: {
    method: 'POST',
    path: '/api/t/:tenant/imports/:id/apply',
    status: 200,
    params: ImportParams,
    body: ImportApplyRequest,
    response: ImportApplyResult,
  },
  aiReconfigStart: {
    method: 'POST',
    path: '/api/ai/reconfig',
    status: 201,
    body: ReconfigRequest,
    response: ReconfigJob,
  },
  aiReconfigList: {
    method: 'GET',
    path: '/api/ai/reconfig',
    status: 200,
    response: ReconfigList,
  },
  aiReconfigGet: {
    method: 'GET',
    path: '/api/ai/reconfig/:id',
    status: 200,
    params: ReconfigParams,
    response: ReconfigJob,
  },
  aiReconfigApply: {
    method: 'POST',
    path: '/api/ai/reconfig/:id/apply',
    status: 200,
    params: ReconfigParams,
    body: ReconfigApplyRequest,
    response: ReconfigApplyResult,
  },
  marketRefresh: {
    method: 'POST',
    path: '/api/t/:tenant/market/refresh',
    status: 201,
    params: TenantParams,
    body: MarketRefreshRequest,
    response: MarketRefreshResult,
  },
} as const satisfies Record<string, RouteDef>;

export type JobRouteId = keyof typeof jobRoutes;
export type JobRoute<Id extends JobRouteId> = (typeof jobRoutes)[Id];

/**
 * Sourcing module routes (SRC-03, features F5-F8): tier-2 views over the spend cube, contracts,
 * benchmarks and `sourcing_param` members, and the consolidation optimizer (computes; writes nothing).
 */
export const sourcingRoutes = {
  sourcingVendors: {
    method: 'GET',
    path: '/api/t/:tenant/sourcing/vendors',
    status: 200,
    params: TenantParams,
    query: SourcingQuery,
    response: VendorSpend,
  },
  sourcingRenewals: {
    method: 'GET',
    path: '/api/t/:tenant/sourcing/renewals',
    status: 200,
    params: TenantParams,
    query: SourcingQuery,
    response: RenewalCalendar,
  },
  sourcingBenchmarks: {
    method: 'GET',
    path: '/api/t/:tenant/sourcing/benchmarks',
    status: 200,
    params: TenantParams,
    query: SourcingQuery,
    response: BenchmarkGap,
  },
  sourcingParams: {
    method: 'GET',
    path: '/api/t/:tenant/sourcing/params',
    status: 200,
    params: TenantParams,
    query: SourcingParamsQuery,
    response: SourcingParams,
  },
  sourcingMembers: {
    method: 'GET',
    path: '/api/t/:tenant/sourcing/members',
    status: 200,
    params: TenantParams,
    query: SourcingMembersQuery,
    response: SourcingMembers,
  },
  sourcingConsolidation: {
    method: 'POST',
    path: '/api/t/:tenant/sourcing/consolidation',
    status: 200,
    params: TenantParams,
    body: ConsolidationRequest,
    response: ConsolidationResult,
  },
  sourcingRenewalPlan: {
    method: 'POST',
    path: '/api/t/:tenant/sourcing/renewal-plan',
    status: 200,
    params: TenantParams,
    body: RenewalPlanRequest,
    response: RenewalPlan,
  },
  sourcingStrategyCatalog: {
    method: 'GET',
    path: '/api/t/:tenant/sourcing/strategies/catalog',
    status: 200,
    params: TenantParams,
    query: StrategyCatalogQuery,
    response: StrategyCatalog,
  },
  sourcingStrategyCompare: {
    method: 'POST',
    path: '/api/t/:tenant/sourcing/strategies/compare',
    status: 200,
    params: TenantParams,
    body: StrategyCompareRequest,
    response: StrategyComparison,
  },
  sourcingStrategyRecipe: {
    method: 'POST',
    path: '/api/t/:tenant/sourcing/strategies/recipe',
    status: 200,
    params: TenantParams,
    body: StrategyRecipeRequest,
    response: StrategyRecipeResult,
  },
} as const satisfies Record<string, RouteDef>;

export type SourcingRouteId = keyof typeof sourcingRoutes;

/** Plan module routes (SRC-03, feature F9). F1, F3 and F10 run through the solver-run routes. */
export const planRoutes = {
  planBusinessCase: {
    method: 'GET',
    path: '/api/t/:tenant/plan/business-case',
    status: 200,
    params: TenantParams,
    query: PlanQuery,
    response: BusinessCase,
  },
} as const satisfies Record<string, RouteDef>;

export type PlanRouteId = keyof typeof planRoutes;

/**
 * Onboarding routes (NXT-02 for ONB-03): create a tenant, detect its industry, follow its brewing status, invite
 * and accept. `tenantStatus` is the one tenant route that answers while the tenant is `brewing`.
 */
export const onboardingRoutes = {
  onboardingCreate: {
    method: 'POST',
    path: '/api/onboarding',
    status: 201,
    body: OnboardingRequest,
    response: OnboardingResult,
  },
  onboardingDetect: {
    method: 'POST',
    path: '/api/onboarding/detect',
    status: 200,
    body: IndustryDetectRequest,
    response: IndustryDetectResponse,
  },
  /** NXT-06: the brew estimate before Create (signed in, or signed out with open sign-up). */
  onboardingEstimate: {
    method: 'GET',
    path: '/api/onboarding/estimate',
    status: 200,
    response: GenerateEstimate,
  },
  tenantStatus: {
    method: 'GET',
    path: '/api/t/:tenant/status',
    status: 200,
    params: TenantParams,
    response: TenantStatusResponse,
  },
  tenantStatusRetry: {
    method: 'POST',
    path: '/api/t/:tenant/status/retry',
    status: 200,
    params: TenantParams,
    response: TenantStatusResponse,
  },
  invitesList: {
    method: 'GET',
    path: '/api/t/:tenant/invites',
    status: 200,
    params: TenantParams,
    response: InvitesResponse,
  },
  invitesCreate: {
    method: 'POST',
    path: '/api/t/:tenant/invites',
    status: 201,
    params: TenantParams,
    body: InviteRequest,
    response: InvitesResponse,
  },
  inviteAccept: {
    method: 'POST',
    path: '/api/invites/accept',
    status: 200,
    body: InviteAcceptRequest,
    response: InviteAcceptResult,
  },
} as const satisfies Record<string, RouteDef>;

export type OnboardingRouteId = keyof typeof onboardingRoutes;

/**
 * Tenancy routes (NXT-02 for TEN-03): the tenant bundle, exported and imported by an owner. At `/data/bundle`
 * because `/bundle` is the model definitions route (`coreRoutes.bundle`).
 */
export const tenancyRoutes = {
  tenantBundleExport: {
    method: 'GET',
    path: '/api/t/:tenant/data/bundle',
    status: 200,
    params: TenantParams,
    response: TenantBundle,
  },
  tenantBundleImport: {
    method: 'POST',
    path: '/api/t/:tenant/data/bundle',
    status: 200,
    params: TenantParams,
    body: TenantBundleImportRequest,
    response: TenantBundleImportResult,
  },
  /** TEN-05: any member may delete a company that is not protected. */
  tenantDeletionInfo: { method: 'GET', path: '/api/t/:tenant/deletion', status: 200, params: TenantParams, response: TenantDeletionInfo },
  tenantDelete: { method: 'POST', path: '/api/t/:tenant/deletion', status: 200, params: TenantParams, body: TenantDeleteRequest, response: TenantDeleted },
} as const satisfies Record<string, RouteDef>;

export type TenancyRouteId = keyof typeof tenancyRoutes;

/** Auth routes in the contract (TEN-03 open sign-up): the magic-link request. The callback is a 303 navigation. */
export const authRoutes = {
  authMagicLink: {
    method: 'POST',
    path: '/api/auth/magic-link',
    status: 202,
    body: MagicLinkRequest,
    response: MagicLinkAccepted,
  },
} as const satisfies Record<string, RouteDef>;

export type AuthRouteId = keyof typeof authRoutes;

/**
 * Platform administration routes (outside any tenant; PLATFORM_ADMIN_EMAILS only, else 403): the e-mail domain ->
 * tenant access rules. Each answers the whole list after the change.
 */
export const adminRoutes = {
  adminDomainAccessList: {
    method: 'GET',
    path: '/api/admin/domain-access',
    status: 200,
    response: DomainAccessResponse,
  },
  adminDomainAccessPut: {
    method: 'PUT',
    path: '/api/admin/domain-access',
    status: 200,
    body: DomainAccessRule,
    response: DomainAccessResponse,
  },
  adminDomainAccessDelete: {
    method: 'DELETE',
    path: '/api/admin/domain-access',
    status: 200,
    query: DomainAccessKey,
    response: DomainAccessResponse,
  },
} as const satisfies Record<string, RouteDef>;

export type AdminRouteId = keyof typeof adminRoutes;

/**
 * NXT-05 people routes: a signed-in user gives their name (registration, CSRF like every mutation, 422 for a bad
 * name), and the platform administrators list everyone (403 for anyone else).
 */
export const peopleRoutes = {
  meProfile: {
    method: 'PUT',
    path: '/api/me/profile',
    status: 200,
    body: ProfileRequest,
    response: MeResponse,
  },
  adminUsersList: {
    method: 'GET',
    path: '/api/admin/users',
    status: 200,
    response: AdminUsersResponse,
  },
} as const satisfies Record<string, RouteDef>;

export type PeopleRouteId = keyof typeof peopleRoutes;

/**
 * UAT usage telemetry: a signed-in user's browser reports the page it is on (CSRF like every mutation; the answer is
 * 202, and the page ignores any failure), and the platform administrators read the report (403 for anyone else).
 */
export const telemetryRoutes = {
  telemetryView: {
    method: 'POST',
    path: '/api/telemetry/view',
    status: 202,
    body: TelemetryViewReport,
    response: TelemetryAccepted,
  },
  adminTelemetry: {
    method: 'GET',
    path: '/api/admin/telemetry',
    status: 200,
    query: TelemetryQuery,
    response: AdminTelemetry,
  },
} as const satisfies Record<string, RouteDef>;

export type TelemetryRouteId = keyof typeof telemetryRoutes;

/** Scenario builder routes (NXT-02 for SCN-02): preview (no write), save (one changeset), compare 2–4. */
export const builderRoutes = {
  builderPreview: {
    method: 'POST',
    path: '/api/t/:tenant/builder/preview',
    status: 200,
    params: TenantParams,
    body: BuilderPreviewRequest,
    response: BuilderPreview,
  },
  builderSave: {
    method: 'POST',
    path: '/api/t/:tenant/builder/save',
    status: 201,
    params: TenantParams,
    body: BuilderSaveRequest,
    response: BuilderSaveResult,
  },
  builderCompare: {
    method: 'GET',
    path: '/api/t/:tenant/builder/compare',
    status: 200,
    params: TenantParams,
    query: BuilderCompareQuery,
    response: BuilderCompare,
  },
} as const satisfies Record<string, RouteDef>;

export type BuilderRouteId = keyof typeof builderRoutes;

/** Market benchmark routes (NXT-02 for BMK-03): the global snapshot merged with this tenant's overrides. */
export const benchmarkRoutes = {
  benchmarksList: {
    method: 'GET',
    path: '/api/t/:tenant/benchmarks',
    status: 200,
    params: TenantParams,
    query: BenchmarksQuery,
    response: BenchmarksResponse,
  },
  benchmarkOverride: {
    method: 'POST',
    path: '/api/t/:tenant/benchmarks/:id/override',
    status: 200,
    params: BenchmarkParams,
    body: BenchmarkOverrideRequest,
    response: MarketBenchmark,
  },
} as const satisfies Record<string, RouteDef>;

export type BenchmarkRouteId = keyof typeof benchmarkRoutes;

/** Savings quality waterfall (SQW-01): the classified savings of a scenario and the tenant's per-lever shares. */
export const qualityRoutes = {
  qualityRead: {
    method: 'GET',
    path: '/api/t/:tenant/quality',
    status: 200,
    params: TenantParams,
    query: QualityQuery,
    response: SavingsQuality,
  },
  qualityOverride: {
    method: 'POST',
    path: '/api/t/:tenant/quality/levers/:lever',
    status: 200,
    params: QualityParams,
    body: QualityOverrideRequest,
    response: SavingsQuality,
  },
} as const satisfies Record<string, RouteDef>;

export type QualityRouteId = keyof typeof qualityRoutes;

/** Lever interaction effects (LIX-01): the overlap between levers on the same cost pool and the tenant's dials. */
export const interactionRoutes = {
  interactionsRead: {
    method: 'GET',
    path: '/api/t/:tenant/interactions',
    status: 200,
    params: TenantParams,
    query: InteractionsQuery,
    response: LeverInteractions,
  },
  interactionsOverride: {
    method: 'POST',
    path: '/api/t/:tenant/interactions/:a/:b',
    status: 200,
    params: InteractionParams,
    body: InteractionOverrideRequest,
    response: LeverInteractions,
  },
} as const satisfies Record<string, RouteDef>;

export type InteractionRouteId = keyof typeof interactionRoutes;

/** Change capacity (CAP-01): the calendar per role and month, each lever's demand, and the load of a scenario. */
export const capacityRoutes = {
  capacityRead: {
    method: 'GET',
    path: '/api/t/:tenant/capacity',
    status: 200,
    params: TenantParams,
    query: CapacityQuery,
    response: CapacityView,
  },
  capacityRoleSet: {
    method: 'PUT',
    path: '/api/t/:tenant/capacity/roles/:role',
    status: 200,
    params: CapacityRoleParams,
    query: CapacityQuery,
    body: CapacityRoleRequest,
    response: CapacityView,
  },
  capacityRoleDelete: {
    method: 'DELETE',
    path: '/api/t/:tenant/capacity/roles/:role',
    status: 200,
    params: CapacityRoleParams,
    query: CapacityQuery,
    response: CapacityView,
  },
  capacityDemandSet: {
    method: 'PUT',
    path: '/api/t/:tenant/capacity/levers/:lever',
    status: 200,
    params: CapacityLeverParams,
    query: CapacityQuery,
    body: CapacityDemandRequest,
    response: CapacityView,
  },
} as const satisfies Record<string, RouteDef>;

export type CapacityRouteId = keyof typeof capacityRoutes;

/** Ask the model (ASK-01): a question in plain English, previewed on the engine, applied to the caller's own draft. */
export const askRoutes = {
  askStatus: {
    method: 'GET',
    path: '/api/t/:tenant/ask/status',
    status: 200,
    params: TenantParams,
    response: AskStatus,
  },
  askCreate: {
    method: 'POST',
    path: '/api/t/:tenant/ask',
    status: 201,
    params: TenantParams,
    body: AskRequest,
    response: AskJob,
  },
  askList: {
    method: 'GET',
    path: '/api/t/:tenant/ask',
    status: 200,
    params: TenantParams,
    query: AskListQuery,
    response: AskListResponse,
  },
  askGet: {
    method: 'GET',
    path: '/api/t/:tenant/ask/:id',
    status: 200,
    params: AskParams,
    response: AskJob,
  },
  askApply: {
    method: 'POST',
    path: '/api/t/:tenant/ask/:id/apply',
    status: 200,
    params: AskParams,
    body: AskApplyRequest,
    response: AskApplyResponse,
    errors: { 409: AskApplyConflict },
  },
  askDiscard: {
    method: 'POST',
    path: '/api/t/:tenant/ask/:id/discard',
    status: 200,
    params: AskParams,
    response: AskJob,
  },
} as const satisfies Record<string, RouteDef>;

export type AskRouteId = keyof typeof askRoutes;

/** Shared data upload (INV-01): sites, assets, licences, usage and price quotes, aggregates only. */
export const inventoryRoutes = {
  inventoryView: {
    method: 'GET',
    path: '/api/t/:tenant/inventory',
    status: 200,
    params: InventoryParams,
    response: InventoryView,
  },
  inventoryTemplate: {
    method: 'GET',
    path: '/api/t/:tenant/inventory/:kind/template',
    status: 200,
    params: InventoryKindParams,
    response: InventoryTemplate,
  },
  inventoryImportCreate: {
    method: 'POST',
    path: '/api/t/:tenant/inventory/imports',
    status: 202,
    params: InventoryParams,
    body: InventoryImportRequest,
    response: InventoryImport,
  },
  inventoryImportGet: {
    method: 'GET',
    path: '/api/t/:tenant/inventory/imports/:id',
    status: 200,
    params: InventoryImportParams,
    response: InventoryImport,
  },
  inventoryImportMapping: {
    method: 'POST',
    path: '/api/t/:tenant/inventory/imports/:id/mapping',
    status: 200,
    params: InventoryImportParams,
    body: InventoryMappingRequest,
    response: InventoryImport,
  },
  inventoryImportApply: {
    method: 'POST',
    path: '/api/t/:tenant/inventory/imports/:id/apply',
    status: 200,
    params: InventoryImportParams,
    body: InventoryApplyRequest,
    response: InventoryApplyResponse,
  },
  inventoryImportDiscard: {
    method: 'POST',
    path: '/api/t/:tenant/inventory/imports/:id/discard',
    status: 200,
    params: InventoryImportParams,
    response: InventoryImport,
  },
} as const satisfies Record<string, RouteDef>;

export type InventoryRouteId = keyof typeof inventoryRoutes;

/** Studies (STU-01): the home view, and the one generic hand-off of any solver run into the caller's draft. */
export const studiesRoutes = {
  studiesView: {
    method: 'GET',
    path: '/api/t/:tenant/studies',
    status: 200,
    params: StudiesParams,
    query: StudiesQuery,
    response: StudiesView,
  },
  /** LOC-24: today's heads by role family and location from the scenario's own cells (a read; POST only to carry the split). */
  footprintToday: {
    method: 'POST',
    path: '/api/t/:tenant/studies/footprint',
    status: 200,
    params: StudiesParams,
    body: FootprintTodayRequest,
    response: FootprintToday,
  },
  /** UAT-06: the grouped data of one study (a GET, so a viewer may read it). */
  studyDataView: { method: 'GET', path: '/api/t/:tenant/studies/:study/data/view', status: 200, params: StudyDataParams, query: StudyDataViewQuery, response: StudyDataView },
  studyDataLines: { method: 'GET', path: '/api/t/:tenant/studies/:study/data/lines', status: 200, params: StudyDataParams, query: StudyDataLinesQuery, response: StudyDataLines },
  studyDataEdit: { method: 'POST', path: '/api/t/:tenant/studies/:study/data/edit', status: 200, params: StudyDataParams, body: StudyDataEditRequest, response: StudyImportApplyResponse, errors: { 409: SolverApplyConflict } },
  studyWorkbook: { method: 'GET', path: '/api/t/:tenant/studies/:study/data/workbook', status: 200, params: StudyDataParams, query: StudyScenarioQuery, response: StudyWorkbook },
  studyImportCreate: { method: 'POST', path: '/api/t/:tenant/studies/:study/data/imports', status: 202, params: StudyDataParams, body: StudyImportRequest, response: StudyImport },
  studyImportGet: { method: 'GET', path: '/api/t/:tenant/studies/:study/data/imports/:id', status: 200, params: StudyImportParams, query: StudyScenarioQuery, response: StudyImport },
  studyImportApply: { method: 'POST', path: '/api/t/:tenant/studies/:study/data/imports/:id/apply', status: 200, params: StudyImportParams, body: StudyImportApplyRequest, response: StudyImportApplyResponse, errors: { 409: SolverApplyConflict } },
  studyImportDiscard: { method: 'POST', path: '/api/t/:tenant/studies/:study/data/imports/:id/discard', status: 200, params: StudyImportParams, response: StudyImport },
  studyParticipation: { method: 'POST', path: '/api/t/:tenant/studies/:study/participation', status: 200, params: StudyDataParams, body: StudyParticipationRequest, response: StudyParticipationResponse, errors: { 409: SolverApplyConflict } },
  solverRunApply: {
    method: 'POST',
    path: '/api/t/:tenant/solver-runs/:id/apply',
    status: 200,
    params: SolverRunApplyParams,
    body: SolverApplyRequest,
    response: SolverApplyResponse,
    errors: { 409: SolverApplyConflict },
  },
} as const satisfies Record<string, RouteDef>;

export type StudiesRouteId = keyof typeof studiesRoutes;

/** Scenario memory and decision journal (MUS-03). */
export const journalRoutes = {
  runSave: {
    method: 'POST',
    path: '/api/t/:tenant/scenarios/:id/runs',
    status: 201,
    params: ScenarioParams,
    body: SaveRunRequest,
    response: JournalRun,
  },
  journalList: {
    method: 'GET',
    path: '/api/t/:tenant/journal',
    status: 200,
    params: TenantParams,
    query: JournalQuery,
    response: JournalResponse,
  },
  journalCompare: {
    method: 'GET',
    path: '/api/t/:tenant/journal/compare',
    status: 200,
    params: TenantParams,
    query: JournalCompareQuery,
    response: JournalCompare,
  },
  journalInsights: {
    method: 'GET',
    path: '/api/t/:tenant/journal/insights',
    status: 200,
    params: TenantParams,
    response: JournalInsights,
  },
  journalRestore: {
    method: 'POST',
    path: '/api/t/:tenant/journal/:runId/restore',
    status: 201,
    params: JournalRunParams,
    response: RestoreRunResponse,
  },
} as const satisfies Record<string, RouteDef>;

export type JournalRouteId = keyof typeof journalRoutes;

/**
 * Every REST route of the contract, by id: what `createClient()` and `assertContract()` cover:
 * the CON-01 core routes, the CON-03 job routes, the SRC-03 sourcing and plan routes and the NXT-02
 * onboarding, tenancy, builder and benchmark routes (the quant solvers run through `jobRoutes`).
 */
export const apiRoutes = {
  ...coreRoutes,
  ...jobRoutes,
  ...sourcingRoutes,
  ...planRoutes,
  ...onboardingRoutes,
  ...tenancyRoutes,
  ...authRoutes,
  ...adminRoutes,
  ...peopleRoutes,
  ...telemetryRoutes,
  ...builderRoutes,
  ...benchmarkRoutes,
  ...qualityRoutes,
  ...interactionRoutes,
  ...capacityRoutes,
  ...askRoutes,
  ...inventoryRoutes,
  ...studiesRoutes,
  ...journalRoutes,
} as const satisfies Record<
  string,
  RouteDef
>;

export type ApiRouteId = keyof typeof apiRoutes;
export type ApiRoute<Id extends ApiRouteId> = (typeof apiRoutes)[Id];
