import { Slider } from '@glidepath/ui/inputs/slider';
import type { QualityLever } from '@glidepath/api-contract';
import { AXES, COPY } from './copy';
import type { QualityData } from './useQuality';

/**
 * The Lever studio's quality row for one lever (SQW-01): four shares, the default beside each (the ghost tick),
 * an own value marked and resettable. Shares are the tenant's: a commit writes `lever_quality` through tier 2.
 */
export function LeverQuality({ lever, quality }: { lever: string; quality: QualityData }) {
  const row: QualityLever | undefined = quality.view?.levers.find((l) => l.lever === lever);
  if (!row) return null;
  const disabled = !quality.canWrite || quality.saving !== null;
  return (
    <section className="gp-quality-row" aria-label={COPY.quality} data-quality-lever={lever} data-stale={quality.busy || undefined}>
      <h3 className="gp-lv-eyebrow">{COPY.quality}</h3>
      <div className="gp-quality-axes">
        {AXES.map((a) => {
          const own = row.overridden[a.key];
          return (
            <div key={a.key} className="gp-quality-axis" data-axis={a.key} data-overridden={own || undefined} title={a.tip}>
              <Slider
                label={a.label}
                value={row.effective[a.key]}
                min={0}
                max={1}
                step={0.05}
                unit="%"
                ghosts={[{ label: 'Default', value: row.defaults[a.key] }]}
                onCommit={(n) => {
                  if (!disabled && n !== row.effective[a.key]) void quality.set(lever, { [a.key]: n });
                }}
                {...(disabled ? { className: 'gp-quality-locked' } : {})}
              />
              {own && (
                <button
                  type="button"
                  className="gp-quality-reset"
                  aria-label={`${COPY.reset}: ${a.label}`}
                  title={COPY.reset}
                  disabled={disabled}
                  onClick={() => void quality.set(lever, { [a.key]: null })}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
