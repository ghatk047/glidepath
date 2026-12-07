import type { StudyTile } from '@glidepath/api-contract';
import type { TileState } from './copy';

/** Where a run takes its data: tier 2's source when it says; only without one does a local "Use sample" choice count. */
export const sourceFor = (t: StudyTile, chosen: 'sample' | 'tenant' | undefined): 'sample' | 'tenant' =>
  t.source !== undefined ? (t.source === 'tenant' ? 'tenant' : 'sample') : (chosen ?? (t.ready ? 'tenant' : 'sample'));

/** What a tile says about itself, from tier 2's facts only: a plain reading, no arithmetic. */
export function tileState(t: StudyTile): TileState {
  if (!t.available) return t.ready ? 'ready' : 'soon';
  const p = t.participation?.state;
  if (p === 'out_of_date') return 'stale';
  if (p === 'on' || (p === undefined && t.inPlan)) return 'plan';
  // A study that is off has nothing in the plan to be out of date: every other switch moves the plan, which is not news here.
  if (t.run?.status === 'done') return t.run.stale && p === undefined ? 'stale' : t.run.sample ? 'sample' : 'result';
  return t.ready ? 'ready' : 'sample';
}
