/**
 * UAT-09 (docs/architecture/13_study_data.md sections 2 and 3.1): the data behind a study card and its Excel download.
 * Both are reads of the effective dataset: the tenant's rows, else the labelled sample, else the model's own cells.
 */
import { StudyDataParams, LocationPlanParams, StudyDataLines, StudyDataLinesQuery, StudyDataViewQuery, StudyScenarioQuery, StudyWorkbook } from '@glidepath/api-contract';
import { buildStudyWorkbook, studyDataRows, writeWorkbook } from '@glidepath/excel';
import { ASSET_CLASSES } from '@glidepath/domain';
import { effectiveMembers, studyDataLines } from '@glidepath/solvers';
import type { Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { checked } from '../read/mappers';
import { studyInput, viewOf } from './context';
import type { CellsSource } from './context';

type Members = ReturnType<typeof effectiveMembers>['members'];

const PRIVATE = { 'cache-control': 'private, no-cache', vary: 'Cookie' } as const;

function splitOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw ApiError.badRequest('The role split is not valid JSON.');
  }
}

/**
 * A book or tax value this close to the straight-line figure was worked out, not typed. The same tolerance as the upload
 * delta's for money (a cent, or one part in a million), so a blanked value never reads as a change.
 */
const SAME_REL = 1e-6;
const SAME_ABS = 0.005;

/**
 * Book and tax values that were worked out (the sample's always; an imported blank cell) stay blank in the sheet, so the
 * importer works them out again from the count and price the person edited. A tenant's own figures are written as they are.
 */
function bookValuesToType(members: Members, sample: boolean, planYear: number): Members {
  if (members.asset === undefined) return members;
  const classes = new Map(ASSET_CLASSES.map((c) => [c.id, c]));
  return {
    ...members,
    asset: members.asset.map((m) => {
      const { class: cls, year, count, unit_cost: price } = m.attrs;
      const lives = classes.get(String(cls));
      const workedOut = (key: string): boolean => {
        if (sample) return true;
        const value = m.attrs[key];
        if (typeof value !== 'number' || lives === undefined || typeof year !== 'number' || typeof count !== 'number' || typeof price !== 'number') return false;
        const life = key === 'nbv' ? lives.book_life : lives.tax_life;
        const straight = count * price * Math.max(0, 1 - Math.max(0, planYear - year) / life);
        return Math.abs(value - straight) <= Math.max(SAME_ABS, SAME_REL * straight);
      };
      return { ...m, attrs: Object.fromEntries(Object.entries(m.attrs).filter(([k]) => (k !== 'nbv' && k !== 'tax_wdv') || !workedOut(k))) };
    }),
  };
}

export function registerStudyDataRoutes(app: Hono<AppEnv>, deps: { cells: CellsSource; now?: () => Date }): void {
  const now = deps.now ?? (() => new Date());

  // A GET, so a read-only member may see the data (the write guard refuses a viewer's POST).
  app.get('/api/t/:tenant/studies/:study/data/view', async (c) => {
    const { study } = StudyDataParams.parse(c.req.param());
    const query = StudyDataViewQuery.parse(c.req.query());
    const split = query.split === undefined ? undefined : LocationPlanParams.shape.split.parse(splitOf(query.split));
    const { tx } = c.get('tenant');
    const cells = await deps.cells(tx, query.scenarioId);
    const input = await studyInput(tx, study, cells, { now, ...(split === undefined ? {} : { split }) });
    return c.json(await viewOf(tx, input), 200, PRIVATE);
  });

  // UAT-11: the flat list behind a large estate, searched and paged here.
  app.get('/api/t/:tenant/studies/:study/data/lines', async (c) => {
    const { study } = StudyDataParams.parse(c.req.param());
    const { scenarioId, q, page } = StudyDataLinesQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const input = await studyInput(tx, study, await deps.cells(tx, scenarioId), { now });
    const body = studyDataLines(input, { ...(q === undefined ? {} : { q }), ...(page === undefined ? {} : { page }) });
    return c.json(checked('study data lines', StudyDataLines, body), 200, PRIVATE);
  });

  app.get('/api/t/:tenant/studies/:study/data/workbook', async (c) => {
    const { tenant, study } = StudyDataParams.parse(c.req.param());
    const { scenarioId } = StudyScenarioQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const cells = await deps.cells(tx, scenarioId);
    const input = await studyInput(tx, study, cells, { now });
    const view = await viewOf(tx, input);
    const effective = effectiveMembers(input);
    const data = studyDataRows(study, bookValuesToType(effective.members, effective.source === 'sample', now().getUTCFullYear()));
    const at = now().toISOString();
    const workbook = buildStudyWorkbook(view, { ...data, meta: { ...data.meta, scenarioId, exportedAt: at } });
    const body = { fileName: `${tenant}-${study}-${at.slice(0, 10)}.xlsx`, contentBase64: Buffer.from(await writeWorkbook(workbook)).toString('base64') };
    return c.json(checked('study workbook', StudyWorkbook, body), 200, PRIVATE);
  });
}
