import { useEffect, useState } from 'react';
import type { ScenarioId, StudyId, TenantSlug } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useStudyLines } from '../../../data';
import { DATA } from './copy';
import { EditCell } from './EditCell';
import type { SaveEdit } from './useStudyEdit';

/** How long typing rests before the search is sent. */
const REST_MS = 250;

/** Every line of a large estate, searched and paged by tier 2. */
export function LinesTable({ tenant, scenarioId, study, save, busy }: { tenant: TenantSlug; scenarioId: ScenarioId; study: StudyId; save?: SaveEdit | undefined; busy: boolean }) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(typed.trim());
      setPage(1);
    }, REST_MS);
    return () => clearTimeout(t);
  }, [typed]);
  const query = useStudyLines(tenant, scenarioId, study, q, page);
  const [last, setLast] = useState(query.data);
  useEffect(() => {
    if (query.data !== undefined) setLast(query.data);
  }, [query.data]);
  // The last answer stays up while the next one loads.
  const d = query.data ?? last;
  return (
    <div data-part="lines">
      <div className="gp-sd-find">
        <input type="search" aria-label={DATA.search} placeholder={DATA.search} maxLength={80} value={typed} onChange={(e) => setTyped(e.target.value)} />
        {d !== undefined && <span data-part="found">{DATA.found(fmt.fte(d.matched), fmt.fte(d.total))}</span>}
        {d !== undefined && d.pages > 1 && (
          <span className="gp-sd-pager">
            <button type="button" className="gp-st-btn" disabled={d.page <= 1} onClick={() => setPage(d.page - 1)}>
              {DATA.prev}
            </button>
            <span data-part="page">{DATA.page(fmt.fte(d.page), fmt.fte(d.pages))}</span>
            <button type="button" className="gp-st-btn" disabled={d.page >= d.pages} onClick={() => setPage(d.page + 1)}>
              {DATA.nextPage}
            </button>
          </span>
        )}
      </div>
      {query.isError && d === undefined && (
        <p className="gp-st-problem" role="alert">
          {DATA.failed}
        </p>
      )}
      {d === undefined && query.isLoading && <p className="gp-st-reading">{DATA.loading}</p>}
      {d !== undefined && d.matched === 0 && <p className="gp-st-note">{DATA.none}</p>}
      {d !== undefined && d.matched > 0 && (
        <div className="gp-sd-scroll" tabIndex={0}>
          <table className="gp-sd-table">
            <thead>
              <tr>
                <th scope="col">{DATA.group}</th>
                {d.columns.map((c) => (
                  <th key={c.id} scope="col" data-col={c.id}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={`${l.group}|${l.id}`}>
                  <th scope="row">
                    {l.label}
                    <small> {l.groupLabel}</small>
                    {l.sub !== undefined && <small> · {l.sub}</small>}
                  </th>
                  {d.columns.map((c) => (
                    <EditCell key={c.id} column={c} value={l.values[c.id]} row={l.label} disabled={busy} onSave={save !== undefined && l.edit?.includes(c.id) ? (value) => save(l.group, l.id, c.id, value) : undefined} />
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{DATA.total}</th>
                {d.columns.map((c) => (
                  <EditCell key={c.id} column={c} value={d.totals[c.id]} row={DATA.total} disabled />
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
