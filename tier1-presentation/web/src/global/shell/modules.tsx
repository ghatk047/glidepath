import type { RailItem } from '@glidepath/ui/shell';
import { type ModuleId } from '../../app/modules';

/**
 * Rail entries and screen titles of the modules (IA §1, prototype `NAV`). UX copy only:
 * module ids come from the contract (`AppModule`), labels and titles are the approved wording.
 */
interface ModuleCopy {
  /** Rail label (under the icon). */
  label: string;
  /** Screen title in the top bar. */
  title: string;
  /** The rail label runs over several centred lines (a name the product owner wants in full). */
  wrap?: boolean;
  /** Stroke paths of the 24-unit icon (prototype `ICONS`). */
  icon: string;
}

export const MODULE_COPY: Readonly<Record<ModuleId, ModuleCopy>> = {
  cockpit: {
    label: 'Cockpit',
    title: 'Path to the bar',
    icon: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4.5-5"/><circle cx="12" cy="16" r="1.2"/>',
  },
  wizard: {
    label: 'Build',
    title: 'Build a plan',
    icon: '<path d="M4 18h4v-4h4v-4h4V6h4"/><circle cx="4" cy="18" r="1.4"/><circle cx="20" cy="6" r="1.4"/>',
  },
  baseline: {
    label: 'Baseline',
    title: 'Where the money is',
    icon: '<path d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z"/>',
  },
  levers: {
    label: 'Levers',
    title: 'Lever studio',
    icon: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  },
  vps: {
    label: 'VPs',
    title: 'VP targets & ownership',
    icon: '<path d="M9 3h6v4H9zM3 16h6v4H3zM15 16h6v4h-6zM12 7v4M6 16v-5h12v5"/>',
  },
  path: {
    label: 'Path',
    title: 'Find a path',
    icon: '<path d="M5 19c3 0 3-7 7-7s4-7 7-7"/><circle cx="5" cy="19" r="1.6"/><circle cx="19" cy="5" r="1.6"/>',
  },
  sourcing: {
    label: 'Sourcing',
    title: 'Spend & contracts',
    icon: '<path d="M4 7h16v12H4z"/><path d="M9 7V5h6v2M4 12h16"/><path d="M11 12v2h2v-2"/>',
  },
  plan: {
    label: 'Plan',
    title: 'Plan & business case',
    icon: '<path d="M4 5h16v15H4z"/><path d="M4 9h16M8 3v4M16 3v4"/><path d="M8 13h3M8 16h6"/>',
  },
  market: {
    label: 'Market',
    title: 'Shareholder view',
    icon: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  },
  excel: {
    label: 'Excel',
    title: 'Excel round trip',
    icon: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h7"/>',
  },
  // NXT-02: the M6 modules (stub screens until SCN-03, QNT-05, BMK-04 and TEN-05 build them).
  builder: {
    label: 'Builder',
    title: 'Scenario builder',
    icon: '<path d="M4 20h16M6 16l8-8 3 3-8 8H6z"/><path d="M14 8l2-2 3 3-2 2"/>',
  },
  quant: {
    label: 'Quant',
    title: 'Quant lab',
    icon: '<path d="M4 20V4M4 20h16"/><circle cx="9" cy="14" r="1.2"/><circle cx="13" cy="10" r="1.2"/><circle cx="17" cy="7" r="1.2"/><path d="M7 17c4-1 8-5 11-11"/>',
  },
  benchmarks: {
    label: 'Benchmarks',
    title: 'Market benchmarks',
    icon: '<path d="M5 20V10M10 20V5M15 20v-7M20 20V8"/><path d="M3 20h18"/>',
  },
  data: {
    label: 'Data',
    title: 'Tenant data',
    icon: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  },
  // MUS-03: scenario memory and decision journal.
  journal: {
    label: 'Journal',
    title: 'Decision journal',
    icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  },
  // STU-01: the evidence studies (network, devices, licences, leaseback, footprint).
  studies: {
    label: 'Infra modeling studies',
    title: 'Infra modeling studies',
    wrap: true,
    icon: '<path d="M9 3h6M10 3v5.5L5 19a1.5 1.5 0 0 0 1.4 2h11.2a1.5 1.5 0 0 0 1.4-2l-5-10.5V3"/><path d="M8 15h8"/>',
  },
};

/** Tool icons of the top bar (prototype `ICONS.search`, `ICONS.sun`). */
export const TOOL_ICONS = {
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  tour: '<circle cx="12" cy="12" r="9"/><path d="M12 8v.01M11 11h1v5h1"/>',
} as const;

/** A 24-unit stroke icon drawn with `currentColor` (the rail and the buttons tint it). */
export function Icon({ paths }: { paths: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: paths }}
    />
  );
}

/** Path of a module screen: `/:tenant/:scenario/:module`. */
export const modulePath = (tenant: string, scenario: string, module: ModuleId): string =>
  `/${encodeURIComponent(tenant)}/${encodeURIComponent(scenario)}/${module}`;

/**
 * The rail in three bands (STU-01): the plan itself, the evidence behind it (studies, quant, market, data), and the
 * working tools. A divider sits between bands; every module is in exactly one.
 */
export const RAIL_BANDS = [
  { id: 'plan', modules: ['cockpit', 'baseline', 'wizard', 'levers', 'vps', 'path', 'plan'] },
  { id: 'evidence', modules: ['studies', 'sourcing', 'quant', 'benchmarks', 'market', 'data'] },
  { id: 'tools', modules: ['builder', 'excel', 'journal'] },
] as const satisfies readonly { id: string; modules: readonly ModuleId[] }[];

/** The rail's order: the bands, top to bottom. */
export const RAIL_ORDER: readonly ModuleId[] = RAIL_BANDS.flatMap((b) => b.modules);

/** The rail's items, in band order. */
export function railItems(tenant: string, scenario: string): RailItem[] {
  return RAIL_BANDS.flatMap((band) => band.modules.map((id) => ({ band: band.id, id }))).map(({ band, id }) => ({
    group: band,
    id,
    label: MODULE_COPY[id].label,
    ...(MODULE_COPY[id].wrap ? { wrap: true } : {}),
    icon: <Icon paths={MODULE_COPY[id].icon} />,
    href: modulePath(tenant, scenario, id),
  }));
}
