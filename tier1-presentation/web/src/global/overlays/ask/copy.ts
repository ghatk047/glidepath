import type { AskStage, AskStatus } from '@glidepath/api-contract';

/** The id of ⌘K's last row; no registry id looks like it. */
export const ASK_ROW_ID = 'ask:model';
/** Words a question needs before ⌘K offers to ask it (or it ends with a question mark). */
export const ASK_MIN_WORDS = 3;

/** ⌘K offers "Ask the model" when the query reads as a question: three or more words, or a trailing `?`. */
export function askQualifies(query: string): boolean {
  const q = query.trim();
  if (q === '') return false;
  return q.endsWith('?') || q.split(/\s+/).length >= ASK_MIN_WORDS;
}

/** Plain words for the stages of a running ask (the job's `stage`). */
export const STAGE_COPY: Readonly<Record<AskStage | 'queued', string>> = {
  queued: 'Waiting for the worker',
  context: 'Reading the model',
  model: 'Asking Claude',
  validate: 'Checking against the model',
  preview: 'Previewing on the engine',
  done: 'Done',
  failed: 'Failed',
};

const k = (n: number): number => Math.round(n / 1000);
const MIN_FROM_S = 120;
/** `~10–40 s`, or minutes once the upper end is two minutes or more. */
const timeText = (low: number, high: number): string =>
  high >= MIN_FROM_S ? `~${Math.max(1, Math.round(low / 60))}–${Math.round(high / 60)} min` : low === high ? `~${high} s` : `~${low}–${high} s`;
/** `~8–20k tokens`; plain numbers under a thousand. */
const tokenText = (low: number, high: number): string =>
  high < 1000 ? `~${high} tokens` : low < 1000 || k(low) === k(high) ? `~${k(high)}k tokens` : `~${k(low)}–${k(high)}k tokens`;

/**
 * The chip beside the Ask button: tier 2's time and token estimate, plus "your Claude plan" on the Claude Code provider.
 * Recorded replies say so. It is a label; nothing here blocks a question.
 */
export function askChip(status: AskStatus | null): string {
  if (status === null) return 'Estimating…';
  const e = status.estimate;
  if (status.fixture) return 'Recorded';
  return `${timeText(e.seconds.low, e.seconds.high)} · ${tokenText(e.tokens.low, e.tokens.high)}${status.provider === 'claude-cli' ? ' · your Claude plan' : ''}`;
}
