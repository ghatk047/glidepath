export const packageName = '@glidepath/domain';

// Pure: no IO (eslint.config.js enforces it). State is read and written through ./ports.
export {
  CHANGE_OPS,
  CHANGE_ROW_OPS,
  CHANGE_ROW_STATUSES,
  CHANGE_ROW_TARGETS,
  CHANGE_ROW_TARGET_KIND,
  CHANGE_TARGETS,
  CHANGESET_ORIGINS,
  CHANGESET_STATUSES,
  ChangesetDraftError,
  LINE_ITEM_DIM,
  TENANT_COLUMN,
  changeRowTarget,
  checkDraft,
  draftIssues,
} from './changeset';
export type {
  Change,
  ChangeOp,
  ChangeRow,
  ChangeRowOp,
  ChangeRowStatus,
  ChangeRowTarget,
  ChangeTarget,
  Changeset,
  ChangesetDraft,
  ChangesetId,
  ChangesetOrigin,
  ChangesetRow,
  ChangesetStatus,
  DraftIssue,
  JsonObject,
  JsonValue,
  ScenarioId,
  StructuralChange,
  Timestamp,
  UserId,
  ValueChange,
} from './changeset';
export { SCALAR_MEMBER_KEY, memberKey, splitMemberKey } from './member-key';
export type { Dimensioned, MemberKey } from './member-key';
export { resolveInputs, resolveScenarioChain } from './resolve';
export type {
  InputValueRow,
  NodeOverrideRow,
  ResolveOptions,
  ResolvedInput,
  ResolvedInputs,
  ScenarioLevel,
  ScenarioLink,
} from './resolve';
export { reverse } from './reverse';
export {
  CORPORATE_LAYER,
  INPUT_RULES,
  INPUT_RULE_IDS,
  LINE_ITEM_KEYS,
  OUT_OF_SCOPE_MEMO_DOMAIN,
  RULE_TOLERANCE,
  SEED_LINE_ATTRIBUTES,
  VALIDATION_RULES,
  toCellKey,
  validateInputs,
  vr01DomainOwnership,
  vr02SharedServicesOwner,
  vr03UsageKeys,
  vr04RegistryBounds,
  vr06RetirementSplit,
  vr07RetiredApps,
  vr09LineItemKeys,
  vr10CorpInputYears,
  // SRC-02: data-only tenant dimensions (contract, benchmark, sourcing_param).
  SOURCING_DIMENSIONS,
  SOURCING_PARAM_DIM,
  SOURCING_PARAM_NUMBERS,
  isSourcingDimension,
  sourcingRowEntries,
  // BMK-02: data-only tenant dimensions (sourcing ones and bmk_override).
  BMK_OVERRIDE_DIM,
  CAPACITY_MONTHS,
  CAPACITY_ROLE_DIM,
  CAPACITY_ROLE_ID,
  DATA_DIMENSIONS,
  INVENTORY_DIMENSIONS,
  INV_ASSET_DIM,
  INV_LICENCE_DIM,
  INV_OFFER_DIM,
  INV_SITE_DIM,
  INV_USAGE_DIM,
  LEVER_DEMAND_DIM,
  LEVER_OVERLAP_DIM,
  LEVER_QUALITY_DIM,
  QUALITY_AXES,
  benchmarkOverrideRowEntries,
  capacityRoleRowEntries,
  dataRowEntries,
  inventoryRowEntries,
  isDataDimension,
  leverDemandRowEntries,
  leverOverlapRowEntries,
  leverQualityRowEntries,
  // UAT-02: a baseline line's addressability and confidence, checked when a change moves them.
  LINE_CONFIDENCE_GRADES,
  lineRowEntries,
  // DOM-05: output rules on an evaluation, and the preview of a what-if session.
  MANAGED_SERVICES_NODE,
  OUTPUT_RULES,
  OUTPUT_RULE_IDS,
  SELF_TEST_NODES,
  nodeMemberKeys,
  validateOutputs,
  validatePreview,
  vr05ManagedServices,
  vr08EngineSelfTest,
} from './validation';
export type {
  InputRule,
  InputRuleId,
  OutputEvaluation,
  OutputRule,
  OutputRuleId,
  OutputState,
  PreviewState,
  RuleDef,
  RuleId,
  Severity,
  SourcingDimension,
  ValidationEntry,
  ValidationState,
} from './validation';
// DOM-05: the Recompute hook (steps 6-7 of the write path).
export { engineOverrides, engineValues, headlineOutputs, recomputeHook } from './recompute';
export type { CompileModel, Outputs, RecomputeOptions, RecomputeResult } from './recompute';
export {
  BOUNDS_POLICY,
  DRAFT_FORK_ORIGINS,
  FORK_KIND,
  LOCKED_WRITE_ORIGINS,
  UNCOUNTED_ORIGINS,
  UNDO_BOUNDS_POLICY,
  applyChangeset,
  draftName,
  plainLabel,
  firstName,
  forkName,
  forksOnWrite,
  messagesOf,
  noRecompute,
  summaryOf,
} from './apply';
export type {
  ApplyBundle,
  ApplyOptions,
  ApplyResult,
  BoundsPolicy,
  ChangeMessages,
  ChangesetSummaryData,
  ClampedValue,
  Recompute,
  RecomputeInput,
} from './apply';
export {
  ChangesetConflictError,
  ChangesetNotFoundError,
  ChangesetRejectedError,
  ScenarioNotFoundError,
  ScenarioOperationError,
  ScenarioPermissionError,
} from './apply-errors';
export type { StaleChange } from './apply-errors';
export { LINE_ITEM_ATTRIBUTES, LINE_ITEM_JOINED_ATTRIBUTES, memberOfRow } from './member-rows';
export { SCENARIO_KINDS, SCENARIO_VISIBILITIES, membersHashOf, modelCacheKey } from './ports';
export type {
  AuditEntry,
  CalcRunRow,
  ChangesetStore,
  ChangesetTx,
  InputState,
  MemberWrite,
  ModelCache,
  ModelCacheKey,
  ScenarioKind,
  ScenarioPatch,
  ScenarioRow,
  ScenarioStore,
  ScenarioTx,
  ScenarioVisibility,
  ValueWrite,
} from './ports';
export {
  CREATE_BOUNDS_POLICY,
  CREATE_KIND,
  DEFAULT_CREATE_ORIGIN,
  PRESET_KIND,
  PRESET_UNLOCK_ROLES,
  SCENARIO_EDIT_ROLES,
  TENANT_ROLES,
  blendFrom,
  createScenario,
  makeDraft,
  patchScenario,
  publishDraft,
  scenarioName,
} from './scenario';
export type {
  BlendPart,
  CreateMode,
  CreateScenarioOptions,
  CreateScenarioResult,
  CreateScenarioSpec,
  DraftOptions,
  PatchScenarioOptions,
  TenantRole,
} from './scenario';
export { revert, undoRedo } from './history';
export type { UndoRedo } from './history';
export { classifyConflict } from './conflict';
export type { ConflictClassification, ConflictOverlapData } from './conflict';
export { rebase } from './rebase';
export type { RebaseConflict, RebaseResult, TheirChange } from './rebase';
// DOM-06: display view-models for derived series (ADR-021).
export {
  BASELINE_CELLS,
  BASELINE_GROUP_BY,
  BRIDGE_NODES,
  LEVER_CELLS,
  LEVER_DIM,
  LEVER_FAMILY_ATTRIBUTE,
  MONTHS_IN_YEAR,
  VIEWS,
  VIEW_NAMES,
  baselineGroups,
  baselineSummary,
  bridge,
  domShareKey,
  engineCell,
  leverGroupOf,
  leversFamilies,
  lineVendorName,
  leversMonthly,
  leversScale,
  rampWeights,
  vpsDomainOutlay,
} from './views';
export type {
  BaselineGroupBy,
  BaselineGroupsView,
  BaselineSummaryView,
  BridgeStep,
  BridgeView,
  LeversFamiliesView,
  LeversMonthlyView,
  LeversScaleView,
  ViewEvaluation,
  ViewFn,
  ViewName,
  ViewParamsOf,
  ViewPayloads,
  VpsDomainOutlayView,
} from './views';
// SRC-06, SRC-08, SRC-09: sourcing views (vendor spend cube, renewal calendar, should-cost benchmarks).
export * from './sourcing';
// SRC-16: the lever business case (NPV, payback, IRR, ROI).
export * from './plan';
// SCN-01: the scenario builder (recipe → changeset, preview, save, compare).
export * from './builder';
// BMK-02: a tenant's override of a global market benchmark (data-only dimension bmk_override).
export * from './benchmarks';
export * from './quality';
// LIX-01: lever interaction effects (overlap dials per pair, adjusted net).
export * from './interactions';
// CAP-01: change-capacity calendar, lever demand and load (data-only dimensions capacity_role, lever_demand).
export * from './capacity';
// INV-01 / STU-01: the shared inventory importer and the Studies shell (catalogs, view, hand-off maps).
export * from './inventory';
export * from './studies';
// UAT-09: `restoreChanges` above is the journal's; the study toggle's restore of the same name goes by its own.
export { restoreChanges as restoreStudyChanges } from './studies/participation';
// TEN-03: the tenant bundle (export, check, import plan and apply).
export * from './bundle';

// MUS-03: scenario memory and decision journal (pure: diffs, summaries, burst rule, restore plan, insights).
export {
  DEFAULT_BURST_GAP_MS,
  DEFAULT_HEADLINE_NODES,
  JOURNAL_KINDS,
  LEVER_VARIABLE_PREFIX,
  SUMMARY_TOP,
  autoRunAction,
  challengedAssumptions,
  diffHeadline,
  diffInputs,
  headlineMoves,
  headlineOf,
  inputKey,
  inputsSnapshot,
  leverGroups,
  orderHeadline,
  overridesSnapshot,
  planDrift,
  recordRun,
  restoreChanges,
  restoreOverrideChanges,
  restoredLabel,
  splitInputKey,
  summarizeRun,
  unusedLevers,
} from './journal';
export type {
  AutoRunAction,
  AutoRunInput,
  ChallengedAssumption,
  ChangeFact,
  ChangedInputEntry,
  ChangedSummaryData,
  DriftRun,
  DriftSeries,
  Headline,
  HeadlineDeltaRow,
  InputDiffRow,
  JournalKind,
  JournalPort,
  LeverGroup,
  NewRunData,
  RecordRunOptions,
  RecordableRun,
  RecordedRun,
  RunInputs,
  SummarizeOptions,
} from './journal';
// ASK-01: ask the model in plain English: validation of the model's calls, the prose guard, preview and composed answer.
export * from './ask';
