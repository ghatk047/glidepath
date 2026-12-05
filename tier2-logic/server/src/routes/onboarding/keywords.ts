import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClientType } from '@glidepath/api-contract';
import { z } from 'zod';

/**
 * The keyword table industry detect falls back to without an LLM (ONB-03): `tier3-data/seed/onboarding/industry-keywords.json`.
 * Keywords, labels and confidences are seed data, not code. A company name matches an entry when it contains one of the
 * entry's keywords as a whole word or phrase.
 */

const Entry = z.object({
  clientType: ClientType,
  industry: z.string().trim().min(1).max(200),
  confidence: z.number().min(0).max(1),
  keywords: z.array(z.string().trim().min(1)),
});

/**
 * A well-known company named exactly (`BP`, `Delta`): a short name no industry keyword can catch. It matches when the
 * whole company name is one of `names`, optionally followed by corporate suffixes (`BP plc`), case and punctuation
 * aside; it wins over the keywords.
 */
const Company = Entry.omit({ keywords: true }).extend({
  names: z.array(z.string().trim().min(1)).min(1),
});

export const KeywordTable = z.object({
  default: Entry.omit({ keywords: true }),
  industries: z.array(Entry),
  companies: z.array(Company).optional(),
  /** Words a company name may end with and still be the exact name (`plc`, `inc`, `group`). */
  suffixes: z.array(z.string().trim().min(1)).optional(),
});
export type KeywordTable = z.infer<typeof KeywordTable>;

export const KEYWORDS_FILE = 'seed/onboarding/industry-keywords.json';

/** Lower case, letters and digits only, single spaces, padded: so `includes(' air ')` matches whole words only. */
const normalise = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export interface KeywordMatch {
  readonly clientType: ClientType;
  readonly industry: string;
  readonly confidence: number;
  /** False when the name matched no keyword (the answer is the table's default, or the label of the given client type). */
  readonly matched: boolean;
}

/**
 * The best entry for a company name: a well-known company named exactly (`companies`), else the entry with most keywords
 * found, then higher confidence, then table order. With a client type given only that type's entries compete, and no
 * match answers that type's own label with confidence 0.
 */
export function matchKeywords(table: KeywordTable, companyName: string, clientType?: ClientType): KeywordMatch {
  const name = normalise(companyName);
  const company = exactCompany(table, name, clientType);
  if (company) return { clientType: company.clientType, industry: company.industry, confidence: company.confidence, matched: true };
  const pool = clientType === undefined ? table.industries : table.industries.filter((e) => e.clientType === clientType);
  let best: { entry: (typeof pool)[number]; hits: number } | null = null;
  for (const entry of pool) {
    const hits = entry.keywords.filter((k) => name.includes(normalise(k))).length;
    if (hits === 0) continue;
    if (!best || hits > best.hits || (hits === best.hits && entry.confidence > best.entry.confidence)) best = { entry, hits };
  }
  if (best) return { clientType: best.entry.clientType, industry: best.entry.industry, confidence: best.entry.confidence, matched: true };
  const own = clientType === undefined ? undefined : pool[0];
  if (own) return { clientType: own.clientType, industry: own.industry, confidence: 0, matched: false };
  return { clientType: table.default.clientType, industry: table.default.industry, confidence: 0, matched: false };
}

/** The company entry whose exact name is `name` (normalised), suffixes aside; only entries of `clientType` when given. */
function exactCompany(table: KeywordTable, name: string, clientType?: ClientType) {
  const suffixes = new Set((table.suffixes ?? []).map((x) => normalise(x).trim()));
  let words = name.trim().split(' ');
  while (words.length > 1 && suffixes.has(words[words.length - 1]!)) words = words.slice(0, -1);
  const bare = ` ${words.join(' ')} `;
  return (table.companies ?? []).find(
    (c) => (clientType === undefined || c.clientType === clientType) && c.names.some((n) => normalise(n) === bare || normalise(n) === name),
  );
}

/** `tier3-data` as the worker's seed loader finds it: `TIER3_DATA_DIR`, else the nearest one above this module or the working directory. */
function candidates(env: Readonly<Record<string, string | undefined>>): string[] {
  const out: string[] = [];
  const fromEnv = env.TIER3_DATA_DIR?.trim();
  if (fromEnv) out.push(resolve(fromEnv));
  for (const start of [dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    for (let dir = start; ; dir = dirname(dir)) {
      out.push(join(dir, 'tier3-data'));
      if (dirname(dir) === dir) break;
    }
  }
  return out;
}

/** Reads the table from the first `tier3-data` that has it; null when there is none or it is malformed (detect then answers `none`). */
export function loadKeywordTable(env: Readonly<Record<string, string | undefined>> = process.env): KeywordTable | null {
  for (const dir of candidates(env)) {
    const file = join(dir, KEYWORDS_FILE);
    if (!existsSync(file)) continue;
    try {
      const parsed = KeywordTable.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (parsed.success) return parsed.data;
    } catch {
      // unreadable or not JSON: look no further, a broken table is the same as none
    }
    return null;
  }
  return null;
}
