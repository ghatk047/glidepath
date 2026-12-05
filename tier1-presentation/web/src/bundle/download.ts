import { ApiError } from '@glidepath/api-contract';

/** Hands a JSON text to the browser as a file download. */
export function saveJson(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** `<slug>-glidepath-bundle.json`: the file name of an exported bundle. */
export const bundleFilename = (slug: string): string => `${slug}-glidepath-bundle.json`;

/** The text of a picked file (jsdom has no `File.text`, so fall back to a reader). */
export function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('Could not read the file.'));
    r.readAsText(file);
  });
}

/** Tier 2's problem text (`detail`) for an API error, else the error's message, else `fallback`. */
export const errorText = (e: unknown, fallback: string): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : fallback;
