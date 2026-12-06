import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ApiError,
  ClientRequestId,
  type AnswerPart,
  type AskJob,
  type AskStatus,
  type PercentScale,
  type ScenarioId,
  type TenantSlug,
} from '@glidepath/api-contract';
import { AskSheet, type AskPhase } from '@glidepath/ui/overlays/ask';
import { EM_DASH } from '@glidepath/ui/format';
import { formatFor } from '../../../bind';
import { dataKeys, invalidateForChangeset, useApiClient, useBundle, useServerState } from '../../../data';
import { useShellNavigation } from '../../shell/navigation';
import { useAskOpen, useAskSeed, type OverlayController } from '../controller';
import { STAGE_COPY, askChip } from './copy';

/** How often a running ask is read again (ms). */
export const ASK_POLL_MS = 700;
const HISTORY = 5;

const idOf = (cell: string): string => cell.slice(0, cell.indexOf('[') < 0 ? undefined : cell.indexOf('['));
const detailOf = (e: unknown): { title: string; detail: string } =>
  e instanceof ApiError
    ? { title: e.problem.title, detail: e.problem.detail }
    : { title: 'Ask failed', detail: e instanceof Error ? e.message : String(e) };

/**
 * The ask sheet, bound (ASK-01): sends the question, reads the job until it is ready, shows tier 2's preview and composed
 * answer with each number formatted in its own unit, and sends Apply or Discard. It states no number itself: the answer
 * parts, changes and results are tier 2's, and the model's prose is never shown unless tier 2 passed it.
 */
export function BoundAskSheet({ tenant, scenarioId, controller }: { tenant: TenantSlug; scenarioId: ScenarioId; controller: OverlayController }) {
  const open = useAskOpen(controller);
  const seed = useAskSeed(controller);
  const api = useApiClient();
  const nav = useShellNavigation();
  const serverState = useServerState();
  const bundle = useBundle(tenant);

  const [question, setQuestion] = useState('');
  const [status, setStatus] = useState<AskStatus | null>(null);
  const [job, setJob] = useState<AskJob | null>(null);
  const [failure, setFailure] = useState<{ title: string; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<readonly AskJob[]>([]);
  const live = useRef(0);

  // the question ⌘K handed over
  const lastSeed = useRef(seed.n);
  useEffect(() => {
    if (seed.n !== lastSeed.current) {
      lastSeed.current = seed.n;
      setQuestion(seed.question);
      setJob(null);
      setFailure(null);
    }
  }, [seed]);

  const loadHistory = useCallback(() => {
    api
      .askList({ params: { tenant }, query: { limit: HISTORY } })
      .then((r) => setHistory(r.asks))
      .catch(() => undefined);
  }, [api, tenant]);

  // each opening: the setup status (the estimate and whether Ask is on) and the last asks
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .askStatus({ params: { tenant } })
      .then((s) => alive && setStatus(s))
      .catch((e: unknown) => alive && setFailure(detailOf(e)));
    loadHistory();
    return () => {
      alive = false;
    };
  }, [open, api, tenant, loadHistory]);

  useEffect(() => () => void live.current++, []);

  /** Reads the job until it leaves queued and running. */
  const follow = useCallback(
    async (first: AskJob, ticket: number) => {
      let current = first;
      for (;;) {
        if (live.current !== ticket) return;
        setJob(current);
        if (current.status !== 'queued' && current.status !== 'running') return;
        await new Promise((r) => setTimeout(r, ASK_POLL_MS));
        if (live.current !== ticket) return;
        current = await api.askGet({ params: { tenant, id: current.id } });
      }
    },
    [api, tenant],
  );

  const submit = useCallback(() => {
    const q = question.trim();
    if (q === '') return;
    const ticket = ++live.current;
    setFailure(null);
    setJob(null);
    setBusy(true);
    api
      .askCreate({ params: { tenant }, body: { scenarioId, question: q } })
      .then((created) => follow(created, ticket))
      .catch((e: unknown) => {
        if (live.current !== ticket) return;
        const f = detailOf(e);
        setFailure(f);
        if (e instanceof ApiError && e.problem.status === 409) setStatus((s) => (s ? { ...s, available: false, hint: f.detail } : s));
      })
      .finally(() => {
        if (live.current === ticket) {
          setBusy(false);
          loadHistory();
        }
      });
  }, [api, tenant, scenarioId, question, follow, loadHistory]);

  const apply = useCallback(() => {
    if (!job) return;
    setBusy(true);
    api
      .askApply({ params: { tenant, id: job.id }, body: { clientRequestId: ClientRequestId.parse(globalThis.crypto.randomUUID()) } })
      .then(async (r) => {
        setJob(r.job);
        await invalidateForChangeset(serverState, tenant, { scenarioId: r.scenarioId, forkedFrom: job.scenarioId });
        void serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
        loadHistory();
      })
      .catch((e: unknown) => {
        // a moved scenario (409) or a refusal: say so; the question can be asked again on the latest version
        const f = detailOf(e);
        setFailure(f);
        setJob((j) => (j ? { ...j, status: 'failed', error: f } : j));
      })
      .finally(() => setBusy(false));
  }, [api, tenant, job, serverState, loadHistory]);

  const discard = useCallback(() => {
    if (!job) return;
    setBusy(true);
    api
      .askDiscard({ params: { tenant, id: job.id } })
      .then(() => {
        setJob(null);
        setFailure(null);
        loadHistory();
      })
      .catch((e: unknown) => setFailure(detailOf(e)))
      .finally(() => setBusy(false));
  }, [api, tenant, job, loadHistory]);

  const pick = useCallback(
    (id: string) => {
      const ticket = ++live.current;
      setFailure(null);
      api
        .askGet({ params: { tenant, id } })
        .then((j) => {
          setQuestion(j.question);
          return follow(j, ticket);
        })
        .catch((e: unknown) => setFailure(detailOf(e)));
    },
    [api, tenant, follow],
  );

  // ---- formatting: each number in its own unit and percent scale, as the bundle says
  const scales = useMemo(() => {
    const m = new Map<string, PercentScale | null>();
    for (const d of [...(bundle.data?.variables ?? []), ...(bundle.data?.nodes ?? [])]) m.set(d.id, d.percentScale);
    return m;
  }, [bundle.data]);
  const show = useCallback(
    (value: number | null, unit: string, id: string): string => (value === null ? EM_DASH : formatFor(undefined, unit, undefined, scales.get(idOf(id)))(value)),
    [scales],
  );

  const answer = (parts: readonly AnswerPart[]): ReactNode =>
    parts.map((p, i) => {
      if (p.kind === 'text') return <span key={i}>{p.text}</span>;
      if (p.kind === 'label') return <span key={i} data-part="label">{p.text}</span>;
      if (p.kind === 'value') return <b key={i} data-cell={p.cell}>{show(p.value, p.unit, p.cell)}</b>;
      return (
        <b key={i} data-cell={p.cell}>
          {show(p.from, p.unit, p.cell)} → {show(p.to, p.unit, p.cell)}
        </b>
      );
    });

  const phase: AskPhase =
    job === null
      ? failure === null
        ? busy
          ? 'running'
          : 'idle'
        : 'failed'
      : job.status === 'queued' || job.status === 'running'
        ? 'running'
        : job.status === 'ready'
          ? 'ready'
          : job.status === 'applied'
            ? 'applied'
            : job.status === 'failed'
              ? 'failed'
              : 'idle';

  const ready = job !== null && (phase === 'ready' || phase === 'applied');
  const okChanges = job?.preview?.changes ?? [];
  const rejected = (job?.calls ?? []).filter((c) => c.status === 'rejected' && c.tool === 'set_input');
  const canApply = job !== null && (okChanges.length > 0 || job.solver !== null);
  const draftId = job?.appliedScenarioId ?? null;

  return (
    <AskSheet
      open={open}
      onClose={controller.closeAsk}
      question={question}
      onQuestionChange={setQuestion}
      onSubmit={submit}
      available={status?.available ?? true}
      hint={status?.hint ?? null}
      chip={askChip(status)}
      phase={phase}
      stage={job === null ? STAGE_COPY.context : STAGE_COPY[job.status === 'queued' ? 'queued' : (job.stage ?? 'context')]}
      changes={
        ready
          ? [
              ...okChanges.map((c) => ({
                id: `${c.var}[${c.member}]`,
                label: c.memberLabel === '' ? c.label : `${c.label} · ${c.memberLabel}`,
                from: c.from === null ? EM_DASH : show(c.from, c.unit, c.var),
                to: show(c.to, c.unit, c.var),
              })),
              ...rejected.map((c, i) => ({ id: `rejected-${i}`, label: c.target ?? 'Proposed change', from: '', to: c.reason ?? 'Not allowed', rejected: true })),
            ]
          : undefined
      }
      results={ready ? job.preview?.results.map((r) => ({ id: r.node, label: r.label, before: show(r.before, r.unit, r.node), after: show(r.after, r.unit, r.node), delta: show(r.delta, r.unit, r.node) })) : undefined}
      answer={ready ? answer(job.answer) : undefined}
      summary={ready ? job.summary : null}
      solver={ready && job.solver ? (phase === 'applied' ? 'The solver run was started.' : 'Applying also starts the solver run.') : undefined}
      trace={ready ? job.trace.map((t) => ({ id: t.cell, label: t.label, value: show(t.value, t.unit, t.cell), drivers: t.drivers.map((d) => ({ id: d.cell, label: d.label, value: show(d.value, d.unit, d.cell) })), onOpen: () => controller.openTrace(t.cell) })) : undefined}
      error={phase === 'failed' ? (job?.error ?? failure) : null}
      canApply={canApply}
      busy={busy}
      onApply={apply}
      onDiscard={discard}
      onRetry={submit}
      {...(phase === 'applied' && draftId !== null ? { onOpenDraft: () => nav.toScenario(draftId) } : {})}
      {...(phase === 'applied' && job?.runId ? { onOpenRun: () => nav.toModule(job.solver?.problem === 'wave_plan' ? 'plan' : 'path') } : {})}
      history={history.map((h) => ({ id: h.id, question: h.question, status: h.status }))}
      onPickHistory={pick}
    />
  );
}
