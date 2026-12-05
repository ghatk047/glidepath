import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MarketBenchmark, MarketBenchmarkCategory } from '@glidepath/api-contract';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { useBindContext } from '../../bind';
import { CATEGORY_LABEL, COPY } from './copy';
import { SideDetail } from './Side';
import { benchmarksCss } from './styles';
import { BenchmarkTable, Legend, parseDraft, type EditState } from './Table';
import { useBenchmarks, useCanWrite } from './useBenchmarks';

/** Quiet time after the last key before the search goes to tier 2 (tests pass 0). */
export const SEARCH_DEBOUNCE_MS = 250;

function BenchmarksStyles() {
  return (
    <style href="glidepath-web-benchmarks" precedence="glidepath">
      {benchmarksCss}
    </style>
  );
}

export interface BenchmarksProps {
  searchDelayMs?: number;
}

/**
 * Market benchmarks (BMK-04, module `benchmarks`). The global snapshot of public prices and rates, each
 * with its source link, date and confidence, merged by tier 2 with this tenant's overrides (`GET
 * benchmarks`). Filters (category chips, region, search) are tier 2's query; every value shown is the one
 * tier 2 sent, `effective` being the value in use. Owners and editors can set or reset an override
 * (`POST benchmarks/:id/override`) inline; everyone else reads. Nothing is computed here.
 */
export function Benchmarks({ searchDelayMs = SEARCH_DEBOUNCE_MS }: BenchmarksProps) {
  const { tenant } = useBindContext();
  const writable = useCanWrite(tenant);
  const canWrite = writable === true;

  const [category, setCategory] = useState<MarketBenchmarkCategory | null>(null);
  const [region, setRegion] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const next = text.trim();
    if (next === q) return;
    if (searchDelayMs <= 0) return setQ(next);
    const t = setTimeout(() => setQ(next), searchDelayMs);
    return () => clearTimeout(t);
  }, [text, q, searchDelayMs]);

  const data = useBenchmarks(tenant, { category, region, q });
  const rows = useMemo(() => data.list?.benchmarks ?? [], [data.list]);
  const everything = useMemo(() => data.all?.benchmarks ?? [], [data.all]);
  const regions = useMemo(() => [...new Set(everything.map((b) => b.region))].sort((a, b) => a.localeCompare(b)), [everything]);
  const overrides = rows.filter((b) => b.override !== null).length;
  const selected = rows.find((b) => b.id === selectedId) ?? everything.find((b) => b.id === selectedId) ?? rows[0] ?? null;

  const edit = useCallback((row: MarketBenchmark) => {
    setActionError(null);
    setEditing({ id: row.id, text: String(row.effective) });
    setSelectedId(row.id);
  }, []);
  const write = useCallback(
    async (id: string, value: number | null) => {
      setActionError(null);
      const failed = await data.setOverride(id, value);
      if (failed) setActionError(failed);
      else setEditing(null);
    },
    [data],
  );
  const save = useCallback(
    (row: MarketBenchmark) => {
      const value = editing ? parseDraft(editing.text) : null;
      if (value !== null) void write(row.id, value);
    },
    [editing, write],
  );

  const loading = data.list === null && data.error === null;
  const total = data.all?.benchmarks.length ?? null;

  return (
    <main className="gp-module gp-benchmarks" data-module="benchmarks" aria-label={COPY.screen}>
      <BenchmarksStyles />
      <Grid>
        <GlassPanel span={12} padding="tight" className="gp-bm-strip" aria-label={COPY.strip}>
          <div className="gp-bm-strip-body">
          <dl className="gp-bm-stats" data-testid="benchmarks-strip">
            <div>
              <dt>{COPY.snapshot}</dt>
              <dd data-stat="snapshot">{data.all?.asOf ?? data.list?.asOf ?? COPY.none}</dd>
            </div>
            <div>
              <dt>{COPY.showing}</dt>
              <dd data-stat="showing">
                {data.list ? rows.length : COPY.none}
                {total !== null && <small> {COPY.of} {total}</small>}
              </dd>
            </div>
            <div>
              <dt>{COPY.overridden}</dt>
              <dd data-stat="overridden">{data.list ? overrides : COPY.none}</dd>
            </div>
            <div>
              <dt>{COPY.categories}</dt>
              <dd data-stat="categories">{data.all ? data.all.categories.length : COPY.none}</dd>
            </div>
          </dl>
          {writable === false && <p className="gp-bm-muted">{COPY.readOnly}</p>}
          </div>
        </GlassPanel>

        <GlassPanel
          span={9}
          className="gp-bm-table-panel"
          header={{ label: COPY.table, status: data.busy && data.list ? <span className="gp-bm-eyebrow">{COPY.loading}</span> : undefined }}
          loading={loading}
        >
          <div className="gp-bm-filters" role="group" aria-label={COPY.filters}>
            <ul className="gp-bm-chips" aria-label={COPY.category}>
              <li>
                <button type="button" className="gp-bm-chip" aria-pressed={category === null} onClick={() => setCategory(null)}>
                  {COPY.all}
                </button>
              </li>
              {(data.all?.categories ?? data.list?.categories ?? []).map((c) => (
                <li key={c}>
                  <button type="button" className="gp-bm-chip" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)}>
                    {CATEGORY_LABEL[c]}
                  </button>
                </li>
              ))}
            </ul>
            <select
              className="gp-bm-control"
              aria-label={COPY.region}
              value={region ?? ''}
              onChange={(e) => setRegion(e.target.value === '' ? null : e.target.value)}
            >
              <option value="">{COPY.allRegions}</option>
              {regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <input
              className="gp-bm-control gp-bm-search"
              type="search"
              aria-label={COPY.search}
              placeholder={COPY.searchPlaceholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          {(data.error ?? actionError) && (
            <p className="gp-bm-error" role="alert">
              {actionError ?? `${COPY.loadFailed} ${data.error}`}
            </p>
          )}
          <div className="gp-bm-wrap">
            <BenchmarkTable
              rows={rows}
              selectedId={selected?.id ?? null}
              canWrite={canWrite}
              editing={editing}
              saving={data.saving}
              onSelect={setSelectedId}
              onEdit={edit}
              onDraft={(t) => setEditing((e) => (e ? { ...e, text: t } : e))}
              onSave={save}
              onCancel={() => setEditing(null)}
              onReset={(row) => void write(row.id, null)}
            />
          </div>
          <Legend />
        </GlassPanel>

        <GlassPanel span={3} className="gp-bm-side" header={{ label: COPY.side }} loading={loading}>
          <SideDetail row={selected} all={everything.length > 0 ? everything : rows} onSelect={setSelectedId} />
        </GlassPanel>
      </Grid>
    </main>
  );
}

export default function BenchmarksModule() {
  return <Benchmarks />;
}
