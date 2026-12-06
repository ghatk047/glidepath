import { inputKey, inputsSnapshot, overridesSnapshot } from '@glidepath/domain';
import type { JournalPort, Outputs } from '@glidepath/domain';
import { getLatestCalcRun } from './repos/calc';
import { loadResolvedInputs } from './repos/inputs';
import {
  insertScenarioRun,
  lastEditAt,
  latestScenarioRun,
  loadCellAuthors,
  updateScenarioRun,
} from './repos/journal';
import { getScenario } from './repos/scenarios';
import type { TenantTx } from './tenant';

/**
 * The domain's JournalPort (`recordRun`, MUS-03) over the caller's tenant transaction. Composes the journal and read
 * repositories, each of which checks the tenant scope itself.
 */
export function createJournalPort(tx: TenantTx): JournalPort {
  return {
    scenarioVersion: async (id) => (await getScenario(tx, id))?.version ?? null,
    resolvedState: async (id) => {
      const resolved = await loadResolvedInputs(tx, id);
      return {
        inputs: inputsSnapshot(resolved?.values ?? []),
        overrides: overridesSnapshot(resolved?.overrides ?? []),
      };
    },
    latestCalc: async (id) => {
      const run = await getLatestCalcRun(tx, id);
      return run === null ? null : { inputHash: run.input_hash, outputs: run.outputs as Outputs };
    },
    latestRun: async (id, filter) => {
      const r = await latestScenarioRun(tx, id, {
        ...(filter?.createdBy === undefined ? {} : { createdBy: filter.createdBy }),
        ...(filter?.before === undefined ? {} : { before: filter.before }),
      });
      return r === null
        ? null
        : {
            id: r.id,
            created_at: r.created_at,
            kind: r.kind,
            headline: r.headline,
            inputs: r.inputs,
          };
    },
    lastEditAt: (id, userId, exclude) => lastEditAt(tx, id, userId, exclude),
    cellAuthors: async (id, since) =>
      new Map(
        (await loadCellAuthors(tx, id, since)).map((a) => [inputKey(a.key, a.member_key), a.by]),
      ),
    insert: (run) =>
      insertScenarioRun(tx, {
        ...run,
        changed_summary: { ...run.changed_summary },
        headline: { ...run.headline },
        inputs: { ...run.inputs },
        node_overrides: { ...run.node_overrides },
      }),
    update: async (id, run) => {
      await updateScenarioRun(tx, id, {
        scenario_version: run.scenario_version,
        input_hash: run.input_hash,
        headline: { ...run.headline },
        changed_summary: { ...run.changed_summary },
        inputs: { ...run.inputs },
        node_overrides: { ...run.node_overrides },
      });
    },
  };
}
