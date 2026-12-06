import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import type { StudyStepProps } from '../registry';
import { SLB } from './copy';
import { useLeasebackSettings, type LeasebackSettings } from './params';
import { useRunDetail } from './useRunDetail';

const PCT = 100;

type FactId = 'ebitdar' | 'netDebt' | 'taxRate';

/**
 * Leaseback, step 1 (under the asset card): the three finance facts the covenant and the tax use, each with where it came
 * from (`Model` or `Set`). A missing one asks for a value; any can be set inline. The sources are tier 2's; they appear
 * once the study has run.
 */
export function LeasebackFacts({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { detail } = useRunDetail(tenant, tile.run?.runId);
  const [s, set] = useLeasebackSettings();
  if (detail === null) return null;
  const facts: { id: FactId; label: string; shown: string; patch: (v: number | undefined) => Partial<LeasebackSettings>; value: number | undefined; scale: number }[] = [
    { id: 'ebitdar', label: SLB.ebitdar, shown: fmt.money(detail.finance.ebitdar.value, { digits: 0 }), patch: (v) => ({ ebitdar: v }), value: s.ebitdar, scale: 1 },
    { id: 'netDebt', label: SLB.netDebt, shown: fmt.money(detail.finance.netDebt.value, { digits: 0 }), patch: (v) => ({ netDebt: v }), value: s.netDebt, scale: 1 },
    { id: 'taxRate', label: SLB.tax, shown: fmt.pct(detail.finance.taxRate.value, { digits: 0 }), patch: (v) => ({ taxRate: v }), value: s.taxRate, scale: PCT },
  ];
  return (
    <ul className="gp-sb-facts" aria-label={SLB.finance} data-part="finance">
      {facts.map((f) => {
        const source = f.value !== undefined ? 'set' : detail.finance[f.id].source;
        const missing = source === 'missing';
        return (
          <li key={f.id} data-fact={f.id} data-source={source}>
            <span>{f.label}</span>
            <input
              type="number"
              inputMode="decimal"
              aria-label={f.label}
              placeholder={missing ? SLB.none : f.shown}
              value={f.value === undefined ? '' : f.value * f.scale}
              onChange={(e) => {
                const t = e.target.value.trim();
                const n = Number(t);
                set(f.patch(t === '' || !Number.isFinite(n) ? undefined : n / f.scale));
              }}
            />
            <span className="gp-st-chip" data-tone={missing ? 'warn' : undefined} data-part="source">
              {source === 'set' ? SLB.set : missing ? SLB.missing : SLB.model}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
