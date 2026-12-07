import type { SolverRunRecord } from '@glidepath/data-access';
import type { RunFact } from '@glidepath/domain';
import { metaOf } from '../solver/run';

type Json = { readonly [key: string]: unknown };
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

/** A stored run as the view reads it: its status, the version and data it was solved on, and the headline of its result. */
export function runFactOf(run: SolverRunRecord): RunFact {
  const params = obj(obj(run.spec).params);
  const data = obj(params.data);
  const detail = obj(obj(run.result).detail);
  const h = obj(detail.headline);
  return {
    runId: run.id,
    at: run.created_at,
    status: run.status,
    scenarioVersion: metaOf(run.spec).scenarioVersion,
    sample: data.source === 'sample',
    hashes: Object.fromEntries(Object.entries(obj(data.hashes)).filter((e): e is [string, string] => typeof e[1] === 'string')),
    headline: typeof h.value === 'number' && typeof h.unit === 'string' && typeof h.label === 'string' ? { value: h.value, unit: h.unit, label: h.label } : null,
  };
}
