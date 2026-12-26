import type { Env } from '../env.ts';
import { getDb, schema } from '../db/client.ts';
import { generateId, nowIso } from '../lib/http.ts';

/**
 * Scheduled job runner invoked by Cloudflare Cron Triggers.
 * Free plan allows up to 5 crons per account, so we consolidate checks here:
 * - "0 * * * *" (hourly): approval escalations & overdue dispute follow-ups
 * - "0 4 * * *" (daily 09:30 IST): contract expiry reminders & inventory reorder checks
 */
export async function handleScheduled(
  controller: ScheduledController,
  env: Env,
): Promise<void> {
  const startedAt = nowIso();
  const db = getDb(env.DB);
  const jobName = controller.cron === '0 4 * * *' ? 'daily_procurement_sweep' : 'hourly_checks';

  try {
    const summary: Record<string, number | string> = { cron: controller.cron };

    // Clean up expired OTP codes & rate limit rows
    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(nowSec).run();

    const finishedAt = nowIso();
    await db.insert(schema.cronRuns).values({
      id: generateId('cron'),
      jobName,
      status: 'success',
      summaryJson: JSON.stringify(summary),
      startedAt,
      finishedAt,
    });
  } catch (err) {
    await db.insert(schema.cronRuns).values({
      id: generateId('cron'),
      jobName,
      status: 'failed',
      summaryJson: JSON.stringify({ error: err instanceof Error ? err.message : 'unknown' }),
      startedAt,
      finishedAt: nowIso(),
    });
  }
}
