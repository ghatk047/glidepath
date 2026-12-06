import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import type { StudyStepProps } from '../registry';
import { DEV } from './copy';
import { useRunDetail } from './useRunDetail';

const fromTo = (unit: string, v: number): string => (unit === '%' ? fmt.pct(v, { digits: 1 }) : unit === '0/1' ? (v >= 1 ? DEV.on : '0') : String(v));

/** Devices, step 4: the lever inputs the study sets, `from → to` in tier 2's labels, then what could not be mapped. */
export function DevicesPlan({ tile }: StudyStepProps) {
  const { tenant } = useBindContext();
  const { detail } = useRunDetail(tenant, tile.run?.runId);
  if (detail === null) return null;
  const { rows, warnings } = detail.handoff;
  return (
    <div className="gp-dv-plan" data-part="handoff">
      <ul aria-label={DEV.lever}>
        {rows.map((r) => (
          <li key={`${r.var}`} data-lever={r.lever}>
            <span className="gp-st-chip">{r.lever}</span>
            <span className="gp-dv-rowname" title={r.label}>
              {r.label}
            </span>
            <span className="gp-dv-delta">
              {fromTo(r.unit, r.from)} → <strong>{fromTo(r.unit, r.to)}</strong>
            </span>
          </li>
        ))}
      </ul>
      {warnings.map((w) => (
        <p key={w} className="gp-st-note">
          {w}
        </p>
      ))}
    </div>
  );
}
