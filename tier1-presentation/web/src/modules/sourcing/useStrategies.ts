import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  type Scenario,
  type ScenarioId,
  type StrategyBlockInput,
  type StrategyBlockType,
  type StrategyCatalog,
  type StrategyComparison,
  type StrategyInput,
  type StrategyRecipeResult,
  type TenantSlug,
} from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useViewStore, viewStore } from '../../app/view-store';
import { dataKeys, useApiClient, useServerState } from '../../data';
import type { Read } from './useSourcing';

/** Edits wait this long before tier 2 is asked again (SSS-01). */
export const COMPARE_DEBOUNCE_MS = 300;
/** Preferred vendors a new panel keeps and a starter panel leaves (6 to 3). */
const KEEP = 3;
const MIN_FOR_STARTER = 4;
/** Longest strategy name the contract takes is a line; ids are at most 40 characters. */
const COPY_SUFFIX = ' copy';

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

type Tower = StrategyCatalog['towers'][number];

const nextId = (list: readonly StrategyInput[]): string => {
  let n = list.length + 1;
  while (list.some((s) => s.id === `s${n}`)) n += 1;
  return `s${n}`;
};

/** The starter pair: Panel n to 3 and Captive on the largest tower with at least four preferred vendors. */
export function starters(catalog: StrategyCatalog): StrategyInput[] {
  const tower = catalog.towers.find((t) => t.preferred.length >= MIN_FOR_STARTER);
  if (!tower) return [];
  const keep = tower.preferred.slice(0, KEEP).map((p) => p.vendor);
  const captive = catalog.blocks.find((b) => b.type === 'captive');
  return [
    { id: 's1', name: `Panel ${tower.preferred.length}→${keep.length}`, blocks: [{ type: 'panel', pool: tower.pool, keep }] as StrategyBlockInput[] },
    {
      id: 's2',
      name: `Captive ${fmt.pct(captive?.share?.default ?? 0)}`,
      blocks: [{ type: 'captive', pool: tower.pool, ...(captive?.share ? { share: captive.share.default } : {}) }] as StrategyBlockInput[],
    },
  ] as StrategyInput[];
}

/** A new block of `type` on the first tower that suits it (a panel needs preferred vendors). */
export function newBlock(type: StrategyBlockType, catalog: StrategyCatalog): StrategyBlockInput | null {
  const tower: Tower | undefined = catalog.towers.find((t) => type !== 'panel' || t.preferred.length > 0) ?? catalog.towers[0];
  if (!tower) return null;
  if (type === 'panel') return { type, pool: tower.pool, keep: tower.preferred.slice(0, KEEP).map((p) => p.vendor) } as StrategyBlockInput;
  if (type === 'captive') {
    const share = catalog.blocks.find((b) => b.type === 'captive')?.share;
    return { type, pool: tower.pool, ...(share ? { share: share.default } : {}) } as StrategyBlockInput;
  }
  return { type, pool: tower.pool } as StrategyBlockInput;
}

export interface SaveDialog {
  strategyId: string;
  name: string;
  /** The recipe tier 2 built (null while it is out). */
  recipe: StrategyRecipeResult | null;
  /** `res.net` of the base and with the recipe, from builder/preview. */
  preview: { base: number; result: number } | null;
  error: string | null;
  saving: boolean;
  saved: Scenario | null;
}

export interface Strategies {
  catalog: Read<StrategyCatalog>;
  strategies: readonly StrategyInput[];
  comparison: Read<StrategyComparison>;
  edit(next: readonly StrategyInput[]): void;
  addStrategy(): void;
  duplicate(id: string): void;
  remove(id: string): void;
  dialog: SaveDialog | null;
  openSave(id: string): void;
  closeSave(): void;
  rename(name: string): void;
  save(): void;
}

/**
 * SSS-01: the strategy lab's state. The catalog and every comparison come from tier 2 as sent; the strategy
 * definitions are view state keyed by tenant and scenario (never written). Edits are debounced, then compared.
 */
export function useStrategies(tenant: TenantSlug, scenarioId: ScenarioId, canWrite = true): Strategies {
  const api = useApiClient();
  const serverState = useServerState();
  const key = `${tenant}/${scenarioId}`;
  const stored = useViewStore((s) => s.strategies[key]);
  const [catalog, setCatalog] = useState<Read<StrategyCatalog>>({ data: null, error: null, busy: true });
  const [comparison, setComparison] = useState<Read<StrategyComparison>>({ data: null, error: null, busy: false });
  const [dialog, setDialog] = useState<SaveDialog | null>(null);

  useEffect(() => {
    let live = true;
    setCatalog((r) => ({ ...r, busy: true }));
    api.sourcingStrategyCatalog({ params: { tenant }, query: { scenarioId } }).then(
      (data) => live && setCatalog({ data, error: null, busy: false }),
      (e: unknown) => live && setCatalog((r) => ({ data: r.data, error: lineOf(e), busy: false })),
    );
    return () => {
      live = false;
    };
  }, [api, tenant, scenarioId]);

  // Empty state: the two starter cards, once the catalog is in.
  useEffect(() => {
    if (catalog.data && viewStore.getState().strategies[key] === undefined) viewStore.getState().setStrategies(key, starters(catalog.data));
  }, [catalog.data, key]);

  const strategies = useMemo(() => stored ?? [], [stored]);
  const edit = useCallback((next: readonly StrategyInput[]) => viewStore.getState().setStrategies(key, next), [key]);

  // Debounced compare of 2..4 strategies; a newer edit supersedes an older request.
  const usable = catalog.data !== null && strategies.length >= catalog.data.limits.strategies[0];
  useEffect(() => {
    if (!usable) return;
    let live = true;
    const timer = setTimeout(() => {
      setComparison((r) => ({ ...r, busy: true }));
      api.sourcingStrategyCompare({ params: { tenant }, body: { scenarioId, strategies: strategies as StrategyInput[] } }).then(
        (data) => live && setComparison({ data, error: null, busy: false }),
        (e: unknown) => live && setComparison((r) => ({ data: r.data, error: lineOf(e), busy: false })),
      );
    }, COMPARE_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, tenant, scenarioId, strategies, usable]);

  const addStrategy = useCallback(() => {
    const cat = catalog.data;
    if (!cat || strategies.length >= cat.limits.strategies[1]) return;
    const block = newBlock('panel', cat);
    if (!block) return;
    edit([...strategies, { id: nextId(strategies), name: `Strategy ${strategies.length + 1}`, blocks: [block] } as StrategyInput]);
  }, [catalog.data, strategies, edit]);
  const duplicate = useCallback(
    (id: string) => {
      const cat = catalog.data;
      const from = strategies.find((s) => s.id === id);
      if (!cat || !from || strategies.length >= cat.limits.strategies[1]) return;
      edit([...strategies, { ...from, id: nextId(strategies), name: `${from.name}${COPY_SUFFIX}`, blocks: from.blocks.map((b) => ({ ...b })) } as StrategyInput]);
    },
    [catalog.data, strategies, edit],
  );
  const remove = useCallback((id: string) => edit(strategies.filter((s) => s.id !== id)), [strategies, edit]);

  // Save as scenario: tier 2 builds the recipe, builder/preview shows what it gives, builder/save writes it.
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;
  const openSave = useCallback(
    (id: string) => {
      const strategy = strategies.find((s) => s.id === id);
      if (!strategy) return;
      setDialog({ strategyId: id, name: strategy.name, recipe: null, preview: null, error: null, saving: false, saved: null });
      void (async () => {
        try {
          const recipe = await api.sourcingStrategyRecipe({ params: { tenant }, body: { scenarioId, strategy, name: strategy.name } });
          setDialog((d) => (d && d.strategyId === id ? { ...d, recipe } : d));
          const p = await api.builderPreview({ params: { tenant }, body: { recipe: recipe.recipe } });
          setDialog((d) => (d && d.strategyId === id ? { ...d, preview: { base: p.base['res.net' as never] ?? 0, result: p.results['res.net' as never] ?? 0 } } : d));
        } catch (e) {
          setDialog((d) => (d && d.strategyId === id ? { ...d, error: lineOf(e) } : d));
        }
      })();
    },
    [api, tenant, scenarioId, strategies],
  );
  const closeSave = useCallback(() => setDialog(null), []);
  const rename = useCallback((name: string) => setDialog((d) => (d ? { ...d, name } : d)), []);
  const save = useCallback(() => {
    const d = dialogRef.current;
    if (!d?.recipe || d.name.trim() === '' || !canWrite) return;
    setDialog({ ...d, saving: true, error: null });
    api
      .builderSave({ params: { tenant }, body: { recipe: { ...d.recipe.recipe, name: d.name.trim() as never }, clientRequestId: crypto.randomUUID() as never } })
      .then(
        async ({ scenario }) => {
          await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
          setDialog((cur) => (cur ? { ...cur, saving: false, saved: scenario } : cur));
        },
        (e: unknown) => setDialog((cur) => (cur ? { ...cur, saving: false, error: lineOf(e) } : cur)),
      );
  }, [api, tenant, serverState, canWrite]);

  return { catalog, strategies, comparison, edit, addStrategy, duplicate, remove, dialog, openSave, closeSave, rename, save };
}
