/**
 * The prose guard (ASK-01): the model never states a number to the user. A summary that holds a digit, a currency or
 * percent sign, or a number word is dropped whole (not edited), and the drop is audited.
 */

const NUMBER_WORDS =
  'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|percent|half|quarter|dozen';
/** Also: unicode digits, fractions and currency signs. */
const NUMBERISH = new RegExp(`[0-9\\p{N}$\\u20AC\\u00A3\\u00A5%]|\\b(${NUMBER_WORDS})\\b`, 'iu');

/** True when `text` states or hints at a number. */
export const hasNumber = (text: string): boolean => NUMBERISH.test(text);

export interface GuardedSummary {
  /** The summary as shown (muted, labelled READING), or null when blocked or empty. */
  readonly summary: string | null;
  readonly summaryBlocked: boolean;
}

export function guardSummary(summary: string | null | undefined, maxLength = 160): GuardedSummary {
  const text = (summary ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') return { summary: null, summaryBlocked: false };
  if (hasNumber(text) || text.length > maxLength) return { summary: null, summaryBlocked: true };
  return { summary: text, summaryBlocked: false };
}
