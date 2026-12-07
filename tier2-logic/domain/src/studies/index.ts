export { ASSET_CLASSES, ASSET_FAMILIES, DEVICE_DEFAULTS, DEVICE_HANDOFF, DEVICE_SAMPLE, deviceCatalog, LICENCE_DEFAULTS, LICENCE_HANDOFF, LICENCE_METRICS, LICENCE_PRODUCTS, LICENCE_SAMPLE, licenceCatalog, LEASEBACK_DEFAULTS, LOCATION_CHANNELS, LOCATION_DEFAULTS, LOCATION_FAMILIES, LOCATION_HANDOFF, LOCATION_TODAY, LOCATIONS, knowledgeTransferShare, locationCatalog, resolveLocationCatalog, LEASEBACK_FINANCE, LEASEBACK_HANDOFF, LEASEBACK_SAMPLE, LEASEBACK_SERVICE, leasebackCatalog, NETWORK_BOOK, NETWORK_DEFAULTS, NETWORK_HANDOFF, NETWORK_KINDS, NETWORK_SAMPLE, networkCatalog, OFFER_TECHS, OWNERSHIPS, SITE_KINDS, SITE_REGIONS, SITE_TIERS, assetClassOf, norm, siteKindOf } from './catalogs';
export type { FamilyDef, Linked, LocationChannel, LocationDef, LocationHandoffPair, ResolvedLocation, ResolvedLocationCatalog, AssetClass, AssetFamily, LicenceMetric, LicenceNeed, LicenceProduct, NetworkBook, NetworkKind, OfferTech, Ownership, SiteKind, SiteRegion, SiteTier } from './catalogs';
export { STUDY_IDS, STUDY_KINDS, parseStudyNote, runNote, studyOf, studyOfProblem } from './registry';
export type { CashEntry, HandoffEntry, StudyId, StudyKind } from './registry';
export { buildStudiesView, writeHolds } from './view';
export type { BackedView, Headline, RunFact, StudiesViewData, StudiesViewInput, StudyTileView, StudyWrite } from './view';
export { ASSET_MODELS, assetLinesOf, assetRowsOf, isStale, licenceRowsOf, offerRowsOf, siteRowsOf, usageRowsOf } from './data';
export type { AssetModelShare, StudyAssetLine, StudyAssetRow, StudyLicenceRow, StudyOfferRow, StudySiteRow, StudyUsageRow } from './data';
// UAT-07: the participation toggle, derived from the scenario's study changesets.
export { offNote, participationOf, restoreChanges, writesSinceOff } from './participation';
export type { ParticipationView, StudyChangeRow } from './participation';
