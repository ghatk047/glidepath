import { fmt } from '@glidepath/ui/format';
import type { LeverGroup } from './groups';

export interface CategoriesProps {
  groups: readonly LeverGroup[];
  /** The category on screen: the selected lever's. */
  selected: string | null;
  /** Opens a category (its first lever is selected). */
  onSelect(group: LeverGroup): void;
}

/**
 * The broad lever categories (UAT-05: Labour, Technology, Core platforms, Cross-cutting are not levers, they are the
 * list): one button each with tier 2's in-year total and its lever count, in tier 2's order.
 */
export function Categories({ groups, selected, onSelect }: CategoriesProps) {
  return (
    <ul className="gp-lv-cats" aria-label="Categories">
      {groups.map((g) => (
        <li key={g.key}>
          <button
            type="button"
            className="gp-lv-cat"
            data-lever-group={g.key}
            aria-pressed={g.key === selected}
            onClick={() => onSelect(g)}
          >
            <span className="gp-lv-cat-name">{g.label}</span>
            <span className="gp-lv-cat-meta">
              <span className="gp-lv-cat-value" data-family-total={g.key} data-value={g.value}>
                {fmt.money(g.value)}
              </span>
              <span className="gp-lv-cat-count">{g.levers.length === 1 ? '1 lever' : `${String(g.levers.length)} levers`}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
