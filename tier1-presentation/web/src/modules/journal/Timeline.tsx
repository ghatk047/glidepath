import type { BundleResponse, JournalRun } from '@glidepath/api-contract';
import { initialsOf } from '@glidepath/ui/hud';
import { COPY, KIND_LABEL } from './copy';
import { cellFormatter, leadCell, stamp } from './format';

/** The headline chip of a run: its lead cell, and what it moved since the scenario's previous run. */
export function HeadlineChip({ run, bundle }: { run: JournalRun; bundle: BundleResponse | undefined }) {
  const cell = leadCell(run);
  if (cell === null) return <span className="gp-jr-chip" data-empty="true">{COPY.none}</span>;
  const delta = run.changed.delta?.[cell];
  const show = cellFormatter(bundle, cell);
  const showDelta = cellFormatter(bundle, cell, true);
  return (
    <span className="gp-jr-chip" data-testid="journal-headline">
      <b>{show(run.headline[cell]!)}</b>
      {delta !== undefined && delta !== 0 && (
        <small data-sign={delta > 0 ? 'pos' : 'neg'}>{showDelta(delta)}</small>
      )}
    </span>
  );
}

/** One run: initials, who, when, scenario, kind, note, headline chip; a checkbox picks it for the compare. */
function Row({
  run,
  bundle,
  picked,
  onPick,
}: {
  run: JournalRun;
  bundle: BundleResponse | undefined;
  picked: boolean;
  onPick(id: string): void;
}) {
  const who = run.author?.name ?? COPY.none;
  return (
    <li className="gp-jr-row" data-picked={picked} data-kind={run.kind} data-run={run.id}>
      <input
        type="checkbox"
        className="gp-jr-pick"
        checked={picked}
        aria-label={`${COPY.select} ${run.scenarioLabel} ${stamp(run.createdAt)}`}
        onChange={() => onPick(run.id)}
      />
      <span className="gp-jr-avatar" aria-hidden="true">
        {run.author ? initialsOf(run.author.name) : '?'}
      </span>
      <div className="gp-jr-main">
        <p className="gp-jr-line">
          <span className="gp-jr-who">{who}</span>
          <span className="gp-jr-when">{stamp(run.createdAt)}</span>
          <span className="gp-jr-kind" data-kind={run.kind}>{KIND_LABEL[run.kind]}</span>
        </p>
        <p className="gp-jr-line gp-jr-sub">
          <span className="gp-jr-scn">{run.scenarioLabel}</span>
          {run.changed.count > 0 && <span className="gp-jr-changed">{COPY.changed(run.changed.count)}</span>}
        </p>
        {run.note !== null && run.note !== '' && <p className="gp-jr-note">{run.note}</p>}
      </div>
      <HeadlineChip run={run} bundle={bundle} />
    </li>
  );
}

export function TimelineList({
  runs,
  bundle,
  picked,
  onPick,
  filtered,
}: {
  runs: readonly JournalRun[];
  bundle: BundleResponse | undefined;
  picked: readonly string[];
  onPick(id: string): void;
  filtered: boolean;
}) {
  if (runs.length === 0) return <p className="gp-jr-muted">{filtered ? COPY.noMatch : COPY.empty}</p>;
  return (
    <ul className="gp-jr-list" aria-label={COPY.timeline} data-testid="journal-list">
      {runs.map((r) => (
        <Row key={r.id} run={r} bundle={bundle} picked={picked.includes(r.id)} onPick={onPick} />
      ))}
    </ul>
  );
}
