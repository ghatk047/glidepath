import type { LeversFamiliesView } from '@glidepath/api-contract';

/** One broad lever category as the screens list it (tier 2's `levers.families` groups). */
export interface LeverGroup {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly levers: readonly string[];
  /** UAT-05: the annualised view (Σ `lev.rr`) and its share of the run-rate total, when tier 2 sends them. */
  readonly runRate?: number | undefined;
  readonly runRateShare?: number | undefined;
}

/**
 * The broad categories of tier 2's `levers.families` view (UAT-9), in its order, each with tier 2's total; a server
 * that predates groups sends families only, shown one per group as before. Nothing is summed or parsed here.
 */
export function leverGroups(view: LeversFamiliesView): readonly LeverGroup[] {
  return view.groups ?? view.families;
}

/** Each lever's sub-family tag (`SI`, `avoidance`) as tier 2 names it; levers of a family without a tag have none. */
export function leverTags(view: LeversFamiliesView): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const f of view.families) if (f.tag) for (const l of f.levers) out.set(l, f.tag);
  return out;
}

/** A group's own total is shown only when it holds more than one lever: otherwise it would repeat the lever's value. */
export const showGroupTotal = (g: LeverGroup): boolean => g.levers.length > 1;
