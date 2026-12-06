import type { StudyTile } from '@glidepath/api-contract';
import type { TileState } from './copy';

/** What a tile says about itself, from tier 2's facts only: a plain reading, no arithmetic. */
export function tileState(t: StudyTile): TileState {
  if (!t.available) return t.ready ? 'ready' : 'soon';
  if (t.inPlan) return 'plan';
  if (t.run?.status === 'done') return t.run.stale ? 'stale' : t.run.sample ? 'sample' : 'result';
  return t.ready ? 'ready' : 'sample';
}
