import { createJournalPort } from '@glidepath/data-access';
import type { TenantTx } from '@glidepath/data-access';
import { DEFAULT_HEADLINE_NODES, recordRun } from '@glidepath/domain';
import type { JournalKind, Outputs } from '@glidepath/domain';
import type { ModelBundle } from '@glidepath/spec';

/** The journal's headline nodes: JOURNAL_HEADLINE_NODES (comma-separated node ids, the server's setting), else the domain's list. */
export function headlineNodesFromEnv(
  env: Record<string, string | undefined> = process.env,
): readonly string[] {
  const ids = (env.JOURNAL_HEADLINE_NODES ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== '');
  return ids.length === 0 ? DEFAULT_HEADLINE_NODES : ids;
}

/**
 * MUS-03: keep a scenario the worker just wrote (a saved solver result, an applied Excel import) in the decision
 * journal, inside the job's transaction. `outputs` and `inputHash` are the recompute of that very version.
 */
export async function recordJournalRun(
  tx: TenantTx,
  o: {
    readonly scenarioId: string;
    readonly actor: string;
    readonly kind: Extract<JournalKind, 'solver' | 'excel_import'>;
    readonly bundle: ModelBundle;
    readonly outputs?: Outputs;
    readonly inputHash?: string;
    readonly note?: string;
  },
): Promise<void> {
  const label = new Map(o.bundle.variables.map((v) => [v.id, v.label]));
  await recordRun(createJournalPort(tx), {
    scenarioId: o.scenarioId,
    actor: o.actor,
    kind: o.kind,
    ...(o.note === undefined ? {} : { note: o.note }),
    ...(o.outputs === undefined ? {} : { outputs: o.outputs }),
    ...(o.inputHash === undefined ? {} : { inputHash: o.inputHash }),
    headlineNodes: headlineNodesFromEnv(),
    labelOf: (v) => label.get(v) ?? v,
    now: new Date().toISOString(),
  });
}
