/**
 * UAT-07: the effective dataset of a study (section 1): the tenant's rows when it has some, else the sample the solver
 * generates at run time, materialised in the importer's member shape. Nothing is stored. Pure.
 */
import { SolverError } from '../../errors';
import { deviceSampleRows } from '../devices';
import type { AssetRow, DeviceCatalog } from '../devices';
import { leasebackSampleRows } from '../leaseback';
import type { LeasebackCatalog, LeasebackClass } from '../leaseback';
import { sampleEstate } from '../licences';
import type { LicenceCatalog } from '../licences';
import { expandBook, sampleNetwork } from '../network';
import type { NetworkCatalog } from '../network';
import type { AssetViewCatalog, InvMember, InventoryKind, Json, Members, StudyDataInput, StudyDataSource, StudyId } from './types';

/** Dollars in a model $M (a unit conversion, not a business number). */
export const USD_PER_M = 1e6;

/** The model node each study's cost is compared with (the study registry's basis nodes, spec ids verbatim). */
export const BASIS = {
  tel: { node: 'lv.net', label: 'Network & telecom' },
  dev: { node: 'lv.euc', label: 'End-user' },
  lic: { node: 'lev.L09.sw9', label: 'Software spend after app retirement (L09)' },
} as const;

export const EDITABLE: Readonly<Record<StudyId, InventoryKind | null>> = { tel: 'site', dev: 'asset', lic: 'licence', slb: 'asset', loc: null };

export function catalogOf<T>(input: StudyDataInput): T {
  if (typeof input.catalog !== 'object' || input.catalog === null) throw new SolverError('BAD_PARAMS', `${input.study}: the study catalog is missing`);
  return input.catalog as T;
}

/** A node in dollars, null when the model lacks it. */
const dollars = (input: StudyDataInput, node: string): number | null => {
  const v = input.cell(node);
  return v === null ? null : v * USD_PER_M;
};

const byKey = (a: InvMember, b: InvMember): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** Straight-line value left of `cost` after `age` years of a `life`. */
export const straightLine = (cost: number, age: number, life: number): number => cost * Math.max(0, 1 - age / life);

/** The solver's sample cohorts (`year` = minus the age) as register members, split into the sample's makes and models. */
function assetMembers(rows: readonly AssetRow[], catalog: AssetViewCatalog, asOf: number): InvMember[] {
  const classes = new Map((catalog.classes as readonly LeasebackClass[]).map((c) => [c.id, c]));
  const out = new Map<string, InvMember>();
  for (const r of rows) {
    const cls = classes.get(r.class);
    if (cls === undefined || !(r.count > 0)) continue;
    const age = -r.year;
    const year = asOf - age;
    for (const m of catalog.models?.[r.class] ?? [{ make: '', model: '', share: 1 }]) {
      const count = r.count * m.share;
      const base = `${r.class}|${year}|${r.ownership}`;
      const key = m.make === '' && m.model === '' ? base : `${base}|${m.make}|${m.model}`;
      const prior = (out.get(key)?.attrs.count as number | undefined) ?? 0;
      const total = prior + count;
      const cost = total * cls.price;
      out.set(key, {
        key,
        label: `${[m.make, m.model].filter((x) => x !== '').join(' ') || cls.label} ${year}`,
        attrs: {
          class: r.class,
          ...(m.make === '' ? {} : { make: m.make }),
          ...(m.model === '' ? {} : { model: m.model }),
          year,
          count: total,
          unit_cost: cls.price,
          ownership: r.ownership,
          nbv: straightLine(cost, age, cls.book_life),
          tax_wdv: straightLine(cost, age, cls.tax_life),
        },
      });
    }
  }
  return [...out.values()].sort(byKey);
}

/** The sample estate's licences and usage segments in the importer's member shape. */
function licenceMembers(input: StudyDataInput): Members {
  const estate = sampleEstate(catalogOf<LicenceCatalog>(input), dollars(input, BASIS.lic.node), input.asOf);
  const licence = estate.licences.map((l): InvMember => ({ key: `${l.publisher}|${l.product}|${l.edition}|${l.metric}`, label: `${l.product} ${l.edition}`, attrs: { ...l } }));
  const segments = new Map<string, InvMember>();
  for (const u of estate.usage) {
    const needs = [...u.needs].map((n) => ({ product: n.product, edition: n.edition })).sort((a, b) => (`${a.product}:${a.edition}` < `${b.product}:${b.edition}` ? -1 : 1));
    const segment = needs.map((n) => `${n.product}:${n.edition}`).join('+');
    const key = `${u.publisher}|${segment}`;
    const prior = segments.get(key)?.attrs;
    segments.set(key, {
      key,
      label: segment,
      attrs: { publisher: u.publisher, needs: needs as unknown as Json, active: u.active + ((prior?.active as number | undefined) ?? 0), inactive: u.inactive + ((prior?.inactive as number | undefined) ?? 0) },
    });
  }
  return { licence: licence.sort(byKey), usage: [...segments.values()].sort(byKey) };
}

/** The sample sites; each carries `weight`, the number of sites it stands for (the importer has no such column). */
function siteMembers(input: StudyDataInput): InvMember[] {
  const catalog = catalogOf<NetworkCatalog>(input);
  return sampleNetwork(catalog, expandBook(catalog.book), dollars(input, BASIS.tel.node)).map((s) => ({
    key: s.id,
    label: s.label,
    attrs: { label: s.label, kind: s.kind, region: s.region, users: s.users, circuits: s.circuits as unknown as Json, weight: s.weight ?? 1 },
  }));
}

function sampleOf(input: StudyDataInput): Members {
  switch (input.study) {
    case 'tel':
      return { site: siteMembers(input), offer: input.members.offer ?? [] };
    case 'lic':
      return licenceMembers(input);
    case 'dev': {
      const catalog = catalogOf<AssetViewCatalog & DeviceCatalog>(input);
      const d = catalog.defaults;
      // As a run at default settings scales it: the $M node itself, and the catalog's economics and cycles.
      const rows = deviceSampleRows(catalog, input.cell(BASIS.dev.node), { r: d.discountRate, energyPrice: d.energyPrice, loadedHourly: d.loadedHourly });
      return { asset: assetMembers(rows, catalog, input.asOf) };
    }
    case 'slb': {
      const catalog = catalogOf<AssetViewCatalog & LeasebackCatalog>(input);
      return { asset: assetMembers(leasebackSampleRows(catalog, input.cell), catalog, input.asOf) };
    }
    case 'loc':
      return {};
  }
}

export function effectiveMembers(input: StudyDataInput): { source: StudyDataSource; members: Members } {
  const kind = EDITABLE[input.study];
  if (kind === null) return { source: 'model', members: {} };
  if ((input.members[kind]?.length ?? 0) === 0) return { source: 'sample', members: sampleOf(input) };
  const extra: InventoryKind | null = input.study === 'tel' ? 'offer' : input.study === 'lic' ? 'usage' : null;
  return { source: 'tenant', members: { [kind]: input.members[kind]!, ...(extra === null ? {} : { [extra]: input.members[extra] ?? [] }) } };
}
