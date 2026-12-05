import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemoryAuditSink } from './audit';
import {
  buildCliArgs,
  classifyCliFailure,
  CLI_DENIED_TOOLS,
  cliEnv,
  cliTools,
  createClaudeCliModelClient,
  type CliRunner,
  type CliRunRequest,
  type CliRunResult,
  parseCliStream,
  spawnCliRunner,
} from './claude-cli';
import { type ClaudeCliConfig, resolveAiSetup } from './config';
import { ClaudeCliError, ModelIncompleteError, ModelOutputError, ModelProtocolError, ModelRefusalError } from './errors';
import { createModelClient } from './factory';
import { isRetryable } from './retry';
import { defineStep } from './step';
import { researchTools } from './steps/research';

const TOKEN = 'sk-ant-oat01-test-sign-in-token-value';
const JOB = '0b9a6f8e-2d4c-4a8e-9a51-2f1e1f0c9a77';

const config: ClaudeCliConfig = {
  provider: 'claude-cli',
  oauthToken: TOKEN,
  models: { primary: 'claude-opus-5-5', light: 'claude-sonnet-5-5' },
  timeoutMs: 60_000,
  maxTurns: 30,
  retry: { attempts: 3, baseMs: 0, maxMs: 0 },
};

/** The recorded output of the one real smoke call (CLI 2.1.207, WebSearch once, a one-field schema). */
const SMOKE = readFileSync(join(__dirname, '../fixtures/claude-cli/websearch-smoke.jsonl'), 'utf8');
/** What the recording answered and which pages its one WebSearch listed (read from the fixture, not restated here). */
const RECORDED = parseCliStream(SMOKE).result!.structured_output as { company: string };
const LISTED = [...SMOKE.matchAll(/\\"url\\":\\"(https:[^\\"]+)\\"/g)].map((m) => m[1]!);

const companyStep = defineStep({
  id: 'smoke',
  effort: 'low',
  output: z.object({ company: z.string() }),
  system: ['You answer with the JSON object the schema asks for.', 'Use the WebSearch tool exactly once before answering.'],
  prompt: (input: { code: string }) => `Search the web once for "IATA airline code ${input.code}" and report the airline name as company.`,
  tools: researchTools({ maxSearches: 1, maxFetches: 1 }),
});

const plainStep = defineStep({
  id: 'plain',
  effort: 'high',
  output: z.object({ n: z.number() }),
  system: ['Answer with n.'],
  prompt: () => 'n is 7',
  model: 'light',
});

const resultLine = (r: Record<string, unknown>): string => `${JSON.stringify({ type: 'result', ...r })}\n`;
const ok = (stdout: string): CliRunResult => ({ exitCode: 0, stdout, stderr: '', timedOut: false });

/** A runner that answers each call from the list in turn and records what it was asked. */
function fakeRunner(answers: (CliRunResult | ((req: CliRunRequest) => CliRunResult))[]) {
  const calls: CliRunRequest[] = [];
  const seen: { cwdEntries: string[]; system: string }[] = [];
  const runner: CliRunner = (req) => {
    calls.push(req);
    const file = req.args[req.args.indexOf('--system-prompt-file') + 1]!;
    seen.push({ cwdEntries: readdirSync(req.cwd), system: readFileSync(file, 'utf8') });
    const a = answers[Math.min(calls.length - 1, answers.length - 1)]!;
    return Promise.resolve(typeof a === 'function' ? a(req) : a);
  };
  return { runner, calls, seen };
}

const client = (runner: CliRunner, audit = new MemoryAuditSink(), env: Record<string, string | undefined> = { PATH: '/usr/bin', HOME: '/home/node' }) =>
  createClaudeCliModelClient({ jobId: JOB, config, audit, runner, env, sleep: () => Promise.resolve(), random: () => 0 });

describe('claude-cli: the argv (no secret, no tools beyond web research, no settings)', () => {
  it('a plain step: -p, stream-json, the light model, effort, schema, no tools, settings and MCP off, max turns', () => {
    const args = buildCliArgs(plainStep, config, '/tmp/x/system.md');
    expect(args.slice(0, 4)).toEqual(['-p', '--output-format', 'stream-json', '--verbose']);
    const flag = (f: string) => args[args.indexOf(f) + 1];
    expect(flag('--model')).toBe('claude-sonnet-5-5');
    expect(flag('--effort')).toBe('high');
    expect(flag('--system-prompt-file')).toBe('/tmp/x/system.md');
    expect(JSON.parse(flag('--json-schema')!)).toMatchObject({ type: 'object', properties: { n: { type: 'number' } } });
    expect(flag('--tools')).toBe('');
    expect(args).not.toContain('--allowedTools');
    expect(flag('--disallowedTools')!.split(',')).toEqual([...CLI_DENIED_TOOLS]);
    expect(flag('--permission-mode')).toBe('dontAsk');
    expect(flag('--setting-sources')).toBe('');
    expect(args).toEqual(expect.arrayContaining(['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']));
    expect(flag('--max-turns')).toBe('30');
    expect(args).not.toContain('--bare');
    expect(args.join(' ')).not.toContain(TOKEN);
    // the system prompt is in the file, never in argv
    expect(args.join(' ')).not.toContain('Answer with n.');
  });

  it('a research step: WebSearch and WebFetch, allowed and nothing else; the primary model', () => {
    expect(cliTools(companyStep as never)).toEqual(['WebSearch', 'WebFetch']);
    const args = buildCliArgs(companyStep, config, '/f');
    expect(args[args.indexOf('--tools') + 1]).toBe('WebSearch,WebFetch');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('WebSearch,WebFetch');
    expect(args[args.indexOf('--model') + 1]).toBe('claude-opus-5-5');
    for (const denied of ['Bash', 'Edit', 'Write', 'Read']) expect(args[args.indexOf('--disallowedTools') + 1]).toContain(denied);
  });
});

describe('claude-cli: the child environment is an allowlist', () => {
  it('passes PATH, HOME, proxy and CA settings and the token; never an API key, base URL or other secret', () => {
    const env = cliEnv(
      {
        PATH: '/usr/local/bin:/usr/bin',
        HOME: '/home/node',
        HTTPS_PROXY: 'http://proxy:3128',
        NODE_EXTRA_CA_CERTS: '/etc/ca.pem',
        ANTHROPIC_API_KEY: 'sk-ant-api-should-not-pass',
        ANTHROPIC_AUTH_TOKEN: 'should-not-pass',
        ANTHROPIC_BASE_URL: 'https://elsewhere.example',
        OPENROUTER_API_KEY: 'sk-or-x',
        DATABASE_URL: 'postgresql://app:pw@db/glidepath',
        AUTH_SECRET: 'x',
      },
      TOKEN,
    );
    expect(env).toEqual({
      PATH: '/usr/local/bin:/usr/bin',
      HOME: '/home/node',
      HTTPS_PROXY: 'http://proxy:3128',
      NODE_EXTRA_CA_CERTS: '/etc/ca.pem',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
    });
  });

  it('gives a PATH when the parent has none', () => {
    expect(cliEnv({}, TOKEN).PATH).toBe('/usr/local/bin:/usr/bin:/bin');
  });

  it('the client hands the runner exactly that environment', async () => {
    const f = fakeRunner([ok(resultLine({ subtype: 'success', is_error: false, structured_output: { n: 7 } }))]);
    await client(f.runner, undefined, { PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'sk-ant-api-x' }).run(plainStep, undefined);
    expect(f.calls[0]!.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(f.calls[0]!.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
  });
});

describe('claude-cli: a recorded run (the one real smoke call)', () => {
  it('parses the stream: the result event, structured output, every event', () => {
    const { events, result } = parseCliStream(SMOKE);
    expect(events.length).toBeGreaterThan(3);
    expect(result).toMatchObject({ subtype: 'success', is_error: false, structured_output: { company: expect.any(String) } });
    expect(LISTED.length).toBeGreaterThan(3);
  });

  it('returns the typed output, sources from WebSearch, tokens of every model, API-equivalent cost; audits without the token', async () => {
    const audit = new MemoryAuditSink();
    const f = fakeRunner([ok(SMOKE)]);
    const run = await client(f.runner, audit).run(companyStep, { code: 'ZZ' });
    expect(run.output).toEqual(RECORDED);
    expect(run.model).toBe('claude-haiku-4-5-20251001');
    expect(run.fallback).toBe(false);
    // modelUsage (the main loop and WebSearch's own call), not the main-loop-only `usage`
    expect(run.usage).toEqual({ inputTokens: 13033, outputTokens: 524, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 });
    expect(run.costUsd).toBeCloseTo(0.025653, 6);
    expect(run.sources.map((s) => s.url)).toEqual(LISTED);
    expect(run.sources.every((s) => s.via.includes('search'))).toBe(true);
    expect(run.sources[0]!.title).toEqual(expect.any(String));
    // the run: prompt on stdin, the system prompt in its file, an empty working directory
    expect(f.calls[0]!.stdin).toBe('Search the web once for "IATA airline code ZZ" and report the airline name as company.');
    expect(f.seen[0]).toEqual({ cwdEntries: [], system: companyStep.system.join('\n\n') });
    expect(f.calls[0]!.timeoutMs).toBe(60_000);
    // the workspace is removed afterwards
    expect(existsSync(f.calls[0]!.cwd)).toBe(false);
    expect(run.audit).toHaveLength(2);
    const stored = JSON.stringify([...audit.objects.values()].map((b) => new TextDecoder().decode(b.body)));
    expect(stored).not.toContain(TOKEN);
    expect(stored).toContain('claude-cli');
    expect(stored).not.toContain('glidepath-claude-');
  });

  it('WebFetch pages count as sources too', async () => {
    const stream = [
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'WebFetch', input: { url: 'https://example.com/annual-report', prompt: 'x' } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'page text' }] }] } }),
      resultLine({ subtype: 'success', is_error: false, structured_output: { company: 'X' } }),
    ].join('\n');
    const run = await client(fakeRunner([ok(stream)]).runner).run(companyStep, { code: 'XX' });
    expect(run.sources).toMatchObject([{ url: 'https://example.com/annual-report', via: ['fetch'] }]);
  });

  it('falls back to the result text when there is no structured_output', async () => {
    const run = await client(fakeRunner([ok(resultLine({ subtype: 'success', is_error: false, result: 'Here: {"n": 7}' }))]).runner).run(plainStep, undefined);
    expect(run.output).toEqual({ n: 7 });
    expect(run.model).toBe('claude-sonnet-5-5');
    expect(run.costUsd).toBeUndefined();
  });
});

describe('claude-cli: failures map to the AI error types (retries and the failure screen as with the other providers)', () => {
  const notSignedIn = ok(resultLine({ subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', api_error_status: null }));

  it('not signed in: ClaudeCliError not_signed_in, the setup-token hint, not retried', async () => {
    const f = fakeRunner([notSignedIn]);
    const err = await client(f.runner).run(plainStep, undefined).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect(err).toMatchObject({ kind: 'not_signed_in', retryable: false });
    expect(String((err as Error).message)).toMatch(/claude setup-token.*CLAUDE_CODE_OAUTH_TOKEN/);
    expect(f.calls).toHaveLength(1);
    expect(isRetryable(err)).toBe(false);
  });

  it('the real not-signed-in output of the pinned CLI (2.1.332 in the worker image, no token, recorded): not_signed_in, no retry', async () => {
    const real = readFileSync(join(__dirname, '../fixtures/claude-cli/not-signed-in-2.1.332.jsonl'), 'utf8');
    // the probe ran the plain-step argv: --tools "" leaves only the CLI's StructuredOutput tool, no MCP server, no API key
    const init = parseCliStream(real).events.find((e) => e.type === 'system' && e.subtype === 'init') as Record<string, unknown>;
    expect(init).toMatchObject({ tools: ['StructuredOutput'], mcp_servers: [], apiKeySource: 'none', permissionMode: 'dontAsk', claude_code_version: '2.1.332' });
    const f = fakeRunner([{ exitCode: 1, stdout: real, stderr: '', timedOut: false }]);
    await expect(client(f.runner).run(plainStep, undefined)).rejects.toMatchObject({ kind: 'not_signed_in', retryable: false });
    expect(f.calls).toHaveLength(1);
  });

  it('a 401 status is not signed in too', () => {
    expect(classifyCliFailure('API Error: 401 {"type":"error"}', 401)).toBe('not_signed_in');
    expect(classifyCliFailure('OAuth token has expired. Please obtain a new token', null)).toBe('not_signed_in');
  });

  it('the plan usage limit: not retried, says so', async () => {
    const f = fakeRunner([ok(resultLine({ subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1765000000', api_error_status: 429 }))]);
    const err = await client(f.runner).run(plainStep, undefined).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'usage_limit', retryable: false });
    expect(String(err)).toMatch(/usage limit/);
    expect(f.calls).toHaveLength(1);
    expect(classifyCliFailure("You've hit your limit · resets 3pm", null)).toBe('usage_limit');
  });

  it('overloaded, rate limited and server errors are retried, then the run succeeds', async () => {
    const f = fakeRunner([
      ok(resultLine({ subtype: 'success', is_error: true, result: 'API Error: 529 {"type":"overloaded_error"}', api_error_status: 529 })),
      ok(resultLine({ subtype: 'success', is_error: true, result: 'API Error: 500 Internal server error', api_error_status: 500 })),
      ok(resultLine({ subtype: 'success', is_error: false, structured_output: { n: 7 } })),
    ]);
    const retries: number[] = [];
    const c = createClaudeCliModelClient({ jobId: JOB, config, audit: new MemoryAuditSink(), runner: f.runner, env: {}, sleep: () => Promise.resolve(), random: () => 0, onRetry: (i) => retries.push(i.attempt) });
    expect((await c.run(plainStep, undefined)).output).toEqual({ n: 7 });
    expect(f.calls).toHaveLength(3);
    expect(retries).toEqual([1, 2]);
    expect(classifyCliFailure('API Error: 429 rate_limit_error', 429)).toBe('rate_limited');
  });

  it('an API failure reported as error_during_execution is classified (and retried) too, not a protocol error', async () => {
    const f = fakeRunner([
      ok(resultLine({ subtype: 'error_during_execution', is_error: true, result: 'API Error: 529 Overloaded', api_error_status: 529 })),
      ok(resultLine({ subtype: 'success', is_error: false, structured_output: { n: 7 } })),
    ]);
    expect((await client(f.runner).run(plainStep, undefined)).output).toEqual({ n: 7 });
    expect(f.calls).toHaveLength(2);
    const g = fakeRunner([ok(resultLine({ subtype: 'error_during_execution', is_error: true, result: 'Not logged in · Please run /login' }))]);
    await expect(client(g.runner).run(plainStep, undefined)).rejects.toMatchObject({ kind: 'not_signed_in' });
  });

  it('gives up after AI_RETRY_ATTEMPTS', async () => {
    const f = fakeRunner([ok(resultLine({ subtype: 'success', is_error: true, result: 'API Error: 529 Overloaded', api_error_status: 529 }))]);
    await expect(client(f.runner).run(plainStep, undefined)).rejects.toMatchObject({ kind: 'overloaded' });
    expect(f.calls).toHaveLength(3);
  });

  it('a timeout: ClaudeCliError timeout, not retried', async () => {
    const f = fakeRunner([{ exitCode: null, stdout: '', stderr: '', timedOut: true }]);
    await expect(client(f.runner).run(plainStep, undefined)).rejects.toMatchObject({ kind: 'timeout', retryable: false });
    expect(f.calls).toHaveLength(1);
  });

  it('no claude on PATH: not_installed, not retried', async () => {
    const f = fakeRunner([{ exitCode: null, stdout: '', stderr: '', timedOut: false, spawnError: 'ENOENT' }]);
    await expect(client(f.runner).run(plainStep, undefined)).rejects.toMatchObject({ kind: 'not_installed' });
    expect(f.calls).toHaveLength(1);
  });

  it('a crash without a result is retried; the detail is scrubbed of the token', async () => {
    const f = fakeRunner([{ exitCode: 1, stdout: 'not json', stderr: `fatal: something broke near ${TOKEN}`, timedOut: false }]);
    const err = (await client(f.runner).run(plainStep, undefined).catch((e: unknown) => e)) as ClaudeCliError;
    expect(err).toMatchObject({ kind: 'crashed', retryable: true });
    expect(f.calls).toHaveLength(3);
    expect(err.detail).toContain('[redacted]');
    expect(`${err.message} ${err.detail}`).not.toContain(TOKEN);
  });

  it('a sign-in failure on stderr with no result is still not_signed_in', async () => {
    const f = fakeRunner([{ exitCode: 1, stdout: '', stderr: 'Invalid API key · Please run /login', timedOut: false }]);
    await expect(client(f.runner).run(plainStep, undefined)).rejects.toMatchObject({ kind: 'not_signed_in' });
  });

  it('max turns: ModelIncompleteError(max_turns)', async () => {
    const f = fakeRunner([ok(resultLine({ subtype: 'error_max_turns', is_error: true, num_turns: 31 }))]);
    const err = await client(f.runner).run(plainStep, undefined).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelIncompleteError);
    expect(err).toMatchObject({ stopReason: 'max_turns' });
  });

  it('a reply that does not match the schema: ModelOutputError; structured output retries used up too', async () => {
    await expect(client(fakeRunner([ok(resultLine({ subtype: 'success', is_error: false, structured_output: { n: 'seven' } }))]).runner).run(plainStep, undefined)).rejects.toBeInstanceOf(ModelOutputError);
    await expect(client(fakeRunner([ok(resultLine({ subtype: 'success', is_error: false, result: 'no json here' }))]).runner).run(plainStep, undefined)).rejects.toBeInstanceOf(ModelOutputError);
    await expect(client(fakeRunner([ok(resultLine({ subtype: 'error_max_structured_output_retries', is_error: true }))]).runner).run(plainStep, undefined)).rejects.toBeInstanceOf(ModelOutputError);
  });

  it('a refusal: ModelRefusalError; an unknown error subtype: ModelProtocolError', async () => {
    await expect(client(fakeRunner([ok(resultLine({ subtype: 'success', is_error: false, stop_reason: 'refusal', result: 'declined' }))]).runner).run(plainStep, undefined)).rejects.toBeInstanceOf(ModelRefusalError);
    await expect(client(fakeRunner([ok(resultLine({ subtype: 'error_during_execution', is_error: true }))]).runner).run(plainStep, undefined)).rejects.toBeInstanceOf(ModelProtocolError);
  });
});

describe('claude-cli: config and factory', () => {
  it('createModelClient picks the CLI client for a claude-cli config', () => {
    const setup = resolveAiSetup({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
    expect(setup.aiConfigured).toBe(true);
    if (!setup.aiConfigured) return;
    const c = createModelClient({ jobId: JOB, config: setup.config, audit: new MemoryAuditSink() });
    expect(typeof c.run).toBe('function');
  });
});

describe('spawnCliRunner (a real child: node)', () => {
  const node = process.execPath;
  const cwd = __dirname;

  it('passes stdin, argv and env, and collects stdout and the exit code', async () => {
    const r = await spawnCliRunner({
      bin: node,
      args: ['-e', 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{console.log(JSON.stringify({s,a:process.argv[1],t:process.env.CLAUDE_CODE_OAUTH_TOKEN,k:process.env.ANTHROPIC_API_KEY??null}));process.exit(3)})', 'arg1'],
      stdin: 'hello',
      env: { PATH: process.env.PATH ?? '', CLAUDE_CODE_OAUTH_TOKEN: 't' },
      cwd,
      timeoutMs: 10_000,
    });
    expect(r.exitCode).toBe(3);
    expect(r.timedOut).toBe(false);
    expect(JSON.parse(r.stdout)).toEqual({ s: 'hello', a: 'arg1', t: 't', k: null });
  });

  it('kills a child that runs past the timeout', async () => {
    const started = Date.now();
    const r = await spawnCliRunner({ bin: node, args: ['-e', 'setInterval(()=>{},1000)'], stdin: '', env: { PATH: process.env.PATH ?? '' }, cwd, timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('reports a missing executable as ENOENT', async () => {
    const r = await spawnCliRunner({ bin: '/nonexistent/claude', args: [], stdin: '', env: {}, cwd, timeoutMs: 1000 });
    expect(r.spawnError).toBe('ENOENT');
  });

  it('the temp workspace is private', async () => {
    const f = fakeRunner([(req) => {
      expect(statSync(req.cwd).mode & 0o077).toBe(0);
      return ok(resultLine({ subtype: 'success', is_error: false, structured_output: { n: 1 } }));
    }]);
    await client(f.runner).run(plainStep, undefined);
  });
});
