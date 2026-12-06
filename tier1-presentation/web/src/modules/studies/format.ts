import type { StudyHeadline } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';

/**
 * A study's headline as one string, the same on the tile, the Result hero and the Cockpit chip: a yearly figure reads
 * `$4.2M/yr`, a one-off cash amount `$89.0M`. The unit is tier 2's (`StudyHeadline.unit`).
 */
export function headlineText(h: Pick<StudyHeadline, 'value' | 'unit'>): string {
  return h.unit === '$M/yr' ? `${fmt.money(h.value)}/yr` : fmt.money(h.value);
}
