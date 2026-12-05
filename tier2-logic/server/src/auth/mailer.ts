import { createTransport } from 'nodemailer';

/**
 * Outgoing mail for magic links (ADR-014). Locally SMTP_URL points at the mailpit container, so
 * sign-in works with no internet; on a host with a mail server, SMTP_URL points there
 * (`smtps://user:pass@host:465`, or `smtp://` with STARTTLS when the server offers it).
 */

export interface MagicLinkMail {
  readonly to: string;
  readonly link: string;
  readonly ttlMin: number;
}

export interface InviteMail {
  readonly to: string;
  readonly tenantName: string;
  readonly inviterName: string;
  readonly link: string;
  readonly ttlDays: number;
}

export interface TenantReadyMail {
  readonly to: string;
  readonly tenantName: string;
  readonly link: string;
}

export interface Mailer {
  sendMagicLink(mail: MagicLinkMail): Promise<void>;
  sendInvite(mail: InviteMail): Promise<void>;
  sendTenantReady(mail: TenantReadyMail): Promise<void>;
  close(): void;
}

export const MAIL_PROVIDERS = ['smtp', 'log', 'memory'] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

export interface MailMessage {
  readonly subject: string;
  readonly text: string;
}

/** A dead mail server must not hold a sign-in request open for nodemailer's default minutes. */
const SMTP_TIMEOUT_MS = 10_000;

/** Subject and plain-text body of the sign-in mail. The link is the only secret in it. */
export function magicLinkMessage(mail: MagicLinkMail): MailMessage {
  const minutes = mail.ttlMin === 1 ? '1 minute' : `${mail.ttlMin} minutes`;
  return {
    subject: 'Your Glidepath sign-in link',
    text: [
      'Open this link to sign in to Glidepath:',
      '',
      mail.link,
      '',
      `The link works once and expires in ${minutes}.`,
      'If you did not ask to sign in, ignore this e-mail.',
      '',
    ].join('\n'),
  };
}

/** Subject and plain-text body of an invitation to join a tenant. */
export function inviteMessage(mail: InviteMail): MailMessage {
  const days = mail.ttlDays === 1 ? '1 day' : `${mail.ttlDays} days`;
  return {
    subject: `${mail.inviterName} invited you to ${mail.tenantName} on Glidepath`,
    text: [
      `${mail.inviterName} invited you to join ${mail.tenantName} on Glidepath.`,
      '',
      'Open this link to accept and sign in:',
      '',
      mail.link,
      '',
      `The invitation expires in ${days}.`,
      'If you were not expecting it, ignore this e-mail.',
      '',
    ].join('\n'),
  };
}

/** Subject and plain-text body telling a tenant's creator that its workspace is ready. */
export function tenantReadyMessage(mail: TenantReadyMail): MailMessage {
  return {
    subject: `${mail.tenantName} is ready on Glidepath`,
    text: [
      `Your ${mail.tenantName} workspace on Glidepath is ready.`,
      '',
      'Open it here and sign in:',
      '',
      mail.link,
      '',
    ].join('\n'),
  };
}

/** Sender address: no-reply at the host users open the app on. */
export function senderFor(publicOrigin: string | null): string {
  const host = publicOrigin ? new URL(publicOrigin).hostname : 'localhost';
  return `Glidepath <no-reply@${host}>`;
}

/** Mailer over SMTP_URL (nodemailer). Attachments from files or URLs are disabled. */
export function smtpMailer(smtpUrl: string, from: string): Mailer {
  const transport = createTransport({
    url: smtpUrl,
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async sendMagicLink(mail) {
      const { subject, text } = magicLinkMessage(mail);
      await transport.sendMail({ from, to: mail.to, subject, text });
    },
    async sendInvite(mail) {
      const { subject, text } = inviteMessage(mail);
      await transport.sendMail({ from, to: mail.to, subject, text });
    },
    async sendTenantReady(mail) {
      const { subject, text } = tenantReadyMessage(mail);
      await transport.sendMail({ from, to: mail.to, subject, text });
    },
    close() {
      transport.close();
    },
  };
}

/** Writes template, recipient and subject to `log`; never the body or link (the link carries the token). */
export function logMailer(log: (msg: string, fields: Record<string, unknown>) => void): Mailer {
  const note = (template: string, to: string, subject: string): Promise<void> => {
    log('mail (log provider)', { template, to, subject });
    return Promise.resolve();
  };
  return {
    sendMagicLink: (mail) => note('magic-link', mail.to, magicLinkMessage(mail).subject),
    sendInvite: (mail) => note('invite', mail.to, inviteMessage(mail).subject),
    sendTenantReady: (mail) => note('tenant-ready', mail.to, tenantReadyMessage(mail).subject),
    close() {},
  };
}

export interface OutboxMessage extends MailMessage {
  readonly template: 'magic-link' | 'invite' | 'tenant-ready';
  readonly to: string;
}

/** In-process mailer for tests: every message lands in `outbox`. */
export function memoryMailer(): Mailer & { readonly outbox: OutboxMessage[] } {
  const outbox: OutboxMessage[] = [];
  const put = (template: OutboxMessage['template'], to: string, m: MailMessage): Promise<void> => {
    outbox.push({ template, to, ...m });
    return Promise.resolve();
  };
  return {
    outbox,
    sendMagicLink: (mail) => put('magic-link', mail.to, magicLinkMessage(mail)),
    sendInvite: (mail) => put('invite', mail.to, inviteMessage(mail)),
    sendTenantReady: (mail) => put('tenant-ready', mail.to, tenantReadyMessage(mail)),
    close() {},
  };
}

/** The mailer for MAIL_PROVIDER; null for `smtp` without an SMTP_URL (no mail can be sent). */
export function createMailer(opts: {
  provider: MailProvider;
  smtpUrl: string | null;
  from: string;
  log: (msg: string, fields: Record<string, unknown>) => void;
}): Mailer | null {
  if (opts.provider === 'log') return logMailer(opts.log);
  if (opts.provider === 'memory') return memoryMailer();
  return opts.smtpUrl ? smtpMailer(opts.smtpUrl, opts.from) : null;
}
