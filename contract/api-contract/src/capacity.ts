import { z } from 'zod';
import { ClientRequestId, MemberKey, OneLine, ScenarioId, TenantSlug } from './ids';

/**
 * Change capacity (CAP-01): the architects, sourcing managers and change/PMO people available per month of the plan year,
 * what each lever needs of them, and the load a scenario's start months put on them. A tier-2 view over the lever members
 * and two data-only tenant dimensions (`capacity_role`, `lever_demand`); the `wave_plan` solver can plan within it.
 *
 * - `GET    /api/t/:tenant/capacity?scenarioId=`               → `CapacityView`
 * - `PUT    /api/t/:tenant/capacity/roles/:role?scenarioId=`   `CapacityRoleRequest` → `CapacityView`
 * - `DELETE /api/t/:tenant/capacity/roles/:role?scenarioId=`   → `CapacityView`
 * - `PUT    /api/t/:tenant/capacity/levers/:lever?scenarioId=` `CapacityDemandRequest` → `CapacityView`
 *
 * Every write answers the view of `scenarioId`, so the panel reloads from the answer.
 * Units: FTE per month; `total` is FTE-months. Months are 1..12 (`lev.start`'s domain), index 0 = month 1.
 */

/** Months of the plan year a calendar covers. */
export const CAPACITY_MONTHS = 12;

/** `?scenarioId=` of the read and of every write. */
export const CapacityQuery = z.object({ scenarioId: ScenarioId });
export type CapacityQuery = z.infer<typeof CapacityQuery>;

/** A role id: lower case, starts with a letter, at most 40 characters. */
export const CapacityRoleId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const CapacityRoleParams = z.object({ tenant: TenantSlug, role: CapacityRoleId });
export const CapacityLeverParams = z.object({ tenant: TenantSlug, lever: MemberKey });

/** Available FTE of a role in each of the 12 months. */
export const CapacityFte = z.array(z.number().finite().min(0)).length(CAPACITY_MONTHS);

/** Where a calendar or a demand row comes from: the illustrative defaults, or the tenant's own rows. */
export const CapacitySource = z.enum(['default', 'tenant']);
export type CapacitySource = z.infer<typeof CapacitySource>;

/** What a lever needs of a role: `total` FTE-months spread evenly over `months` months, from `lag` months after its start. */
export const CapacityDemand = z.object({
  total: z.number().finite().min(0),
  months: z.number().int().min(1).max(CAPACITY_MONTHS),
  lag: z.number().int().min(0).max(CAPACITY_MONTHS - 1),
});
export type CapacityDemand = z.infer<typeof CapacityDemand>;

/** The solver's capacity input (`wave_plan` params `capacity`): calendar and demand, without labels or sources. */
export const CapacityInput = z.object({
  roles: z.array(z.object({ id: CapacityRoleId, available: CapacityFte })),
  demand: z.array(CapacityDemand.extend({ lever: MemberKey, role: CapacityRoleId })),
});
export type CapacityInput = z.infer<typeof CapacityInput>;

const Months = z.array(z.number().finite()).length(CAPACITY_MONTHS);

export const CapacityRole = z.object({
  id: CapacityRoleId,
  label: OneLine,
  available: CapacityFte,
  source: CapacitySource,
});
export type CapacityRole = z.infer<typeof CapacityRole>;

export const CapacityLever = z.object({
  lever: MemberKey,
  label: OneLine,
  /** The lever's family (its `category`). */
  family: OneLine,
  /** Start month 1..12 and whether the lever is on, in the scenario. */
  start: z.number().int().min(1).max(CAPACITY_MONTHS),
  on: z.boolean(),
  profile: z.array(CapacityDemand.extend({ role: CapacityRoleId, source: CapacitySource })),
});
export type CapacityLever = z.infer<typeof CapacityLever>;

/** `GET /api/t/:tenant/capacity?scenarioId=` and the answer of every write. */
export const CapacityView = z.object({
  scenarioId: ScenarioId,
  /** Month names, from tier 2: index 0 = month 1. */
  months: z.array(OneLine).length(CAPACITY_MONTHS),
  roles: z.array(CapacityRole),
  levers: z.array(CapacityLever),
  /** Load per role and month under the scenario's starts, with the part the biggest levers that are on add. */
  load: z.array(
    z.object({
      role: CapacityRoleId,
      load: Months,
      /** The largest of this role's load and calendar in any month: the scale a chart draws both against. */
      scale: z.number().min(0),
      /** The levers that load the role most (at most 6, largest first), and all the rest added up. */
      byLever: z.array(z.object({ lever: MemberKey, load: Months })).max(6),
      other: Months,
    }),
  ),
  /** The cells where the load exceeds the calendar. */
  over: z.array(z.object({ role: CapacityRoleId, month: z.number().int().min(1).max(CAPACITY_MONTHS), load: z.number(), available: z.number() })),
  /** FTE-months past month 12: shown, not constrained. */
  spill: z.array(z.object({ lever: MemberKey, role: CapacityRoleId, fteMonths: z.number() })),
});
export type CapacityView = z.infer<typeof CapacityView>;

/** Set or create a role: its label and/or its 12 months of FTE (a new role with neither gets its id as label and zeros). */
export const CapacityRoleRequest = z.object({
  label: OneLine.optional(),
  fte: CapacityFte.optional(),
  clientRequestId: ClientRequestId.optional(),
});
export type CapacityRoleRequest = z.infer<typeof CapacityRoleRequest>;

/** Set any of `total`, `months`, `lag` of a lever's demand on a role (the rest stays as it is), or reset it to the default. */
export const CapacityDemandRequest = z.union([
  // first: an object schema strips unknown keys, so `{ role, reset: true }` would match the setter below with `reset` dropped
  z.object({ role: CapacityRoleId, reset: z.literal(true), clientRequestId: ClientRequestId.optional() }),
  z.object({
    role: CapacityRoleId,
    total: CapacityDemand.shape.total.optional(),
    months: CapacityDemand.shape.months.optional(),
    lag: CapacityDemand.shape.lag.optional(),
    clientRequestId: ClientRequestId.optional(),
  }),
]);
export type CapacityDemandRequest = z.infer<typeof CapacityDemandRequest>;
