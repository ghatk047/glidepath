import type { UploadRef } from '@glidepath/ai';
import { ONBOARDING_UPLOAD_MAX_FILES, type OnboardingUpload } from '@glidepath/api-contract';
import { checkTabular, TabularFormatError, tabularFormatOf } from '@glidepath/excel';
import { ApiError } from '../../app/problem';
import { safeFileName } from '../excel/routes';

/**
 * UAT-03: the spreadsheets of the onboarding wizard ("Have files that help?"). `POST /api/onboarding` sends them in its
 * body; before any tenant exists tier 2 checks each one cheaply (size against IMPORT_MAX_BYTES; type .xlsx or .csv by
 * name and content: a zip archive, or UTF-8 text). After the tenant is created the files go to its object store
 * (`imports` bucket, `onboarding/` prefix, RLS per tenant) and the request the brew drafts for names them (`UploadRef`).
 *
 * No workbook is parsed here: reading a large workbook takes seconds and hundreds of MB, so the worker's brew reads and
 * summarises the stored files (`summarizeUploads` in the generate job). That summarizer is the seam the asset importer
 * (TCO-04) replaces.
 */
export interface OnboardingUploadDeps {
  /** Largest file accepted, bytes (IMPORT_MAX_BYTES, clamped to the object store's cap). */
  maxBytes: number;
}

/** A checked upload: its bytes, where it is stored and how the request names it. */
export interface CheckedUpload {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly ref: UploadRef;
}

const CONTENT_TYPE = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv' } as const;

/** Room for the JSON around the files (answers, invites, names): a request bound, not a business value. */
const REQUEST_OVERHEAD_BYTES = 1024 * 1024;

/** The largest `POST /api/onboarding` body worth reading: every file at the cap, in base64, plus the rest of the JSON. */
export const maxRequestBytes = (maxFileBytes: number): number =>
  Math.ceil((maxFileBytes * 4) / 3) * ONBOARDING_UPLOAD_MAX_FILES + REQUEST_OVERHEAD_BYTES;

/** Where upload `i` (0-based) of the wizard is kept in the new tenant's `imports` bucket. */
export const onboardingUploadKey = (i: number, name: string): string => `onboarding/${i + 1}-${safeFileName(name)}`;

/** Decodes and checks the wizard's uploads; any refusal is a 4xx naming the file. Nothing is stored. */
export function checkUploads(uploads: readonly OnboardingUpload[] | undefined, deps: OnboardingUploadDeps): CheckedUpload[] {
  const out: CheckedUpload[] = [];
  for (const [i, u] of (uploads ?? []).entries()) {
    if (tabularFormatOf(u.name) === null) {
      throw new ApiError({ status: 415, title: 'Unsupported media type', detail: `${u.name}: only .xlsx and .csv files are accepted.` });
    }
    // base64 length bounds the decoded size: refuse an oversized file before decoding it
    if (Math.floor((u.contentBase64.length * 3) / 4) - 2 > deps.maxBytes) throw tooLarge(u.name, deps.maxBytes);
    const bytes = new Uint8Array(Buffer.from(u.contentBase64, 'base64'));
    if (bytes.byteLength > deps.maxBytes) throw tooLarge(u.name, deps.maxBytes);
    let format: 'xlsx' | 'csv';
    try {
      format = checkTabular(u.name, bytes);
    } catch (err) {
      if (err instanceof TabularFormatError) throw new ApiError({ status: 422, title: 'Unprocessable file', detail: `${u.name}: ${err.reason}` });
      throw err;
    }
    out.push({
      bytes,
      contentType: CONTENT_TYPE[format],
      ref: { name: u.name, kind: u.kind, format, bytes: bytes.byteLength, key: onboardingUploadKey(i, u.name) },
    });
  }
  return out;
}

const tooLarge = (name: string, max: number): ApiError =>
  new ApiError({
    status: 413,
    title: 'Payload too large',
    detail: `${name} is larger than the ${max} byte limit. Upload a smaller file or one sheet at a time.`,
  });
