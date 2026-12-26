import type { Env } from '../env.ts';
import { runScheduledTasks } from '../modules/channels/cron-tasks.ts';

/**
 * Scheduled job runner invoked by Cloudflare Cron Triggers.
 * Free plan allows up to 5 crons per account, so all checks run here:
 * - "0 * * * *" (hourly): approval escalations & overdue dispute follow-ups
 * - "0 4 * * *" (daily 09:30 IST): contract expiry reminders & inventory reorder checks
 */
export async function handleScheduled(
  _controller: ScheduledController,
  env: Env,
): Promise<void> {
  await runScheduledTasks(env);
}
