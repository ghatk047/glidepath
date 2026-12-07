import { norm, parseNumber } from '@glidepath/domain';
import { CHANNEL_HEADERS, FOOTPRINT_INPUTS } from './study-workbook';
import type { TabularContent } from './summary';

/**
 * UAT-08: the upload of the Footprint workbook (docs/architecture/13_study_data.md section 3.2). Reads the Channels
 * sheet and returns the heads of the two inputs (`hc.us`, `hc.gcc`); derived channels and rows marked not editable are
 * ignored. Ranges are the engine's to check. Pure.
 */
export function parseFootprintChannels(content: TabularContent): { values: Partial<Record<'hc.us' | 'hc.gcc', number>>; errors: string[] } {
  const [, , cellHeader, headsHeader, editableHeader] = CHANNEL_HEADERS;
  const values: Partial<Record<'hc.us' | 'hc.gcc', number>> = {};
  const errors: string[] = [];
  const column = (headers: readonly string[], name: string): number => headers.findIndex((h) => norm(h) === norm(name));
  // By its headers, not its name: a Channels sheet saved as .csv takes the file's name.
  const sheet = content.sheets.find((s) => column(s.headers, cellHeader) >= 0 && column(s.headers, headsHeader) >= 0);
  if (sheet === undefined) return { values, errors: [`No Channels sheet with "${cellHeader}" and "${headsHeader}" columns. Use the downloaded file.`] };
  const idAt = column(sheet.headers, cellHeader);
  const headsAt = column(sheet.headers, headsHeader);
  const editableAt = column(sheet.headers, editableHeader);
  const seen = new Set<string>();
  for (const row of sheet.rows) {
    const id = FOOTPRINT_INPUTS.find((v) => v === (row[idAt] ?? '').trim());
    if (id === undefined || (editableAt >= 0 && norm(row[editableAt] ?? '') === 'no')) continue;
    if (seen.has(id)) {
      delete values[id];
      errors.push(`${id} appears more than once`);
      continue;
    }
    seen.add(id);
    const raw = (row[headsAt] ?? '').trim();
    const heads = parseNumber(raw);
    if (raw === '') errors.push(`${id}: Heads is blank`);
    else if (!Number.isFinite(heads)) errors.push(`${id}: Heads "${raw}" is not a number`);
    else if (heads < 0) errors.push(`${id}: Heads ${raw} is below 0`);
    else values[id] = heads;
  }
  if (seen.size === 0) errors.push(`No editable row for ${FOOTPRINT_INPUTS.join(' or ')}`);
  return { values, errors };
}
