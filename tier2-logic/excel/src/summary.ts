import ExcelJS from 'exceljs';

/**
 * UAT-03: a quick look at a spreadsheet a user uploads in the onboarding wizard (application inventory, end-user
 * computing, hardware, data centre, other cost items): per sheet the header row, the data row count and a few sample
 * rows, cells as text. Pure: bytes in, summary out (no IO). It reads any .xlsx or .csv; it does not map columns to the
 * model. The asset importer (TCO-04) will read the same files properly and can replace this behind the server's
 * `UploadSummarizer` port.
 */

export type TabularFormat = 'xlsx' | 'csv';

export interface TabularSheetSummary {
  readonly name: string;
  /** Non-empty rows after the header row. */
  readonly rows: number;
  /** Columns of the widest row. */
  readonly columns: number;
  readonly headers: readonly string[];
  readonly sample: readonly (readonly string[])[];
}

export interface TabularSummary {
  readonly name: string;
  readonly format: TabularFormat;
  readonly bytes: number;
  readonly sheets: readonly TabularSheetSummary[];
  /** Sheets, columns or rows were left out of the summary, or cell text was cut. */
  readonly truncated: boolean;
}

/** How much of a file the summary shows. Prompt-size limits, not business values. */
export interface SummaryLimits {
  readonly maxSheets: number;
  readonly maxColumns: number;
  readonly sampleRows: number;
  readonly maxCellChars: number;
}

export const DEFAULT_SUMMARY_LIMITS: SummaryLimits = { maxSheets: 10, maxColumns: 40, sampleRows: 5, maxCellChars: 80 };

/** The file is not a readable .xlsx or .csv. `reason` is one line for the user. */
export class TabularFormatError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'TabularFormatError';
  }
}

/** `xlsx` / `csv` from the file name, or null for anything else. */
export function tabularFormatOf(fileName: string): TabularFormat | null {
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  const ext = m?.[1]?.toLowerCase();
  return ext === 'xlsx' ? 'xlsx' : ext === 'csv' ? 'csv' : null;
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

const isZip = (b: Uint8Array): boolean => b.length >= 4 && ZIP_MAGIC.every((x, i) => b[i] === x);

/**
 * The cheap check of an upload, without parsing it (safe on the request path): the name says .xlsx or .csv, the file is
 * not empty, an .xlsx starts like a zip archive, a .csv is UTF-8 text with no NUL byte. Returns the format, or throws
 * TabularFormatError. `summarizeTabular` (heavier: it reads the whole workbook) still refuses a damaged workbook.
 */
export function checkTabular(fileName: string, bytes: Uint8Array): TabularFormat {
  const format = tabularFormatOf(fileName);
  if (format === null) throw new TabularFormatError('Only .xlsx and .csv files are accepted.');
  if (bytes.length === 0) throw new TabularFormatError('The file is empty.');
  if (format === 'xlsx' && !isZip(bytes)) throw new TabularFormatError('The file is not a valid .xlsx workbook.');
  if (format === 'csv') csvText(bytes);
  return format;
}

function csvText(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new TabularFormatError('The file is not a text .csv file.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TabularFormatError('The .csv file is not UTF-8 text. Save it again as CSV UTF-8 and retry.');
  }
}

/** Summarise `bytes`, a file named `fileName` (.xlsx or .csv). Throws TabularFormatError when it cannot be read. */
export async function summarizeTabular(
  fileName: string,
  bytes: Uint8Array,
  limits: SummaryLimits = DEFAULT_SUMMARY_LIMITS,
): Promise<TabularSummary> {
  const format = checkTabular(fileName, bytes);
  const cut = { truncated: false };
  const sheets = format === 'xlsx' ? await xlsxSheets(bytes, limits, cut) : [csvSheet(fileName, bytes, limits, cut)];
  return { name: fileName, format, bytes: bytes.length, sheets, truncated: cut.truncated };
}

/** Cell text, one line, at most `max` characters. */
function cellText(v: unknown, max: number, cut: { truncated: boolean }): string {
  const s = String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (s.length <= max) return s;
  cut.truncated = true;
  return `${s.slice(0, max - 1)}…`;
}

/** Header, row count and sample of a table given as rows of raw cell values (empty rows already dropped). */
function sheetOf(name: string, rows: readonly (readonly unknown[])[], limits: SummaryLimits, cut: { truncated: boolean }): TabularSheetSummary {
  const columns = rows.reduce((n, r) => Math.max(n, r.length), 0);
  if (columns > limits.maxColumns) cut.truncated = true;
  const width = Math.min(columns, limits.maxColumns);
  const line = (r: readonly unknown[]): string[] => Array.from({ length: width }, (_, i) => cellText(r[i], limits.maxCellChars, cut));
  const [head, ...data] = rows;
  if (data.length > limits.sampleRows) cut.truncated = true;
  return {
    name: cellText(name, limits.maxCellChars, cut),
    rows: data.length,
    columns,
    headers: head ? line(head) : [],
    sample: data.slice(0, limits.sampleRows).map(line),
  };
}

const nonEmpty = (r: readonly unknown[]): boolean => r.some((v) => String(v ?? '').trim() !== '');

async function xlsxSheets(bytes: Uint8Array, limits: SummaryLimits, cut: { truncated: boolean }): Promise<TabularSheetSummary[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new TabularFormatError('The workbook could not be read. Save it again as .xlsx and retry.');
  }
  if (wb.worksheets.length > limits.maxSheets) cut.truncated = true;
  return wb.worksheets.slice(0, limits.maxSheets).map((ws) => {
    const rows: unknown[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: unknown[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cells[col - 1] = cell.text;
      });
      if (nonEmpty(cells)) rows.push(cells);
    });
    return sheetOf(ws.name, rows, limits, cut);
  });
}

/** RFC 4180 records with the delimiter guessed from the first line (comma, semicolon or tab). */
export function parseCsv(text: string): string[][] {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const);
  const delimiter = counts.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  return records;
}

function csvSheet(fileName: string, bytes: Uint8Array, limits: SummaryLimits, cut: { truncated: boolean }): TabularSheetSummary {
  const text = csvText(bytes);
  const rows = parseCsv(text.replace(/^\uFEFF/, '')).filter(nonEmpty);
  return sheetOf(fileName.replace(/\.csv$/i, ''), rows, limits, cut);
}

// ---------------------------------------------------------------------------------- INV-01: the rows themselves

/** One sheet read whole: its header row and every data row as text. */
export interface TabularSheet {
  readonly name: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface ReadTabularOptions {
  /** Data rows kept per sheet; more sets `truncated` (the importer refuses such a file). */
  readonly maxRows: number;
}

export interface TabularContent {
  readonly sheets: readonly TabularSheet[];
  readonly truncated: boolean;
}

/**
 * INV-01: every sheet of an .xlsx, or the one sheet of a .csv, as text (header row, then data rows; empty rows dropped,
 * every row as wide as the header). Pure: bytes in, rows out. Throws TabularFormatError when it cannot be read.
 */
export async function readTabular(fileName: string, bytes: Uint8Array, options: ReadTabularOptions): Promise<TabularContent> {
  const format = checkTabular(fileName, bytes);
  const cut = { truncated: false };
  const sheets: TabularSheet[] = [];
  const add = (name: string, raw: readonly (readonly unknown[])[]): void => {
    const [head, ...data] = raw;
    if (head === undefined) return;
    const width = raw.reduce((n, r) => Math.max(n, r.length), 0);
    const line = (r: readonly unknown[]): string[] => Array.from({ length: width }, (_, i) => String(r[i] ?? '').replace(/[\r\n\t]+/g, ' ').trim());
    if (data.length > options.maxRows) cut.truncated = true;
    sheets.push({ name, headers: line(head), rows: data.slice(0, options.maxRows).map(line) });
  };
  if (format === 'csv') {
    add(fileName.replace(/\.csv$/i, ''), parseCsv(csvText(bytes).replace(/^\uFEFF/, '')).filter(nonEmpty));
  } else {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    } catch {
      throw new TabularFormatError('The workbook could not be read. Save it again as .xlsx and retry.');
    }
    for (const ws of wb.worksheets) {
      const rows: unknown[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const cells: unknown[] = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => {
          cells[col - 1] = cell.text;
        });
        if (nonEmpty(cells)) rows.push(cells);
      });
      add(ws.name, rows);
    }
  }
  return { sheets, truncated: cut.truncated };
}
