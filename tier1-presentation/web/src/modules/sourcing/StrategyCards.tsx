import { useState } from 'react';
import type { StrategyBlockInput, StrategyBlockType, StrategyCatalog, StrategyInput } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Stepper } from '@glidepath/ui/inputs/controls';
import { parseNumber, parsePercent } from '@glidepath/ui/inputs/editable';
import { formatByUnit } from '@glidepath/ui/inputs/slider';
import { newBlock } from './useStrategies';

type Catalog = StrategyCatalog;
type Kind = Catalog['blocks'][number];

/** Where a block is being edited. */
interface Open {
  sid: string;
  index: number;
}

const START_MAX = 36;

/** `Panel · SI & contingent · keep 3`: the kind, the tower, and the one setting that defines the block. */
export function blockChip(b: StrategyBlockInput, catalog: Catalog): string {
  const kind = catalog.blocks.find((k) => k.type === b.type)?.label ?? b.type;
  const tower = catalog.towers.find((t) => t.pool === b.pool)?.label ?? b.pool;
  const extra = b.type === 'panel' ? ` · keep ${b.keep?.length ?? 0}` : b.type === 'captive' ? ` · ${fmt.pct(b.share ?? 0)}` : '';
  return `${kind} · ${tower}${extra}`;
}

const stepText = (unit: string, step: number) => (v: number) => formatByUnit(v, unit === '%' ? '%' : '', step);

/** The block popover: tower, keep, share, start and the assumptions (a stepper per parameter, bounds lo and hi, mode the default). */
function BlockEditor({
  block,
  kind,
  catalog,
  onChange,
  onRemove,
}: {
  block: StrategyBlockInput;
  kind: Kind;
  catalog: Catalog;
  onChange(next: StrategyBlockInput): void;
  onRemove(): void;
}) {
  const tower = catalog.towers.find((t) => t.pool === block.pool);
  const keep = new Set(block.keep ?? []);
  const set = (patch: Partial<StrategyBlockInput>) => onChange({ ...block, ...patch } as StrategyBlockInput);
  const setParam = (key: string, value: number) => set({ params: { ...(block.params ?? {}), [key]: value } });
  return (
    <div className="gp-sl-editor" role="group" aria-label={`${kind.label} settings`} data-testid="strategy-block-editor">
      <label className="gp-sl-field">
        <span className="gp-src-sub">Tower</span>
        <select
          className="gp-src-month-input"
          value={block.pool}
          onChange={(e) => {
            const t = catalog.towers.find((x) => x.pool === e.target.value);
            set({ pool: e.target.value as never, ...(block.type === 'panel' ? { keep: (t?.preferred ?? []).slice(0, 3).map((p) => p.vendor) } : {}) });
          }}
        >
          {catalog.towers.map((t) => (
            <option key={t.pool} value={t.pool}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      {block.type === 'panel' && (
        <fieldset className="gp-sl-keep">
          <legend className="gp-src-sub">Keep</legend>
          {(tower?.preferred ?? []).map((p) => (
            <button
              key={p.vendor}
              type="button"
              className="gp-sl-chip"
              aria-pressed={keep.has(p.vendor)}
              onClick={() => set({ keep: (tower?.preferred ?? []).map((q) => q.vendor).filter((v) => (v === p.vendor ? !keep.has(v) : keep.has(v))) })}
            >
              {p.vendor}
            </button>
          ))}
        </fieldset>
      )}
      {block.type === 'captive' && kind.share && (
        <div className="gp-sl-field">
          <span className="gp-src-sub">Share</span>
          <Stepper
            label="Share of the tower"
            value={block.share ?? kind.share.default}
            step={0.05}
            min={0}
            max={kind.share.max}
            format={stepText('%', 0.05)}
            parse={parsePercent('fraction')}
            onChange={(v) => set({ share: v })}
          />
        </div>
      )}
      <div className="gp-sl-field">
        <span className="gp-src-sub">Start</span>
        <Stepper label="Start month" value={block.start ?? 1} step={1} min={1} max={START_MAX} format={(v) => `m${v}`} parse={parseNumber} onChange={(v) => set({ start: v })} />
      </div>
      <details className="gp-sl-assume">
        <summary>Assumptions</summary>
        <ul className="gp-src-params" aria-label="Assumptions">
          {kind.params.map((p) => (
            <li key={p.key} className="gp-src-param" data-param={p.key}>
              <span className="gp-src-param-label" title={p.label}>
                {p.label}
              </span>
              <Stepper
                label={p.label}
                value={block.params?.[p.key] ?? p.mode}
                step={p.step}
                min={p.lo}
                max={p.hi}
                format={stepText(p.unit, p.step)}
                parse={p.unit === '%' ? parsePercent('fraction') : parseNumber}
                onChange={(v) => setParam(p.key, v)}
              />
              {p.unit !== '%' && <span className="gp-src-sub">{p.unit}</span>}
            </li>
          ))}
        </ul>
      </details>
      <button type="button" className="gp-src-more" onClick={onRemove}>
        Remove block
      </button>
    </div>
  );
}

/** The strategy cards (up to the catalog's limit): an editable name and a list of block chips each. */
export function StrategyCards({
  catalog,
  strategies,
  onEdit,
  onAdd,
  onDuplicate,
  onRemove,
}: {
  catalog: Catalog;
  strategies: readonly StrategyInput[];
  onEdit(next: readonly StrategyInput[]): void;
  onAdd(): void;
  onDuplicate(id: string): void;
  onRemove(id: string): void;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [max, blocksMax] = [catalog.limits.strategies[1], catalog.limits.blocks];
  const update = (sid: string, f: (s: StrategyInput) => StrategyInput) => onEdit(strategies.map((s) => (s.id === sid ? f(s) : s)));
  const addBlock = (sid: string, type: StrategyBlockType) => {
    const block = newBlock(type, catalog);
    setMenu(null);
    if (!block) return;
    update(sid, (s) => ({ ...s, blocks: [...s.blocks, block] }));
    const n = strategies.find((s) => s.id === sid)?.blocks.length ?? 0;
    setOpen({ sid, index: n });
  };
  return (
    <div className="gp-sl-cards" data-testid="strategy-cards">
      {strategies.map((s) => (
        <section key={s.id} className="gp-sl-card" data-strategy={s.id} aria-label={s.name}>
          <div className="gp-sl-card-head">
            <input
              className="gp-sl-name"
              aria-label="Strategy name"
              value={s.name}
              maxLength={60}
              onChange={(e) => update(s.id, (x) => ({ ...x, name: e.target.value.replace(/\s+/g, ' ') as never }))}
              onBlur={(e) => e.target.value.trim() === '' && update(s.id, (x) => ({ ...x, name: 'Strategy' as never }))}
            />
            <button type="button" className="gp-sl-icon" aria-label={`Duplicate ${s.name}`} title="Duplicate" disabled={strategies.length >= max} onClick={() => onDuplicate(s.id)}>
              ⧉
            </button>
            <button type="button" className="gp-sl-icon" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => onRemove(s.id)}>
              ×
            </button>
          </div>
          <ol className="gp-sl-blocks" aria-label={`Blocks of ${s.name}`}>
            {s.blocks.map((b, i) => {
              const kind = catalog.blocks.find((k) => k.type === b.type);
              const isOpen = open?.sid === s.id && open.index === i;
              return (
                <li key={`${b.type}-${i}`}>
                  <button
                    type="button"
                    className="gp-sl-block"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : { sid: s.id, index: i })}
                  >
                    {blockChip(b, catalog)}
                  </button>
                  {isOpen && kind && (
                    <BlockEditor
                      block={b}
                      kind={kind}
                      catalog={catalog}
                      onChange={(next) => update(s.id, (x) => ({ ...x, blocks: x.blocks.map((y, j) => (j === i ? next : y)) }))}
                      onRemove={() => {
                        setOpen(null);
                        update(s.id, (x) => ({ ...x, blocks: x.blocks.filter((_, j) => j !== i) }));
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ol>
          <div className="gp-sl-add">
            <button
              type="button"
              className="gp-src-more"
              aria-haspopup="menu"
              aria-expanded={menu === s.id}
              disabled={s.blocks.length >= blocksMax}
              onClick={() => setMenu(menu === s.id ? null : s.id)}
            >
              + Block
            </button>
            {menu === s.id && (
              <ul className="gp-sl-menu" role="menu" aria-label="Add block">
                {catalog.blocks.map((k) => (
                  <li key={k.type} role="none">
                    <button type="button" role="menuitem" className="gp-sl-menu-item" onClick={() => addBlock(s.id, k.type)}>
                      {k.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ))}
      <button type="button" className="gp-src-more" disabled={strategies.length >= max} onClick={onAdd}>
        + Strategy
      </button>
    </div>
  );
}
