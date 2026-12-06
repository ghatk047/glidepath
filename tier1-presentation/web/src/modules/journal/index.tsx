import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JournalKind } from '@glidepath/api-contract';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { useBindContext } from '../../bind';
import { useBundle, useScenarios, useServerState } from '../../data';
import { dataKeys } from '../../data';
import { useShellNavigation, useToast } from '../../global/shell';
import { COPY, KIND_LABEL } from './copy';
import { InsightsStrip } from './Insights';
import { SidePanel } from './Side';
import { journalCss } from './styles';
import { TimelineList } from './Timeline';
import { useCanWrite, useCompare, useJournal } from './useJournal';

/** Quiet time after the last key before the search goes to tier 2 (tests pass 0). */
export const SEARCH_DEBOUNCE_MS = 250;

function JournalStyles() {
  return (
    <style href="glidepath-web-journal" precedence="glidepath">
      {journalCss}
    </style>
  );
}

const KINDS = Object.keys(KIND_LABEL) as JournalKind[];

export interface JournalProps {
  searchDelayMs?: number;
}

/**
 * Decision journal (MUS-03, module `journal`): every kept run of every scenario, newest first, with who, when, what
 * changed and what it did to the headline. Filter chips (kind, person, scenario) and the search box are tier 2's
 * query; pick two runs to compare them (tier 2 computes the diffs) and restore any run as your own draft. Nothing is
 * derived here.
 */
export function Journal({ searchDelayMs = SEARCH_DEBOUNCE_MS }: JournalProps) {
  const { tenant } = useBindContext();
  const canWrite = useCanWrite(tenant) === true;
  const bundle = useBundle(tenant).data;
  const scenarios = useScenarios(tenant).data?.scenarios ?? [];
  const nav = useShellNavigation();
  const toast = useToast();
  const serverState = useServerState();

  const [kind, setKind] = useState<JournalKind | null>(null);
  const [user, setUser] = useState<string | null>(null);
  const [scenario, setScenario] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const next = text.trim();
    if (next === q) return;
    if (searchDelayMs <= 0) return setQ(next);
    const t = setTimeout(() => setQ(next), searchDelayMs);
    return () => clearTimeout(t);
  }, [text, q, searchDelayMs]);

  const data = useJournal(tenant, { kind, user, scenario, q });
  const filtered = kind !== null || user !== null || scenario !== null || q !== '';

  const togglePick = useCallback(
    (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-2))),
    [],
  );
  // the picked runs, oldest first: A is the earlier state, B the later
  const pickedRuns = useMemo(
    () =>
      data.runs
        .filter((r) => picked.includes(r.id))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)),
    [data.runs, picked],
  );
  const pair = pickedRuns.length === 2 ? ([pickedRuns[0]!.id, pickedRuns[1]!.id] as const) : null;
  const compare = useCompare(tenant, pair);

  const restore = useCallback(
    async (runId: string) => {
      setActionError(null);
      setRestoring(runId);
      const out = await data.restore(runId);
      setRestoring(null);
      if ('error' in out) return setActionError(out.error);
      await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
      toast(COPY.restored(out.scenario.label));
      nav.toScenario(out.scenario.id);
    },
    [data, nav, serverState, tenant, toast],
  );

  const loading = data.busy && data.runs.length === 0 && data.error === null;

  return (
    <main className="gp-module gp-journal" data-module="journal" aria-label={COPY.screen}>
      <JournalStyles />
      <Grid>
        <GlassPanel span={12} padding="tight" className="gp-jr-strip" header={{ label: COPY.insights }}>
          <InsightsStrip insights={data.insights} bundle={bundle} />
        </GlassPanel>

        <GlassPanel
          span={8}
          className="gp-jr-timeline"
          header={{ label: COPY.timeline, status: data.busy && data.runs.length > 0 ? <span className="gp-jr-eyebrow">{COPY.loading}</span> : undefined }}
          loading={loading}
        >
          <div className="gp-jr-filters" role="group" aria-label={COPY.filters}>
            <ul className="gp-jr-chips" aria-label={COPY.kind}>
              <li>
                <button type="button" className="gp-jr-fchip" aria-pressed={kind === null} onClick={() => setKind(null)}>
                  {COPY.all}
                </button>
              </li>
              {KINDS.map((k) => (
                <li key={k}>
                  <button type="button" className="gp-jr-fchip" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>
                    {KIND_LABEL[k]}
                  </button>
                </li>
              ))}
            </ul>
            <select className="gp-jr-control" aria-label={COPY.person} value={user ?? ''} onChange={(e) => setUser(e.target.value === '' ? null : e.target.value)}>
              <option value="">{COPY.everyone}</option>
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select className="gp-jr-control" aria-label={COPY.scenario} value={scenario ?? ''} onChange={(e) => setScenario(e.target.value === '' ? null : e.target.value)}>
              <option value="">{COPY.allScenarios}</option>
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <input
              className="gp-jr-control gp-jr-search"
              type="search"
              aria-label={COPY.search}
              placeholder={COPY.searchPlaceholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          {(data.error ?? actionError) && (
            <p className="gp-jr-error" role="alert">
              {actionError ?? `${COPY.loadFailed} ${data.error}`}
            </p>
          )}
          <div className="gp-jr-wrap">
            <TimelineList runs={data.runs} bundle={bundle} picked={picked} onPick={togglePick} filtered={filtered} />
            {data.nextCursor !== null && (
              <button type="button" className="gp-jr-btn gp-jr-more" disabled={data.paging} onClick={data.more}>
                {data.paging ? COPY.loading : COPY.more}
              </button>
            )}
          </div>
        </GlassPanel>

        <GlassPanel span={4} className="gp-jr-sidepanel" header={{ label: pair ? COPY.compare : COPY.side }}>
          <SidePanel
            runs={pickedRuns}
            compare={compare.compare}
            compareError={compare.error}
            bundle={bundle}
            canWrite={canWrite}
            restoring={restoring}
            onRestore={(id) => void restore(id)}
          />
        </GlassPanel>
      </Grid>
    </main>
  );
}

export default function JournalModule() {
  return <Journal />;
}
