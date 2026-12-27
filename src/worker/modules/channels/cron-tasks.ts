import { and, eq, gte, isNotNull, isNull, lte, notInArray } from 'drizzle-orm';
import { NOTIFICATION_TYPES } from '@shared/events.ts';
import type { Env } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { generateId, nowIso } from '../../lib/http.ts';
import { createNotification } from '../../services/audit.ts';
import { sendTelegramMessage } from '../../services/telegram.ts';
import { escapeTelegramHtml } from './service.ts';

export interface CronSweepSummary {
  orgId?: string;
  startedAt: string;
  finishedAt: string;
  contractsExpiringNotified: number;
  inventoryReordersNotified: number;
  approvalsEscalatedNotified: number;
  disputesFollowUpNotified: number;
  rateLimitsCleaned: number;
  otpRowsCleaned: number;
  telegramMessagesSent: number;
  errors: string[];
}

async function getOrgRecipients(
  db: ReturnType<typeof getDb>,
  orgId: string,
  roles: string[],
): Promise<string[]> {
  const rows = await db
    .select({ userId: schema.orgMemberships.userId, role: schema.orgMemberships.role })
    .from(schema.orgMemberships)
    .where(and(eq(schema.orgMemberships.orgId, orgId), eq(schema.orgMemberships.status, 'active')))
    .all();
  return rows.filter((r) => roles.includes(r.role)).map((r) => r.userId);
}

async function notifyTelegramSubscribers(
  env: Env,
  db: ReturnType<typeof getDb>,
  orgId: string,
  userIds: string[],
  pref: 'notifyAlerts' | 'notifyApprovals' | 'notifyDeliveries',
  messageHtml: string,
): Promise<number> {
  if (userIds.length === 0) return 0;
  const subs = await db
    .select()
    .from(schema.telegramSubscriptions)
    .where(
      and(
        eq(schema.telegramSubscriptions.orgId, orgId),
        eq(schema.telegramSubscriptions.isVerified, true),
        isNotNull(schema.telegramSubscriptions.chatId),
      ),
    )
    .all();

  let sentCount = 0;
  const recipientSet = new Set(userIds);
  for (const sub of subs) {
    if (!recipientSet.has(sub.userId) || !sub.chatId || !sub[pref]) continue;
    const res = await sendTelegramMessage(env, sub.chatId, messageHtml);
    if (res.sent) sentCount++;
  }
  return sentCount;
}

/**
 * Runs consolidated scheduled maintenance & proactive notification sweeps:
 * 1) Contracts expiring within 30 days -> notifications + mark reminderSentAt
 * 2) Inventory currentStock <= reorderPoint -> reorder alert notifications
 * 3) Approval steps pending past autoEscalateHours -> escalation notifications
 * 4) Returns/disputes with overdue nextFollowUpAt -> follow-up notifications
 * 5) Clean expired rateLimits & old consumed/expired email OTP rows
 */
export async function runScheduledTasks(
  env: Env,
  options?: { orgId?: string },
): Promise<CronSweepSummary> {
  const scopedOrgId = options?.orgId?.trim() || undefined;
  const startedAt = nowIso();
  const db = getDb(env.DB);
  const errors: string[] = [];

  let contractsExpiringNotified = 0;
  let inventoryReordersNotified = 0;
  let approvalsEscalatedNotified = 0;
  let disputesFollowUpNotified = 0;
  let rateLimitsCleaned = 0;
  let otpRowsCleaned = 0;
  let telegramMessagesSent = 0;

  const now = new Date();
  const nowStr = now.toISOString();
  const plus30DaysStr = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const minus24HoursStr = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const nowSec = Math.floor(now.getTime() / 1000);

  // 1) Contracts expiring within 30 days
  try {
    const contractConds = [
      isNull(schema.contracts.reminderSentAt),
      lte(schema.contracts.endDate, plus30DaysStr),
      notInArray(schema.contracts.status, ['expired', 'terminated', 'renewed', 'draft']),
    ];
    if (scopedOrgId) {
      contractConds.push(eq(schema.contracts.orgId, scopedOrgId));
    }
    const expiringContracts = await db
      .select()
      .from(schema.contracts)
      .where(and(...contractConds))
      .all();

    for (const contract of expiringContracts) {
      const recipients = await getOrgRecipients(db, contract.orgId, ['admin', 'finance', 'manager']);
      const title = `Contract expiring soon: ${contract.title}`;
      const message = `${contract.contractNumber} expires on ${contract.endDate}. Review renewal terms (${contract.noticePeriodDays}d notice period).`;

      for (const userId of recipients) {
        await createNotification(env.DB, {
          orgId: contract.orgId,
          userId,
          type: NOTIFICATION_TYPES.CONTRACT_EXPIRING,
          severity: 'warning',
          title,
          message,
          link: '/contracts',
          entityType: 'contract',
          entityId: contract.id,
        });
      }

      telegramMessagesSent += await notifyTelegramSubscribers(
        env,
        db,
        contract.orgId,
        recipients,
        'notifyAlerts',
        `<b>Contract Expiring Soon</b>\n${escapeTelegramHtml(contract.title)} (${escapeTelegramHtml(contract.contractNumber)}) ends on <b>${escapeTelegramHtml(contract.endDate)}</b>.`,
      );

      await db
        .update(schema.contracts)
        .set({
          status: contract.status === 'active' ? 'expiring' : contract.status,
          reminderSentAt: nowStr,
          updatedAt: nowStr,
        })
        .where(eq(schema.contracts.id, contract.id));

      contractsExpiringNotified++;
    }
  } catch (err) {
    errors.push(`contracts: ${err instanceof Error ? err.message : 'unknown error'}`);
  }

  // 2) Inventory low stock / reorder point
  try {
    const allInventory = scopedOrgId
      ? await db
          .select()
          .from(schema.inventoryItems)
          .where(eq(schema.inventoryItems.orgId, scopedOrgId))
          .all()
      : await db.select().from(schema.inventoryItems).all();
    const lowStockItems = allInventory.filter((item) => item.currentStock <= item.reorderPoint);

    for (const item of lowStockItems) {
      const existing = await db
        .select({ id: schema.notifications.id })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.orgId, item.orgId),
            eq(schema.notifications.type, NOTIFICATION_TYPES.REORDER_ALERT),
            eq(schema.notifications.entityType, 'inventory_item'),
            eq(schema.notifications.entityId, item.id),
            gte(schema.notifications.createdAt, minus24HoursStr),
          ),
        )
        .get();

      if (existing) continue;

      const recipients = await getOrgRecipients(db, item.orgId, ['admin', 'warehouse', 'manager']);
      const severity = item.currentStock === 0 ? 'error' : 'warning';
      const title = `Low stock alert: ${item.name} (${item.sku})`;
      const message = `Current stock is ${item.currentStock} ${item.unit} (reorder point: ${item.reorderPoint}). Suggested reorder qty: ${item.reorderQty}.`;

      for (const userId of recipients) {
        await createNotification(env.DB, {
          orgId: item.orgId,
          userId,
          type: NOTIFICATION_TYPES.REORDER_ALERT,
          severity,
          title,
          message,
          link: '/inventory',
          entityType: 'inventory_item',
          entityId: item.id,
        });
      }

      telegramMessagesSent += await notifyTelegramSubscribers(
        env,
        db,
        item.orgId,
        recipients,
        'notifyAlerts',
        `<b>Reorder Alert</b>\n${escapeTelegramHtml(item.name)} (${escapeTelegramHtml(item.sku)}): <b>${item.currentStock}</b> ${escapeTelegramHtml(item.unit)} left (reorder at ${item.reorderPoint}).`,
      );

      inventoryReordersNotified++;
    }
  } catch (err) {
    errors.push(`inventory: ${err instanceof Error ? err.message : 'unknown error'}`);
  }

  // 3) Approval steps pending past autoEscalateHours
  try {
    const pendingSteps = await db
      .select()
      .from(schema.approvalSteps)
      .where(
        scopedOrgId
          ? and(
              eq(schema.approvalSteps.status, 'pending'),
              eq(schema.approvalSteps.orgId, scopedOrgId),
            )
          : eq(schema.approvalSteps.status, 'pending'),
      )
      .all();

    const rulesCache = new Map<string, number>();

    for (const step of pendingSteps) {
      let escalateHours = rulesCache.get(`${step.orgId}:${step.approverRole}`);
      if (escalateHours === undefined) {
        const orgRules = await db
          .select({
            approverRole: schema.approvalRules.approverRole,
            autoEscalateHours: schema.approvalRules.autoEscalateHours,
            isActive: schema.approvalRules.isActive,
          })
          .from(schema.approvalRules)
          .where(eq(schema.approvalRules.orgId, step.orgId))
          .all();

        const roleRules = orgRules.filter((r) => r.isActive && r.approverRole === step.approverRole);
        escalateHours =
          roleRules.length > 0
            ? Math.min(...roleRules.map((r) => r.autoEscalateHours))
            : 24;
        rulesCache.set(`${step.orgId}:${step.approverRole}`, escalateHours);
      }

      const ageHours = (now.getTime() - new Date(step.createdAt).getTime()) / 3_600_000;
      if (!Number.isFinite(ageHours) || ageHours < escalateHours) continue;

      const alreadyEscalated = await db
        .select({ id: schema.notifications.id })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.orgId, step.orgId),
            eq(schema.notifications.entityType, 'approval_step_escalation'),
            eq(schema.notifications.entityId, step.id),
          ),
        )
        .get();

      if (alreadyEscalated) continue;

      const admins = await getOrgRecipients(db, step.orgId, ['admin']);
      const recipients = Array.from(new Set([step.approverId, ...admins]));
      const roundedHours = Math.floor(ageHours);
      const title = `Escalation: Pending ${step.entityType.replace(/_/g, ' ')} approval`;
      const message = `Step #${step.stepOrder} (${step.approverRole}) has been waiting for ${roundedHours}h (threshold: ${escalateHours}h).`;

      for (const userId of recipients) {
        await createNotification(env.DB, {
          orgId: step.orgId,
          userId,
          type: NOTIFICATION_TYPES.APPROVAL_NEEDED,
          severity: 'warning',
          title,
          message,
          link: '/approvals',
          entityType: 'approval_step_escalation',
          entityId: step.id,
        });
      }

      telegramMessagesSent += await notifyTelegramSubscribers(
        env,
        db,
        step.orgId,
        recipients,
        'notifyApprovals',
        `<b>Approval Escalation</b>\nPending ${escapeTelegramHtml(step.entityType.replace(/_/g, ' '))} step #${step.stepOrder} has been waiting <b>${roundedHours}h</b> (limit: ${escalateHours}h).`,
      );

      approvalsEscalatedNotified++;
    }
  } catch (err) {
    errors.push(`approvals: ${err instanceof Error ? err.message : 'unknown error'}`);
  }

  // 4) Returns / disputes with overdue nextFollowUpAt
  try {
    const disputeConds = [
      isNotNull(schema.returnsDisputes.nextFollowUpAt),
      lte(schema.returnsDisputes.nextFollowUpAt, nowStr),
      notInArray(schema.returnsDisputes.status, ['closed', 'credit_issued']),
    ];
    if (scopedOrgId) {
      disputeConds.push(eq(schema.returnsDisputes.orgId, scopedOrgId));
    }
    const overdueDisputes = await db
      .select()
      .from(schema.returnsDisputes)
      .where(and(...disputeConds))
      .all();

    for (const dispute of overdueDisputes) {
      const existing = await db
        .select({ id: schema.notifications.id })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.orgId, dispute.orgId),
            eq(schema.notifications.type, NOTIFICATION_TYPES.DISPUTE_UPDATE),
            eq(schema.notifications.entityType, 'dispute_followup'),
            eq(schema.notifications.entityId, dispute.id),
            gte(schema.notifications.createdAt, minus24HoursStr),
          ),
        )
        .get();

      if (existing) continue;

      const financeAdmins = await getOrgRecipients(db, dispute.orgId, ['admin', 'finance']);
      const primaryOwner = dispute.assignedTo ?? dispute.openedBy;
      const recipients = Array.from(new Set([primaryOwner, ...financeAdmins]));
      const title = `Follow-up overdue: ${dispute.caseNumber}`;
      const message = `${dispute.type.toUpperCase()} case ${dispute.caseNumber} follow-up was due ${dispute.nextFollowUpAt?.slice(0, 10) ?? 'earlier'}.`;

      for (const userId of recipients) {
        await createNotification(env.DB, {
          orgId: dispute.orgId,
          userId,
          type: NOTIFICATION_TYPES.DISPUTE_UPDATE,
          severity: 'warning',
          title,
          message,
          link: '/disputes',
          entityType: 'dispute_followup',
          entityId: dispute.id,
        });
      }

      telegramMessagesSent += await notifyTelegramSubscribers(
        env,
        db,
        dispute.orgId,
        recipients,
        'notifyAlerts',
        `<b>Dispute Follow-Up Overdue</b>\nCase <b>${escapeTelegramHtml(dispute.caseNumber)}</b> (${escapeTelegramHtml(dispute.type)}) requires vendor follow-up.`,
      );

      disputesFollowUpNotified++;
    }
  } catch (err) {
    errors.push(`disputes: ${err instanceof Error ? err.message : 'unknown error'}`);
  }

  // 5) Clean expired rateLimits & old consumed/expired OTP rows (global cron only)
  if (!scopedOrgId) {
    try {
      const rateRes = await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?')
        .bind(nowSec)
        .run();
      rateLimitsCleaned = Number(rateRes.meta?.changes ?? 0);
    } catch (err) {
      errors.push(`rate_limits: ${err instanceof Error ? err.message : 'unknown error'}`);
    }

    try {
      const otpRes = await env.DB.prepare(
        'DELETE FROM email_otp_codes WHERE (consumed_at IS NOT NULL AND consumed_at < ?) OR expires_at < ?',
      )
        .bind(minus24HoursStr, minus24HoursStr)
        .run();
      otpRowsCleaned = Number(otpRes.meta?.changes ?? 0);
    } catch (err) {
      errors.push(`email_otp_codes: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  }

  const finishedAt = nowIso();
  const summary: CronSweepSummary = {
    ...(scopedOrgId ? { orgId: scopedOrgId } : {}),
    startedAt,
    finishedAt,
    contractsExpiringNotified,
    inventoryReordersNotified,
    approvalsEscalatedNotified,
    disputesFollowUpNotified,
    rateLimitsCleaned,
    otpRowsCleaned,
    telegramMessagesSent,
    errors,
  };

  try {
    await db.insert(schema.cronRuns).values({
      id: generateId('cron'),
      jobName: scopedOrgId ? `org_sweep:${scopedOrgId}` : 'procurement_sweep',
      status: errors.length === 0 ? 'success' : 'failed',
      summaryJson: JSON.stringify(summary),
      startedAt,
      finishedAt,
    });
  } catch {
    // Avoid failing caller if cron log insert fails
  }

  return summary;
}
