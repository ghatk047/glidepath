import type { CSSProperties } from 'react';
import { Toggle } from '@glidepath/ui/inputs/controls';
import { Value, useNode, useVariable } from '../../bind';
import { EvidenceMark } from '../studies/backing';

export interface LeverListProps {
  /** The levers of the category on screen, in tier 2's order. */
  levers: readonly string[];
  /** Each lever's sub-family tag as tier 2 names it (`SI`, `avoidance`). */
  tags: ReadonlyMap<string, string>;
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
          <EvidenceMark lever={lever} />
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

/** The levers of one broad category (UAT-05: they sit in the middle card, beside the selected lever's detail). */
export function LeverList({ levers, tags, scaleMax, labels, selected, onSelect }: LeverListProps) {
  return (
    <ul className="gp-lv-list" aria-label="Levers">
      {levers.map((lever) => (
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
  );
}
