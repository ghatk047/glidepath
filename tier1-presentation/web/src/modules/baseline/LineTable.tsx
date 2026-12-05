import { useState, type KeyboardEvent } from 'react';
import {
  ApiError,
  DimKey,
  MemberKey,
  type BaselineGroupBy,
  type BaselineGroupsView,
  type Change,
} from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { useBindContext, useVariable } from '../../bind';
import { useCommit } from '../../commit';
import { dataKeys, useServerState } from '../../data';
import { LineAmount } from './LineAmount';
import { GROUP_NOUN, type BaselineMembers } from './model';

type Group = BaselineGroupsView['groups'][number];

/** `line.capex_share[line]` as tier 2 holds it (read-only here, like the prototype). */
function CapexShare({ line }: { line: string }) {
  const v = useVariable('line.capex_share', line);
  return (
    <span data-stale={v.stale || undefined} data-cell="capex">
      {typeof v.value === 'number' ? fmt.pct(v.value, { digits: 0 }) : '—'}
    </span>
  );
}

const LINE_DIM = DimKey.parse('line');

/**
 * A line's structural edit (UAT-8): only the columns named, merged by tier 2 onto the stored row and checked by
 * `applyChangeset`. `{ name }` renames, `{ active: false }` removes the line softly (undo brings it back).
 */
const lineChange = (line: string, value: { name: string } | { active: false }): Change => ({
  target: 'structural',
  key: LINE_DIM,
  member: MemberKey.parse(line),
  value,
  merge: true,
});

const problemOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : String(e);

/** The line's name, edited in place: click (or Enter) to edit; Enter or leaving the field saves, Escape cancels. */
function LineName({ line, name, onRename }: { line: string; name: string; onRename(name: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <button type="button" className="gp-bl-name" data-line-name={line} title={`${name} (click to rename)`} onClick={() => setDraft(name)}>
        {name}
      </button>
    );
  }
  const save = () => {
    const next = draft.trim();
    setDraft(null);
    if (next !== '' && next !== name) onRename(next);
  };
  return (
    <input
      className="gp-bl-name-input"
      aria-label={`Rename ${name}`}
      value={draft}
      autoFocus
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

/** Delete with a confirm in place: the first press asks, Delete confirms, Keep cancels. */
function LineDelete({ name, onDelete }: { name: string; onDelete(): void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="gp-bl-del" aria-label={`Delete ${name}`} title="Delete this line" onClick={() => setAsking(true)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
        </svg>
      </button>
    );
  }
  return (
    <span className="gp-bl-confirm" role="group" aria-label={`Delete ${name}?`}>
      <button type="button" className="gp-btn" data-danger="" data-size="s" autoFocus onClick={() => (setAsking(false), onDelete())}>
        Delete
      </button>
      <button type="button" className="gp-btn" data-variant="ghost" data-size="s" onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  );
}

/**
 * Line table of the selected group: line, vendor, domain, addressability, confidence, capex share
 * and the editable CY26 $M (`line.amount`). Rows follow tier 2's value order. UAT-8: each line's name is edited in
 * place and each line can be deleted (with a confirm, and an undo), both through `applyChangeset` (tier 2 merges and
 * validates); "Edit in Excel" sits in the body, so it is there in the full-screen view too. A line is the tenant's,
 * so a rename or delete applies to every scenario.
 */
export function LineTable({
  by,
  group,
  members,
  onExcel,
}: {
  by: BaselineGroupBy;
  group: Group | undefined;
  members: BaselineMembers;
  onExcel: () => void;
}) {
  const commit = useCommit();
  const serverState = useServerState();
  const { tenant } = useBindContext();
  const [deleted, setDeleted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = group ? [...group.lines].sort((a, b) => b.value - a.value) : [];
  // Line names and the members list follow a structural commit only once refetched.
  const refreshMembers = () => void serverState.invalidate(dataKeys.members(tenant)).catch(() => undefined);
  const send = (change: Change, after?: () => void) => {
    setError(null);
    commit
      .commit(change)
      .then(() => {
        refreshMembers();
        after?.();
      })
      .catch((e: unknown) => setError(problemOf(e)));
  };
  const undo = () => {
    setDeleted(null);
    commit
      .undo()
      .then(refreshMembers)
      .catch((e: unknown) => setError(problemOf(e)));
  };
  return (
    <GlassPanel
      level={1}
      header={{
        label: group ? `Line items · ${group.label}` : `Line items · ${GROUP_NOUN[by]}`,
      }}
      className="gp-bl-lines"
      loading={!group}
    >
      <div className="gp-bl-tools">
        <span className="gp-bl-hint">Click a name or an amount to edit</span>
        {deleted !== null ? (
          <span className="gp-bl-undo" role="status" data-line-deleted="">
            {`Deleted ${deleted}.`}
            <button type="button" className="gp-btn" data-variant="ghost" data-size="s" onClick={undo}>
              Undo
            </button>
          </span>
        ) : null}
        {error !== null ? (
          <span className="gp-alert-x" role="alert">
            {error}
          </span>
        ) : null}
        <button type="button" className="gp-btn" data-excel="" onClick={onExcel}>
          Edit in Excel
        </button>
      </div>
      <div className="gp-bl-table-wrap">
        <table className="gp-bl-table">
          <thead>
            <tr>
              <th scope="col">Line</th>
              <th scope="col">Vendor</th>
              <th scope="col">Domain</th>
              <th scope="col">Addressability</th>
              <th scope="col">Conf.</th>
              <th scope="col" data-num>
                Capex
              </th>
              <th scope="col" data-num>
                CY26 $M
              </th>
              <th scope="col" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const info = members.lines.get(l.key);
              const name = info?.name ?? l.key;
              return (
                <tr key={l.key} data-line={l.key}>
                  <th scope="row">
                    <LineName line={l.key} name={name} onRename={(next) => send(lineChange(l.key, { name: next }))} />
                  </th>
                  <td title={info?.vendor}>{info?.vendor}</td>
                  <td title={info ? members.domainLabel(info.domain) : undefined}>
                    {info ? members.domainLabel(info.domain) : ''}
                  </td>
                  <td>
                    {info && (
                      <span className="gp-bl-addr" data-addr={info.addr}>
                        {members.addrLabel(info.addr)}
                      </span>
                    )}
                  </td>
                  <td>{info?.confidence}</td>
                  <td data-num>
                    <CapexShare line={l.key} />
                  </td>
                  <td data-num>
                    <LineAmount line={l.key} name={info?.name} />
                  </td>
                  <td data-actions="">
                    <LineDelete name={name} onDelete={() => send(lineChange(l.key, { active: false }), () => setDeleted(name))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </GlassPanel>
  );
}
