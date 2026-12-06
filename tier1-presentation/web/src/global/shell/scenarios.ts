import type { Scenario } from '@glidepath/api-contract';
import { initialsOf } from '@glidepath/ui/hud';
import type { ScenarioMenuItem, ScenarioOption } from '@glidepath/ui/shell';

/**
 * The scenario bar's props from `GET /scenarios`, in the order tier 2 sent them. Presentation
 * only: presets (`kind: preset`) are the segmented letters; `user` and `blend` scenarios are the
 * Shared group, `solver` scenarios the Paths group (IA §3). MUS-02: a `draft` of the viewer is under
 * My drafts, a draft of someone else under Others' drafts; the owner's initials come with the item.
 * Archived scenarios are left out, except the one on screen.
 */
export interface ScenarioBarModel {
  scenarios: ScenarioOption[];
  /** Shared scenarios. */
  customs: ScenarioMenuItem[];
  /** My drafts. */
  drafts: ScenarioMenuItem[];
  /** Other people's drafts. */
  others: ScenarioMenuItem[];
  paths: ScenarioMenuItem[];
}

/** One letter for a preset: its key when it is one letter (`A`…`D`), else its initial (`rates` → `R`). */
export const presetLetter = (key: string): string =>
  [...key].length === 1 ? key : key.charAt(0).toUpperCase();

/** Who is on which scenario now: scenario id to the initials of the people there (MUS-01 presence). */
export type PeopleHere = ReadonlyMap<string, readonly string[]>;

export function scenarioBarModel(
  list: readonly Scenario[],
  current: string,
  me?: string,
  here: PeopleHere = new Map(),
): ScenarioBarModel {
  const model: ScenarioBarModel = { scenarios: [], customs: [], drafts: [], others: [], paths: [] };
  const item = (s: Scenario): ScenarioMenuItem => ({
    id: s.id,
    name: s.shortLabel,
    ...(s.ownerName && s.ownerId !== me ? { owner: initialsOf(s.ownerName) } : {}),
    ...(here.get(s.id)?.length ? { here: here.get(s.id)! } : {}),
  });
  for (const s of list) {
    if (s.archived && s.id !== current) continue;
    if (s.kind === 'preset')
      model.scenarios.push({
        id: s.id,
        letter: presetLetter(s.key),
        name: s.shortLabel,
      });
    else if (s.kind === 'solver') model.paths.push(item(s));
    else if (s.visibility === 'draft') (s.ownerId === me ? model.drafts : model.others).push(item(s));
    else model.customs.push(item(s));
  }
  return model;
}
