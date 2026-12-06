import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GlassPanel } from '../../glass';
import { prefersReducedMotion } from '../../motion/reduced';
import { OverlayStyles } from '../drawer/OverlayStyles';
import { drawerMs } from '../drawer/styles';
import { askCss } from './styles';

export interface AskChangeView {
  id: string;
  label: ReactNode;
  from: ReactNode;
  to: ReactNode;
  /** A proposed input tier 2 refused: shown struck through with its reason in place of the values. */
  rejected?: boolean;
}
export interface AskResultView {
  id: string;
  label: ReactNode;
  before: ReactNode;
  after: ReactNode;
  delta: ReactNode;
}
export interface AskTraceView {
  id: string;
  label: ReactNode;
  value: ReactNode;
  drivers: readonly { id: string; label: ReactNode; value: ReactNode }[];
  /** Opens the app's trace drawer on this cell. */
  onOpen?: () => void;
}
export interface AskHistoryView {
  id: string;
  question: string;
  status: string;
}
export type AskPhase = 'idle' | 'running' | 'ready' | 'failed' | 'applied';

export interface AskSheetProps {
  open: boolean;
  onClose: () => void;
  question: string;
  onQuestionChange: (q: string) => void;
  onSubmit: () => void;
  /** Ask is set up; false disables the field and shows `hint`. */
  available: boolean;
  hint?: string | null;
  /** The time and token estimate (or "Recorded"): a label, never a gate. */
  chip: string;
  phase: AskPhase;
  /** Plain-words stage of a running ask ("Reading the model"). */
  stage?: string;
  changes?: readonly AskChangeView[];
  results?: readonly AskResultView[];
  /** The answer, composed by tier 2 from engine numbers and formatted by web. */
  answer?: ReactNode;
  /** The model's one-line reading, only when it passed tier 2's guard. */
  summary?: string | null;
  /** A solver run the answer proposes. */
  solver?: ReactNode;
  trace?: readonly AskTraceView[];
  error?: { title: string; detail: string } | null;
  /** The ready answer holds something to apply. */
  canApply: boolean;
  busy?: boolean;
  onApply: () => void;
  onDiscard: () => void;
  onRetry: () => void;
  onOpenDraft?: () => void;
  onOpenRun?: () => void;
  history: readonly AskHistoryView[];
  onPickHistory: (id: string) => void;
}

/**
 * Ask sheet (ASK-01): right side, the trace drawer's frame (420 px, glass level 3), one question field with an estimate chip
 * that never blocks, and the answer in sections: CHANGES, RESULT, the composed answer, TRACE, then Apply to draft or Discard.
 * Presentational: tier 2's strings and formatted numbers arrive as props; nothing is computed here. Not modal: Escape or ✕
 * closes it, the page stays usable.
 */
export function AskSheet(p: AskSheetProps) {
  const { open } = p;
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setPresent(false), prefersReducedMotion() ? 0 : drawerMs);
    return () => clearTimeout(t);
  }, [open]);

  const field = useRef<HTMLTextAreaElement>(null);
  const onCloseRef = useRef(p.onClose);
  onCloseRef.current = p.onClose;
  const titleId = useId();
  const active = open && present;
  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null;
    field.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before && before.isConnected) before.focus();
    };
  }, [active]);

  if (!present || typeof document === 'undefined') return null;
  const asking = p.phase === 'running';
  const locked = !p.available || asking || p.busy === true;
  const canSend = !locked && p.question.trim().length > 0;
  const showAnswer = p.phase === 'ready' || p.phase === 'applied';

  return createPortal(
    <>
      <OverlayStyles />
      <style href="glidepath-ask" precedence="glidepath">
        {askCss}
      </style>
      <div className="gp-drawer" role="dialog" aria-modal="false" aria-labelledby={titleId} data-state={open ? 'open' : 'closed'} data-testid="ask-sheet" inert={!open || undefined}>
        <GlassPanel as="div" level={3} className="gp-drawer-panel gp-ask-panel">
          <div className="gp-drawer-h">
            <h2 id={titleId} className="gp-drawer-title">
              Ask the model
            </h2>
            <button type="button" className="gp-drawer-close" aria-label="Close" onClick={() => p.onClose()}>
              <span aria-hidden="true">✕</span>
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSend) p.onSubmit();
            }}
          >
            <textarea
              ref={field}
              className="gp-ask-q"
              aria-label="Your question"
              placeholder="What if we move 150 contractors to India in Q2?"
              maxLength={500}
              value={p.question}
              disabled={!p.available}
              onChange={(e) => p.onQuestionChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (canSend) p.onSubmit();
                }
              }}
            />
            <div className="gp-ask-row">
              <span className="gp-ask-chip" data-testid="ask-estimate">
                {p.chip}
              </span>
              <button type="submit" className="gp-ask-btn" data-primary="" disabled={!canSend}>
                Ask
              </button>
            </div>
          </form>
          {!p.available && p.hint ? (
            <p className="gp-ask-hint" role="status">
              {p.hint}
            </p>
          ) : null}

          {asking ? (
            <p className="gp-ask-run" role="status" aria-live="polite">
              {p.stage ?? 'Working'}…
            </p>
          ) : null}

          {p.phase === 'failed' && p.error ? (
            <div className="gp-ask-err" role="alert">
              <b>{p.error.title}</b>
              {p.error.detail}
              <div className="gp-ask-actions">
                <button type="button" className="gp-ask-btn" onClick={p.onRetry} disabled={locked}>
                  Try again
                </button>
              </div>
            </div>
          ) : null}

          {showAnswer ? (
            <>
              {p.changes && p.changes.length > 0 ? (
                <section className="gp-ask-sec" aria-label="Changes" data-slot="changes">
                  <h3 className="gp-ask-h">Changes</h3>
                  <ul className="gp-ask-list">
                    {p.changes.map((c) => (
                      <li key={c.id} className="gp-ask-item" {...(c.rejected ? { 'data-rejected': '' } : {})}>
                        <span>{c.label}</span>
                        <span>{c.rejected ? c.to : <>{c.from} → {c.to}</>}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {p.results && p.results.length > 0 ? (
                <section className="gp-ask-sec" aria-label="Result" data-slot="result">
                  <h3 className="gp-ask-h">Result</h3>
                  <ul className="gp-ask-list">
                    {p.results.map((r) => (
                      <li key={r.id} className="gp-ask-item">
                        <span>{r.label}</span>
                        <span>
                          {r.before} → {r.after} ({r.delta})
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <section className="gp-ask-sec" aria-label="Answer" data-slot="answer">
                <p className="gp-ask-answer">{p.answer}</p>
                {p.solver ? <p className="gp-ask-answer">{p.solver}</p> : null}
                {p.summary ? <p className="gp-ask-read">{p.summary}</p> : null}
              </section>
              {p.trace && p.trace.length > 0 ? (
                <section className="gp-ask-sec" aria-label="Trace" data-slot="trace">
                  <h3 className="gp-ask-h">Trace</h3>
                  {p.trace.map((t) => (
                    <div key={t.id} className="gp-ask-trace">
                      <span>
                        {t.label}: <b>{t.value}</b>
                      </span>
                      {t.drivers.map((d) => (
                        <span key={d.id}>
                          {d.label} {d.value}
                        </span>
                      ))}
                      {t.onOpen ? (
                        <button type="button" className="gp-ask-link" onClick={t.onOpen}>
                          Open the trace
                        </button>
                      ) : null}
                    </div>
                  ))}
                </section>
              ) : null}
              <div className="gp-ask-actions">
                {p.phase === 'ready' ? (
                  <>
                    <button type="button" className="gp-ask-btn" data-primary="" onClick={p.onApply} disabled={!p.canApply || p.busy === true}>
                      Apply to draft
                    </button>
                    <button type="button" className="gp-ask-btn" onClick={p.onDiscard} disabled={p.busy === true}>
                      Discard
                    </button>
                  </>
                ) : (
                  <>
                    {p.onOpenDraft ? (
                      <button type="button" className="gp-ask-btn" data-primary="" onClick={p.onOpenDraft}>
                        Open draft
                      </button>
                    ) : null}
                    {p.onOpenRun ? (
                      <button type="button" className="gp-ask-btn" onClick={p.onOpenRun}>
                        Open run
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </>
          ) : null}

          {p.history.length > 0 ? (
            <section className="gp-ask-sec gp-ask-hist" aria-label="Recent questions">
              <h3 className="gp-ask-h">Recent</h3>
              <ul className="gp-ask-list">
                {p.history.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => p.onPickHistory(h.id)}>
                      <span>{h.question}</span>
                      <span>{h.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </GlassPanel>
      </div>
    </>,
    document.body,
  );
}
