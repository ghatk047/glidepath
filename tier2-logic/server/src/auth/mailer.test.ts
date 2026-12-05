import { describe, expect, it } from 'vitest';
import { loadConfig } from '../app/config';
import {
  createMailer,
  inviteMessage,
  logMailer,
  magicLinkMessage,
  memoryMailer,
  tenantReadyMessage,
} from './mailer';

const LINK = 'https://glide.example.test/api/invites/accept?token=SECRET-TOKEN';
const invite = { to: 'a@example.test', tenantName: 'Acme', inviterName: 'Pat', link: LINK, ttlDays: 7 };
const ready = { to: 'a@example.test', tenantName: 'Acme', link: LINK };

describe('templates', () => {
  it('magic link keeps its text', () => {
    const m = magicLinkMessage({ to: 'a@example.test', link: LINK, ttlMin: 15 });
    expect(m.subject).toBe('Your Glidepath sign-in link');
    expect(m.text).toContain(LINK);
    expect(m.text).toContain('expires in 15 minutes');
  });
  it('invite names the tenant and inviter, carries the link and expiry', () => {
    const m = inviteMessage(invite);
    expect(m.subject).toBe('Pat invited you to Acme on Glidepath');
    expect(m.text).toContain('Pat invited you to join Acme');
    expect(m.text).toContain(LINK);
    expect(m.text).toContain('expires in 7 days');
    expect(inviteMessage({ ...invite, ttlDays: 1 }).text).toContain('expires in 1 day.');
  });
  it('tenant-ready names the tenant and carries the link', () => {
    const m = tenantReadyMessage(ready);
    expect(m.subject).toBe('Acme is ready on Glidepath');
    expect(m.text).toContain(LINK);
  });
});

describe('memory provider', () => {
  it('collects every template in the outbox', async () => {
    const mailer = memoryMailer();
    await mailer.sendMagicLink({ to: 'a@example.test', link: LINK, ttlMin: 15 });
    await mailer.sendInvite(invite);
    await mailer.sendTenantReady(ready);
    expect(mailer.outbox.map((o) => o.template)).toEqual(['magic-link', 'invite', 'tenant-ready']);
    expect(mailer.outbox[1]?.text).toContain(LINK);
    expect(mailer.outbox.every((o) => o.to === 'a@example.test')).toBe(true);
  });
});

describe('log provider', () => {
  it('logs template, recipient and subject, never the link or token', async () => {
    const lines: unknown[] = [];
    const mailer = logMailer((msg, fields) => lines.push({ msg, ...fields }));
    await mailer.sendMagicLink({ to: 'a@example.test', link: LINK, ttlMin: 15 });
    await mailer.sendInvite(invite);
    await mailer.sendTenantReady(ready);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatchObject({ template: 'invite', to: 'a@example.test', subject: 'Pat invited you to Acme on Glidepath' });
    expect(JSON.stringify(lines)).not.toMatch(/SECRET-TOKEN|https:/);
  });
});

describe('createMailer', () => {
  const base = { from: 'Glidepath <no-reply@localhost>', log: () => undefined };
  it('smtp without SMTP_URL has no mailer; with it, a transport', () => {
    expect(createMailer({ ...base, provider: 'smtp', smtpUrl: null })).toBeNull();
    const m = createMailer({ ...base, provider: 'smtp', smtpUrl: 'smtp://127.0.0.1:1' });
    expect(m).not.toBeNull();
    m?.close();
  });
  it('log and memory need no SMTP_URL', async () => {
    const lines: string[] = [];
    const log = createMailer({ ...base, log: (m) => lines.push(m), provider: 'log', smtpUrl: null });
    await log?.sendTenantReady(ready);
    expect(lines).toHaveLength(1);
    expect(createMailer({ ...base, provider: 'memory', smtpUrl: null })).not.toBeNull();
  });
});

describe('MAIL_PROVIDER config', () => {
  const env = { DATABASE_URL: 'postgres://u@h/d', AUTH_SECRET: 'x'.repeat(20) };
  it('defaults to smtp; blank is the default', () => {
    expect(loadConfig(env).MAIL_PROVIDER).toBe('smtp');
    expect(loadConfig({ ...env, MAIL_PROVIDER: '' }).MAIL_PROVIDER).toBe('smtp');
  });
  it('accepts log and memory, rejects others', () => {
    expect(loadConfig({ ...env, MAIL_PROVIDER: 'log' }).MAIL_PROVIDER).toBe('log');
    expect(loadConfig({ ...env, MAIL_PROVIDER: 'memory' }).MAIL_PROVIDER).toBe('memory');
    expect(() => loadConfig({ ...env, MAIL_PROVIDER: 'ses' })).toThrow(/MAIL_PROVIDER/);
  });
});
