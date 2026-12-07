/**
 * UAT-09 (docs/architecture/13_study_data.md sections 2 and 3.1): the data behind a study card and its Excel download.
 * Both are reads of the effective dataset: the tenant's rows, else the labelled sample, else the model's own cells.
 */
import { StudyDataParams, LocationPlanParams, StudyDataViewQuery, StudyScenarioQuery, StudyWorkbook } from '@glidepath/api-contract';
import { buildStudyWorkbook, studyDataRows, writeWorkbook } from '@glidepath/excel';
import { effectiveMembers } from '@glidepath/solvers';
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
 * The sample's book and tax values are worked out, not facts: they stay blank in the sheet, so the importer works them
 * out again from the count and price the person edited. A tenant's own figures are written as they are.
 */
function blankBookValues(members: Members): Members {
  if (members.asset === undefined) return members;
  return { ...members, asset: members.asset.map((m) => ({ ...m, attrs: Object.fromEntries(Object.entries(m.attrs).filter(([k]) => k !== 'nbv' && k !== 'tax_wdv')) })) };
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

  app.get('/api/t/:tenant/studies/:study/data/workbook', async (c) => {
    const { tenant, study } = StudyDataParams.parse(c.req.param());
    const { scenarioId } = StudyScenarioQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const cells = await deps.cells(tx, scenarioId);
    const input = await studyInput(tx, study, cells, { now });
    const view = await viewOf(tx, input);
    const effective = effectiveMembers(input);
    const data = studyDataRows(study, effective.source === 'sample' ? blankBookValues(effective.members) : effective.members);
    const at = now().toISOString();
    const workbook = buildStudyWorkbook(view, { ...data, meta: { ...data.meta, scenarioId, exportedAt: at } });
    const body = { fileName: `${tenant}-${study}-${at.slice(0, 10)}.xlsx`, contentBase64: Buffer.from(await writeWorkbook(workbook)).toString('base64') };
    return c.json(checked('study workbook', StudyWorkbook, body), 200, PRIVATE);
  });
}
