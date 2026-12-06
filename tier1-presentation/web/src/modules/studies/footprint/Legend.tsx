import type { FootprintToday } from '@glidepath/api-contract';
import { CHANNEL_LABEL } from './copy';

type Loc = FootprintToday['locations'][number];

/** The categorical slot of a location: its place in the list (the home location first), cycled through eight token colours. */
export const SLOTS = 8;
export const slotOf = (index: number): number => index % SLOTS;

/** A location's monogram: its country code, and the channel when two locations share a country (`IN SI`, `IN GCC`). */
export function monogram(loc: Loc, all: readonly Loc[]): string {
  const twin = all.some((o) => o.id !== loc.id && o.country === loc.country);
  return twin ? `${loc.country} ${CHANNEL_LABEL[loc.channel]}` : loc.country;
}

/** One swatch and monogram per location, in the order of the stack (the home location is the bottom band). */
export function Legend({ locations, shown }: { locations: readonly Loc[]; shown?: readonly string[] }) {
  return (
    <ul className="gp-fp-legend" aria-label="Locations" data-part="legend">
      {locations.map((l, i) =>
        shown !== undefined && !shown.includes(l.id) ? null : (
          <li key={l.id} data-loc={l.id} title={l.label}>
            <span className="gp-fp-sw" data-slot={slotOf(i)} aria-hidden="true" />
            {monogram(l, locations)}
          </li>
        ),
      )}
    </ul>
  );
}
