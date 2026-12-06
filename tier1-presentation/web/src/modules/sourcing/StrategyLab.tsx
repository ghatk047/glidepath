import { GlassPanel } from '@glidepath/ui/glass';
import { ComputeFlow } from '@glidepath/ui/compute';
import { fmt } from '@glidepath/ui/format';
import { ReadError } from './parts';
import { StrategyCards } from './StrategyCards';
import { CumulativeLines, StrategyTable, TableSkeleton } from './StrategyTable';
import type { SaveDialog, Strategies } from './useStrategies';

function SaveCard({ d, canWrite, s }: { d: SaveDialog; canWrite: boolean | undefined; s: Strategies }) {
  return (
    <aside className="gp-sl-dialog" role="dialog" aria-label="Save as scenario" data-testid="strategy-save">
      <label className="gp-sl-field">
        <span className="gp-src-sub">Name</span>
        <input className="gp-src-month-input" value={d.name} maxLength={80} onChange={(e) => s.rename(e.target.value)} disabled={canWrite === false} />
      </label>
      {d.recipe && (
        <ul className="gp-sl-sets" aria-label="Lever inputs it sets">
          {d.recipe.recipe.inputOverrides.map((o, i) => (
            <li key={i} data-var={o.var}>
              <span className="gp-src-sub">{o.member ? `${o.var}[${o.member}]` : o.var}</span> {fmt.fte(o.value)}
            </li>
          ))}
          {d.recipe.recipe.inputOverrides.length === 0 && <li className="gp-src-sub">no lever input</li>}
        </ul>
      )}
      {d.preview && (
        <p className="gp-src-note" data-testid="strategy-preview">
          res.net {fmt.money(d.preview.base)} → {fmt.money(d.preview.result)}
        </p>
      )}
      {d.recipe?.warnings.map((w) => (
        <p key={w} className="gp-src-note">
          {w}
        </p>
      ))}
      {d.recipe?.unmapped.map((u, i) => (
        <p key={i} className="gp-src-note" data-unmapped={u.type}>
          {u.type} · {u.pool}: {u.reason}
        </p>
      ))}
      {d.error && (
        <p className="gp-src-error" role="alert">
          {d.error}
        </p>
      )}
      {d.saved && (
        <p className="gp-src-note" data-part="saved">
          saved as {d.saved.shortLabel}
        </p>
      )}
      <div className="gp-sl-actions">
        <button type="button" className="gp-src-more" data-primary disabled={canWrite !== true || !d.recipe || d.saving || d.name.trim() === '' || d.saved !== null} onClick={s.save}>
          {d.saving ? 'Saving' : 'Save'}
        </button>
        <button type="button" className="gp-src-more" onClick={s.closeSave}>
          Close
        </button>
      </div>
      {canWrite === false && <p className="gp-src-note">Read only</p>}
    </aside>
  );
}

/** SSS-01 · Strategy lab: build 2 to 4 strategies from blocks and compare them side by side, each with P10/P50/P90. */
export function StrategyLab({ s, canWrite }: { s: Strategies; canWrite: boolean | undefined }) {
  const cat = s.catalog.data;
  const cmp = s.comparison;
  const min = cat?.limits.strategies[0] ?? 2;
  return (
    <GlassPanel
      level={1}
      data-testid="sourcing-strategy"
      data-tour="sourcing-strategy"
      data-wide=""
      header={{
        label: 'Strategy lab',
        status: cmp.busy ? (
          <span className="gp-src-compute" data-testid="sourcing-strategy-running">
            <ComputeFlow active variant="field" />
          </span>
        ) : undefined,
      }}
      loading={!cat && !s.catalog.error}
    >
      <div className="gp-src-body gp-sl">
        <ReadError error={s.catalog.error} />
        {cat && (
          <div className="gp-sl-grid">
            <StrategyCards catalog={cat} strategies={s.strategies} onEdit={s.edit} onAdd={s.addStrategy} onDuplicate={s.duplicate} onRemove={s.remove} />
            <div className="gp-sl-right">
              {s.strategies.length < min ? (
                <p className="gp-src-note" data-testid="strategy-hint">
                  Add a second strategy to compare
                </p>
              ) : cmp.data ? (
                <>
                  <StrategyTable data={cmp.data} stale={cmp.busy} onSave={s.openSave} />
                  <CumulativeLines data={cmp.data} />
                </>
              ) : (
                <TableSkeleton columns={s.strategies.length} />
              )}
              <ReadError error={cmp.error} />
              {s.dialog && <SaveCard d={s.dialog} canWrite={canWrite} s={s} />}
              {cmp.data?.strategies.flatMap((x) => x.warnings.map((w) => (
                <p key={`${x.id}${w}`} className="gp-src-note">
                  {w}
                </p>
              )))}
            </div>
          </div>
        )}
      </div>
    </GlassPanel>
  );
}
