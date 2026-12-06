import type { OnboardingUpload } from '@glidepath/api-contract';
import type { PickedFile } from './store';

/** Bytes per `String.fromCharCode` call: keeps the argument list well under engine limits. */
const CHUNK = 0x8000;

/** Base64 of a file's bytes (the contract's `contentBase64`). */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

/** The files step's picks as the request's `uploads` (UAT-03). Tier 2 checks size and type. */
export async function uploadsOf(files: readonly PickedFile[]): Promise<OnboardingUpload[]> {
  return Promise.all(files.map(async (f) => ({ name: f.file.name, kind: f.kind, contentBase64: await fileToBase64(f.file) })));
}
