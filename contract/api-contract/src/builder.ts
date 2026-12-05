import { z } from 'zod';
import {
  ChangesetId,
  ClientRequestId,
  MemberKey,
  NodeKey,
  OneLine,
  ScenarioId,
  VarKey,
} from './ids';
import { Violation } from './problem';
import { Scenario } from './core';

/**
 * Scenario builder (NXT-02 for the SCN epic): a recipe on top of a base scenario, previewed without writing,
 * saved as a user scenario through one changeset, and compared with 2–4 others.
 *
 * - `POST /api/t/:tenant/builder/preview`        `BuilderPreviewRequest` → `BuilderPreview`
 * - `POST /api/t/:tenant/builder/save`           `BuilderSaveRequest` → `BuilderSaveResult` (201)
 * - `GET  /api/t/:tenant/builder/compare?ids=`   `BuilderCompareQuery` → `BuilderCompare`
 *
 * Saved scenarios are listed, duplicated and archived through the existing scenario routes.
 * Bounds and VR rules are tier 2's: a bad recipe is a 422 problem with field violations.
 */

/** One input cell set by the recipe; `member` absent = a scalar variable (member `''`). */
export const RecipeInputOverride = z.object({
  var: VarKey,
  member: MemberKey.optional(),
  value: z.number(),
});
export type RecipeInputOverride = z.infer<typeof RecipeInputOverride>;

/** A scenario recipe. Values are in the registry's units (lever intensity as the registry stores it). */
export const ScenarioRecipe = z.object({
  baseScenarioId: ScenarioId,
  name: OneLine,
  /** `lever` member key → intensity; levers not named keep the base scenario's value. */
  leverIntensities: z.record(MemberKey, z.number()),
  inputOverrides: z.array(RecipeInputOverride),
  /** Months every lever start moves by (negative = earlier); 0 = as the base. */
  phasingShiftMonths: z.number().int(),
});
export type ScenarioRecipe = z.infer<typeof ScenarioRecipe>;

/** `POST builder/preview`: the recipe; the name may still be blank while the user edits. */
export const BuilderPreviewRequest = z.object({
  recipe: ScenarioRecipe.partial({ name: true }),
});
export type BuilderPreviewRequest = z.infer<typeof BuilderPreviewRequest>;

/** Node id (`res.net`, `res.one_time`, `res.risk` ...) → value, as tier 2 picks the key results. */
export const KeyResults = z.record(NodeKey, z.number());
export type KeyResults = z.infer<typeof KeyResults>;

export const BuilderVpResult = z.object({
  /** `vp` member key. */
  vp: MemberKey,
  label: OneLine,
  values: KeyResults,
  delta: KeyResults,
});
export type BuilderVpResult = z.infer<typeof BuilderVpResult>;

/** What the recipe would give, with the base scenario's values and the difference (tier 2 computes both). */
export const BuilderPreview = z.object({
  baseScenarioId: ScenarioId,
  results: KeyResults,
  base: KeyResults,
  delta: KeyResults,
  perVp: z.array(BuilderVpResult),
  violations: z.array(Violation),
  ms: z.number().nonnegative(),
});
export type BuilderPreview = z.infer<typeof BuilderPreview>;

/** `POST builder/save`: create the user scenario (one changeset, origin `ui`). */
export const BuilderSaveRequest = z.object({
  recipe: ScenarioRecipe,
  clientRequestId: ClientRequestId.optional(),
});
export type BuilderSaveRequest = z.infer<typeof BuilderSaveRequest>;

export const BuilderSaveResult = z.object({
  scenario: Scenario,
  changesetId: ChangesetId,
});
export type BuilderSaveResult = z.infer<typeof BuilderSaveResult>;

/** Most and fewest scenarios a compare takes. */
export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;

const compareIds = (text: string): string[] => text.split(',').map((s) => s.trim());

/** `?ids=a,b,c`: 2–4 distinct scenario ids, comma separated; the first is the reference for deltas. */
export const BuilderCompareQuery = z.object({
  ids: z.string().refine(
    (text) => {
      const ids = compareIds(text);
      return (
        ids.length >= COMPARE_MIN &&
        ids.length <= COMPARE_MAX &&
        ids.every((id) => id.length > 0) &&
        new Set(ids).size === ids.length
      );
    },
    { message: `ids must be ${COMPARE_MIN}–${COMPARE_MAX} distinct comma-separated scenario ids` },
  ),
});
export type BuilderCompareQuery = z.infer<typeof BuilderCompareQuery>;

export const CompareGroup = z.enum(['headline', 'vp']);
export type CompareGroup = z.infer<typeof CompareGroup>;

/** One node row; `values` and `deltas` are in `BuilderCompare.scenarios` order, deltas against the first. */
export const CompareRow = z.object({
  node: NodeKey,
  /** `''` for a scalar node, the `vp` member key on per-VP rows. */
  member: MemberKey,
  label: OneLine,
  unit: z.string(),
  group: CompareGroup,
  values: z.array(z.number().nullable()).min(COMPARE_MIN).max(COMPARE_MAX),
  deltas: z.array(z.number().nullable()).min(COMPARE_MIN).max(COMPARE_MAX),
});
export type CompareRow = z.infer<typeof CompareRow>;

export const BuilderCompare = z.object({
  scenarios: z
    .array(z.object({ id: ScenarioId, label: z.string(), shortLabel: z.string().min(1) }))
    .min(COMPARE_MIN)
    .max(COMPARE_MAX),
  rows: z.array(CompareRow),
});
export type BuilderCompare = z.infer<typeof BuilderCompare>;
