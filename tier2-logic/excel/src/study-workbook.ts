import ExcelJS from 'exceljs';
import { LOCATIONS, LOCATION_TODAY, MAX_MEMBERS, fieldsOf, inventoryHash } from '@glidepath/domain';
import type { InvMember, InventoryKind } from '@glidepath/domain';
import { EDITABLE_FILL, HEADER_FILL } from './build';

/**
 * UAT-08: the downloadable workbook of one study's data (docs/architecture/13_study_data.md section 3.1). Pure: no IO,
 * no clock. Sheets: Summary, Data (Footprint: Channels), read-only extras, README, hidden _meta. `writeWorkbook` turns
 * the result into bytes. Every sheet other than Data starts with a one-cell title row, so the inventory importer, which
 * reads the first row as headers, cannot mistake any of them for the data sheet.
 */

type Cell = string | number | null;

type StudyCellValue = number | string | null;

/**
 * The fields of the contract's `StudyDataView` that the study workbook reads. Structural, so the excel package does
 * not import the contract and the server passes the contract value straight in.
 */
export interface StudyViewLike {
  readonly study: string;
  readonly source?: string | undefined;
  readonly asOf?: number | undefined;
  readonly columns: readonly { readonly id: string; readonly label: string; readonly unit: string; readonly total: boolean }[];
  readonly groups: readonly {
    readonly id: string;
    readonly label: string;
    readonly values: Readonly<Record<string, StudyCellValue>>;
    readonly lines: readonly {
      readonly label: string;
      readonly sub?: string | undefined;
      readonly values: Readonly<Record<string, StudyCellValue>>;
    }[];
  }[];
  readonly totals: Readonly<Record<string, StudyCellValue>>;
  readonly tiles: readonly { readonly id: string; readonly label: string; readonly value: number; readonly unit: string }[];
  readonly reconcile: {
    readonly measure: { readonly id: string; readonly label: string; readonly unit: string };
    readonly itemised: number;
    readonly model: { readonly ids: readonly string[]; readonly label: string; readonly value: number } | null;
    readonly remainder: number | null;
    readonly note: string | null;
  };
  /** Footprint: names the model cells the tenant's model lacks (their Heads are not editable). */
  readonly warnings?: readonly string[] | undefined;
}

export interface StudyWorkbookData {
  readonly kind: InventoryKind | null;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly (string | number | null)[])[];
  readonly extras: readonly { name: string; headers: string[]; rows: (string | number | null)[][] }[];
  readonly meta: Record<string, string | number>;
}

/** The inventory kind an upload of each study replaces (section 1.1); Footprint has none. */
const EDITABLE_KIND: Readonly<Record<string, InventoryKind | null>> = { tel: 'site', dev: 'asset', lic: 'licence', slb: 'asset', loc: null };

const STUDY_TITLE: Readonly<Record<string, string>> = { tel: 'Network', dev: 'Devices', lic: 'Licences', slb: 'Leaseback', loc: 'Footprint' };

/** Header row of the Footprint `Channels` sheet; `parseFootprintChannels` finds its columns by these. */
export const CHANNEL_HEADERS = ['Channel', 'Location', 'Model cell', 'Heads', 'Editable'] as const;
/** The Footprint cells that are inputs; the other channels are derived in the model. */
export const FOOTPRINT_INPUTS = ['hc.us', 'hc.gcc'] as const;

const COUNT_FIELDS: ReadonlySet<string> = new Set(['count', 'owned', 'users']);
const MONEY_FIELDS: ReadonlySet<string> = new Set(['unit_cost', 'monthly', 'nbv', 'tax_wdv', 'unit_price', 'install', 'circuit_monthly']);
/** Site fields that live on each circuit of a site, by the circuit's attribute name. */
const CIRCUIT_ATTR: Readonly<Record<string, string>> = {
  carrier: 'carrier',
  tech: 'tech',
  circuit_mbps: 'mbps',
  circuit_monthly: 'monthly',
  term_end: 'term_end',
};

/** An attribute as the cell of a field: counts as integers, money to the cent, flags as yes/no. */
function cellOf(field: string, v: unknown): Cell {
  if (typeof v === 'number' && Number.isFinite(v)) {
    if (COUNT_FIELDS.has(field)) return Math.round(v);
    if (MONEY_FIELDS.has(field)) return Math.round(v * 100) / 100;
    return v;
  }
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return typeof v === 'string' && v !== '' ? v : null;
}

const headersOf = (kind: InventoryKind): string[] => fieldsOf(kind).map((f) => f.label);

const memberRows = (kind: InventoryKind, members: readonly InvMember[]): Cell[][] =>
  members.map((m) => fieldsOf(kind).map((f) => cellOf(f.id, m.attrs[f.id])));

/**
 * One row per circuit (a site without circuits gets one row with blank circuit columns). A sample site that carries a
 * `weight` (how many sites it stands for) is written that many times as `<id>-01`, `<id>-02`, ... when the result stays
 * within the member cap; otherwise once, and `unweighted` says by how much the sites fall short.
 */
function siteRows(members: readonly InvMember[]): { rows: Cell[][]; unweighted: number } {
  const copiesOf = (m: InvMember): number => (typeof m.attrs.weight === 'number' ? Math.max(1, Math.round(m.attrs.weight)) : 1);
  const expand = members.reduce((n, m) => n + copiesOf(m), 0) <= MAX_MEMBERS;
  const unweighted = expand ? 1 : Math.max(...members.map(copiesOf));
  const rows: Cell[][] = [];
  for (const m of members) {
    const copies = expand ? copiesOf(m) : 1;
    const circuits = Array.isArray(m.attrs.circuits) && m.attrs.circuits.length > 0 ? m.attrs.circuits : [null];
    for (let i = 1; i <= copies; i++) {
      const id = copies === 1 ? m.key : `${m.key}-${String(i).padStart(2, '0')}`;
      for (const raw of circuits) {
        const circuit = raw as Readonly<Record<string, unknown>> | null;
        rows.push(
          fieldsOf('site').map((f) => {
            if (f.id === 'id') return id;
            const attr = CIRCUIT_ATTR[f.id];
            return cellOf(f.id, attr === undefined ? m.attrs[f.id] : circuit?.[attr]);
          }),
        );
      }
    }
  }
  return { rows, unweighted };
}

type Extra = StudyWorkbookData['extras'][number];

const pricesSheet = (offers: readonly InvMember[]): Extra => ({ name: 'Prices', headers: headersOf('offer'), rows: memberRows('offer', offers) });

const usageSheet = (segments: readonly InvMember[]): Extra => ({
  name: 'Usage',
  headers: ['Publisher', 'Needs', 'Active users', 'Inactive users'],
  rows: segments.map((m) => [
    cellOf('publisher', m.attrs.publisher),
    (Array.isArray(m.attrs.needs) ? m.attrs.needs : [])
      .map((n) => {
        const need = n as { product?: unknown; edition?: unknown };
        return `${String(need.product)}:${String(need.edition)}`;
      })
      .join(' + '),
    cellOf('active', m.attrs.active),
    cellOf('inactive', m.attrs.inactive),
  ]),
});

/**
 * The effective members of a study as the Data sheet: `columns.json` labels as headers, so an upload maps by itself.
 * `meta` holds what follows from the members; the caller adds `scenarioId` and `exportedAt`. Footprint has no member
 * rows: its Channels sheet is built from the view by `buildStudyWorkbook`.
 */
export function studyDataRows(study: string, members: Readonly<Partial<Record<InventoryKind, readonly InvMember[]>>>): StudyWorkbookData {
  const kind = EDITABLE_KIND[study] ?? null;
  if (kind === null) return { kind, headers: [...CHANNEL_HEADERS], rows: [], extras: [], meta: { study } };
  const own = members[kind] ?? [];
  const meta: Record<string, string | number> = { study, membersHash: inventoryHash(own) };
  let rows: Cell[][];
  if (kind === 'site') {
    const sites = siteRows(own);
    rows = sites.rows;
    if (sites.unweighted > 1) meta.siteWeight = sites.unweighted;
  } else rows = memberRows(kind, own);
  const extras = study === 'tel' ? [pricesSheet(members.offer ?? [])] : study === 'lic' ? [usageSheet(members.usage ?? [])] : [];
  return { kind, headers: headersOf(kind), rows, extras, meta };
}

// ---------------------------------------------------------------------------------- sheets

const NUMBER_FORMAT: Readonly<Record<string, string>> = {
  count: '#,##0',
  fte: '#,##0.0',
  usd_m: '#,##0.0',
  usd: '#,##0',
  years: '0.0',
  mbps: '#,##0',
  pct: '0.0%',
};

const solid = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function titleRow(ws: ExcelJS.Worksheet, text: string): void {
  ws.addRow([text]).font = { bold: true, size: 14 };
}

function headerRow(ws: ExcelJS.Worksheet, headers: readonly string[]): ExcelJS.Row {
  const row = ws.addRow([...headers]);
  row.eachCell((c) => {
    c.font = { bold: true };
    c.fill = solid(HEADER_FILL);
  });
  return row;
}

const widths = (ws: ExcelJS.Worksheet, n: number, width: number): void => {
  for (let i = 1; i <= n; i++) ws.getColumn(i).width = width;
};

/** Locked, no password (as in the model export). */
const protect = (ws: ExcelJS.Worksheet): void => void ws.protect('', {});

function put(cell: ExcelJS.Cell, value: Cell, unit: string): void {
  cell.value = value;
  const format = NUMBER_FORMAT[unit];
  if (format !== undefined) cell.numFmt = format;
}

function putFormula(cell: ExcelJS.Cell, formula: string, result: number, unit: string): void {
  cell.value = { formula, result };
  const format = NUMBER_FORMAT[unit];
  if (format !== undefined) cell.numFmt = format;
}

/** `SUM(...)` over cell addresses, nested so that no call passes Excel's 255-argument limit. */
function sumOf(addresses: readonly string[]): string {
  if (addresses.length <= 255) return `SUM(${addresses.join(',')})`;
  const parts: string[] = [];
  for (let i = 0; i < addresses.length; i += 255) parts.push(`SUM(${addresses.slice(i, i + 255).join(',')})`);
  return sumOf(parts);
}

function summarySheet(wb: ExcelJS.Workbook, view: StudyViewLike): void {
  const ws = wb.addWorksheet('Summary');
  titleRow(ws, `${STUDY_TITLE[view.study] ?? view.study} summary`);
  ws.addRow([]);
  headerRow(ws, view.tiles.map((t) => t.label));
  const tiles = ws.addRow([]);
  view.tiles.forEach((t, i) => put(tiles.getCell(i + 1), t.value, t.unit));
  ws.addRow([]);
  headerRow(ws, ['Group', 'Line', ...view.columns.map((c) => c.label)]);

  const groupRows: number[] = [];
  for (const g of view.groups) {
    const row = ws.addRow([g.label]);
    row.font = { bold: true };
    groupRows.push(row.number);
    const first = row.number + 1;
    for (const l of g.lines) {
      const line = ws.addRow([null, l.sub === undefined ? l.label : `${l.label} (${l.sub})`]);
      view.columns.forEach((c, i) => put(line.getCell(i + 3), l.values[c.id] ?? '–', c.unit));
    }
    view.columns.forEach((c, i) => {
      const cell = row.getCell(i + 3);
      const value = g.values[c.id] ?? '–';
      if (c.total && typeof value === 'number' && g.lines.length > 0) {
        const col = ws.getColumn(i + 3).letter;
        putFormula(cell, `SUM(${col}${first}:${col}${row.number + g.lines.length})`, value, c.unit);
      } else put(cell, value, c.unit);
    });
  }

  const total = ws.addRow(['Total']);
  total.font = { bold: true };
  view.columns.forEach((c, i) => {
    const cell = total.getCell(i + 3);
    const value = view.totals[c.id] ?? '–';
    if (c.total && typeof value === 'number' && groupRows.length > 0) {
      const col = ws.getColumn(i + 3).letter;
      putFormula(cell, sumOf(groupRows.map((n) => `${col}${n}`)), value, c.unit);
    } else put(cell, value, c.unit);
  });

  const { measure, itemised, model, remainder, note } = view.reconcile;
  ws.addRow([]);
  headerRow(ws, ['Reconciliation', measure.label]);
  const itemisedRow = ws.addRow(['Itemised']);
  // The total of the measure's column; a measure with no column of its own is written as the number.
  const at = view.columns.findIndex((c) => c.total && c.id === measure.id);
  const columnTotal = view.totals[measure.id];
  if (at >= 0 && typeof columnTotal === 'number' && Math.abs(columnTotal - itemised) <= 1e-9 * Math.max(1, Math.abs(itemised))) {
    putFormula(itemisedRow.getCell(2), `${ws.getColumn(at + 3).letter}${total.number}`, itemised, measure.unit);
  } else put(itemisedRow.getCell(2), itemised, measure.unit);
  if (model !== null) {
    const modelRow = ws.addRow([`Model value: ${model.label}`, null, model.ids.join(' + ')]);
    put(modelRow.getCell(2), model.value, measure.unit);
    const rest = ws.addRow(['Not itemised']);
    putFormula(rest.getCell(2), `B${modelRow.number}-B${itemisedRow.number}`, remainder ?? model.value - itemised, measure.unit);
  }
  if (note !== null) ws.addRow([note]);

  widths(ws, view.columns.length + 2, 16);
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 32;
  protect(ws);
}

function dataSheet(wb: ExcelJS.Workbook, data: StudyWorkbookData): void {
  const ws = wb.addWorksheet('Data', { views: [{ state: 'frozen', ySplit: 1 }] });
  headerRow(ws, data.headers);
  for (const values of data.rows) {
    const row = ws.addRow([...values]);
    for (let i = 1; i <= data.headers.length; i++) row.getCell(i).fill = solid(EDITABLE_FILL);
  }
  widths(ws, data.headers.length, 18);
}

const channelLabel = (channel: string): string => channel.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** One row per model cell of today's heads: the view's group of the channel's first location. */
function channelSheet(wb: ExcelJS.Workbook, view: StudyViewLike): void {
  const ws = wb.addWorksheet('Channels', { views: [{ state: 'frozen', ySplit: 1 }] });
  headerRow(ws, CHANNEL_HEADERS);
  const headsColumn = view.columns.find((c) => c.id === 'heads') ?? view.columns.find((c) => c.unit === 'fte' || c.unit === 'count');
  for (const [channel, cellId] of Object.entries(LOCATION_TODAY)) {
    const location = LOCATIONS.find((l) => l.channel === channel);
    const group = view.groups.find((g) => g.id === location?.id || g.label === location?.label);
    const value = headsColumn === undefined ? undefined : group?.values[headsColumn.id];
    // Family splits leave float noise on a channel's sum.
    const heads = typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : null;
    const inModel = !(view.warnings ?? []).some((w) => w.startsWith(`${cellId} is not in the model`));
    // No figure in the view: never offer a cell that an unedited upload would write.
    const editable = inModel && heads !== null && (FOOTPRINT_INPUTS as readonly string[]).includes(cellId);
    const row = ws.addRow([channelLabel(channel), location?.label ?? '', cellId, heads ?? 0, editable ? 'Yes' : 'No']);
    if (editable) {
      const cell = row.getCell(CHANNEL_HEADERS.indexOf('Heads') + 1);
      cell.fill = solid(EDITABLE_FILL);
      cell.protection = { locked: false };
    }
  }
  widths(ws, CHANNEL_HEADERS.length, 22);
  protect(ws);
}

function byFamily(view: StudyViewLike): Extra {
  return {
    name: 'By family',
    headers: ['Location', 'Role family', ...view.columns.map((c) => c.label)],
    rows: view.groups.flatMap((g) => g.lines.map((l) => [g.label, l.label, ...view.columns.map((c) => l.values[c.id] ?? null)])),
  };
}

function extraSheet(wb: ExcelJS.Workbook, extra: Extra): void {
  const ws = wb.addWorksheet(extra.name);
  titleRow(ws, `${extra.name} (read-only)`);
  headerRow(ws, extra.headers);
  for (const values of extra.rows) ws.addRow([...values]);
  widths(ws, extra.headers.length, 18);
  protect(ws);
}

function readmeSheet(wb: ExcelJS.Workbook, view: StudyViewLike, data: StudyWorkbookData): void {
  const ws = wb.addWorksheet('README');
  const title = STUDY_TITLE[view.study] ?? view.study;
  titleRow(ws, 'How to use this file');
  const lines =
    data.kind === null
      ? [
          `This is the ${title} data behind the card.`,
          'Edit the yellow Heads cells on the Channels sheet.',
          'Keep the header row and the Model cell column as they are.',
          'The other channels and sheets are read-only.',
          `Upload the file on the ${title} card.`,
        ]
      : [
          `This is the ${title} data behind the card.`,
          'Edit the Data sheet. The other sheets are read-only.',
          'Keep the header row of the Data sheet as it is.',
          'Rows you delete are removed.',
          ...(data.kind === 'asset' ? ['Leave Net book value and Tax value blank to have them worked out.'] : []),
          `Upload the file on the ${title} card.`,
        ];
  const weight = data.meta.siteWeight;
  if (weight !== undefined) lines.push(`Sample sites stand for about ${weight}× more.`);
  for (const line of lines) ws.addRow([line]);
  ws.getColumn(1).width = 80;
  protect(ws);
}

function metaSheet(wb: ExcelJS.Workbook, view: StudyViewLike, data: StudyWorkbookData): void {
  const ws = wb.addWorksheet('_meta', { state: 'hidden' });
  headerRow(ws, ['field', 'value']);
  const meta: Record<string, string | number | undefined> = { study: view.study, source: view.source, asOf: view.asOf, ...data.meta };
  for (const [field, value] of Object.entries(meta)) if (value !== undefined) ws.addRow([field, value]);
  widths(ws, 2, 24);
  protect(ws);
}

/** The study workbook (section 3.1). Footprint (`data.kind === null`) has Channels and By family in place of Data. */
export function buildStudyWorkbook(view: StudyViewLike, data: StudyWorkbookData): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  summarySheet(wb, view);
  if (data.kind === null) channelSheet(wb, view);
  else dataSheet(wb, data);
  for (const extra of data.kind === null ? [byFamily(view), ...data.extras] : data.extras) extraSheet(wb, extra);
  readmeSheet(wb, view, data);
  metaSheet(wb, view, data);
  return wb;
}
