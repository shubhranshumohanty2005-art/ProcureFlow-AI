import type { Env } from '../env.ts';
import { checkRateLimit } from '../middleware/rateLimit.ts';

export const DEFAULT_SMTP_HOST = 'smtp.gmail.com';
export const DEFAULT_SMTP_PORT = 465;
export const DEFAULT_SMTP_DAILY_LIMIT = 400; // Safely below Gmail's 500/day free personal limit
const SMTP_TIMEOUT_MS = 12_000;

const EMAIL_ADDR_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
const CONTROL_CHAR_RE = /[\r\n\0]/;

export interface EmailMessage {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text?: string;
}

export interface EmailSendResult {
  sent: boolean;
  provider: 'gmail_smtp' | 'unconfigured' | 'rate_limited';
  messageId?: string;
  error?: string;
}

export interface SmtpSocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export type SmtpSocketFactory = (host: string, port: number) => SmtpSocketLike;

export type EmailConfigReason =
  | 'ok'
  | 'missing_user'
  | 'missing_pass'
  | 'placeholder_user'
  | 'placeholder_pass'
  | 'invalid_email_format'
  | 'control_char_in_user'
  | 'control_char_in_pass';

/**
 * Returns a safe, value-free diagnostic reason explaining why SMTP is/isn't configured.
 */
export function getEmailConfigReason(env: Env): EmailConfigReason {
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.trim();
  if (!user) return 'missing_user';
  if (!pass) return 'missing_pass';
  if (user.includes('you@gmail.com') || user.includes('your-gmail')) return 'placeholder_user';
  if (pass.includes('your-16-char') || pass.includes('REPLACE_WITH')) return 'placeholder_pass';
  if (CONTROL_CHAR_RE.test(user)) return 'control_char_in_user';
  if (CONTROL_CHAR_RE.test(pass)) return 'control_char_in_pass';
  if (!EMAIL_ADDR_RE.test(user)) return 'invalid_email_format';
  return 'ok';
}

/**
 * Checks whether Gmail SMTP credentials are configured and not placeholder strings.
 */
export function isEmailConfigured(env: Env): boolean {
  return getEmailConfigReason(env) === 'ok';
}

/**
 * Strictly rejects CR, LF, and NUL bytes to prevent SMTP command & header injection.
 */
export function assertNoHeaderInjection(value: string, fieldName: string): string {
  if (CONTROL_CHAR_RE.test(value)) {
    throw new Error(`Invalid ${fieldName}: line breaks or null bytes are not allowed`);
  }
  return value;
}

export function validateEmailAddress(address: string, fieldName: string): string {
  const cleaned = assertNoHeaderInjection(address.trim(), fieldName);
  if (!EMAIL_ADDR_RE.test(cleaned) || cleaned.length > 254) {
    throw new Error(`Invalid ${fieldName} email address`);
  }
  return cleaned;
}

function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function wrapBase64(b64: string, width = 76): string {
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    chunks.push(b64.slice(i, i + width));
  }
  return chunks.join('\r\n');
}

function encodeMimeHeader(value: string): string {
  const safe = assertNoHeaderInjection(value, 'header');
  if (/^[\x20-\x7E]*$/.test(safe)) return safe;
  return `=?UTF-8?B?${encodeBase64Utf8(safe)}?=`;
}

function formatDisplayAddress(email: string, name?: string): string {
  const safeEmail = validateEmailAddress(email, 'address');
  if (!name?.trim()) return `<${safeEmail}>`;
  const safeName = assertNoHeaderInjection(name.trim(), 'name').replace(/"/g, "'");
  const encoded = /^[\x20-\x7E]*$/.test(safeName) ? `"${safeName}"` : encodeMimeHeader(safeName);
  return `${encoded} <${safeEmail}>`;
}

/**
 * RFC 5321 §4.5.2 transparency dot-stuffing for lines beginning with "."
 */
export function dotStuffMime(mime: string): string {
  return mime.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
}

export function buildMimeMessage(params: {
  fromEmail: string;
  fromName: string;
  toEmail: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
  messageId: string;
}): string {
  const boundary = `pf_${crypto.randomUUID().replace(/-/g, '')}`;
  const dateHeader = new Date().toUTCString();
  const headers = [
    `Date: ${dateHeader}`,
    `From: ${formatDisplayAddress(params.fromEmail, params.fromName)}`,
    `Reply-To: <${validateEmailAddress(params.fromEmail, 'reply-to')}>`,
    `To: ${formatDisplayAddress(params.toEmail, params.toName)}`,
    `Subject: ${encodeMimeHeader(params.subject)}`,
    `Message-ID: <${params.messageId}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(encodeBase64Utf8(params.text)),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(encodeBase64Utf8(params.html)),
    `--${boundary}--`,
    '',
  ].join('\r\n');

  return `${headers.join('\r\n')}\r\n\r\n${body}`;
}

function redactSecret(text: string, secret: string): string {
  if (!secret) return text;
  const b64Secret = encodeBase64Utf8(secret);
  return text.split(secret).join('[REDACTED]').split(b64Secret).join('[REDACTED]');
}

async function defaultSocketFactory(host: string, port: number): Promise<SmtpSocketLike> {
  // Dynamic import keeps Node/Vitest unit tests decoupled from the Workers-only runtime module
  const mod = await import('cloudflare:sockets');
  return mod.connect(
    { hostname: host, port },
    { secureTransport: 'on', allowHalfOpen: false },
  ) as SmtpSocketLike;
}

class SmtpLineReader {
  private buffer = '';
  private decoder = new TextDecoder();

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

  async readResponse(timeoutMs: number): Promise<{ code: number; lines: string[]; raw: string }> {
    const lines: string[] = [];
    const deadline = Date.now() + timeoutMs;

    while (true) {
      let idx = this.buffer.indexOf('\r\n');
      while (idx === -1) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error('SMTP read timed out');
        }
        const readPromise = this.reader.read();
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timerId = setTimeout(() => reject(new Error('SMTP read timed out')), remaining);
        });
        const { value, done } = await Promise.race([readPromise, timeoutPromise]).finally(() => {
          if (timerId !== undefined) clearTimeout(timerId);
        });
        if (done) {
          if (this.buffer.trim()) {
            const tail = this.buffer.trim();
            this.buffer = '';
            const code = Number.parseInt(tail.slice(0, 3), 10);
            lines.push(tail);
            return { code: Number.isFinite(code) ? code : 0, lines, raw: lines.join(' | ') };
          }
          throw new Error('SMTP connection closed unexpectedly by server');
        }
        this.buffer += this.decoder.decode(value, { stream: true });
        idx = this.buffer.indexOf('\r\n');
      }

      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      lines.push(line);

      // RFC 5321 §4.2.1: multi-line reply lines have "-" at index 3; final line has " " or end
      if (line.length >= 3 && /^\d{3}( |$)/.test(line)) {
        const code = Number.parseInt(line.slice(0, 3), 10);
        return { code, lines, raw: lines.join(' | ') };
      }
    }
  }
}

export async function sendViaSmtpSocket(
  opts: {
    host: string;
    port: number;
    user: string;
    pass: string;
    senderName: string;
    ehloDomain?: string;
    message: EmailMessage;
  },
  socketFactory?: SmtpSocketFactory,
): Promise<{ messageId: string }> {
  const fromEmail = validateEmailAddress(opts.user, 'SMTP_USER');
  const toEmail = validateEmailAddress(opts.message.to, 'to');
  const subject = assertNoHeaderInjection(opts.message.subject, 'subject');
  const senderName = assertNoHeaderInjection(opts.senderName, 'SMTP_SENDER_NAME');
  const cleanPass = assertNoHeaderInjection(opts.pass.replace(/\s+/g, ''), 'SMTP_PASS');

  const safeHost = assertNoHeaderInjection(opts.host.trim(), 'SMTP_HOST');
  const domain = fromEmail.split('@')[1] ?? 'localhost';
  const rawEhlo = opts.ehloDomain?.trim().replace(/[^a-zA-Z0-9.-]/g, '') || '';
  const ehloDomain = rawEhlo && rawEhlo.includes('.') ? rawEhlo : domain;
  const messageId = `${crypto.randomUUID()}@${domain}`;
  const plainText = opts.message.text ?? opts.message.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  const socket = socketFactory
    ? socketFactory(safeHost, opts.port)
    : await defaultSocketFactory(safeHost, opts.port);

  const encoder = new TextEncoder();
  const writer = socket.writable.getWriter();
  const reader = new SmtpLineReader(socket.readable.getReader());

  const writeLine = async (line: string) => {
    await writer.write(encoder.encode(`${line}\r\n`));
  };

  const expectCode = async (allowed: number[], step: string) => {
    const res = await reader.readResponse(SMTP_TIMEOUT_MS);
    if (!allowed.includes(res.code)) {
      const safeRaw = redactSecret(res.raw, cleanPass).slice(0, 260);
      throw new Error(`SMTP ${step} rejected (${res.code}): ${safeRaw}`);
    }
    return res;
  };

  try {
    await expectCode([220], 'greeting');

    await writeLine(`EHLO ${ehloDomain}`);
    await expectCode([250], 'EHLO');

    // AUTH LOGIN avoids embedding user+pass in a single line
    await writeLine('AUTH LOGIN');
    await expectCode([334], 'AUTH LOGIN');

    await writeLine(encodeBase64Utf8(fromEmail));
    await expectCode([334], 'AUTH username');

    await writeLine(encodeBase64Utf8(cleanPass));
    await expectCode([235], 'AUTH password');

    await writeLine(`MAIL FROM:<${fromEmail}>`);
    await expectCode([250], 'MAIL FROM');

    await writeLine(`RCPT TO:<${toEmail}>`);
    await expectCode([250, 251], 'RCPT TO');

    await writeLine('DATA');
    await expectCode([354], 'DATA');

    const mime = buildMimeMessage({
      fromEmail,
      fromName: senderName,
      toEmail,
      toName: opts.message.toName,
      subject,
      text: plainText,
      html: opts.message.html,
      messageId,
    });

    await writer.write(encoder.encode(`${dotStuffMime(mime)}\r\n.\r\n`));
    await expectCode([250], 'message body');

    await writeLine('QUIT');
    await reader.readResponse(3000).catch(() => undefined);

    return { messageId };
  } finally {
    try {
      writer.releaseLock();
    } catch {
      // ignore
    }
    await socket.close().catch(() => undefined);
  }
}

function parseDailyLimit(raw?: string): number {
  const n = Number.parseInt(raw ?? '', 10);
  if (Number.isFinite(n) && n > 0 && n <= 490) return n;
  return DEFAULT_SMTP_DAILY_LIMIT;
}

/**
 * Sends transactional email via Gmail SMTP (`smtp.gmail.com:465`, implicit TLS).
 * Enforces a global daily cap in D1 below Gmail's 500/day free limit.
 * NEVER logs passwords, OTP codes, approval links, or message bodies.
 */
export async function sendEmail(
  env: Env,
  message: EmailMessage,
  opts?: { socketFactory?: SmtpSocketFactory; skipDailyCap?: boolean },
): Promise<EmailSendResult> {
  if (!isEmailConfigured(env)) {
    return {
      sent: false,
      provider: 'unconfigured',
      error: 'Email not configured. Set SMTP_USER and SMTP_PASS Worker secrets.',
    };
  }

  // Reject header / SMTP injection before consuming daily quota or opening sockets
  try {
    validateEmailAddress(message.to, 'to');
    assertNoHeaderInjection(message.subject, 'subject');
    if (message.toName) assertNoHeaderInjection(message.toName, 'toName');
  } catch (err) {
    return {
      sent: false,
      provider: 'gmail_smtp',
      error: err instanceof Error ? err.message : 'Invalid email parameters',
    };
  }

  // Enforce global daily send cap safely below Gmail's 500/day free limit
  if (!opts?.skipDailyCap && env.DB && typeof env.DB.prepare === 'function') {
    const dayKey = new Date().toISOString().slice(0, 10);
    const limit = parseDailyLimit(env.SMTP_DAILY_LIMIT);
    const cap = await checkRateLimit(env.DB, `smtp:daily:${dayKey}`, limit, 86_400);
    if (!cap.allowed) {
      return {
        sent: false,
        provider: 'rate_limited',
        error: `Daily email send limit reached (${limit}/day). Try again tomorrow.`,
      };
    }
  }

  const host = env.SMTP_HOST?.trim() || DEFAULT_SMTP_HOST;
  const port = Number.parseInt(env.SMTP_PORT ?? '', 10) || DEFAULT_SMTP_PORT;
  const senderName = env.SMTP_SENDER_NAME?.trim() || 'ProcureFlow AI';
  let ehloDomain: string | undefined;
  if (env.APP_URL) {
    try {
      ehloDomain = new URL(env.APP_URL).hostname;
    } catch {
      ehloDomain = undefined;
    }
  }

  try {
    const { messageId } = await sendViaSmtpSocket(
      {
        host,
        port,
        user: env.SMTP_USER!.trim(),
        pass: env.SMTP_PASS!.trim(),
        senderName,
        ehloDomain,
        message,
      },
      opts?.socketFactory,
    );
    return { sent: true, provider: 'gmail_smtp', messageId };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'SMTP connection failed';
    const safeMsg = redactSecret(rawMsg, env.SMTP_PASS ?? '').slice(0, 260);
    console.error(`[SMTP Send Failed] host=${host} port=${port}: ${safeMsg}`);
    return {
      sent: false,
      provider: 'gmail_smtp',
      error: safeMsg,
    };
  }
}

export function buildOtpEmailHtml(code: string, expiryMinutes = 5): string {
  return `
  <div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
    <h2 style="color:#0f172a;margin:0 0 8px;">Your ProcureFlow AI sign-in code</h2>
    <p style="color:#475569;font-size:14px;margin:0 0 20px;">Use this single-use verification code within ${expiryMinutes} minutes.</p>
    <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#4f46e5;background:#eef2ff;padding:16px;border-radius:8px;text-align:center;">
      ${escapeHtml(code)}
    </div>
    <p style="color:#64748b;font-size:12px;margin:20px 0 0;">If you did not request this code, you can safely ignore this email.</p>
  </div>`;
}

export function buildApprovalEmailHtml(params: {
  title: string;
  amountLabel: string;
  requesterName: string;
  department: string;
  confirmUrl: string;
  expiresInHours?: number;
}): string {
  return `
  <div style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
    <div style="font-size:12px;font-weight:600;color:#4f46e5;text-transform:uppercase;letter-spacing:0.06em;">Approval Required</div>
    <h2 style="color:#0f172a;margin:8px 0;">${escapeHtml(params.title)}</h2>
    <p style="color:#475569;font-size:14px;margin:0 0 16px;">
      Requested by <strong>${escapeHtml(params.requesterName)}</strong> · ${escapeHtml(params.department)} · <strong>${escapeHtml(params.amountLabel)}</strong>
    </p>
    <a href="${escapeHtml(params.confirmUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;font-size:14px;">
      Review &amp; Approve or Reject
    </a>
    <p style="color:#64748b;font-size:12px;margin:18px 0 0;">
      For security, opening this link will never auto-approve. You must confirm your decision on the page. Expires in ${params.expiresInHours ?? 48} hours (single-use).
    </p>
  </div>`;
}

export function buildInviteEmailText(params: {
  orgName: string;
  role: string;
  acceptUrl: string;
  inviteKey: string;
  inviterName?: string;
  expiresInDays?: number;
}): string {
  const days = params.expiresInDays ?? 7;
  const invitedBy = params.inviterName ? ` by ${params.inviterName}` : '';
  return [
    `You have been invited${invitedBy} to join ${params.orgName} on ProcureFlow AI as ${params.role}.`,
    '',
    `Accept invitation link: ${params.acceptUrl}`,
    `Invite key (paste on onboarding): ${params.inviteKey}`,
    '',
    `This invitation expires in ${days} days and can only be used once by this email address.`,
    'If you were not expecting this invitation, you can safely ignore this email.',
  ].join('\n');
}

export function buildInviteEmailHtml(params: {
  orgName: string;
  role: string;
  acceptUrl: string;
  inviteKey: string;
  inviterName?: string;
  expiresInDays?: number;
}): string {
  const days = params.expiresInDays ?? 7;
  const invitedBy = params.inviterName
    ? ` by <strong>${escapeHtml(params.inviterName)}</strong>`
    : '';
  return `
  <div style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
    <div style="font-size:12px;font-weight:600;color:#4f46e5;text-transform:uppercase;letter-spacing:0.06em;">Workspace Invitation</div>
    <h2 style="color:#0f172a;margin:8px 0 10px;">Join ${escapeHtml(params.orgName)} on ProcureFlow AI</h2>
    <p style="color:#475569;font-size:14px;line-height:1.5;margin:0 0 18px;">
      You have been invited${invitedBy} to join <strong>${escapeHtml(params.orgName)}</strong> with the <strong>${escapeHtml(params.role)}</strong> role.
    </p>
    <a href="${escapeHtml(params.acceptUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;font-size:14px;">
      Accept Invitation
    </a>
    <div style="margin:20px 0 16px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px;">Invite Key</div>
      <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;color:#0f172a;word-break:break-all;">${escapeHtml(params.inviteKey)}</div>
    </div>
    <p style="color:#64748b;font-size:12px;line-height:1.5;margin:0 0 8px;">
      If the button does not work, open this link in your browser:<br />
      <a href="${escapeHtml(params.acceptUrl)}" style="color:#4f46e5;word-break:break-all;">${escapeHtml(params.acceptUrl)}</a>
    </p>
    <p style="color:#94a3b8;font-size:12px;margin:14px 0 0;">
      Expires in ${days} days (single-use). If you were not expecting this invitation, you can safely ignore this email.
    </p>
  </div>`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
