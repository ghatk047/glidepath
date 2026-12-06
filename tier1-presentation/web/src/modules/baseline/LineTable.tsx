import { useState, type KeyboardEvent } from 'react';
import {
  ApiError,
  Confidence,
  DimKey,
  MemberKey,
  type BaselineGroupBy,
  type BaselineGroupsView,
  type Change,
} from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { BoundEditable, useBindContext } from '../../bind';
import { useCommit } from '../../commit';
import { dataKeys, useServerState } from '../../data';
import { LineAmount } from './LineAmount';
import { GROUP_NOUN, type BaselineMembers } from './model';

type Group = BaselineGroupsView['groups'][number];

/** `line.capex_share[line]`, edited in place (UAT-02): the registry's bounds feed the popover; tier 2 validates (VR04). */
function CapexShare({ line, name }: { line: string; name: string }) {
  return (
    <span data-cell="capex" aria-label={`Capex share of ${name}`}>
      <BoundEditable variable="line.capex_share" member={line} format={(v) => fmt.pct(v, { digits: 0 })} />
    </span>
  );
}

/** A line's own column change: addressability (`addr_tag`) or confidence, one select each (UAT-02). */
function LineSelect({
  label,
  value,
  options,
  column,
  onPick,
}: {
  label: string;
  value: string;
  options: readonly { key: string; label: string }[];
  column: 'addr_tag' | 'confidence';
  onPick(value: string): void;
}) {
  const known = options.some((o) => o.key === value);
  return (
    <select
      className="gp-bl-select"
      aria-label={label}
      data-line-column={column}
      data-addr={column === 'addr_tag' ? value : undefined}
      value={value}
      onChange={(e) => {
        if (e.target.value !== value) onPick(e.target.value);
      }}
    >
      {!known && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o.key} value={o.key}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Confidence grades as the contract lists them (H, M, L); tier 2 checks the value again. */
const CONFIDENCE_OPTIONS = Confidence.options.map((c) => ({ key: c, label: c }));

const LINE_DIM = DimKey.parse('line');

/**
 * A line's structural edit (UAT-8): only the columns named, merged by tier 2 onto the stored row and checked by
 * `applyChangeset`. `{ name }` renames, `{ active: false }` removes the line softly (undo brings it back); UAT-02:
 * `{ addr_tag }` and `{ confidence }` change those columns (tier 2 refuses a value it does not know).
 */
type LineColumns = { name: string } | { active: false } | { addr_tag: string } | { confidence: string };
const lineChange = (line: string, value: LineColumns): Change => ({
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
 * Line table of the selected group: line, category, vendor, domain, addressability, confidence, capex share
 * and the editable CY26 $M (`line.amount`). UAT-02: addressability and confidence are selects (a merged structural
 * change of the line, tenant-wide), capex share an in-place number (`line.capex_share`, this scenario). Rows follow tier 2's value order. UAT-8: each line's name is edited in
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
        <span className="gp-bl-hint">Click a name, addressability, confidence, capex or amount to edit</span>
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
              <th scope="col">Category</th>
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
                  <td title={info?.category} data-line-category="">{info?.category}</td>
                  <td title={info?.vendor || undefined} data-line-vendor="">{info?.vendor}</td>
                  <td title={info ? members.domainLabel(info.domain) : undefined}>
                    {info ? members.domainLabel(info.domain) : ''}
                  </td>
                  <td>
                    {info && (
                      <LineSelect
                        label={`Addressability of ${name}`}
                        column="addr_tag"
                        value={info.addr}
                        options={members.addrCategories}
                        onPick={(addr) => send(lineChange(l.key, { addr_tag: addr }))}
                      />
                    )}
                  </td>
                  <td>
                    {info && (
                      <LineSelect
                        label={`Confidence of ${name}`}
                        column="confidence"
                        value={info.confidence}
                        options={CONFIDENCE_OPTIONS}
                        onPick={(confidence) => send(lineChange(l.key, { confidence }))}
                      />
                    )}
                  </td>
                  <td data-num>
                    <CapexShare line={l.key} name={name} />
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
