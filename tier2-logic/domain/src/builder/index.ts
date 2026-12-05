// SCN-01: the scenario builder: a recipe on a base scenario as one changeset, its preview, save and compare.
export {
  BUILDER_KIND,
  BUILDER_ORIGIN,
  LEVER_START,
  RECIPE_PATHS,
  buildScenarioChangeset,
  leverIntensityInputs,
  leverIntensityValue,
  recipeCellKey,
  shiftedStart,
} from './recipe';
export type {
  RecipeContext,
  RecipeInputOverride,
  RecipeIssue,
  RecipePath,
  ScenarioRecipe,
  ScenarioRecipeChangeset,
} from './recipe';
export {
  BUILDER_COMPARE_NODES,
  BUILDER_KEY_NODES,
  BUILDER_VP_DIM,
  BUILDER_VP_NODES,
  compareScenarios,
  deltaOf,
  keyResults,
  previewScenarioRecipe,
  vpResults,
} from './results';
export type {
  CompareColumn,
  CompareRowView,
  NodeValues,
  RecipePreview,
  ResultSource,
  VpResults,
} from './results';
export {
  BUILDER_BOUNDS_POLICY,
  RecipeRejectedError,
  loadRecipeContext,
  saveScenarioRecipe,
} from './save';
export type { SaveRecipeOptions, SaveRecipeResult } from './save';
