/**
 * UAT-09 (docs/architecture/13_study_data.md sections 3.2-3.4): upload, delta, apply and discard of a study's workbook.
 * Network, Devices, Licences and Leaseback go through the inventory import (same row, same `excel.inventory` job, same
 * save through `replaceInventory` → `applyChangeset`). Footprint edits model inputs: the file is parsed here, kept as one
 * small object in the tenant's `imports` bucket, and applied into the caller's draft (`applyIntoDraft`).
 */
import { randomUUID } from 'node:crypto';
import {
  StudyDataEditRequest,
  StudyImport,
  StudyImportApplyRequest,
  StudyImportApplyResponse,
  StudyImportParams,
  StudyImportRequest,
  StudyDataParams,
  StudyScenarioQuery,
  problemTypes,
} from '@glidepath/api-contract';
import type { StudyDelta, StudyId } from '@glidepath/api-contract';
import { getInventoryImport, replaceInventory } from '@glidepath/data-access';
import type { InventoryImportRecord } from '@glidepath/data-access';
import { ChangesetConflictError, MAX_SOURCE_ROWS } from '@glidepath/domain';
import type { Change, InventoryKind } from '@glidepath/domain';
import { TabularFormatError, parseFootprintChannels, readTabular } from '@glidepath/excel';
import { SolverError, editStudyData, footprintDelta, studyDataDelta } from '@glidepath/solvers';
import type { Context, Hono } from 'hono';
import type { UserId } from '@glidepath/api-contract';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { importMaxBytes } from '../excel/limits';
import { BundleError } from '../read/bundle';
import { pinnedModel } from '../write/support';
import { applyInventoryImport, checkedMembers, decodeUpload, discardInventoryImport, startInventoryImport, toImport } from '../inventory/routes';
import type { InventoryRoutesDeps } from '../inventory/routes';
import { checked } from '../read/mappers';
import { guarded } from '../write/errors';
import { afterCommit } from '../write/hub';
import { applyIntoDraft, intoDraftContext } from '../write/into-draft';
import { LruModelCache } from '../write/model-cache';
import { scenarioCells, studyInput } from './context';
import type { ScenarioCells } from './context';

const PRIVATE = { 'cache-control': 'private, no-cache', vary: 'Cookie' } as const;
const NO_IMPORT = 'No such import for this study. Drop the file again.';
/** Rejected rows a delta lists (the contract's cap). */
const LISTED = 20;
/** Heads within this are the same (family splits leave float noise on a channel's sum). */
const HEADS_TOL = 1e-6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The inventory kind an upload on a card replaces; Footprint has none. */
const EDITABLE: Readonly<Record<StudyId, InventoryKind | null>> = { tel: 'site', dev: 'asset', lic: 'licence', slb: 'asset', loc: null };

/** The Footprint upload as stored. */
interface HeadsUpload {
  readonly id: string;
  readonly fileName: string;
  readonly values: Partial<Record<'hc.us' | 'hc.gcc', number>>;
  readonly errors: readonly string[];
  readonly status: 'ready' | 'failed' | 'applied' | 'discarded';
}

const headsKey = (id: string): string => `study/loc/${id}.json`;

const invalid = (detail: string): ApiError => new ApiError({ status: 422, title: 'Validation failed', detail, type: problemTypes.validation });

const answer = (study: StudyId, over: { id: string; status: StudyImport['status']; fileName: string; delta?: StudyDelta | null; missing?: string[]; error?: { title: string; detail: string } | null }): StudyImport =>
  checked('study import', StudyImport, { study, delta: null, missing: [], error: null, ...over });

const NO_ROWS = { title: 'No row could be read', detail: 'Every row was rejected or removed. Use the downloaded sheet.' };

export function registerStudyImportRoutes(app: Hono<AppEnv>, deps: InventoryRoutesDeps): void {
  const cells = scenarioCells(deps.specBundle);
  const cache = new LruModelCache();
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  const store = (c: Context<AppEnv>) => deps.objects({ tenantId: c.get('tenant').tenantId as string, userId: c.get('tenant').userId as string });

  /** The inventory import behind a study's id: 404 when it is not one of the kind this study replaces. */
  async function rowOf(c: Context<AppEnv>, study: StudyId, id: string): Promise<InventoryImportRecord> {
    const row = await getInventoryImport(c.get('tenant').tx, id);
    if (row === null || row.kind !== EDITABLE[study]) throw ApiError.notFound(NO_IMPORT);
    return row;
  }

  async function headsOf(c: Context<AppEnv>, id: string): Promise<HeadsUpload> {
    const found = UUID.test(id) ? await store(c).get('imports', headsKey(id)) : null;
    if (found === null) throw ApiError.notFound(NO_IMPORT);
    return JSON.parse(new TextDecoder().decode(found.bytes)) as HeadsUpload;
  }

  const putHeads = async (c: Context<AppEnv>, doc: HeadsUpload): Promise<void> => {
    await store(c).put('imports', headsKey(doc.id), new TextEncoder().encode(JSON.stringify(doc)), { contentType: 'application/json' });
  };

  const headsAnswer = (doc: HeadsUpload, delta: StudyDelta | null = null): StudyImport =>
    answer('loc', {
      id: doc.id,
      status: doc.status,
      fileName: doc.fileName,
      delta,
      error: doc.status === 'failed' ? { title: 'The heads could not be read', detail: doc.errors.join('; ') } : null,
    });

  /** Study headcounts into the caller's draft: the answer of the apply, or the 409 of a plan that moved meanwhile. */
  async function saveHeads(c: Context<AppEnv>, scenarioId: string, scenario: ScenarioCells, values: Readonly<Record<string, number>>, note: string, clientRequestId: string, nothing: string) {
    const t = c.get('tenant');
    const changes: Change[] = [];
    for (const [key, value] of Object.entries(values)) {
      const from = scenario.valueOf(key, '');
      if (from === undefined || Math.abs(value - from) <= HEADS_TOL) continue;
      changes.push({ target: 'variable', key, member_key: '', op: 'set', new_value: value });
    }
    if (changes.length === 0) throw invalid(nothing);
    const ctx = await intoDraftContext(t.tx, t, { specBundle: deps.specBundle, cache });
    // Out-of-range heads are refused by applyChangeset (422); a plan that moved meanwhile is a 409.
    let into;
    try {
      into = await applyIntoDraft(ctx, { scenarioId, baseVersion: scenario.version, changes, note, clientRequestId });
    } catch (err) {
      if (!(err instanceof ChangesetConflictError)) throw err;
      const body = { type: problemTypes.versionConflict, title: 'Conflict', status: 409, detail: 'The plan changed meanwhile. Try again on the latest version.', instance: c.req.path, conflict: true, serverVersion: err.serverVersion };
      return new Response(JSON.stringify(body), { status: 409, headers: { 'content-type': 'application/problem+json' } });
    }
    const hub = deps.hub;
    if (hub) afterCommit(c, () => into.notice(hub));
    return { changesetIds: [into.res.changesetId], scenarioId: into.scenarioId, ...(into.res.forkedFrom === undefined ? {} : { forkedFrom: into.res.forkedFrom }) };
  }

  /** The import as it stands, with the delta of a checked one against the data the card shows on the scenario. */
  async function inventoryAnswer(c: Context<AppEnv>, study: StudyId, row: InventoryImportRecord, scenarioId: string): Promise<StudyImport> {
    const { tx } = c.get('tenant');
    const scenario = await cells(tx, scenarioId);
    const seen = toImport(row);
    const base = { id: row.id, fileName: row.file_name };
    if (row.status === 'queued' || row.status === 'reading') return answer(study, { ...base, status: 'checking' });
    if (row.status === 'failed') return answer(study, { ...base, status: 'failed', error: seen.error });
    if (row.status === 'applied' || row.status === 'discarded') return answer(study, { ...base, status: row.status });
    if (seen.missing.length > 0) {
      return answer(study, { ...base, status: 'failed', missing: seen.missing, error: { title: 'Use the downloaded sheet: columns missing', detail: `Missing: ${seen.missing.join(', ')}` } });
    }
    const { members } = await checkedMembers(c, deps, row);
    if (members.length === 0) return answer(study, { ...base, status: 'failed', error: NO_ROWS });
    const input = await studyInput(tx, study, scenario, { now });
    const rejected = { count: seen.preview?.rejectedCount ?? 0, first: (seen.preview?.rejected ?? []).slice(0, LISTED) };
    return answer(study, { ...base, status: 'ready', delta: studyDataDelta(input, members, rejected) });
  }

  app.post('/api/t/:tenant/studies/:study/data/imports', (c) =>
    guarded(c, async () => {
      const { study } = StudyDataParams.parse(c.req.param());
      const req = StudyImportRequest.parse(await c.req.json());
      const { tx } = c.get('tenant');
      await cells(tx, req.scenarioId);
      const kind = EDITABLE[study];
      if (kind !== null) {
        const row = await startInventoryImport(c, deps, { name: req.name, contentBase64: req.contentBase64, kind });
        return c.json(answer(study, { id: row.id, status: 'checking', fileName: row.file_name }), 202, PRIVATE);
      }
      const { bytes } = decodeUpload(req.name, req.contentBase64, deps.maxUploadBytes ?? importMaxBytes());
      let parsed: ReturnType<typeof parseFootprintChannels>;
      try {
        parsed = parseFootprintChannels(await readTabular(req.name, bytes, { maxRows: MAX_SOURCE_ROWS }));
      } catch (err) {
        if (err instanceof TabularFormatError) throw new ApiError({ status: 422, title: 'Unprocessable file', detail: `${req.name}: ${err.reason}` });
        throw err;
      }
      // Any error rejects the file: the values read may be only part of what the person edited.
      const doc: HeadsUpload = { id: newId(), fileName: req.name.slice(0, 200), values: parsed.errors.length > 0 ? {} : parsed.values, errors: parsed.errors, status: parsed.errors.length > 0 ? 'failed' : 'ready' };
      await putHeads(c, doc);
      return c.json(headsAnswer(doc), 202, PRIVATE);
    }),
  );

  app.get('/api/t/:tenant/studies/:study/data/imports/:id', (c) =>
    guarded(c, async () => {
      const { study, id } = StudyImportParams.parse(c.req.param());
      const { scenarioId } = StudyScenarioQuery.parse(c.req.query());
      if (EDITABLE[study] !== null) return c.json(await inventoryAnswer(c, study, await rowOf(c, study, id), scenarioId), 200, PRIVATE);
      const { tx } = c.get('tenant');
      const scenario = await cells(tx, scenarioId);
      const doc = await headsOf(c, id);
      const delta = doc.status === 'ready' ? footprintDelta(await studyInput(tx, 'loc', scenario, { now }), doc.values as Record<'hc.us' | 'hc.gcc', number>) : null;
      return c.json(headsAnswer(doc, delta), 200, PRIVATE);
    }),
  );

  app.post('/api/t/:tenant/studies/:study/data/imports/:id/apply', (c) =>
    guarded(c, async () => {
      const { study, id } = StudyImportParams.parse(c.req.param());
      const { scenarioId, clientRequestId } = StudyImportApplyRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const scenario = await cells(t.tx, scenarioId);
      const done = (body: unknown) => c.json(checked('study import apply', StudyImportApplyResponse, body), 200, PRIVATE);

      if (EDITABLE[study] !== null) {
        const row = await rowOf(c, study, id);
        if ((await checkedMembers(c, deps, row)).members.length === 0) throw invalid(NO_ROWS.detail);
        // Tenant data: the scenario does not change.
        const res = await applyInventoryImport(c, deps, row, clientRequestId, { requireChange: true });
        return done({ changesetIds: [res.changesetId], scenarioId });
      }

      const doc = await headsOf(c, id);
      if (doc.status !== 'ready') throw invalid(doc.status === 'applied' ? 'This file was already saved.' : doc.status === 'discarded' ? 'This file was discarded.' : doc.errors.join('; '));
      const saved = await saveHeads(c, scenarioId, scenario, doc.values, `study-data:loc ${doc.fileName}`, clientRequestId, 'This file matches the plan: nothing to save.');
      if (saved instanceof Response) return saved;
      await putHeads(c, { ...doc, status: 'applied' });
      return done(saved);
    }),
  );

  // UAT-11: one figure typed over on a card. Inventory studies save the rows behind it; Footprint saves a model input.
  app.post('/api/t/:tenant/studies/:study/data/edit', (c) =>
    guarded(c, async () => {
      const { study } = StudyDataParams.parse(c.req.param());
      const { scenarioId, clientRequestId, group, line, column, value } = StudyDataEditRequest.parse(await c.req.json());
      const t = c.get('tenant');
      const scenario = await cells(t.tx, scenarioId);
      const done = (body: unknown) => c.json(checked('study data edit', StudyImportApplyResponse, body), 200, PRIVATE);
      const input = await studyInput(t.tx, study, scenario, { now });
      let edit: ReturnType<typeof editStudyData>;
      try {
        edit = editStudyData(input, { group, column, value, ...(line === undefined ? {} : { line }) });
      } catch (err) {
        if (err instanceof SolverError) throw invalid(err.message);
        throw err;
      }
      const same = 'That is the figure held now: nothing to save.';
      if (edit.target === 'inputs') {
        const saved = await saveHeads(c, scenarioId, scenario, edit.values, `study-data:${study} ${group} ${column}`, clientRequestId, same);
        return saved instanceof Response ? saved : done(saved);
      }
      const pin = await pinnedModel(t.tx, t.tenantId);
      const bundle = await deps.specBundle(pin.semver);
      if (!bundle) throw new BundleError(`no spec bundle for model version ${pin.semver}`);
      const res = await replaceInventory(t.tx, { kind: edit.kind, members: edit.members, fileName: `edited ${group} ${column}`.slice(0, 200), actor: t.userId as string as UserId, bundle, clientRequestId });
      if (res.changesetId === null) throw invalid(same);
      return done({ changesetIds: [res.changesetId], scenarioId });
    }),
  );

  app.post('/api/t/:tenant/studies/:study/data/imports/:id/discard', (c) =>
    guarded(c, async () => {
      const { study, id } = StudyImportParams.parse(c.req.param());
      if (EDITABLE[study] !== null) {
        const row = await discardInventoryImport(c, deps, await rowOf(c, study, id));
        return c.json(answer(study, { id: row.id, status: 'discarded', fileName: row.file_name }), 200, PRIVATE);
      }
      const doc = await headsOf(c, id);
      if (doc.status === 'applied' || doc.status === 'discarded') throw invalid(`This file was ${doc.status === 'applied' ? 'already saved' : 'discarded'}.`);
      await store(c).delete('imports', headsKey(doc.id));
      return c.json(headsAnswer({ ...doc, status: 'discarded' }), 200, PRIVATE);
    }),
  );
}
