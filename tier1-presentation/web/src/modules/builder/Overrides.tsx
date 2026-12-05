import { useEffect, useId, useMemo, useRef, useState, type Dispatch } from 'react';
import type {
  BundleResponse,
  InputsResponse,
  Member,
  MembersResponse,
  SearchResult,
  TenantSlug,
  Violation,
} from '@glidepath/api-contract';
import { parseNumber } from '@glidepath/ui/inputs/editable';
import { formatFor, parseFor } from '../../bind/format';
import { useApiClient } from '../../data';
import { COPY } from './copy';
import type { OverrideRow, RecipeAction } from './recipe';
import { ViolationNote } from './parts';
import { toneOf } from './violations';

type VariableDef = BundleResponse['variables'][number];

/** Quiet time before a typed query goes to `GET /search`. */
const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_LIMIT = 8;

/** A member key's label: one member label per dimension (`'pilots,fy27'` → `Pilots · FY27`). */
function memberText(
  def: VariableDef | undefined,
  key: string,
  members: MembersResponse | undefined,
): string {
  if (!def || key === '') return '';
  const parts = key.split(',');
  return parts
    .map((k, i) => (members?.dimensions as Record<string, readonly Member[]> | undefined)?.[def.dims[i] ?? '']?.find((m) => m.key === k)?.label ?? k)
    .join(' · ');
}

/** Search box over tier 2's `/search`, inputs only; a pick adds an override row. */
function InputSearch({
  tenant,
  scenario,
  onPick,
}: {
  tenant: TenantSlug;
  scenario: string;
  onPick: (r: SearchResult) => void;
}) {
  const api = useApiClient();
  const listId = useId();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<readonly SearchResult[] | null>(null);
  const ctrlRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const text = q.trim();
    ctrlRef.current?.abort();
    if (!text) {
      setResults(null);
      return;
    }
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    const timer = setTimeout(() => {
      api
        .search({
          params: { tenant },
          query: { q: text, limit: SEARCH_LIMIT, scenario: scenario as never },
          signal: ctrl.signal,
        })
        .then((r) => !ctrl.signal.aborted && setResults(r.results.filter((x) => x.kind === 'input')))
        .catch(() => !ctrl.signal.aborted && setResults([]));
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [api, tenant, scenario, q]);

  return (
    <div className="gp-bd-search">
      <input
        type="search"
        className="gp-bd-input"
        aria-label={COPY.searchInputs}
        placeholder={COPY.searchInputs}
        aria-controls={results ? listId : undefined}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {results && (
        <ul id={listId} className="gp-bd-results" aria-label={COPY.addOverride}>
          {results.length === 0 ? (
            <li className="gp-bd-muted">{COPY.noInputs}</li>
          ) : (
            results.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="gp-bd-result"
                  data-variable-id={r.id}
                  onClick={() => {
                    onPick(r);
                    setQ('');
                  }}
                >
                  <span>{r.label}</span>
                  {r.group && <small>{r.group}</small>}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/** Typed value field: shows the value as its unit reads, parses what is typed back to model units. */
function ValueField({
  label,
  value,
  def,
  onCommit,
}: {
  label: string;
  value: number;
  def: VariableDef | undefined;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const show = formatFor(undefined, def?.unit, def?.step, def?.percentScale);
  const parse = (def && parseFor(def.unit, def.percentScale)) ?? parseNumber;
  const commit = () => {
    if (draft === null) return;
    const n = parse(draft);
    setDraft(null);
    if (n !== null && n !== value) onCommit(n);
  };
  return (
    <input
      className="gp-bd-input gp-bd-num"
      inputMode="decimal"
      aria-label={label}
      value={draft ?? show(value)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

function OverrideItem({
  row,
  def,
  base,
  members,
  violations,
  taken,
  dispatch,
}: {
  row: OverrideRow;
  def: VariableDef | undefined;
  base: InputsResponse | undefined;
  members: MembersResponse | undefined;
  violations: readonly Violation[] | undefined;
  /** Members other rows of the same variable already set. */
  taken: readonly string[];
  dispatch: Dispatch<RecipeAction>;
}) {
  const label = def?.label ?? row.var;
  const cells = useMemo(() => (base?.inputs ?? []).filter((i) => i.var === row.var), [base, row.var]);
  const baseCell = cells.find((c) => c.member === row.member);
  const show = formatFor(undefined, def?.unit, def?.step, def?.percentScale);
  const tone = toneOf(violations);
  return (
    <li className="gp-bd-ov" data-variable-id={row.var} data-member={row.member || undefined} data-tone={tone}>
      <div className="gp-bd-ov-head">
        <span className="gp-bd-ov-label" title={label}>
          {label}
        </span>
        <button
          type="button"
          className="gp-bd-icon"
          aria-label={COPY.remove(label)}
          onClick={() => dispatch({ type: 'remove', id: row.id })}
        >
          ×
        </button>
      </div>
      <div className="gp-bd-ov-edit">
        {def && def.dims.length > 0 && (
          <select
            className="gp-bd-input"
            aria-label={`${label} ${COPY.member}`}
            value={row.member}
            onChange={(e) => {
              const next = cells.find((c) => c.member === e.target.value);
              dispatch({
                type: 'override',
                id: row.id,
                member: e.target.value,
                ...(typeof next?.value === 'number' ? { value: next.value } : {}),
              });
            }}
          >
            {cells.map((c) => (
              <option key={c.member} value={c.member} disabled={taken.includes(c.member)}>
                {memberText(def, c.member, members)}
              </option>
            ))}
          </select>
        )}
        <ValueField
          label={`${label} ${COPY.value}`}
          value={row.value}
          def={def}
          onCommit={(value) => dispatch({ type: 'override', id: row.id, value })}
        />
        {typeof baseCell?.value === 'number' && (
          <small className="gp-bd-muted">{COPY.baseValue(show(baseCell.value))}</small>
        )}
      </div>
      <ViolationNote list={violations} />
    </li>
  );
}

/** "Input overrides": search to add a row, edit member and value, remove. Values start at the base's. */
export function Overrides({
  tenant,
  base,
  rows,
  bundle,
  members,
  inputs,
  violations,
  dispatch,
}: {
  tenant: TenantSlug;
  base: string;
  rows: readonly OverrideRow[];
  bundle: BundleResponse | undefined;
  members: MembersResponse | undefined;
  inputs: InputsResponse | undefined;
  violations: Record<number, Violation[]>;
  dispatch: Dispatch<RecipeAction>;
}) {
  const defs = useMemo(() => new Map((bundle?.variables ?? []).map((v) => [v.id as string, v])), [bundle]);
  // A pick takes the first base cell of the variable that no row sets yet (tier 2 refuses a recipe that sets
  // an input twice); nothing is added when every cell already has a row.
  const pick = (r: SearchResult) => {
    const used = new Set(rows.filter((o) => o.var === r.id).map((o) => o.member));
    const def = defs.get(r.id);
    const free = (inputs?.inputs ?? []).find((i) => i.var === r.id && typeof i.value === 'number' && !used.has(i.member));
    if (free) {
      dispatch({ type: 'add', var: r.id, member: free.member, value: free.value! });
      return;
    }
    // A scalar the base leaves unset starts at its registry floor; a dimensioned one needs a base cell.
    if (def && def.dims.length === 0 && !used.has('') && def.min !== null) {
      dispatch({ type: 'add', var: r.id, member: '', value: def.min });
    }
  };
  return (
    <section className="gp-bd-section" aria-label={COPY.overrides}>
      <h3 className="gp-bd-eyebrow">{COPY.overrides}</h3>
      <InputSearch tenant={tenant} scenario={base} onPick={pick} />
      {rows.length > 0 && (
        <ul className="gp-bd-ovs">
          {rows.map((row) => (
            <OverrideItem
              key={row.id}
              row={row}
              def={defs.get(row.var)}
              base={inputs}
              members={members}
              violations={violations[row.id]}
              taken={rows.filter((o) => o.var === row.var && o.id !== row.id).map((o) => o.member)}
              dispatch={dispatch}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
