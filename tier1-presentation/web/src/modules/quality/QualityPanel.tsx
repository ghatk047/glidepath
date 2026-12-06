import type { SavingsQuality } from '@glidepath/api-contract';
import { Cascade, type CascadeStep } from '@glidepath/ui/charts/cascade';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel, Skeleton } from '@glidepath/ui/glass';
import { useBindContext } from '../../bind';
import { COPY } from './copy';
import type { QualityData } from './useQuality';

const TONE = { gross: 'total', soft: 'soft', avoidance: 'avoid', oneTime: 'once', hardRecurring: 'hard' } as const;
const LABEL = {
  gross: COPY.identified,
  soft: COPY.soft,
  avoidance: COPY.avoidance,
  oneTime: COPY.oneTime,
  hardRecurring: COPY.hardRecurring,
} as const;

/** Tier 2's steps as chart bars; the last splits into opex and capex as tier 2 sent them. */
export function cascadeSteps(view: SavingsQuality): CascadeStep[] {
  return view.steps.map((s) => ({
    key: s.key,
    label: LABEL[s.key],
    value: s.value,
    from: s.from,
    to: s.to,
    tone: TONE[s.key],
    cell: s.cell,
    ...(s.key === 'hardRecurring'
      ? { parts: [{ key: 'opex', value: view.split.opex }, { key: 'capex', value: view.split.capex }] }
      : {}),
  }));
}

/**
 * Cockpit "Savings quality" (SQW-01): the waterfall from gross identified savings down to hard, recurring,
 * budget-reducing savings, the headline it supports, and what counts toward the target. Tier 2 classifies; this
 * only draws what it sent.
 */
export function QualityPanel({ quality }: { quality: QualityData }) {
  const { onTrace } = useBindContext();
  const { view } = quality;
  return (
    <GlassPanel
      data-testid="cockpit-quality"
      className="gp-quality-panel"
      header={{ label: COPY.panel }}
      loading={quality.busy && view === null}
      skeleton={<Skeleton size="block" ratio="3 / 1" />}
    >
      {view === null && quality.error !== null && (
        <p className="gp-quality-note" role="alert">
          {COPY.failed}{' '}
          <button type="button" className="gp-quality-link" onClick={quality.reload}>
            {COPY.retry}
          </button>
        </p>
      )}
      {view && (
        <div className="gp-quality-body" data-stale={quality.busy || undefined}>
          <p className="gp-quality-headline" data-testid="quality-headline">
            Of <strong>{fmt.money(view.headline.identified)}</strong> identified,{' '}
            <strong>{fmt.money(view.headline.hardRecurring)}</strong> is hard recurring budget reduction.
          </p>
          <Cascade
            label={COPY.panel}
            steps={cascadeSteps(view)}
            reference={{ value: view.target.bar, label: COPY.bar }}
            {...(onTrace ? { onStep: (s: CascadeStep) => s.cell && onTrace(s.cell) } : {})}
          />
          <dl className="gp-quality-facts">
            <div>
              <dt>{COPY.opex}</dt>
              <dd data-testid="quality-opex">{fmt.money(view.split.opex)}</dd>
            </div>
            <div>
              <dt>{COPY.capex}</dt>
              <dd data-testid="quality-capex">{fmt.money(view.split.capex)}</dd>
            </div>
            <div>
              <dt>{COPY.counts}</dt>
              <dd data-testid="quality-counts">
                {fmt.money(view.target.countable)} {COPY.of} {fmt.money(view.target.bar)}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </GlassPanel>
  );
}
