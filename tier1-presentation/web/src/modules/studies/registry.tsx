import type { ComponentType } from 'react';
import type { StudyId, StudyTile } from '@glidepath/api-contract';
import { DevicesPlan } from './devices/Plan';
import { DevicesResult } from './devices/Result';
import { DevicesSettings } from './devices/Settings';
import { FootprintTodayStep } from './footprint/Data';
import { FootprintPlan } from './footprint/Plan';
import { FootprintResult } from './footprint/Result';
import { FootprintSettings } from './footprint/Settings';
import { LeasebackFacts } from './leaseback/Data';
import { LeasebackPlan } from './leaseback/Plan';
import { LeasebackResult } from './leaseback/Result';
import { LeasebackSettings } from './leaseback/Settings';
import { LicencesPlan } from './licences/Plan';
import { LicencesResult } from './licences/Result';
import { LicencesSettings } from './licences/Settings';
import { NetworkPlan } from './network/Plan';
import { NetworkResult } from './network/Result';
import { NetworkSettings } from './network/Settings';

/** What a study's own step bodies receive. */
export interface StudyStepProps {
  tile: StudyTile;
  scenarioId: string;
  /** Moves the flow to a step (Settings: after Run, to Result). */
  go: (step: 'data' | 'settings' | 'result' | 'plan') => void;
  canWrite: boolean;
  /** The scenario now holding the study's change, once it is added to the plan (the next studies' hand-off). */
  applied?: { scenarioId: string } | null;
}

/**
 * How one study looks on screen (STU-01's extension point). The study's meaning (problem, data it reads, the levers it
 * sets) is tier 2's registry; this holds only presentation: the tile icon, a short name, and, once the study's solver
 * exists, its Settings and Result step bodies. A study without them shows the shared empty step.
 *
 * Adding a study to the screen = one entry here (icon, short name, `Settings`, `Result`) + one entry in the domain's
 * study registry + its problem in the contract's `ProblemId` (then the tile reports `available`).
 */
export interface StudyKindView {
  id: StudyId;
  /** 24-unit stroke icon paths. */
  icon: string;
  short: string;
  /** Name of the first step when it is not `Data` (the footprint study reads the model: `Today`). */
  dataLabel?: string;
  /** Extra facts under the data cards of step 1 (leaseback: the finance facts). */
  Data?: ComponentType<StudyStepProps>;
  Settings?: ComponentType<StudyStepProps>;
  Result?: ComponentType<StudyStepProps>;
  /** The lever inputs the result sets, under the hero of the last step. */
  Plan?: ComponentType<StudyStepProps>;
}

export const STUDY_KINDS: readonly StudyKindView[] = [
  { id: 'tel', short: 'Network', icon: '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7 6h10M6.5 7.5l4.5 9M17.5 7.5l-4.5 9"/>', Settings: NetworkSettings, Result: NetworkResult, Plan: NetworkPlan },
  { id: 'dev', short: 'Devices', icon: '<rect x="3" y="5" width="18" height="11" rx="1.5"/><path d="M8 20h8M12 16v4"/>', Settings: DevicesSettings, Result: DevicesResult, Plan: DevicesPlan },
  { id: 'lic', short: 'Licences', icon: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c.8-2 2.3-3 4-3s3.2 1 4 3"/>', Settings: LicencesSettings, Result: LicencesResult, Plan: LicencesPlan },
  { id: 'slb', short: 'Leaseback', icon: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10M10 20v-5h4v5"/>', Data: LeasebackFacts, Settings: LeasebackSettings, Result: LeasebackResult, Plan: LeasebackPlan },
  { id: 'loc', short: 'Footprint', icon: '<path d="M12 21s7-6.1 7-11.5A7 7 0 0 0 5 9.5C5 14.900 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', dataLabel: 'Today', Data: FootprintTodayStep, Settings: FootprintSettings, Result: FootprintResult, Plan: FootprintPlan },
];

export const studyKind = (id: StudyId): StudyKindView => STUDY_KINDS.find((k) => k.id === id)!;
