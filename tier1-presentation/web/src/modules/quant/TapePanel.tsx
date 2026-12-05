import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { SolverRun, SolverTrace } from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { GlassPanel } from '@glidepath/ui/glass';
import { COPY } from './copy';
import {
  constraintLabel,
  constraintValue,
  count,
  extent,
  leadConstraint,
  objectiveText,
  rate,
  secondsText,
} from './format';
import type { QuantProblem } from './params';
import type { Tape } from './useTrace';

/** Sparkline viewBox (unitless svg user units). */
const SW = 100;
const SH = 28;

function Sparkline({ rows }: { rows: readonly SolverTrace[] }) {
  const values: number[] = [];
  for (const r of rows) values.push(r.objective, r.bestSoFar);
  const [lo, hi] = extent(values);
  const last = rows.length - 1;
  const x = (i: number) => (last <= 0 ? SW : (SW * i) / last);
  const y = (v: number) => SH - (SH * (v - lo)) / (hi - lo);
  const line = (pick: (r: SolverTrace) => number) => rows.map((r, i) => `${x(i)},${y(pick(r))}`).join(' ');
  return (
    <svg
      className="gp-qt-spark"
      viewBox={`0 0 ${SW} ${SH}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={COPY.sparkline}
      data-points={rows.length}
    >
      {rows.length > 0 && (
        <>
          <polyline className="gp-qt-spark-best" points={line((r) => r.bestSoFar)} />
          <polyline className="gp-qt-spark-obj" points={line((r) => r.objective)} />
        </>
      )}
    </svg>
  );
}

/** The lead constraint's value against its limit on one track; both scaled over their own span (they may be negative). */
function Gauge({ problem, trace }: { problem: QuantProblem; trace: SolverTrace | undefined }) {
  const c = trace ? leadConstraint(trace.constraints) : undefined;
  if (!c) return <div className="gp-qt-gauge" aria-hidden="true" />;
  const marks = c.limit === null ? [0, c.value] : [0, c.value, c.limit];
  const [lo, hi] = extent(marks);
  const at = (v: number) => (v - lo) / (hi - lo);
  const style = {
    '--start': Math.min(at(0), at(c.value)),
    '--end': Math.max(at(0), at(c.value)),
    '--limit': c.limit === null ? 0 : at(c.limit),
  } as CSSProperties;
  const value = constraintValue(problem, c.name, c.value);
  const limit = c.limit === null ? COPY.noLimit : COPY.limit(constraintValue(problem, c.name, c.limit));
  return (
    <div className="gp-qt-gauge" role="group" aria-label={COPY.gauge} data-constraint={c.name}>
      <div className="gp-qt-gauge-head">
        <span className="gp-qt-eyebrow">{constraintLabel(c.name)}</span>
        <span className="gp-qt-mono" data-part="gauge-value">
          {value}
        </span>
      </div>
      <span className="gp-qt-gauge-track" style={style} aria-hidden="true">
        <i />
        {c.limit !== null && <b data-part="gauge-limit" />}
      </span>
      <span className="gp-qt-faint gp-qt-gauge-limit">{limit}</span>
    </div>
  );
}

export interface TapePanelProps {
  problem: QuantProblem;
  tape: Tape;
  /** The run the tape follows (its status, cache flag and, once ended, tier 2's diagnostics). */
  run: SolverRun | null;
  active: boolean;
  /** Started here and answered from the result cache. */
  cached: boolean;
  /** Started here: a run with no rows yet is waiting, not idle. */
  live: boolean;
}

/**
 * The run tape (QNT-05): tier 2's iteration log streaming in a mono ticker, with the iteration counter, samples,
 * samples/s and elapsed time, an objective sparkline and the lead constraint against its limit. While the job
 * runs, elapsed and samples/s are display timing from arrival times; once it ends they are tier 2's own
 * `diagnostics` (ms, iterations) over its last sample count.
 */
export function TapePanel({ problem, tape, run, active, cached, live }: TapePanelProps) {
  const scroller = useRef<HTMLOListElement>(null);
  const last = tape.rows.at(-1)?.trace;
  const ended = run?.result && !active ? run.result.diagnostics : null;
  const elapsed = ended
    ? ended.ms
    : tape.startedAt !== null && tape.lastAt !== null
      ? tape.lastAt - tape.startedAt
      : null;
  const iter = ended ? ended.iterations : (last?.iter ?? null);
  const samples = last?.samples;
  const perSecond = rate(samples, elapsed);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tape.events]);

  const idle = tape.rows.length === 0;
  const line = cached
    ? COPY.tapeCached
    : live && active
      ? COPY.tapeWaiting
      : run?.result
        ? COPY.tapeLast
        : COPY.tapeIdle;

  return (
    <GlassPanel
      span={4}
      className="gp-qt-tape-panel"
      data-testid="quant-tape"
      header={{
        label: COPY.tape,
        // decorative only: the header status is a live region, so no ticking number goes here
        status: active ? <ComputeFlow active variant="inline" progress={run?.progress ?? null} /> : undefined,
      }}
    >
      <div className="gp-qt-tape-body" aria-busy={active || undefined}>
        <dl className="gp-qt-stats">
          <div>
            <dt>{COPY.statIter}</dt>
            <dd data-stat="iter">{count(iter)}</dd>
          </div>
          <div>
            <dt>{COPY.statSamples}</dt>
            <dd data-stat="samples">{count(samples)}</dd>
          </div>
          <div>
            <dt>{COPY.statRate}</dt>
            <dd data-stat="rate">{count(perSecond)}</dd>
          </div>
          <div>
            <dt>{COPY.statElapsed}</dt>
            <dd data-stat="elapsed">{secondsText(elapsed)}</dd>
          </div>
        </dl>
        <div className="gp-qt-instruments">
          <Sparkline rows={tape.rows.map((r) => r.trace)} />
          <Gauge problem={problem} trace={last} />
        </div>
        <div className="gp-qt-tape-head gp-qt-row" aria-hidden="true">
          <span>{COPY.colIter}</span>
          <span>{COPY.colObjective}</span>
          <span>{COPY.colBest}</span>
          <span>{COPY.colConstraint}</span>
          <span>{COPY.colSamples}</span>
        </div>
        <ol
          ref={scroller}
          className="gp-qt-tape"
          aria-label={COPY.tapeLog}
          aria-live="off"
          tabIndex={0}
          data-events={tape.events}
        >
          {idle && <li className="gp-qt-tape-empty">{line}</li>}
          {tape.rows.map(({ seq, trace }) => {
            const c = leadConstraint(trace.constraints);
            return (
              <li key={seq} className="gp-qt-row" data-iter={trace.iter}>
                <span>{trace.iter}</span>
                <span>{objectiveText(problem, trace.objective)}</span>
                <span>{objectiveText(problem, trace.bestSoFar)}</span>
                <span title={c ? `${constraintLabel(c.name)}${trace.note ? ` · ${trace.note}` : ''}` : trace.note}>
                  {c
                    ? `${constraintValue(problem, c.name, c.value)}${
                        c.limit === null ? '' : `/${constraintValue(problem, c.name, c.limit)}`
                      }`
                    : ''}
                </span>
                <span>{count(trace.samples)}</span>
              </li>
            );
          })}
        </ol>
        <p className="gp-qt-faint gp-qt-tape-note" data-part="note">
          {last?.note ? `${last.note} · ${COPY.statEvents(count(tape.events))}` : idle ? '' : COPY.statEvents(count(tape.events))}
        </p>
      </div>
    </GlassPanel>
  );
}
