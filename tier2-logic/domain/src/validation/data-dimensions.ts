/**
 * Data-only tenant dimensions: tenant rows (`dimension_member`) that the model does not define. No formula
 * expands over them and the engine never sees them, so writing one moves no number and leaves the members hash
 * and every calc_run input hash as they are. They are still written as structural changes through
 * `applyChangeset` (audited, versioned, under RLS) like any tenant dimension.
 *
 * - the sourcing dimensions (SRC-02, ./sourcing);
 * - `bmk_override` (BMK-02): a tenant's own value for a global market benchmark (`market_benchmark`, manual
 *   migration 0009). member_key = the benchmark id, label = the benchmark's name, attrs `{ value, by, at }`:
 *   the value in the benchmark's unit, the user id that set it and when (ISO 8601).
 * - `lever_quality` (SQW-01): a tenant's own savings-quality shares for a lever. member_key = the lever id, attrs any of
 *   `hard`, `recurring`, `capex`, `avoid` (fractions 0..1); an axis it does not name keeps its default.
 * - `lever_overlap` (LIX-01): a tenant's own overlap factor for a pair of levers. member_key = the two lever ids,
 *   sorted and comma-joined (`L03,L06`), attrs `{ factor }` (a fraction 0..1).
 * - `capacity_role` (CAP-01): a role of the change-capacity calendar. member_key = the role id, attrs `{ label, fte }`:
 *   `fte` the 12 available FTE per month of the plan year (month 1..12), each finite and ≥ 0.
 * - `lever_demand` (CAP-01): what a lever needs of each role. member_key = the lever id, attrs `{ profile }`,
 *   `profile[role]` = `{ total, months, lag }` (FTE-months, 1..12 months, 0..11 months after the start).
 * - `inv_site`, `inv_asset`, `inv_licence`, `inv_usage`, `inv_offer` (INV-01): the shared inventory the Studies read, as
 *   aggregates only (no person-level row). See `inventoryRowEntries` for each one's attributes.
 */
import type { JsonObject, JsonValue } from '../changeset';
import type { ValidationEntry } from './catalog';
import { SOURCING_DIMENSIONS, sourcingRowEntries } from './sourcing';
import { ASSET_CLASSES, LICENCE_METRICS, OFFER_TECHS, OWNERSHIPS, SITE_KINDS, SITE_REGIONS, SITE_TIERS } from '../studies/catalogs';
import { toCellKey } from './state';

/** The dimension holding a tenant's benchmark overrides (BMK-02). */
export const BMK_OVERRIDE_DIM = 'bmk_override';

/** The dimension holding a tenant's savings-quality overrides per lever (SQW-01). */
export const LEVER_QUALITY_DIM = 'lever_quality';

/** The savings-quality axes a `lever_quality` member may carry, each a fraction 0..1. */
export const QUALITY_AXES = ['hard', 'recurring', 'capex', 'avoid'] as const;

/** The dimension holding a tenant's overlap dial per pair of levers (LIX-01). */
export const LEVER_OVERLAP_DIM = 'lever_overlap';

/** The dimension holding a tenant's change-capacity calendar, one member per role (CAP-01). */
export const CAPACITY_ROLE_DIM = 'capacity_role';

/** The dimension holding a tenant's own demand profile per lever (CAP-01). */
export const LEVER_DEMAND_DIM = 'lever_demand';

/** The dimensions of the shared inventory (INV-01), one per kind of file. */
export const INV_SITE_DIM = 'inv_site';
export const INV_ASSET_DIM = 'inv_asset';
export const INV_LICENCE_DIM = 'inv_licence';
export const INV_USAGE_DIM = 'inv_usage';
export const INV_OFFER_DIM = 'inv_offer';
export const INVENTORY_DIMENSIONS = [INV_SITE_DIM, INV_ASSET_DIM, INV_LICENCE_DIM, INV_USAGE_DIM, INV_OFFER_DIM] as const;

/** Months of the plan year a capacity calendar covers (`lev.start` is 1..12). */
export const CAPACITY_MONTHS = 12;

/** A role id: lower-case, starts with a letter, at most 40 characters. */
export const CAPACITY_ROLE_ID = /^[a-z][a-z0-9_]{0,39}$/;

/** Every data-only tenant dimension: the sourcing ones, `bmk_override`, `lever_quality`, `lever_overlap`, the capacity ones, then the inventory ones. */
export const DATA_DIMENSIONS: readonly string[] = [
  ...SOURCING_DIMENSIONS,
  BMK_OVERRIDE_DIM,
  LEVER_QUALITY_DIM,
  LEVER_OVERLAP_DIM,
  CAPACITY_ROLE_DIM,
  LEVER_DEMAND_DIM,
  ...INVENTORY_DIMENSIONS,
];

const DATA = new Set<string>(DATA_DIMENSIONS);

/** True for a data-only tenant dimension (sourcing, benchmark overrides). */
export const isDataDimension = (dim: string): boolean => DATA.has(dim);

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);

/** A canonical ISO 8601 UTC timestamp, as `Date.prototype.toISOString` writes it. */
export const isIsoTimestamp = (v: unknown): v is string =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;

/**
 * The problems of one `bmk_override` row as it will be stored, as VR04 errors (as for `sourcing_param`): `value`
 * must be a finite number, `by` a user id (non-empty) and `at` a canonical ISO timestamp, whichever write path
 * (the benchmarks route or a generic structural change) wrote it. Empty for a valid row or another dimension.
 */
export function benchmarkOverrideRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (dim !== BMK_OVERRIDE_DIM) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const problems: string[] = [];
  if (typeof attrs.value !== 'number' || !Number.isFinite(attrs.value)) problems.push('value must be a finite number');
  if (typeof attrs.by !== 'string' || attrs.by.trim() === '') problems.push('by must name the user who set it');
  if (!isIsoTimestamp(attrs.at)) problems.push('at must be an ISO 8601 timestamp');
  if (problems.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}

/**
 * The problems of one `lever_quality` row as it will be stored, as VR04 errors: every attribute must be one of the
 * axes, a finite number in [0, 1]. Empty for a valid row or another dimension.
 */
export function leverQualityRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (dim !== LEVER_QUALITY_DIM) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const problems: string[] = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (!(QUALITY_AXES as readonly string[]).includes(k)) problems.push(`${k} is not a savings-quality axis`);
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) problems.push(`${k} must be a share between 0 and 1`);
  }
  if (problems.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}

/** The problems of one `lever_overlap` row as it will be stored, as VR04 errors: only `factor`, a finite number in [0, 1]. */
export function leverOverlapRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (dim !== LEVER_OVERLAP_DIM) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const problems: string[] = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (k !== 'factor') problems.push(`${k} is not an overlap attribute`);
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) problems.push('factor must be a share between 0 and 1');
  }
  if (!('factor' in attrs)) problems.push('factor is missing');
  if (!/^[^,]+,[^,]+$/.test(memberKey)) problems.push('the key must be two lever ids joined by a comma');
  if (problems.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The problems of one `capacity_role` row as it will be stored, as VR04 errors: the key a role id, `label` a
 * non-empty string, `fte` twelve finite numbers ≥ 0, nothing else.
 */
export function capacityRoleRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (dim !== CAPACITY_ROLE_DIM) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const problems: string[] = [];
  if (!CAPACITY_ROLE_ID.test(memberKey)) problems.push('the key must be a role id (lower case, letters, digits and _, at most 40)');
  for (const k of Object.keys(attrs)) if (k !== 'label' && k !== 'fte') problems.push(`${k} is not a capacity attribute`);
  if (typeof attrs.label !== 'string' || attrs.label.trim() === '') problems.push('label must be a non-empty string');
  const fte = attrs.fte;
  if (!Array.isArray(fte) || fte.length !== CAPACITY_MONTHS) problems.push(`fte must list ${CAPACITY_MONTHS} months`);
  else if (!fte.every((x) => isNum(x) && x >= 0)) problems.push('fte must be finite numbers of at least 0');
  if (problems.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}

/**
 * The problems of one `lever_demand` row as it will be stored, as VR04 errors: only `profile`, an object by role id
 * whose values are null or `{ total ≥ 0, months 1..12 (whole), lag 0..11 (whole) }`.
 */
export function leverDemandRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (dim !== LEVER_DEMAND_DIM) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const problems: string[] = [];
  for (const k of Object.keys(attrs)) if (k !== 'profile') problems.push(`${k} is not a demand attribute`);
  const profile = attrs.profile;
  if (!isObject(profile)) problems.push('profile must be an object by role');
  else {
    for (const [role, p] of Object.entries(profile)) {
      if (!CAPACITY_ROLE_ID.test(role)) problems.push(`${role} is not a role id`);
      if (p === null) continue;
      if (!isObject(p)) {
        problems.push(`${role} must be { total, months, lag } or null`);
        continue;
      }
      for (const k of Object.keys(p)) if (k !== 'total' && k !== 'months' && k !== 'lag') problems.push(`${role}.${k} is not a demand field`);
      if (!isNum(p.total) || p.total < 0) problems.push(`${role}.total must be a number of at least 0`);
      if (!isNum(p.months) || !Number.isInteger(p.months) || p.months < 1 || p.months > CAPACITY_MONTHS) problems.push(`${role}.months must be a whole number from 1 to ${CAPACITY_MONTHS}`);
      if (!isNum(p.lag) || !Number.isInteger(p.lag) || p.lag < 0 || p.lag > CAPACITY_MONTHS - 1) problems.push(`${role}.lag must be a whole number from 0 to ${CAPACITY_MONTHS - 1}`);
    }
  }
  if (problems.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${problems.join('; ')}` }];
}

const SITE_KIND_IDS: readonly string[] = SITE_KINDS.map((k) => k.id);
const ASSET_CLASS_IDS_: readonly string[] = ASSET_CLASSES.map((c) => c.id);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The problems of one inventory row (INV-01) as it will be stored, as VR04 errors. `inv_site`: label, kind (a site kind
 * id), region, users ≥ 0 required; lat/lon/utc_offset/mbps numbers; tier a tier; circuits at most 10 of
 * `{ carrier, tech, mbps, monthly, term_end? }`. `inv_asset`: class (a class id), year, count ≥ 0, unit_cost ≥ 0,
 * ownership required, make and model optional. `inv_licence`: publisher, product, edition, metric, owned ≥ 0, unit_price ≥ 0 required.
 * `inv_usage`: publisher, a needs list, active and inactive counts ≥ 0. `inv_offer`: carrier, tech, region, mbps,
 * monthly required. Empty for a valid row or another dimension.
 */
export function inventoryRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  if (!(INVENTORY_DIMENSIONS as readonly string[]).includes(dim)) return [];
  const attrs = isObject(row.attrs) ? row.attrs : {};
  const p: string[] = [];
  const num = (k: string, min = 0, required = true): void => {
    const v = attrs[k];
    if (v === undefined || v === null) {
      if (required) p.push(`${k} is missing`);
      return;
    }
    if (!isNum(v) || v < min) p.push(`${k} must be a number of at least ${min}`);
  };
  const oneOf = (k: string, allowed: readonly string[], required = true): void => {
    const v = attrs[k];
    if (v === undefined || v === null) {
      if (required) p.push(`${k} is missing`);
      return;
    }
    if (typeof v !== 'string' || !allowed.includes(v)) p.push(`${k} must be one of ${allowed.join(', ')}`);
  };
  const text = (k: string): void => {
    if (!isText(attrs[k])) p.push(`${k} must be a non-empty string`);
  };
  if (dim === INV_SITE_DIM) {
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(memberKey)) p.push('the key must be a site id (1-40 letters, digits, . _ -)');
    text('label');
    oneOf('kind', SITE_KIND_IDS);
    oneOf('region', SITE_REGIONS);
    num('users');
    for (const k of ['mbps']) num(k, 0, false);
    for (const k of ['lat', 'lon', 'utc_offset']) num(k, -1000, false);
    oneOf('tier', SITE_TIERS, false);
    const c = attrs.circuits;
    if (c !== undefined) {
      if (!Array.isArray(c) || c.length > 10) p.push('circuits must be a list of at most 10');
      else
        c.forEach((x, i) => {
          const o = isObject(x as JsonValue) ? (x as JsonObject) : null;
          if (o === null || !isText(o.carrier) || typeof o.tech !== 'string' || !(OFFER_TECHS as readonly string[]).includes(o.tech) || !isNum(o.mbps) || o.mbps < 0 || !isNum(o.monthly) || o.monthly < 0 || (o.term_end !== undefined && !(typeof o.term_end === 'string' && MONTH.test(o.term_end))))
            p.push(`circuits[${i}] must be { carrier, tech, mbps, monthly, term_end? }`);
        });
    }
  } else if (dim === INV_ASSET_DIM) {
    oneOf('class', ASSET_CLASS_IDS_);
    num('year', 1900);
    num('count');
    num('unit_cost');
    oneOf('ownership', OWNERSHIPS);
    for (const k of ['monthly', 'nbv', 'tax_wdv', 'tickets']) num(k, 0, false);
    // UAT-07: make and model are optional and join the key only when given (as the importer builds it).
    const names = ['make', 'model'].map((k) => attrs[k]);
    if (names.some((v) => v !== undefined && !(isText(v) && !v.includes('|')))) p.push('make and model must be text without |');
    const [make, model] = names.map((v) => (typeof v === 'string' ? v : ''));
    const named = make === '' && model === '' ? '' : `|${make}|${model}`;
    if (attrs.class !== undefined && attrs.year !== undefined && attrs.ownership !== undefined && memberKey !== `${String(attrs.class)}|${String(attrs.year)}|${String(attrs.ownership)}${named}`)
      p.push('the key must be class|year|ownership, with |make|model when either is given');
  } else if (dim === INV_LICENCE_DIM) {
    text('publisher');
    text('product');
    text('edition');
    oneOf('metric', LICENCE_METRICS);
    num('owned');
    num('unit_price');
    num('cores', 0, false);
    if (attrs.renewal !== undefined && !(typeof attrs.renewal === 'string' && MONTH.test(attrs.renewal))) p.push('renewal must be YYYY-MM');
  } else if (dim === INV_USAGE_DIM) {
    text('publisher');
    num('active');
    num('inactive');
    const n = attrs.needs;
    if (!Array.isArray(n) || n.length === 0) p.push('needs must be a non-empty list of { product, edition }');
    else if (!n.every((x) => isObject(x as JsonValue) && isText((x as JsonObject).product) && isText((x as JsonObject).edition))) p.push('every need must be { product, edition }');
    for (const k of Object.keys(attrs)) if (!['publisher', 'needs', 'active', 'inactive'].includes(k)) p.push(`${k} is not a usage attribute (no person-level data is kept)`);
  } else {
    text('carrier');
    oneOf('tech', OFFER_TECHS);
    oneOf('region', SITE_REGIONS);
    num('mbps');
    num('monthly');
    for (const k of ['install', 'latency_ms']) num(k, 0, false);
    if (attrs.backup_only !== undefined && typeof attrs.backup_only !== 'boolean') p.push('backup_only must be true or false');
  }
  if (p.length === 0) return [];
  const cell = toCellKey(dim, memberKey);
  return [{ rule: 'VR04', severity: 'error', cells: [cell], message: `${cell}: ${p.join('; ')}` }];
}

/** The problems of one data-dimension row as it will be stored (sourcing parameters, benchmark, quality, overlap, capacity and inventory rows). */
export function dataRowEntries(dim: string, memberKey: string, row: JsonObject): ValidationEntry[] {
  return [
    ...sourcingRowEntries(dim, memberKey, row),
    ...benchmarkOverrideRowEntries(dim, memberKey, row),
    ...leverQualityRowEntries(dim, memberKey, row),
    ...leverOverlapRowEntries(dim, memberKey, row),
    ...capacityRoleRowEntries(dim, memberKey, row),
    ...leverDemandRowEntries(dim, memberKey, row),
    ...inventoryRowEntries(dim, memberKey, row),
  ];
}
