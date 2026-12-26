import type { Env } from '../env.ts';

export interface TelegramResult {
  sent: boolean;
  provider: 'telegram' | 'console_dev' | 'unconfigured';
  error?: string;
}

export function isTelegramConfigured(env: Env): boolean {
  const token = env.TELEGRAM_BOT_TOKEN;
  return Boolean(token && token.trim().length > 0 && !token.includes('your-telegram-bot-token'));
}

export async function sendTelegramMessage(
  env: Env,
  chatId: string,
  text: string,
  replyMarkup?: {
    inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
  },
): Promise<TelegramResult> {
  if (!isTelegramConfigured(env)) {
    const allowDevConsole = env.DEMO_MODE === 'true' && env.ENVIRONMENT !== 'production';
    if (!allowDevConsole) {
      return {
        sent: false,
        provider: 'unconfigured',
        error: 'Telegram bot not configured. Add TELEGRAM_BOT_TOKEN to enable alerts.',
      };
    }
    console.log('[Telegram:console_dev] Telegram delivery simulated (TELEGRAM_BOT_TOKEN not set in local dev)');
    return { sent: true, provider: 'console_dev' };
  }

  const token = env.TELEGRAM_BOT_TOKEN!;

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      return { sent: false, provider: 'telegram', error: `Telegram ${res.status}: ${body.slice(0, 200)}` };
    }
    return { sent: true, provider: 'telegram' };
  } catch (err) {
    return {
      sent: false,
      provider: 'telegram',
      error: err instanceof Error ? err.message : 'Telegram send failed',
    };
  }
}

export async function answerTelegramCallback(
  env: Env,
  callbackQueryId: string,
  text: string,
): Promise<void> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token || token.includes('your-telegram-bot-token')) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackQueryId, text, show_alert: false }),
    });
  } catch {
    // Non-critical
  }
}
