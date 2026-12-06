import { STRATEGY_DEFAULTS, thirdPartyPools } from '@glidepath/domain';
import type { RecipeVariable } from '@glidepath/domain';
import type { TenantMembers } from '@glidepath/spec';
import { STRATEGY_BLOCK_TYPES, SPEND_EPS, blockTriangles } from '@glidepath/solvers';
import type { ConsolidationParamRow, ConsolidationVendor } from '@glidepath/solvers';
import type { ModelDefs } from '@glidepath/data-access';

/** Fewest and most strategies a comparison takes, and the most blocks of one (the contract's limits, echoed in the catalog). */
export const CATALOG_LIMITS = { strategies: [2, 4] as [number, number], blocks: 6 } as const;

/** Wire shapes before the contract parse brands the keys. */
export interface Tower {
  pool: string;
  label: string;
  spend: number;
  preferred: { vendor: string; vendorKey: string | null; spend: number }[];
}
export interface BlockKind {
  type: string;
  label: string;
  params: { key: string; label: string; unit: string; lo: number; mode: number; hi: number; step: number }[];
  share: { default: number; max: number } | null;
}

/** The towers: the tenant's third-party pools that carry spend, largest first, each with its preferred vendors. */
export function strategyTowers(vendors: readonly ConsolidationVendor[], members: TenantMembers): Tower[] {
  const pools = thirdPartyPools(members);
  const label = new Map((members['pool'] ?? []).map((m) => [m.id, typeof m['label'] === 'string' && m['label'] !== '' ? (m['label'] as string) : m.id]));
  const towers = [...pools].flatMap((pool) => {
    const spend = vendors.reduce((a, v) => a + (v.spendByPool[pool] ?? 0), 0);
    if (spend <= SPEND_EPS) return [];
    const preferred = vendors
      .filter((v) => v.preferred && !v.aggregate && (v.spendByPool[pool] ?? 0) > SPEND_EPS)
      .map((v) => ({ vendor: v.vendor, vendorKey: v.vendorKey, spend: v.spendByPool[pool]! }))
      .sort((a, b) => b.spend - a.spend || a.vendor.localeCompare(b.vendor));
    return [{ pool, label: label.get(pool) ?? pool, spend, preferred }];
  });
  return towers.sort((a, b) => b.spend - a.spend || a.pool.localeCompare(b.pool));
}

/** The block kinds with the tenant's scale applied to each triangle: the steppers' bounds and defaults. */
export function strategyBlockKinds(params: readonly ConsolidationParamRow[]): BlockKind[] {
  return STRATEGY_BLOCK_TYPES.map((type) => ({
    type,
    label: STRATEGY_DEFAULTS.blocks[type].label,
    params: blockTriangles(type, STRATEGY_DEFAULTS, params).map((t) => ({ key: t.key, label: t.label, unit: t.unit, lo: t.lo, mode: t.mode, hi: t.hi, step: t.step })),
    share: STRATEGY_DEFAULTS.blocks[type].share ?? null,
  }));
}

/** The tenant's pinned registry as the recipe reads it (a variable with no bound is unbounded on that side). */
export function recipeRegistry(defs: ModelDefs): Map<string, RecipeVariable> {
  return new Map(
    defs.variables.map((v) => [
      v.var_key,
      { min: v.min ?? Number.NEGATIVE_INFINITY, max: v.max ?? Number.POSITIVE_INFINITY, dims: v.dims, integer: v.type === 'int' },
    ]),
  );
}
