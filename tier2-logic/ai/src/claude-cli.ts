import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertJobId, assertStepId, auditKey, type AuditSink, writeAudit } from './audit';
import type { ClaudeCliConfig } from './config';
import { ClaudeCliError, type ClaudeCliErrorKind, ModelIncompleteError, ModelOutputError, ModelProtocolError, ModelRefusalError } from './errors';
import { extractJsonObject, outputFormat } from './client';
import { type RetryDeps, withRetry } from './retry';
import { SourceCollector } from './sources';
import type { ModelClient, Step, StepRun, StepUsage } from './step';

/**
 * ModelClient on the Claude Code CLI, headless (`claude -p`), signed in with CLAUDE_CODE_OAUTH_TOKEN: the Claude
 * sign-in token from `claude setup-token` (uses your Claude plan; not an API key). Bound to one job; steps run
 * unchanged.
 *
 * One step is one CLI run:
 * - `--system-prompt-file` with the step's system blocks (a file: one argv string is capped near 128 KB on Linux), the
 *   per-job prompt on stdin, `--json-schema` from the step's zod schema (the CLI validates and returns
 *   `structured_output`), `--model` from config (the light model when the step asks for it), `--effort` from the step;
 * - tools: none, except WebSearch and WebFetch for a step that enables web search or fetch (`--tools` plus
 *   `--allowedTools`, `--permission-mode dontAsk` so anything else is refused, and the file and shell tools denied by
 *   name as well); no settings, MCP servers, slash commands or session file (`--setting-sources ""`,
 *   `--strict-mcp-config`, `--disable-slash-commands`, `--no-session-persistence`); `--max-turns` bounds the agent loop;
 * - an empty temporary working directory, removed afterwards; a wall-clock timeout that kills the child;
 * - the child's environment is an allowlist (PATH, HOME, proxy and CA settings, the sign-in token, updater and
 *   telemetry off). ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN and ANTHROPIC_BASE_URL are never passed, so the CLI cannot
 *   bill an API key instead of the plan.
 *
 * Output is `--output-format stream-json --verbose`: the last `result` event is the `--output-format json` answer
 * (structured output, `usage`, `modelUsage`, `total_cost_usd`), and the events before it carry the pages WebSearch
 * listed and WebFetch opened, which become the step's sources (so research facts are checked against what was seen).
 *
 * Failures are typed once (`ClaudeCliError` kinds; refusals, incomplete and invalid replies as the other providers
 * type them) and retried by `withRetry`. The token is never in argv, an audit object, an error message or detail.
 */

/** One CLI invocation, as the runner receives it. */
export interface CliRunRequest {
  readonly bin: string;
  readonly args: readonly string[];
  readonly stdin: string;
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly timeoutMs: number;
}

export interface CliRunResult {
  /** Null when the child was killed by a signal. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** The timeout fired and the child was killed. */
  readonly timedOut: boolean;
  /** `ENOENT` when the executable is missing; other spawn error codes as given. */
  readonly spawnError?: string;
}

/** Spawns the CLI. Production uses `spawnCliRunner`; tests pass a fake that replays recorded output. */
export type CliRunner = (req: CliRunRequest) => Promise<CliRunResult>;

/** The temporary files of one run: an empty working directory and the system prompt file beside it. */
export interface CliWorkspace {
  readonly cwd: string;
  readonly systemPromptFile: string;
  dispose(): Promise<void>;
}

export interface ClaudeCliModelClientOptions {
  /** The job this client works for; audit files go to `ai/<job-id>/`. */
  jobId: string;
  config: ClaudeCliConfig;
  audit: AuditSink;
  /** Default: `spawnCliRunner`. */
  runner?: CliRunner;
  /** Default: `claude` (found on PATH). */
  bin?: string;
  /** The worker's environment; only the allowlisted names reach the child (default `process.env`). */
  env?: Readonly<Record<string, string | undefined>>;
  /** Default: a fresh directory under the OS temp dir. */
  workspace?: (systemPrompt: string) => Promise<CliWorkspace>;
  sleep?: RetryDeps['sleep'];
  random?: RetryDeps['random'];
  now?: () => Date;
  onRetry?: RetryDeps['onRetry'];
}

/** Most bytes read from the child's stdout before it is killed (a runaway transcript). */
export const MAX_CLI_STDOUT_BYTES = 64 * 1024 * 1024;
/** Grace between SIGTERM and SIGKILL when a run is stopped. */
export const CLI_KILL_GRACE_MS = 5_000;
/** Error subtypes about the answer itself (typed as Model*Error by run()), never classified as CLI failures. */
const ANSWER_SUBTYPES: ReadonlySet<string> = new Set(['error_max_turns', 'error_max_structured_output_retries']);
/** CLI detail kept on an error: short, one line, scrubbed. */
const DETAIL_MAX = 300;

/** Names passed from the worker's environment to the CLI child, when set. Nothing else is (no ANTHROPIC_*). */
export const CLI_ENV_PASSTHROUGH = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'NODE_EXTRA_CA_CERTS',
] as const;

/** Set in every child: no self-update, no telemetry or error reporting, no nonessential traffic. */
export const CLI_ENV_FIXED: Readonly<Record<string, string>> = {
  DISABLE_AUTOUPDATER: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
};

/** The tools the CLI's own names give the API's server tools (06 §2 step 2: web search + web fetch). */
const CLI_TOOL: Readonly<Record<string, string>> = {
  web_search_20260209: 'WebSearch',
  web_fetch_20260209: 'WebFetch',
};

/** Denied by name too, on top of `--tools`: nothing that reads or writes files, runs commands or starts agents. */
export const CLI_DENIED_TOOLS = ['Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'NotebookEdit', 'Agent', 'Task', 'TodoWrite'] as const;

/** The CLI tool names a step may use: WebSearch / WebFetch for a step with web tools, else none. */
export function cliTools(step: Step<unknown, unknown>): string[] {
  const names = (step.tools ?? []).map((t) => CLI_TOOL[t.type]).filter((n): n is string => n !== undefined);
  return [...new Set(names)];
}

/** The child's environment: the allowlist, the fixed switches, and the sign-in token. */
export function cliEnv(parent: Readonly<Record<string, string | undefined>>, token: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of CLI_ENV_PASSTHROUGH) {
    const v = parent[k];
    if (typeof v === 'string' && v !== '') env[k] = v;
  }
  env.PATH ??= '/usr/local/bin:/usr/bin:/bin';
  return { ...env, ...CLI_ENV_FIXED, CLAUDE_CODE_OAUTH_TOKEN: token };
}

/** The argv of one step's run (no secret in it). */
export function buildCliArgs<I, O>(step: Step<I, O>, config: ClaudeCliConfig, systemPromptFile: string): string[] {
  const tools = cliTools(step as Step<unknown, unknown>);
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    config.models[step.model ?? 'primary'],
    '--effort',
    step.effort,
    '--system-prompt-file',
    systemPromptFile,
    '--json-schema',
    JSON.stringify(outputFormat(step.output).schema),
    '--tools',
    tools.join(','),
    ...(tools.length > 0 ? ['--allowedTools', tools.join(',')] : []),
    '--disallowedTools',
    CLI_DENIED_TOOLS.join(','),
    '--permission-mode',
    'dontAsk',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--max-turns',
    String(config.maxTurns),
  ];
}

/** A fresh `glidepath-claude-*` directory: `work/` (empty, the cwd) and `system.md` beside it. */
export async function tempWorkspace(systemPrompt: string): Promise<CliWorkspace> {
  const root = await mkdtemp(join(tmpdir(), 'glidepath-claude-'));
  const cwd = join(root, 'work');
  await mkdir(cwd, { mode: 0o700 });
  const systemPromptFile = join(root, 'system.md');
  await writeFile(systemPromptFile, systemPrompt, { mode: 0o600 });
  return { cwd, systemPromptFile, dispose: () => rm(root, { recursive: true, force: true }) };
}

/** `child_process.spawn` with the timeout, an output cap and SIGTERM then SIGKILL. Never throws: failures are fields. */
export const spawnCliRunner: CliRunner = (req) =>
  new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let timedOut = false;
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const child = spawn(req.bin, [...req.args], { cwd: req.cwd, env: { ...req.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const stop = (): void => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      killTimer ??= setTimeout(() => child.kill('SIGKILL'), CLI_KILL_GRACE_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, req.timeoutMs);
    const finish = (r: CliRunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve(r);
    };
    child.on('error', (err: NodeJS.ErrnoException) =>
      finish({ exitCode: null, stdout, stderr, timedOut, spawnError: err.code ?? 'spawn_failed' }),
    );
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      bytes += Buffer.byteLength(d);
      if (bytes > MAX_CLI_STDOUT_BYTES) return stop();
      stdout += d;
    });
    child.stderr.on('data', (d: string) => {
      if (stderr.length < 64 * 1024) stderr += d;
    });
    child.on('close', (code) => finish({ exitCode: code, stdout, stderr, timedOut }));
    // The child may exit before reading stdin (bad flags): a broken pipe is not our failure.
    child.stdin.on('error', () => undefined);
    child.stdin.end(req.stdin);
  });

/** The `result` event of `--output-format json` / the last event of stream-json (the fields this client reads). */
export interface CliResult {
  type: 'result';
  subtype?: string;
  is_error?: boolean;
  api_error_status?: number | null;
  result?: string;
  stop_reason?: string | null;
  num_turns?: number;
  duration_ms?: number;
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
  modelUsage?: Record<
    string,
    { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; costUSD?: number }
  >;
  structured_output?: unknown;
  permission_denials?: unknown[];
}

interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input?: Record<string, unknown>;
}

interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content?: string | { type: string; text?: string }[];
  is_error?: boolean;
}

/** The first JSON array that starts at `from` in `text` (strings and escapes respected), or undefined. */
function jsonArrayAt(text: string, from: number): unknown[] | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) {
      try {
        const v: unknown = JSON.parse(text.slice(from, i + 1));
        return Array.isArray(v) ? v : undefined;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

const resultText = (b: ToolResultBlock): string =>
  typeof b.content === 'string' ? b.content : (b.content ?? []).map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('\n');

/** WebSearch results arrive as text with a `Links: [{title, url}, …]` list; WebFetch as the page of its input URL. */
export function collectCliSources(events: readonly Record<string, unknown>[], sources: SourceCollector): void {
  const uses = new Map<string, ToolUseBlock>();
  for (const e of events) {
    const content = (e.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const raw of content as Record<string, unknown>[]) {
      if (raw.type === 'tool_use' && typeof raw.id === 'string') uses.set(raw.id, raw as unknown as ToolUseBlock);
      if (raw.type !== 'tool_result' || typeof raw.tool_use_id !== 'string') continue;
      const block = raw as unknown as ToolResultBlock;
      const use = uses.get(block.tool_use_id);
      if (!use || block.is_error) continue;
      if (use.name === 'WebFetch' && typeof use.input?.url === 'string') sources.addPage(use.input.url, 'fetch');
      if (use.name === 'WebSearch') {
        const text = resultText(block);
        const at = text.indexOf('Links:');
        const start = at < 0 ? -1 : text.indexOf('[', at);
        for (const link of (start < 0 ? undefined : jsonArrayAt(text, start)) ?? []) {
          const l = link as { url?: unknown; title?: unknown };
          if (typeof l.url === 'string') sources.addPage(l.url, 'search', typeof l.title === 'string' ? l.title : null);
        }
      }
    }
  }
}

/** Every JSON line of the stream; non-JSON lines (a stray warning) are skipped. */
export function parseCliStream(stdout: string): { events: Record<string, unknown>[]; result: CliResult | null } {
  const events: Record<string, unknown>[] = [];
  let result: CliResult | null = null;
  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const v = JSON.parse(t) as Record<string, unknown>;
      events.push(v);
      if (v.type === 'result') result = v as unknown as CliResult;
    } catch {
      // not a JSON event
    }
  }
  // `--output-format json` prints one object (not a line stream): accept it too.
  if (result === null) {
    const one = extractJsonObject(stdout);
    if (one?.type === 'result') result = one as unknown as CliResult;
  }
  return { events, result };
}

const NOT_SIGNED_IN = /not logged in|invalid api key|please run \/login|oauth token (has )?(expired|revoked|invalid)|authentication[_ ](error|failed)|invalid bearer token|setup-token/i;
const USAGE_LIMIT = /usage limit|hit your limit|limit reached|out of (extra )?usage|limit will reset|resets? (at|in) /i;
const OVERLOADED = /overloaded/i;
const RATE_LIMITED = /rate[_ ]limit|too many requests/i;
const API_ERROR = /api error|internal server error|service unavailable|bad gateway|ECONNRESET|ETIMEDOUT|socket hang up|fetch failed/i;

/** The failure kind for an error text and an API status the CLI reported, or null when nothing matches. */
export function classifyCliFailure(text: string, apiStatus: number | null | undefined): ClaudeCliErrorKind | null {
  if (apiStatus === 401 || apiStatus === 403 || NOT_SIGNED_IN.test(text)) return 'not_signed_in';
  if (USAGE_LIMIT.test(text)) return 'usage_limit';
  if (apiStatus === 529 || OVERLOADED.test(text)) return 'overloaded';
  if (apiStatus === 429 || RATE_LIMITED.test(text)) return 'rate_limited';
  if ((typeof apiStatus === 'number' && apiStatus >= 500) || API_ERROR.test(text)) return 'server_error';
  return null;
}

const usageOf = (r: CliResult): StepUsage => {
  const per = Object.values(r.modelUsage ?? {});
  if (per.length > 0) {
    // modelUsage covers every model the run used (WebSearch runs its own model call); `usage` is the main loop only.
    return per.reduce<StepUsage>(
      (u, m) => ({
        inputTokens: u.inputTokens + (m.inputTokens ?? 0),
        outputTokens: u.outputTokens + (m.outputTokens ?? 0),
        cacheCreationInputTokens: u.cacheCreationInputTokens + (m.cacheCreationInputTokens ?? 0),
        cacheReadInputTokens: u.cacheReadInputTokens + (m.cacheReadInputTokens ?? 0),
      }),
      { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    );
  }
  return {
    inputTokens: r.usage?.input_tokens ?? 0,
    outputTokens: r.usage?.output_tokens ?? 0,
    cacheCreationInputTokens: r.usage?.cache_creation_input_tokens ?? 0,
    cacheReadInputTokens: r.usage?.cache_read_input_tokens ?? 0,
  };
};

/** The model that wrote most of the answer (most output tokens), else the one requested. */
const modelOf = (r: CliResult, requested: string): string => {
  const entries = Object.entries(r.modelUsage ?? {});
  if (entries.length === 0) return requested;
  return entries.reduce((a, b) => ((b[1].outputTokens ?? 0) > (a[1].outputTokens ?? 0) ? b : a))[0];
};

export function createClaudeCliModelClient(opts: ClaudeCliModelClientOptions): ModelClient {
  assertJobId(opts.jobId);
  const { config, audit, jobId } = opts;
  const runner = opts.runner ?? spawnCliRunner;
  const bin = opts.bin ?? 'claude';
  const now = opts.now ?? (() => new Date());
  const workspace = opts.workspace ?? tempWorkspace;
  const env = cliEnv(opts.env ?? process.env, config.oauthToken);
  const retryDeps: RetryDeps = {
    sleep: opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    random: opts.random ?? Math.random,
    now: () => now().getTime(),
    onRetry: opts.onRetry,
  };
  let seq = 0;

  const scrub = (text: string): string => {
    const t = config.oauthToken.length > 0 ? text.split(config.oauthToken).join('[redacted]') : text;
    return t.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]').replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX);
  };

  /** One attempt: spawn, read the result, throw a typed error for anything but a finished run. */
  async function attempt<I, O>(step: Step<I, O>, input: I): Promise<{ result: CliResult; events: Record<string, unknown>[]; args: string[] }> {
    const ws = await workspace(step.system.join('\n\n'));
    try {
      const args = buildCliArgs(step, config, ws.systemPromptFile);
      const run = await runner({ bin, args, stdin: step.prompt(input), env, cwd: ws.cwd, timeoutMs: config.timeoutMs });
      if (run.spawnError === 'ENOENT') throw new ClaudeCliError('not_installed', step.id);
      if (run.spawnError) throw new ClaudeCliError('crashed', step.id, scrub(run.spawnError));
      if (run.timedOut) throw new ClaudeCliError('timeout', step.id);
      const { events, result } = parseCliStream(run.stdout);
      if (result === null) {
        const text = `${run.stderr}\n${run.stdout}`;
        throw new ClaudeCliError(classifyCliFailure(text, null) ?? 'crashed', step.id, scrub(run.stderr || run.stdout) || null);
      }
      if (result.is_error && !ANSWER_SUBTYPES.has(result.subtype ?? '')) {
        // An API or sign-in failure: the CLI reports it as an error result whose text (and status) is the error, with
        // subtype `success` or `error_during_execution`. Unrecognised: `crashed` for `success`, else left to run() below.
        const text = `${result.result ?? ''}\n${run.stderr}`;
        const kind = classifyCliFailure(text, result.api_error_status);
        const detail = scrub(result.result ?? run.stderr) || null;
        if (kind !== null) throw new ClaudeCliError(kind, step.id, detail);
        if (result.subtype === undefined || result.subtype === 'success') throw new ClaudeCliError('crashed', step.id, detail);
      }
      return { result, events, args };
    } finally {
      await ws.dispose().catch(() => undefined);
    }
  }

  return {
    async run<I, O>(step: Step<I, O>, input: I): Promise<StepRun<O>> {
      assertStepId(step.id);
      if (step.system.length === 0) throw new Error(`step ${step.id}: system prefix must not be empty`);
      const stepSeq = ++seq;
      const requested = config.models[step.model ?? 'primary'];
      const { result, events, args } = await withRetry(config.retry, retryDeps, () => attempt(step, input));

      const sources = new SourceCollector();
      collectCliSources(events, sources);
      const written: string[] = [];
      written.push(
        await writeAudit(audit, auditKey(jobId, stepSeq, step.id, 'response-1'), {
          jobId,
          step: step.id,
          turn: 1,
          provider: 'claude-cli',
          recordedAt: now().toISOString(),
          // argv without the system prompt file's temporary path; the token is in the environment, never here
          request: {
            args: args.map((a) => (a.includes('glidepath-claude-') ? '<system-prompt-file>' : a)),
            system: step.system,
            prompt: step.prompt(input),
          },
          response: result,
        }),
      );
      written.push(
        await writeAudit(audit, auditKey(jobId, stepSeq, step.id, 'sources'), {
          jobId,
          step: step.id,
          recordedAt: now().toISOString(),
          sources: sources.list(),
        }),
      );

      const model = modelOf(result, requested);
      if (result.stop_reason === 'refusal') throw new ModelRefusalError(step.id, 'refusal', result.result ?? null, model);
      if (result.subtype === 'error_max_turns') throw new ModelIncompleteError(step.id, 'max_turns');
      if (result.stop_reason === 'max_tokens') throw new ModelIncompleteError(step.id, 'max_tokens');
      if (result.subtype === 'error_max_structured_output_retries')
        throw new ModelOutputError(step.id, [{ path: [], message: 'the CLI could not produce output matching the schema' }]);
      if (result.subtype !== 'success') throw new ModelProtocolError(step.id, null);

      let json: unknown = result.structured_output;
      if (json === undefined || json === null) {
        const text = result.result ?? '';
        try {
          json = JSON.parse(text);
        } catch {
          json = extractJsonObject(text);
        }
        if (json === undefined) throw new ModelOutputError(step.id, [{ path: [], message: 'reply is not valid JSON' }]);
      }
      const parsed = step.output.safeParse(json);
      if (!parsed.success) throw new ModelOutputError(step.id, parsed.error.issues);
      return {
        output: parsed.data,
        sources: sources.list(),
        model,
        fallback: false,
        usage: usageOf(result),
        audit: written,
        ...(typeof result.total_cost_usd === 'number' ? { costUsd: result.total_cost_usd } : {}),
      };
    },
  };
}
