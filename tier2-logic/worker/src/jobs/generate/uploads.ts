import { UploadRef, UploadSummary } from '@glidepath/ai';
import { summarizeTabular, TabularFormatError } from '@glidepath/excel';

/**
 * UAT-03: the brew's look at the spreadsheets uploaded in the onboarding wizard. The server checks type and size and
 * stores each file in the tenant's `imports` bucket; the request names it (`UploadRef`). Here, off the request path,
 * each file is read and summarised (sheets, headers, row counts, a sample) for the prompts.
 *
 * `UploadSummarizer` is the seam for the asset importer (TCO-04), which can map the same files into the model.
 */
export type UploadSummarizer = (file: { name: string; kind: string; bytes: Uint8Array }) => Promise<UploadSummary>;

export const defaultUploadSummarizer: UploadSummarizer = async ({ name, kind, bytes }) =>
  UploadSummary.parse({ ...(await summarizeTabular(name, bytes)), kind });

const unread = (ref: UploadRef, error: string): UploadSummary => ({
  name: ref.name,
  kind: ref.kind,
  format: ref.format,
  bytes: ref.bytes,
  sheets: [],
  truncated: false,
  error,
});

/**
 * The summaries of the request's uploads, in order. An entry that is already a summary (a request kept by an older
 * run) is used as it is; a reference is read from the store and summarised. A file that is gone or cannot be read is
 * still listed, with `error`, so the prompt can say so; entries that are neither are dropped.
 */
export async function summarizeUploads(
  given: readonly unknown[] | undefined,
  read: (key: string) => Promise<Uint8Array | null>,
  summarize: UploadSummarizer = defaultUploadSummarizer,
): Promise<UploadSummary[]> {
  const out: UploadSummary[] = [];
  for (const entry of given ?? []) {
    const ready = UploadSummary.safeParse(entry);
    if (ready.success) {
      out.push(ready.data);
      continue;
    }
    const ref = UploadRef.safeParse(entry);
    if (!ref.success) continue;
    const bytes = await read(ref.data.key);
    if (bytes === null) {
      out.push(unread(ref.data, 'The uploaded file is no longer stored.'));
      continue;
    }
    try {
      out.push(await summarize({ name: ref.data.name, kind: ref.data.kind, bytes }));
    } catch (err) {
      if (err instanceof TabularFormatError) out.push(unread(ref.data, err.reason));
      else throw err;
    }
  }
  return out;
}
