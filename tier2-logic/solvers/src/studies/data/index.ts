/** UAT-07: the study data view, its delta and the effective dataset behind them (docs/architecture/13_study_data.md). */
export { effectiveMembers } from './effective';
export { studyDataLines, studyDataView } from './view';
export { editStudyData } from './edit';
export type { StudyEdit, StudyEditResult } from './edit';
export { footprintDelta, studyDataDelta } from './delta';
export type { AssetViewCatalog, SampleModels, StudyDataInput, StudyDataLines, StudyDataView, StudyDelta } from './types';
