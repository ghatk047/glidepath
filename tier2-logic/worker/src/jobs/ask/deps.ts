import {
  type AskFixture,
  type AuditSink,
  AiNotConfiguredError,
  askAvailability,
  askFixturesEnabled,
  askModelConfig,
  askProviderConfig,
  createAskFixtureClient,
  createModelClient,
  type ModelClient,
  requireModelConfig,
  resolveAiSetup,
} from '@glidepath/ai';
import aaAsks from '@glidepath/ai/fixtures/ask/aa.json';
import { PostgresObjectStore, createDb } from '@glidepath/data-access';
import type { Db, DbHandle, ObjectStore } from '@glidepath/data-access';
import type { ModelCache } from '@glidepath/domain';
import type { CompiledModel } from '@glidepath/engine';
import type { ModelBundle } from '@glidepath/spec';
import { defaultSolverDeps } from '../solver/deps';
import { AskJobError } from './types';

/** Where the model answers come from: the configured provider, or the recorded replies (AI_ASK_FIXTURES=1). */
export type AskModelSource = 'provider' | 'fixture';

export interface AskDeps {
  /** The process environment: AI_PROVIDER, CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CLI_*, OPENROUTER_*, AI_ASK_FIXTURES. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The spec bundle of a pinned `model_version.semver`; null when this worker has none for it. */
  bundle(semver: string): Promise<ModelBundle | null>;
  /** Compiled models shared by the jobs of this process. */
  readonly cache: ModelCache<CompiledModel>;
  /**
   * The ModelClient of one ask. AI_ASK_FIXTURES=1 replays the recorded replies (no key, no network); otherwise the
   * Claude Code CLI under the owner's plan, or OpenRouter when that is the provider. Never a paid Anthropic key: that
   * provider, or no sign-in at all, throws `AskJobError('ai_unavailable')`.
   */
  model(job: { readonly jobId: string; readonly audit: AuditSink }): { readonly client: ModelClient; readonly source: AskModelSource; readonly provider: string | null };
  /** The tenant's object store (ADR-025): `ai/<job-id>/` audit objects. */
  objects(who: { readonly tenantId: string; readonly userId: string }): ObjectStore;
  now(): Date;
  log(message: string, fields?: Record<string, unknown>): void;
}

/** The recorded replies bundled into the worker (static import: the image ships only the esbuild bundle). */
export const ASK_FIXTURES: readonly AskFixture[] = (aaAsks as { tenant: string; asks: { question: string; reply: unknown }[] }).asks.map((a) => ({ tenant: aaAsks.tenant, ...a }));

/** The model of an ask from the environment (see `AskDeps.model`); `fixtures` replaces the bundled recordings (tests). */
export function askModelFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  job: { readonly jobId: string; readonly audit: AuditSink },
  fixtures: readonly AskFixture[] = ASK_FIXTURES,
): { client: ModelClient; source: AskModelSource; provider: string | null } {
  if (askFixturesEnabled(env)) return { client: createAskFixtureClient(fixtures), source: 'fixture', provider: null };
  const availability = askAvailability(env);
  if (!availability.available) throw new AskJobError('ai_unavailable', 'Ask is not set up', availability.hint ?? 'Ask is not available.');
  const setup = resolveAiSetup(env);
  if (!setup.aiConfigured) throw new AiNotConfiguredError(setup.provider, setup.missing);
  const config = askProviderConfig(requireModelConfig(setup));
  if (config === null) throw new AskJobError('ai_unavailable', 'Ask is not set up', availability.hint ?? 'Ask is not available.');
  return { client: createModelClient({ jobId: job.jobId, config: askModelConfig(config), audit: job.audit }), source: 'provider', provider: config.provider };
}

export interface DefaultAskDepsOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly specDir?: string;
  /** App-role URL; default `DATABASE_URL`. */
  readonly databaseUrl?: string;
}

/** Production wiring. Nothing is read or opened until the first job needs it. */
export function defaultAskDeps(options: DefaultAskDepsOptions = {}): AskDeps {
  const env = options.env ?? process.env;
  const solver = defaultSolverDeps(options.specDir === undefined ? {} : { specDir: options.specDir });
  let handle: DbHandle | undefined;
  const database = (): Db => {
    const url = options.databaseUrl ?? env.DATABASE_URL;
    if (!url) throw new Error('ai.ask: DATABASE_URL is not set');
    handle ??= createDb(url);
    return handle.db;
  };
  return {
    env,
    bundle: solver.bundle,
    cache: solver.cache,
    model: (job) => askModelFromEnv(env, job),
    objects: ({ tenantId, userId }) => new PostgresObjectStore(database(), tenantId, userId),
    now: () => new Date(),
    log: (msg, fields = {}) => {
      process.stderr.write(`${JSON.stringify({ level: 'info', svc: 'worker', job: QUEUE_NAME, msg, ...fields })}\n`);
    },
  };
}

const QUEUE_NAME = 'ai.ask';
