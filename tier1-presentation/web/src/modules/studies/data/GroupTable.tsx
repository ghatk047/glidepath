import { useState } from 'react';
import type { StudyDataCell, StudyDataGroup, StudyDataView } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Icon } from '../../../global/shell/modules';
import { DATA } from './copy';
import { cellText, cellTitle } from './format';

/** The group with the biggest first number starts open: a comparison for the screen only. */
function largest(view: StudyDataView): string | undefined {
  const col = view.columns[0]?.id;
  if (col === undefined) return view.groups[0]?.id;
  const of = (g: StudyDataGroup): number => (typeof g.values[col] === 'number' ? (g.values[col] as number) : 0);
  return view.groups.reduce<StudyDataGroup | undefined>((best, g) => (best === undefined || of(g) > of(best) ? g : best), undefined)?.id;
}

/** Group then line, as tier 2 grouped and totalled them. The table scrolls inside itself under a sticky header. */
export function GroupTable({ view }: { view: StudyDataView }) {
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  const first = largest(view);
  const cells = (values: Readonly<Record<string, StudyDataCell>>) =>
    view.columns.map((c) => (
      <td key={c.id} data-col={c.id} title={cellTitle(values[c.id], c.unit)}>
        {cellText(values[c.id], c.unit)}
      </td>
    ));
  return (
    <div className="gp-sd-scroll" data-part="groups" tabIndex={0}>
      <table className="gp-sd-table">
        <thead>
          <tr>
            <th scope="col">{DATA.group}</th>
            {view.columns.map((c) => (
              <th key={c.id} scope="col" data-col={c.id}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        {view.groups.map((g) => {
          const open = toggled[g.id] ?? g.id === first;
          return (
            <tbody key={g.id} data-group={g.id}>
              <tr className="gp-sd-group">
                <th scope="row">
                  <button type="button" aria-expanded={open} onClick={() => setToggled({ ...toggled, [g.id]: !open })}>
                    <span aria-hidden="true">{open ? '▾' : '▸'}</span>
                    {g.icon !== undefined && (
                      <span className="gp-sd-icon" aria-hidden="true">
                        <Icon paths={g.icon} />
                      </span>
                    )}
                    {g.label}
                    {g.moreLines > 0 && <small>{DATA.folded(fmt.fte(g.moreLines))}</small>}
                  </button>
                </th>
                {cells(g.values)}
              </tr>
              {open &&
                g.lines.map((l) => (
                  <tr key={l.id} className="gp-sd-line">
                    <th scope="row">
                      {l.label}
                      {l.sub !== undefined && <small> {l.sub}</small>}
                    </th>
                    {cells(l.values)}
                  </tr>
                ))}
            </tbody>
          );
        })}
        <tfoot>
          <tr>
            <th scope="row">{DATA.total}</th>
            {cells(view.totals)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
