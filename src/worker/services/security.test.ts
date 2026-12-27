import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { authMiddleware, requireAuth } from '../middleware/auth.ts';
import type { AppEnv } from '../env.ts';
import {
  assertNoHeaderInjection,
  buildInviteEmailHtml,
  buildInviteEmailText,
  dotStuffMime,
  isEmailConfigured,
  sendEmail,
  validateEmailAddress,
  type SmtpSocketLike,
} from './email.ts';
import { isTelegramConfigured, sendTelegramMessage } from './telegram.ts';
import type { Env } from '../env.ts';

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    AI: {} as Ai,
    ENVIRONMENT: 'production',
    APP_URL: 'https://procureflow-ai.codesentinel-app.workers.dev',
    AI_MODEL_PRIMARY: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    AI_MODEL_FAST: '@cf/meta/llama-3.1-8b-instruct',
    AI_MODEL_VISION: '@cf/meta/llama-3.2-11b-vision-instruct',
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '465',
    SMTP_SECURE: 'true',
    SMTP_SENDER_NAME: 'ProcureFlow AI',
    SMTP_DAILY_LIMIT: '400',
    ...overrides,
  };
}

function createMockSmtpSocket(responses: string[]) {
  const sentChunks: string[] = [];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let idx = 0;

  const readable = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < responses.length) {
        controller.enqueue(encoder.encode(`${responses[idx++]}\r\n`));
      } else {
        controller.close();
      }
    },
  });

  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      sentChunks.push(decoder.decode(chunk));
    },
  });

  const socket: SmtpSocketLike = {
    readable,
    writable,
    close: async () => undefined,
  };

  return { socket, sentChunks };
}

describe('Gmail SMTP configuration & injection protection', () => {
  it('treats missing or placeholder SMTP credentials as unconfigured', () => {
    expect(isEmailConfigured(makeEnv({ SMTP_USER: undefined, SMTP_PASS: undefined }))).toBe(false);
    expect(
      isEmailConfigured(makeEnv({ SMTP_USER: 'you@gmail.com', SMTP_PASS: 'abcdefghijklmnop' })),
    ).toBe(false);
    expect(
      isEmailConfigured(
        makeEnv({ SMTP_USER: 'sender@gmail.com', SMTP_PASS: 'your-16-char-google-app-password' }),
      ),
    ).toBe(false);
    expect(
      isEmailConfigured(makeEnv({ SMTP_USER: 'sender@gmail.com', SMTP_PASS: 'abcdefghijklmnop' })),
    ).toBe(true);
  });

  it('rejects CR, LF, and NUL injection in headers and addresses', () => {
    expect(() => assertNoHeaderInjection('Hello\r\nBcc: evil@attacker.com', 'subject')).toThrow();
    expect(() => assertNoHeaderInjection('Name\nEvil', 'toName')).toThrow();
    expect(() => assertNoHeaderInjection('Bad\0Byte', 'subject')).toThrow();
    expect(() => validateEmailAddress('a@b.com\r\nRCPT TO:<evil@x.com>', 'to')).toThrow();
    expect(() => validateEmailAddress('not-an-email', 'to')).toThrow();
    expect(validateEmailAddress('user@company.in', 'to')).toBe('user@company.in');
  });

  it('dot-stuffs lines starting with a period per RFC 5321', () => {
    expect(dotStuffMime('line1\n.hidden\r\n..double\nnormal')).toBe(
      'line1\r\n..hidden\r\n...double\r\nnormal',
    );
  });

  it('never logs OTP codes or returns sent=true when SMTP is unconfigured', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const res = await sendEmail(makeEnv({ SMTP_USER: undefined, SMTP_PASS: undefined }), {
      to: 'user@company.in',
      subject: 'Your ProcureFlow AI verification code: 482910',
      html: '<p>482910</p>',
    });
    expect(res.sent).toBe(false);
    expect(res.provider).toBe('unconfigured');
    expect(logSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('rejects header injection inside sendEmail before opening any socket', async () => {
    const factory = vi.fn();
    const res = await sendEmail(
      makeEnv({ SMTP_USER: 'sender@gmail.com', SMTP_PASS: 'abcdefghijklmnop' }),
      {
        to: 'user@company.in',
        subject: 'Invoice\r\nBcc: attacker@evil.com',
        html: '<p>Test</p>',
      },
      { socketFactory: factory, skipDailyCap: true },
    );
    expect(res.sent).toBe(false);
    expect(factory).not.toHaveBeenCalled();
  });

  it('completes Gmail SMTP AUTH LOGIN handshake and uses SMTP_USER as sender', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { socket, sentChunks } = createMockSmtpSocket([
      '220 smtp.gmail.com ESMTP ready',
      '250-smtp.gmail.com at your service\r\n250 AUTH LOGIN PLAIN',
      '334 VXNlcm5hbWU6',
      '334 UGFzc3dvcmQ6',
      '235 2.7.0 Accepted',
      '250 2.1.0 OK',
      '250 2.1.5 OK',
      '354 Go ahead',
      '250 2.0.0 OK queued',
      '221 2.0.0 closing connection',
    ]);

    const res = await sendEmail(
      makeEnv({ SMTP_USER: 'sender@gmail.com', SMTP_PASS: 'supersecretpass1' }),
      {
        to: 'recipient@company.in',
        toName: 'Priya Sharma',
        subject: 'Test Verification',
        html: '<p>Hello</p>',
        text: 'Hello',
      },
      { socketFactory: () => socket, skipDailyCap: true },
    );

    expect(res.sent).toBe(true);
    expect(res.provider).toBe('gmail_smtp');
    expect(res.messageId).toContain('@gmail.com');
    const transcript = sentChunks.join('');
    expect(transcript).toContain('EHLO procureflow-ai.codesentinel-app.workers.dev\r\n');
    expect(transcript).toContain('AUTH LOGIN\r\n');
    expect(transcript).toContain('MAIL FROM:<sender@gmail.com>\r\n');
    expect(transcript).toContain('RCPT TO:<recipient@company.in>\r\n');
    expect(transcript).toContain('From: "ProcureFlow AI" <sender@gmail.com>\r\n');
    expect(transcript).toContain('Reply-To: <sender@gmail.com>\r\n');
    expect(transcript).not.toContain('supersecretpass1');
    expect(logSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('builds invite HTML and plain-text emails containing both link and invite key with escaping', () => {
    const html = buildInviteEmailHtml({
      orgName: 'Acme <Ltd>',
      role: 'admin',
      acceptUrl: 'https://procureflow.test/onboarding?invite=tok_abc123',
      inviteKey: 'tok_abc123',
      inviterName: 'Shubhranshu',
      expiresInDays: 7,
    });
    expect(html).toContain('Acme &lt;Ltd&gt;');
    expect(html).toContain('tok_abc123');
    expect(html).toContain('https://procureflow.test/onboarding?invite=tok_abc123');
    expect(html).toContain('Shubhranshu');

    const text = buildInviteEmailText({
      orgName: 'Acme Ltd',
      role: 'admin',
      acceptUrl: 'https://procureflow.test/onboarding?invite=tok_abc123',
      inviteKey: 'tok_abc123',
      inviterName: 'Shubhranshu',
      expiresInDays: 7,
    });
    expect(text).toContain('https://procureflow.test/onboarding?invite=tok_abc123');
    expect(text).toContain('tok_abc123');
  });

  it('redacts SMTP_PASS from returned server error messages', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const secret = 'myverysecretapp1';
    const { socket } = createMockSmtpSocket([
      '220 smtp.gmail.com ESMTP ready',
      '250 smtp.gmail.com ready',
      '334 VXNlcm5hbWU6',
      '334 UGFzc3dvcmQ6',
      `535 5.7.8 Bad credentials ${secret}`,
    ]);

    const res = await sendEmail(
      makeEnv({ SMTP_USER: 'sender@gmail.com', SMTP_PASS: secret }),
      { to: 'user@company.in', subject: 'OTP', html: '<p>123456</p>' },
      { socketFactory: () => socket, skipDailyCap: true },
    );

    expect(res.sent).toBe(false);
    expect(res.provider).toBe('gmail_smtp');
    expect(res.error).toContain('535');
    expect(res.error).not.toContain(secret);
    expect(res.error).toContain('[REDACTED]');
    expect(errSpy).toHaveBeenCalledOnce();
    expect(String(errSpy.mock.calls[0]?.[0] ?? '')).not.toContain(secret);
    errSpy.mockRestore();
  });

  it('never logs Telegram bodies or returns sent=true in production without token', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(isTelegramConfigured(makeEnv({ TELEGRAM_BOT_TOKEN: undefined }))).toBe(false);
    const res = await sendTelegramMessage(makeEnv(), '12345', 'Secret approval payload');
    expect(res.sent).toBe(false);
    expect(res.provider).toBe('unconfigured');
    expect(logSpy).not.toHaveBeenCalled();

    const devRes = await sendTelegramMessage(
      makeEnv({ ENVIRONMENT: 'development' }),
      '12345',
      'Secret approval payload',
    );
    expect(devRes.sent).toBe(false);
    expect(devRes.provider).toBe('unconfigured');
    expect(logSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('rejects X-Demo-User header and demo: bearer tokens unconditionally', async () => {
    const app = new Hono<AppEnv>();
    app.use('/api/*', authMiddleware);
    app.get('/api/protected', requireAuth, (c) => c.json({ ok: true, user: c.get('user') }));

    const env = {
      ...makeEnv({ ENVIRONMENT: 'development', FIREBASE_PROJECT_ID: 'test-project' }),
      DEMO_MODE: 'true',
    } as AppEnv['Bindings'];

    const headerRes = await app.request(
      'http://localhost/api/protected',
      { headers: { 'X-Demo-User': 'admin@acme.in' } },
      env,
    );
    expect(headerRes.status).toBe(401);

    const bearerRes = await app.request(
      'http://localhost/api/protected',
      { headers: { Authorization: 'Bearer demo:admin@acme.in' } },
      env,
    );
    expect(bearerRes.status).toBe(401);
  });
});
