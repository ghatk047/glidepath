// ASK-01: ask the model in plain English. Pure: the model's proposals are validated against the registry, previewed on the
// engine and answered from the engine's numbers; nothing here reaches a database or a model.
export * from './types';
export { COPY, SOLVER_LABELS, outsideRange, solverLabel } from './copy';
export { guardSummary, hasNumber } from './guard';
export type { GuardedSummary } from './guard';
export { ASK_INPUT_KINDS, engineKeyOf, okChanges, validateCalls } from './validate';
export type { AskEvaluation, SolverCheck, ValidateContext } from './validate';
export { ASK_TOP_DRIVERS, askCellKey, explainFacts, previewAsk } from './preview';
export type { PreviewInput } from './preview';
export { composeAnswer } from './compose';
export type { ComposeInput } from './compose';
export { ASK_MAX_OUTPUTS, ASK_MEMBER_DIMS, ASK_QUANTITY_UNITS, QUARTER_START_MONTHS, START_MONTH_VAR, buildCatalog } from './catalog';
export type { AskCatalog } from './catalog';
