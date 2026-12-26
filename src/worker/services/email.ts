import type { Env } from '../env.ts';

export interface EmailMessage {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text?: string;
}

export interface EmailSendResult {
  sent: boolean;
  provider: 'brevo' | 'console_dev' | 'unconfigured';
  messageId?: string;
  error?: string;
}

export function isEmailConfigured(env: Env): boolean {
  const apiKey = env.BREVO_API_KEY;
  return Boolean(apiKey && apiKey.trim().length > 0 && !apiKey.startsWith('xkeysib-your-'));
}

/**
 * Brevo Free Plan transactional email sender (300 emails/day).
 * In production without BREVO_API_KEY, never logs message contents (OTPs, links)
 * and explicitly reports `provider: 'unconfigured'`.
 */
export async function sendEmail(env: Env, message: EmailMessage): Promise<EmailSendResult> {
  if (!isEmailConfigured(env)) {
    const allowDevConsole = env.DEMO_MODE === 'true' && env.ENVIRONMENT !== 'production';
    if (!allowDevConsole) {
      return {
        sent: false,
        provider: 'unconfigured',
        error: 'Email not configured. Add BREVO_API_KEY to enable email delivery.',
      };
    }
    // In local dev mode only: log metadata without OTP codes, tokens, or approval URLs
    console.log('[Email:console_dev] Email delivery simulated (BREVO_API_KEY not set in local dev)');
    return { sent: true, provider: 'console_dev', messageId: `dev_${crypto.randomUUID()}` };
  }

  const apiKey = env.BREVO_API_KEY!;

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: env.BREVO_SENDER_NAME || 'ProcureFlow AI',
          email: env.BREVO_SENDER_EMAIL || 'no-reply@procureflow.app',
        },
        to: [{ email: message.to, ...(message.toName ? { name: message.toName } : {}) }],
        subject: message.subject,
        htmlContent: message.html,
        ...(message.text ? { textContent: message.text } : {}),
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      return { sent: false, provider: 'brevo', error: `Brevo ${res.status}: ${errBody.slice(0, 200)}` };
    }

    const body = (await res.json()) as { messageId?: string };
    return { sent: true, provider: 'brevo', messageId: body.messageId };
  } catch (err) {
    return {
      sent: false,
      provider: 'brevo',
      error: err instanceof Error ? err.message : 'Unknown email error',
    };
  }
}

export function buildOtpEmailHtml(code: string, expiryMinutes = 5): string {
  return `
  <div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
    <h2 style="color:#0f172a;margin:0 0 8px;">Your ProcureFlow AI sign-in code</h2>
    <p style="color:#475569;font-size:14px;margin:0 0 20px;">Use this single-use verification code within ${expiryMinutes} minutes.</p>
    <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#4f46e5;background:#eef2ff;padding:16px;border-radius:8px;text-align:center;">
      ${code}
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

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
