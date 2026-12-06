import { useState, type CSSProperties } from 'react';
import type { InteractionPair, LeverInteractions } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Skeleton } from '@glidepath/ui/glass';
import { Slider } from '@glidepath/ui/inputs/slider';
import { COPY } from './copy';
import type { InteractionsData } from './useInteractions';

const keyOf = (a: string, b: string): string => `${a},${b}`;

/** The pair under the cursor, or the largest overlap when none is picked yet. */
function chosen(view: LeverInteractions, picked: string | null): InteractionPair | undefined {
  const byKey = new Map(view.pairs.map((p) => [keyOf(p.a, p.b), p]));
  const top = view.top[0];
  return (picked !== null ? byKey.get(picked) : undefined) ?? (top ? byKey.get(keyOf(top.a, top.b)) : view.pairs[0]);
}

function Dial({ pair, data }: { pair: InteractionPair; data: InteractionsData }) {
  const disabled = !data.canWrite || data.saving !== null;
  return (
    <div className="gp-ix-dial" data-testid="interaction-dial" data-overridden={pair.overridden || undefined}>
      <Slider
        label={COPY.extra}
        value={pair.factor}
        min={0}
        max={1}
        step={0.05}
        unit="%"
        ghosts={[{ label: 'Default', value: pair.defaultFactor }]}
        onCommit={(n) => {
          if (!disabled && n !== pair.factor) void data.set(pair.a, pair.b, n);
        }}
        {...(disabled ? { className: 'gp-ix-locked' } : {})}
      />
      {pair.overridden && (
        <button
          type="button"
          className="gp-ix-reset"
          aria-label={COPY.reset}
          title={COPY.reset}
          disabled={disabled}
          onClick={() => void data.set(pair.a, pair.b, null)}
        >
          ×
        </button>
      )}
    </div>
  );
}

/**
 * The Lever studio's Interactions view (LIX-01): the levers on both axes, a cell lit where two levers share a cost
 * pool (its depth is tier 2's adjustment) and marked with a dot where the engine already takes some out itself; a
 * click opens the pair: what is already in the model, the extra overlap as a dial (the default beside it) and what it
 * takes off net. Tier 2 computes every number; the shade only draws tier 2's adjustment against the largest.
 */
export function InteractionsMatrix({ data }: { data: InteractionsData }) {
  const { view } = data;
  const [picked, setPicked] = useState<string | null>(null);
  if (view === null) {
    return data.error !== null ? (
      <p className="gp-ix-note" role="alert">
        {COPY.failed}{' '}
        <button type="button" className="gp-ix-link" onClick={data.reload}>
          {COPY.retry}
        </button>
      </p>
    ) : (
      <Skeleton size="block" ratio="3 / 2" />
    );
  }
  const pair = chosen(view, picked);
  const byKey = new Map(view.pairs.map((p) => [keyOf(p.a, p.b), p]));
  const max = Math.max(0, ...view.pairs.map((p) => p.adjustment));
  const label = (id: string): string => view.levers.find((l) => l.lever === id)?.label ?? id;
  return (
    <div className="gp-ix" data-stale={data.busy || undefined} data-testid="interactions">
      <p className="gp-ix-head" data-testid="interactions-net">
        <span>{COPY.net} <strong>{fmt.money(view.net)}</strong></span>
        <span aria-hidden="true">→</span>
        <span>{COPY.adjusted} <strong data-testid="interactions-adjusted">{fmt.money(view.adjustedNet)}</strong></span>
        <span className="gp-ix-delta" data-testid="interactions-adjustment">{fmt.signed(-view.adjustment)}</span>
      </p>
      {view.pairs.length === 0 ? (
        <p className="gp-ix-note">{COPY.none}</p>
      ) : (
        <div
          className="gp-ix-matrix"
          role="grid"
          aria-label={COPY.matrix}
          style={{ '--n': view.levers.length } as CSSProperties}
        >
          <div role="row" className="gp-ix-row">
            <span role="columnheader" className="gp-ix-corner" />
            {view.levers.map((l) => (
              <span key={l.lever} role="columnheader" className="gp-ix-axis" title={l.label}>
                {l.lever}
              </span>
            ))}
          </div>
          {view.levers.map((r, i) => (
            <div key={r.lever} role="row" className="gp-ix-row">
              <span role="rowheader" className="gp-ix-axis" title={r.label}>
                {r.lever}
              </span>
              {view.levers.map((c, j) => {
                if (j <= i) return <span key={c.lever} role="gridcell" className="gp-ix-blank" aria-hidden="true" />;
                const p = byKey.get(keyOf(r.lever, c.lever));
                if (!p) return <span key={c.lever} role="gridcell" className="gp-ix-empty" />;
                const on = pair !== undefined && keyOf(pair.a, pair.b) === keyOf(p.a, p.b);
                return (
                  <button
                    key={c.lever}
                    type="button"
                    role="gridcell"
                    className="gp-ix-cell"
                    data-pair={keyOf(p.a, p.b)}
                    data-engine={p.engine > 0 || undefined}
                    data-own={p.overridden || undefined}
                    aria-pressed={on}
                    aria-label={`${r.lever} and ${c.lever}: ${fmt.money(p.adjustment)}`}
                    title={`${label(p.a)} / ${label(p.b)}`}
                    style={{ '--value': p.adjustment, '--max': max || 1 } as CSSProperties}
                    onClick={() => setPicked(keyOf(p.a, p.b))}
                  />
                );
              })}
            </div>
          ))}
        </div>
      )}
      {pair && (
        <section className="gp-ix-pair" aria-label={`${pair.a} and ${pair.b}`} data-testid="interaction-pair">
          <h3 className="gp-ix-title">
            {label(pair.a)} <span aria-hidden="true">×</span> {label(pair.b)}
          </h3>
          <dl className="gp-ix-facts">
            <div>
              <dt>{COPY.engine}</dt>
              <dd data-testid="interaction-engine">{fmt.money(pair.engine)}</dd>
            </div>
            <div>
              <dt>{COPY.pools}</dt>
              <dd data-testid="interaction-pools">{pair.pools.length === 0 ? '–' : pair.pools.join(', ')}</dd>
            </div>
            <div>
              <dt>{COPY.effect}</dt>
              <dd data-testid="interaction-effect">{fmt.money(pair.adjustment)}</dd>
            </div>
          </dl>
          <Dial pair={pair} data={data} />
        </section>
      )}
      {view.top.length > 0 && (
        <ol className="gp-ix-top" aria-label={COPY.top} data-testid="interactions-top">
          {view.top.map((t) => (
            <li key={keyOf(t.a, t.b)}>
              <button type="button" className="gp-ix-topbtn" onClick={() => setPicked(keyOf(t.a, t.b))}>
                <span>{t.a} × {t.b}</span>
                <span>{fmt.money(t.adjustment)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
