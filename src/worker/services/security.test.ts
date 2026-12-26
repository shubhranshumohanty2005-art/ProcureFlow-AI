import { describe, expect, it, vi } from 'vitest';
import { isEmailConfigured, sendEmail } from './email.ts';
import { isTelegramConfigured, sendTelegramMessage } from './telegram.ts';
import type { Env } from '../env.ts';

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    BUCKET: {} as R2Bucket,
    AI: {} as Ai,
    ENVIRONMENT: 'production',
    APP_URL: 'https://procureflow-ai.codesentinel-app.workers.dev',
    DEMO_MODE: 'false',
    AI_MODEL_PRIMARY: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    AI_MODEL_FAST: '@cf/meta/llama-3.1-8b-instruct',
    AI_MODEL_VISION: '@cf/meta/llama-3.2-11b-vision-instruct',
    BREVO_SENDER_EMAIL: 'no-reply@procureflow.app',
    BREVO_SENDER_NAME: 'ProcureFlow AI',
    ...overrides,
  };
}

describe('Production safety guards (email & Telegram)', () => {
  it('treats missing or placeholder Brevo API keys as unconfigured', () => {
    expect(isEmailConfigured(makeEnv({ BREVO_API_KEY: undefined }))).toBe(false);
    expect(isEmailConfigured(makeEnv({ BREVO_API_KEY: 'xkeysib-your-brevo-api-key' }))).toBe(false);
    expect(isEmailConfigured(makeEnv({ BREVO_API_KEY: 'xkeysib-real-key-12345' }))).toBe(true);
  });

  it('never logs OTP codes or returns sent=true in production without Brevo', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const res = await sendEmail(makeEnv({ BREVO_API_KEY: undefined }), {
      to: 'user@company.in',
      subject: 'Your ProcureFlow AI verification code: 482910',
      html: '<p>482910</p>',
    });
    expect(res.sent).toBe(false);
    expect(res.provider).toBe('unconfigured');
    expect(logSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('redacts OTP codes from dev console logs when simulating email locally', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const res = await sendEmail(
      makeEnv({ ENVIRONMENT: 'development', DEMO_MODE: 'true', BREVO_API_KEY: undefined }),
      {
        to: 'user@company.in',
        subject: 'Your ProcureFlow AI verification code: 912345',
        html: '<p>912345</p>',
      },
    );
    expect(res.provider).toBe('console_dev');
    expect(logSpy).toHaveBeenCalledTimes(1);
    const logged = String(logSpy.mock.calls[0]?.[0] ?? '');
    expect(logged).not.toContain('912345');
    logSpy.mockRestore();
  });

  it('never logs Telegram bodies or returns sent=true in production without token', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(isTelegramConfigured(makeEnv({ TELEGRAM_BOT_TOKEN: undefined }))).toBe(false);
    const res = await sendTelegramMessage(makeEnv(), '12345', 'Secret approval payload');
    expect(res.sent).toBe(false);
    expect(res.provider).toBe('unconfigured');
    expect(logSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });
});
