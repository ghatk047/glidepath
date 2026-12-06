import type {
  BundleResponse,
  ChangeRecord,
  ChangesetHistoryResponse,
  ChangesetOrigin,
} from '@glidepath/api-contract';
import { EM_DASH } from '@glidepath/ui/format';
import type { EditChange } from '@glidepath/ui/overlays/palette';
import { formatFor } from '../../bind';
import type { MergedNotice, PendingConflict } from '../../commit';

/**
 * Tray rows from tier 2's changeset history (`GET /scenarios/:id/changesets`), newest first as
 * sent. Only changesets tier 2 reports as `applied` are listed (reverted and rejected ones are
 * not in effect); one row per stored change. Values are shown as tier 2 stored them, formatted
 * by the variable's unit from the bundle. Nothing is computed.
 */

/** Who made a changeset when tier 2 names no person. UX copy. */
const ORIGIN_WHO: Readonly<Record<ChangesetOrigin, string>> = {
  ui: 'You',
  excel_import: 'Excel',
  api: 'API',
  solver: 'Solver',
  ai_reconfig: 'AI',
  market_refresh: 'Market',
  seed: 'Seed',
};

export interface ChangeLabels {
  /** The bundle the labels and units come from. */
  bundle: BundleResponse | undefined;
  /** The viewer's user id: their own changes read "You". */
  me: string | undefined;
}

type Described = Pick<ChangeRecord, 'target' | 'key' | 'oldValue' | 'newValue'> & {
  member: string;
};

function describe(change: Described, bundle: BundleResponse | undefined) {
  const def =
    change.target === 'variable'
      ? bundle?.variables.find((v) => v.id === change.key)
      : change.target === 'override'
        ? bundle?.nodes.find((n) => n.id === change.key)
        : undefined;
  const label = def?.label ?? change.key;
  const what = change.member ? `${label} · ${change.member}` : label;
  const step = def && 'step' in def ? def.step : undefined;
  const show = formatFor(undefined, def?.unit, step, def?.percentScale);
  const text = (v: unknown): string => {
    if (v === null || v === undefined) return EM_DASH;
    if (typeof v === 'number') return Number.isFinite(v) ? show(v) : String(v);
    if (typeof v === 'string' || typeof v === 'boolean') return String(v);
    return JSON.stringify(v);
  };
  return { what, from: text(change.oldValue), to: text(change.newValue) };
}

/** The label tier 2's bundle gives a changed cell (`Label · member`), else its id. */
export function cellLabel(
  change: { target: string; key: string; member: string },
  bundle: BundleResponse | undefined,
): string {
  return describe(
    {
      target: change.target as ChangeRecord['target'],
      key: change.key,
      member: change.member,
      oldValue: null,
      newValue: null,
    },
    bundle,
  ).what;
}

/** One cell's value as the bundle's unit shows it. */
export function cellValueText(
  change: { target: string; key: string; member: string },
  value: unknown,
  bundle: BundleResponse | undefined,
): string {
  return describe(
    {
      target: change.target as ChangeRecord['target'],
      key: change.key,
      member: change.member,
      oldValue: null,
      newValue: value as ChangeRecord['newValue'],
    },
    bundle,
  ).to;
}

const NAME_FALLBACK = 'Someone';
const names = (authors: readonly { name: string }[]): string =>
  authors.length === 0 ? NAME_FALLBACK : authors.map((a) => a.name).join(' and ');
const labelList = (labels: readonly string[]): string =>
  labels.length <= 2 ? labels.join(' and ') : `${labels[0]!} and ${String(labels.length - 1)} more`;

/** "Joe changed Net target. Merged." (a stale save went through on the new version). */
export function mergedToast(merged: MergedNotice, bundle: BundleResponse | undefined): string {
  const labels = [...new Set(merged.changes.map((c) => cellLabel(c, bundle)))];
  const what = labels.length === 0 ? 'this scenario' : labelList(labels);
  return `${names(merged.authors)} changed ${what}. Merged.`;
}

/** Toast for a changeset someone else committed on this scenario (WS `changeset` with an author). */
export function othersChangeToast(m: {
  author?: { name: string } | null | undefined;
  changeCount?: number | undefined;
  tenantDefaults?: boolean | undefined;
}): string | null {
  if (!m.author) return null;
  if (m.tenantDefaults === true) return `${m.author.name} updated the baseline`;
  if (m.changeCount === undefined) return `${m.author.name} changed this scenario`;
  return `${m.author.name} changed ${String(m.changeCount)} ${m.changeCount === 1 ? 'input' : 'inputs'}`;
}

const clock = (at: string): string => {
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? at
    : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/** Lines of the conflict card: "Joe set Net target to $120M at 10:42. Yours: $130M." */
export function conflictLines(
  conflict: PendingConflict,
  bundle: BundleResponse | undefined,
): { id: string; text: string }[] {
  return (conflict.overlaps ?? []).map((o) => ({
    id: `${o.key}:${o.member}`,
    text: `${o.by?.name ?? NAME_FALLBACK} set ${cellLabel(o, bundle)} to ${cellValueText(o, o.theirs, bundle)} at ${clock(o.at)}. Yours: ${cellValueText(o, o.mine, bundle)}.`,
  }));
}

/** Title of the conflict card. */
export function conflictTitle(conflict: PendingConflict): string {
  const who =
    conflict.overlaps === null
      ? names(conflict.authors)
      : names([
          ...new Map(
            conflict.overlaps.flatMap((o) => (o.by ? [[o.by.id, o.by] as const] : [])),
          ).values(),
        ]);
  return conflict.overlaps === null
    ? `${who} saved changes to this scenario first. Your edit is on hold.`
    : `${who} changed the same numbers. Your edit is on hold.`;
}

export function editChanges(
  pages: readonly ChangesetHistoryResponse[] | undefined,
  { bundle, me }: ChangeLabels,
): EditChange[] {
  const rows: EditChange[] = [];
  for (const page of pages ?? []) {
    for (const cs of page.changesets) {
      if (cs.status !== 'applied') continue;
      const who =
        me !== undefined && cs.createdBy === me
          ? ORIGIN_WHO.ui
          : (cs.createdByName ?? ORIGIN_WHO[cs.origin]);
      for (const change of cs.changes) {
        rows.push({ id: `${cs.id}:${String(change.seq)}`, who, ...describe(change, bundle) });
      }
    }
  }
  return rows;
}
