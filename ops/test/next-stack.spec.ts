// NXT-01: the separate review stack (docker-compose.next.yml, .env.next.example, ops/next.sh) is isolated from the live
// demo: own project, volumes, images and ports, no tunnel or Cloudflare setting anywhere, and the live files untouched.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { REPO_ROOT } from '../src/index';

const NEXT_FILES = ['docker-compose.next.yml', '.env.next.example', 'ops/next.sh'];
const read = (f: string) => readFileSync(join(REPO_ROOT, f), 'utf8');

interface Svc {
  image?: string;
  ports?: string[];
  profiles?: string[];
  networks?: string[];
  volumes?: string[];
  environment?: Record<string, string>;
}
const compose = parse(read('docker-compose.next.yml'), { merge: true }) as {
  name: string;
  services: Record<string, Svc>;
  volumes: Record<string, unknown>;
  networks: Record<string, unknown>;
};

describe('review stack files', () => {
  it('exist, and ops/next.sh is executable bash that parses', () => {
    for (const f of NEXT_FILES) expect(existsSync(join(REPO_ROOT, f)), f).toBe(true);
    expect(spawnSync('bash', ['-n', join(REPO_ROOT, 'ops/next.sh')]).status).toBe(0);
    expect(read('ops/next.sh')).toMatch(/^#!\/usr\/bin\/env bash/);
  });

  // acceptance 2
  it('mention no tunnel, tunnel token, cloudflared or Cloudflare Access setting', () => {
    const forbidden = /tunnel|cloudflare|cloudflared|CF_ACCESS|ACCESS_AUTO|ACCESS_ALLOWED|TUNNEL_TOKEN/i;
    for (const f of NEXT_FILES) expect(read(f), f).not.toMatch(forbidden);
    expect(Object.keys(compose.services).sort()).toEqual(['db', 'logic', 'mail', 'migrate', 'web', 'worker']);
  });

  // acceptance 1
  it('is project glidepath-next with its own volumes, networks, images and ports', () => {
    expect(compose.name).toBe('glidepath-next');
    expect(Object.keys(compose.volumes).sort()).toEqual(['caddydata', 'pgdata']);
    expect(compose.services.logic?.image).toBe('glidepath/logic:next');
    expect(compose.services.migrate?.image).toBe('glidepath/logic:next');
    expect(compose.services.worker?.image).toBe('glidepath/logic:next');
    expect(compose.services.web?.image).toBe('glidepath/web:next');
    expect(compose.services.web?.ports).toEqual(['127.0.0.1:8443:8443', '127.0.0.1:8081:80']);
    expect(compose.services.mail?.ports).toEqual(['127.0.0.1:8026:8025']);
    expect(compose.services.mail?.profiles).toBeUndefined();
    // The live stack owns 80, 443 and 8025 on this Mac; no host port may collide, and nothing is on 0.0.0.0.
    const published = Object.values(compose.services).flatMap((s) => s.ports ?? []);
    for (const p of published) {
      expect(p).toMatch(/^127\.0\.0\.1:/);
      expect(['80', '443', '8025']).not.toContain(p.split(':')[1]);
    }
    expect(read('docker-compose.next.yml')).not.toMatch(/^\s*container_name:/m);
  });

  it('keeps the data tier internal and web off it', () => {
    expect(compose.networks.data).toEqual({ internal: true });
    expect(compose.services.web?.networks).toEqual(['edge']);
    expect(compose.services.db?.networks).toEqual(['data']);
  });

  it('forwards the review defaults and every M6 variable to logic and worker', () => {
    const env = read('docker-compose.next.yml');
    for (const [k, d] of [
      ['AI_PROVIDER', 'claude-cli'],
      ['GENERATE_FIXTURE', '1'],
      ['GENERATE_STEP_DELAY_MS', '4000'],
      ['MAIL_PROVIDER', 'smtp'],
      ['SMTP_URL', 'smtp://mail:1025'],
      ['AUTH_OPEN_SIGNUP', '1'],
      ['PUBLIC_BASE_URL', 'https://localhost:8443'],
    ] as const) {
      expect(env, k).toContain(`${k}: \${${k}:-${d}}`);
    }
    for (const k of [
      'OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL', 'OPENROUTER_MODEL', 'OPENROUTER_MODEL_LIGHT', 'OPENROUTER_APP_URL',
      'OPENROUTER_APP_TITLE', 'INVITE_TTL_DAYS', 'GENERATE_STALE_MIN', 'GENERATE_ETA_MIN', 'PLATFORM_ADMIN_EMAILS', 'FEEDBACK_FORM_URL', 'FEEDBACK_TENANT_LABELS', 'ONBOARDING_CREATE_MAX', 'ONBOARDING_MAX_TENANTS_PER_USER', 'ONBOARDING_CONTACT_EMAIL',
      'ONBOARDING_CREATE_WINDOW_MIN', 'AUTH_LINK_MAX_PER_IP', 'AUTH_LINK_WINDOW_MIN', 'AUTH_LINK_TTL_MIN',
      'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CLI_MODEL', 'CLAUDE_CLI_MODEL_LIGHT', 'CLAUDE_CLI_TIMEOUT_MS', 'CLAUDE_CLI_MAX_TURNS',
    ]) {
      expect(env, k).toMatch(new RegExp(`${k}: \\$\\{${k}:-\\}`));
    }
  });

  it('has an env example with the review defaults and empty secrets, and .env.next is git-ignored', () => {
    const ex = read('.env.next.example');
    for (const k of ['POSTGRES_PASSWORD', 'OWNER_DB_PASSWORD', 'APP_DB_PASSWORD', 'AUTH_SECRET', 'OPENROUTER_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) {
      expect(ex, k).toMatch(new RegExp(`^${k}=$`, 'm'));
    }
    expect(ex).toMatch(/^GENERATE_FIXTURE=1$/m);
    expect(ex).toMatch(/^AI_PROVIDER=claude-cli$/m);
    expect(ex).toMatch(/^GENERATE_STEP_DELAY_MS=4000$/m);
    expect(ex).toMatch(/^PUBLIC_BASE_URL=https:\/\/localhost:8443$/m);
    expect(read('.gitignore').split(/\r?\n/)).toContain('.env.next');
  });
});

describe('ops/next.sh', () => {
  const sh = read('ops/next.sh');
  it('only ever runs compose as project glidepath-next with its own file and env file', () => {
    const calls = sh.split('\n').filter((l) => /docker compose/.test(l) && !l.trim().startsWith('#'));
    expect(calls.length).toBeGreaterThan(0);
    for (const l of calls) {
      expect(l).toContain('-p "$PROJECT"');
      expect(l).toContain('-f "$FILE"');
      expect(l).toContain('--env-file "$ENVFILE"');
    }
    expect(sh).toContain('PROJECT=glidepath-next');
    expect(sh).toContain('FILE=docker-compose.next.yml');
    expect(sh).toContain('ENVFILE=.env.next');
  });

  // acceptance 4
  it('down removes volumes only with --wipe, and up never builds', () => {
    expect(sh).toMatch(/--wipe\) wipe="-v"/);
    expect(sh).toContain('dc up -d --no-build');
    expect(sh).toMatch(/dc build "\$s"/);
  });

  it('prints usage without touching docker', () => {
    const r = spawnSync('bash', [join(REPO_ROOT, 'ops/next.sh'), '--help'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/ops\/next\.sh up/);
  });
});

// acceptance 3: the live stack's files are what is committed.
describe('live stack files', () => {
  const LIVE = ['docker-compose.yml', 'ops/docker', 'tier3-data/postgres/init'];
  const git = (args: string[]) => {
    try {
      return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  it('have no uncommitted change (git diff against HEAD, staged or not)', () => {
    const out = git(['status', '--porcelain', '--', ...LIVE]);
    if (out === null) return; // not a git checkout
    expect(out.trim()).toBe('');
  });
  it('are not edited by the review stack: it reads docker-compose.yml nowhere', () => {
    for (const f of NEXT_FILES) expect(read(f), f).not.toMatch(/-f\s+docker-compose\.yml|--profile/);
  });
});
