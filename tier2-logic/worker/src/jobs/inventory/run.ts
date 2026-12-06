/**
 * INV-01 `excel.inventory`: reads one dropped file from the tenant's `imports` bucket, recognises its kind (or takes the
 * person's), matches the columns, aggregates to members (counts only: no person-level row is kept) and writes the preview.
 * The aggregated members wait in the bucket for the save (`members.json`). Nothing reaches the tenant's data here.
 */
import {
  getInventoryImport,
  countInventoryMembers,
  updateInventoryImport,
} from '@glidepath/data-access';
import type { InventoryImportPatch, InventoryImportRecord } from '@glidepath/data-access';
import {
  COLUMN_CATALOG,
  MAX_SOURCE_ROWS,
  OVER_CAP_MESSAGE,
  aggregate,
  detectKind,
  fieldsOf,
  listedRejections,
  mapColumns,
  rowsOf,
} from '@glidepath/domain';
import type { InventoryKind, JsonValue } from '@glidepath/domain';
import { TabularFormatError, readTabular } from '@glidepath/excel';
import type { TabularSheet } from '@glidepath/excel';
import type { JobContext } from '../../runtime';
import type { InventoryDeps } from './deps';
import { InventoryJobError, membersKey } from './types';
import type { InventoryPayload, InventoryStageName } from './types';

export type InventoryJobContext = Pick<JobContext<InventoryPayload>, 'tenantId' | 'userId' | 'withTenant' | 'payload'>;

export interface InventoryJobResult {
  readonly importId: string;
  readonly status: 'ready' | 'failed';
}

const encoder = new TextEncoder();
const oneLine = (s: string, max = 300): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

type JsonObject = { readonly [key: string]: JsonValue };

/** What a failure is shown as: title and detail, one line each. */
export function describeInventoryFailure(err: unknown): { code: string; title: string; detail: string } {
  if (err instanceof InventoryJobError) return { code: err.code, title: err.title, detail: oneLine(err.detail) };
  if (err instanceof TabularFormatError) return { code: 'bad_file', title: 'The file could not be read', detail: oneLine(err.reason) };
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return { code: 'failed', title: 'The file could not be checked', detail: oneLine(text) || 'failed' };
}

/** The sheet that looks most like data of a kind: the preset kind's best match, else the best detected score. */
function pickSheet(sheets: readonly TabularSheet[], preset: InventoryKind | null): { sheet: TabularSheet; score: number } {
  let best: { sheet: TabularSheet; score: number } | null = null;
  for (const sheet of sheets) {
    if (sheet.rows.length === 0) continue;
    const score = preset === null ? detectKind(sheet.headers).score : scoreOf(preset, sheet.headers);
    if (best === null || score > best.score) best = { sheet, score };
  }
  if (best === null) throw new InventoryJobError('empty', 'The file has no rows', 'Add a header row and at least one data row, then drop it again.');
  return best;
}

const scoreOf = (kind: InventoryKind, headers: readonly string[]): number => {
  const req = fieldsOf(kind).filter((f) => f.required);
  const m = mapColumns(kind, headers);
  return req.length === 0 ? 0 : (req.length - m.missing.length) / req.length;
};

/**
 * Handler (INV-01). Stages, each visible on the import as `preview.stage`: `read` (the file from the bucket), `detect` (its
 * kind), `check` (columns matched, rows aggregated, preview written). A failure ends the import `failed` with a title and
 * detail; the handler resolves. A person's `mapping` (field → column) and `kind` on the row win over what is detected.
 */
export async function runInventoryImport(ctx: InventoryJobContext, deps: InventoryDeps): Promise<InventoryJobResult> {
  const importId = ctx.payload.importId;
  const patch = (p: InventoryImportPatch): Promise<InventoryImportRecord | null> => ctx.withTenant((tx) => updateInventoryImport(tx, importId, p));
  const stage = (s: InventoryStageName, extra: JsonObject = {}): Promise<InventoryImportRecord | null> => patch({ status: 'reading', preview: { stage: s, ...extra } });

  const row = await ctx.withTenant((tx) => getInventoryImport(tx, importId));
  if (row === null) throw new InventoryJobError('not_found', 'Not found', `No import ${importId} in this tenant.`);
  if (row.status !== 'queued' && row.status !== 'ready') return { importId, status: row.status === 'failed' ? 'failed' : 'ready' };
  if (row.object_key === null) throw new InventoryJobError('gone', 'The file is gone', 'The file was already saved or discarded. Drop it again.');

  try {
    await stage('read');
    const objects = deps.objects({ tenantId: ctx.tenantId, userId: ctx.userId });
    const found = await objects.get('imports', row.object_key);
    if (found === null) throw new InventoryJobError('gone', 'The file is gone', 'The file expired before it was read. Drop it again.');
    const content = await readTabular(row.file_name, found.bytes, { maxRows: MAX_SOURCE_ROWS });
    if (content.truncated) throw new InventoryJobError('too_many_rows', 'Too many rows', `The file has more than ${MAX_SOURCE_ROWS.toLocaleString('en-US')} rows. ${OVER_CAP_MESSAGE}`);

    await stage('detect');
    const preset = row.kind;
    const { sheet, score } = pickSheet(content.sheets, preset);
    const detected = detectKind(sheet.headers);
    const kind: InventoryKind | null = preset ?? detected.kind;
    if (kind === null) {
      // not recognised: the person picks (the sheet shows the five kinds); nothing is aggregated yet
      await patch({
        status: 'ready',
        preview: { stage: 'check', sheet: sheet.name, headers: [...sheet.headers], score: detected.score, matched: [], missing: [], rows: sheet.rows.length },
      });
      return { importId, status: 'ready' };
    }

    await stage('check', { sheet: sheet.name });
    const override = Object.fromEntries(Object.entries(row.mapping).filter((e): e is [string, string] => typeof e[1] === 'string'));
    const mapped = mapColumns(kind, sheet.headers, override);
    const fields = COLUMN_CATALOG[kind].fields;
    const base: Record<string, JsonValue> = {
      stage: 'check',
      sheet: sheet.name,
      headers: [...sheet.headers],
      score: preset === null ? detected.score : score,
      matched: mapped.mapping.map((m) => ({ column: m.column, field: m.field, auto: m.auto })),
      missing: [...mapped.missing],
      fields: fields.map((f) => ({ id: f.id, label: f.label, required: f.required })),
      rows: sheet.rows.length,
    };
    if (mapped.missing.length > 0) {
      await patch({ status: 'ready', kind, preview: base });
      return { importId, status: 'ready' };
    }
    const agg = aggregate(kind, rowsOf(mapped, sheet.headers, sheet.rows), { planYear: deps.now().getUTCFullYear() });
    if (agg.overCap) throw new InventoryJobError('over_cap', 'Too many rows after grouping', OVER_CAP_MESSAGE);
    const replaces = await ctx.withTenant((tx) => countInventoryMembers(tx, kind));
    await objects.put('imports', membersKey(importId), encoder.encode(JSON.stringify({ kind, members: agg.members })), { contentType: 'application/json' });
    await patch({
      status: 'ready',
      kind,
      preview: {
        ...base,
        kept: agg.kept,
        members: agg.members.length,
        rejected: listedRejections(agg.rejected).map((r) => ({ row: r.row, reason: r.reason })),
        rejectedCount: agg.rejected.length,
        totals: { ...agg.totals },
        replaces,
      },
      error: null,
    });
    return { importId, status: 'ready' };
  } catch (err) {
    const f = describeInventoryFailure(err);
    deps.log('inventory import failed', { importId, code: f.code });
    await patch({ status: 'failed', error: { title: f.title, detail: f.detail }, preview: { stage: 'failed', code: f.code } });
    return { importId, status: 'failed' };
  }
}
