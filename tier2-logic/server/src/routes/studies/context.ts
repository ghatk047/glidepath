/**
 * What the study routes read of one scenario and of the tenant's inventory: the engine's cells, and the input of the pure
 * data view (`@glidepath/solvers` `studyDataView`) with the catalog a run of the same study would use. Reads only.
 */
import { StudyDataView } from '@glidepath/api-contract';
import type { StudyId } from '@glidepath/api-contract';
import { getScenario, loadInventoryMembers, loadInventorySummary, loadMembers, loadModelDefs, loadResolvedInputs } from '@glidepath/data-access';
import type { TenantTx } from '@glidepath/data-access';
import { ASSET_MODELS, deviceCatalog, leasebackCatalog, licenceCatalog, networkCatalog, studyOf } from '@glidepath/domain';
import type { InvMember, InventoryKind } from '@glidepath/domain';
import { studyDataView } from '@glidepath/solvers';
import type { StudyDataInput } from '@glidepath/solvers';
import { ApiError } from '../../app/problem';
import { engineInputs } from '../explain/explain';
import { ModelCache } from '../explain/model-cache';
import { BundleError } from '../read/bundle';
import { checked } from '../read/mappers';
import type { SpecBundleSource } from '../read/spec-source';
import { footprintCatalog } from '../solver/wave-plan';

export const noScenario = (): ApiError => ApiError.notFound('No such scenario in this tenant. Check the scenario id.');

/** One scenario as the study routes read it: its version, its input values and the engine's cells. */
export interface ScenarioCells {
  readonly version: number;
  /** A resolved input (`var` or `var[member]`), undefined when the scenario holds none. */
  readonly valueOf: (variable: string, member: string) => number | undefined;
  /** The engine's value of a cell by spec id, null when the model lacks it. */
  readonly cell: (id: string) => number | null;
}

export type CellsSource = (tx: TenantTx, scenarioId: string) => Promise<ScenarioCells>;

/** The loader of a scenario's cells (404 for a scenario that is not the tenant's), with its own model cache. */
export function scenarioCells(specBundle: SpecBundleSource): CellsSource {
  const models = new ModelCache();
  return async (tx, scenarioId) => {
    const scenario = await getScenario(tx, scenarioId);
    const resolved = scenario === null ? null : await loadResolvedInputs(tx, scenarioId);
    if (scenario === null || resolved === null) throw noScenario();
    const defs = await loadModelDefs(tx);
    if (defs === null) throw new Error('the tenant pins no readable model version');
    const bundle = await specBundle(defs.modelVersion.semver);
    if (!bundle) throw new BundleError(`no spec bundle for model version ${defs.modelVersion.semver}`);
    const { members, membersHash } = await loadMembers(tx);
    const model = models.get(defs.modelVersion.id, membersHash, bundle, members);
    const { values, overrides } = engineInputs(resolved);
    const ev = model.evaluate(new Map(values), new Map(overrides));
    return {
      version: scenario.version,
      valueOf: (v, m) => values.get(m === '' ? v : `${v}[${m}]`),
      cell: (id) => (ev.has(id as never) ? ev.get(id as never) : null),
    };
  };
}

/** The catalog of a study as `withTenantDefaults` fills it; the asset studies add the sample's make and model names. */
export async function studyCatalog(tx: TenantTx, study: StudyId): Promise<unknown> {
  switch (study) {
    case 'tel':
      return networkCatalog();
    case 'dev':
      return { ...deviceCatalog(), models: ASSET_MODELS };
    case 'lic':
      return licenceCatalog();
    case 'slb':
      return { ...leasebackCatalog(), models: ASSET_MODELS };
    case 'loc':
      return footprintCatalog(tx);
  }
}

export interface InputOptions {
  readonly now: () => Date;
  readonly split?: StudyDataInput['split'];
}

/** The input of the pure data view: the tenant's rows of the kinds the study reads, its catalog and the scenario's cells. */
export async function studyInput(tx: TenantTx, study: StudyId, cells: ScenarioCells, options: InputOptions): Promise<StudyDataInput> {
  const members: Partial<Record<InventoryKind, readonly InvMember[]>> = {};
  for (const kind of studyOf(study)!.reads) members[kind] = await loadInventoryMembers(tx, kind);
  return {
    study,
    asOf: options.now().getUTCFullYear(),
    members,
    catalog: await studyCatalog(tx, study),
    cell: cells.cell,
    ...(options.split === undefined ? {} : { split: options.split }),
  };
}

/** The view as the contract answers it, each kind stamped with when its rows were last saved. */
export async function viewOf(tx: TenantTx, input: StudyDataInput): Promise<StudyDataView> {
  const view = studyDataView(input);
  const saved = new Map((await loadInventorySummary(tx)).map((s) => [s.kind, s.at]));
  return checked('study data view', StudyDataView, { ...view, kinds: view.kinds.map((k) => ({ ...k, at: saved.get(k.kind) ?? null })) });
}
