import { AI_SECRET_ENV } from '@glidepath/ai';

/**
 * Keeps secrets out of anything stored or logged. The provider keys (OPENROUTER_API_KEY, ANTHROPIC_API_KEY) and the Claude
 * sign-in token (CLAUDE_CODE_OAUTH_TOKEN, from `claude setup-token`; not an API key) are read
 * from the environment and handed to the model client only; an error that happens to carry it (a proxy echoing a header, say) is scrubbed before it reaches a job row.
 */
export const REDACTED = '[redacted]';

/** Environment variables whose values are secrets: every AI provider key (`AI_SECRET_ENV` of `@glidepath/ai`). */
export const SECRET_ENV = AI_SECRET_ENV;

export function secretsOf(env: Readonly<Record<string, string | undefined>>): string[] {
  return SECRET_ENV.map((k) => env[k]?.trim() ?? '').filter((v) => v.length > 0);
}

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join(REDACTED);
  return out;
}

/** The message of an unknown thrown value, scrubbed. Names the error class, never a stack. */
export function safeMessage(err: unknown, secrets: readonly string[]): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return redact(text, secrets);
}
