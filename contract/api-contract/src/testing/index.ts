/**
 * `@glidepath/api-contract/testing`: fixtures and the mock session, for tests only.
 * Kept off the main entry so application bundles never carry the fixture JSON.
 */
export * from './specFixtures';
export * from './mockSession';
export {
  changesetConflictFixture,
  changesetOverlapFixture,
  coreRouteFixtures,
  type CoreRouteFixtures,
} from '../fixtures/core';
export {
  clientMessageFixtures,
  coalescingFixture,
  frameErrorFixture,
  legacyPreviewFixture,
  normalisedLegacyPreviewFixture,
  openFixture,
  scratchLifecycleFixtures,
  serverMessageFixtures,
  sessionQueryFixture,
  viewMessageFixtures,
  viewProblemFixture,
} from '../fixtures/ws';
export {
  apiRouteFixtures,
  deltaReportFixture,
  jobRouteFixtures,
  solverProblemFixtures,
  solverRunFixtures,
  type ApiRouteFixtures,
  type JobRouteFixtures,
} from '../fixtures/jobs';
export {
  planRouteFixtures,
  sourcingRouteFixtures,
  type PlanRouteFixtures,
  type SourcingRouteFixtures,
} from '../fixtures/sourcing';
export {
  adminRouteFixtures,
  authRouteFixtures,
  benchmarkRouteFixtures,
  builderRouteFixtures,
  onboardingRouteFixtures,
  peopleRouteFixtures,
  telemetryRouteFixtures,
  qualityRouteFixtures,
  interactionRouteFixtures,
  tenancyRouteFixtures,
  type AdminRouteFixtures,
  type AuthRouteFixtures,
  type BenchmarkRouteFixtures,
  type BuilderRouteFixtures,
  type PeopleRouteFixtures,
  type TelemetryRouteFixtures,
  type QualityRouteFixtures,
  type InteractionRouteFixtures,
  type OnboardingRouteFixtures,
  type TenancyRouteFixtures,
} from '../fixtures/m6';
export { journalRouteFixtures, type JournalRouteFixtures } from '../fixtures/journal';
export {
  inventoryReady,
  inventoryRouteFixtures,
  studiesRouteFixtures,
  type InventoryRouteFixtures,
  type StudiesRouteFixtures,
} from '../fixtures/studies';
