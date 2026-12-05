import type { CSSProperties } from 'react';
import type { LeversFamiliesView } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Toggle } from '@glidepath/ui/inputs/controls';
import { Value, useNode, useVariable } from '../../bind';
import { leverGroups, leverTags, showGroupTotal } from './groups';

export interface LeverListProps {
  families: LeversFamiliesView;
  /** In-year bar scale: the `levers.scale` view's `max`. */
  scaleMax: number | undefined;
  labels: Readonly<Record<string, string>>;
  selected: string;
  onSelect(lever: string): void;
}

interface RowProps {
  lever: string;
  label: string;
  tag: string | undefined;
  scaleMax: number | undefined;
  selected: boolean;
  onSelect(lever: string): void;
}

/** One lever: `lev.on` toggle, name, in-year bar scaled by `levers.scale`, `lev.iy`. */
function LeverRow({ lever, label, tag, scaleMax, selected, onSelect }: RowProps) {
  const on = useVariable('lev.on', lever);
  const iy = useNode('lev.iy', lever);
  const isOn = on.value !== 0;
  const style = {
    '--value': iy.value ?? 0,
    '--max': scaleMax ?? 1,
  } as CSSProperties;
  return (
    <li
      className="gp-lv-row"
      aria-current={selected ? 'true' : undefined}
      data-off={!isOn || undefined}
      data-stale={on.stale || iy.stale || undefined}
    >
      <Toggle
        variableId="lev.on"
        label={`${label} on`}
        value={isOn}
        disabled={on.value === undefined}
        onChange={(next) => void on.commit(next ? 1 : 0).catch(() => undefined)}
      />
      <span className="gp-lv-main">
        <span className="gp-lv-namerow">
          <button
            type="button"
            className="gp-lv-name"
            data-lever={lever}
            aria-pressed={selected}
            title={label}
            onClick={() => onSelect(lever)}
          >
            {label}
          </button>
          {tag ? (
            <span className="gp-lv-tag" data-lever-tag={tag}>
              {tag}
            </span>
          ) : null}
        </span>
        <span className="gp-lv-bar" aria-hidden="true">
          <i style={style} />
        </span>
      </span>
      <Value node="lev.iy" member={lever} format="money" className="gp-lv-iy" />
    </li>
  );
}

/**
 * Lever list (panel 4): broad categories with one total each from `levers.families` (shown only when a category holds
 * more than one lever), each lever with its sub-family tag (UAT-9).
 */
export function LeverList({ families, scaleMax, labels, selected, onSelect }: LeverListProps) {
  const tags = leverTags(families);
  return (
    <div className="gp-lv-list-wrap">
      {leverGroups(families).map((g) => (
        <div key={g.key} className="gp-lv-group" role="group" aria-label={g.label} data-lever-group={g.key}>
          <div className="gp-lv-family">
            <h3 className="gp-lv-eyebrow">{g.label}</h3>
            {showGroupTotal(g) ? (
              <span className="gp-lv-eyebrow" data-family-total={g.key} data-value={g.value}>
                {fmt.money(g.value)}
              </span>
            ) : null}
          </div>
          <ul className="gp-lv-list">
            {g.levers.map((lever) => (
              <LeverRow
                key={lever}
                lever={lever}
                label={labels[lever] ?? lever}
                tag={tags.get(lever)}
                scaleMax={scaleMax}
                selected={lever === selected}
                onSelect={onSelect}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
