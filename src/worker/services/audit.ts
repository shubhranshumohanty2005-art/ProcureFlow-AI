import { getDb, schema } from '../db/client.ts';
import { generateId, nowIso } from '../lib/http.ts';

export async function logAudit(
  d1: D1Database,
  entry: {
    orgId: string;
    actorId: string;
    actorName?: string;
    actorRole?: string;
    entityType: string;
    entityId: string;
    action: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    summary: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
  },
): Promise<void> {
  const db = getDb(d1);
  await db.insert(schema.auditLogs).values({
    id: generateId('aud'),
    orgId: entry.orgId,
    actorId: entry.actorId,
    actorName: entry.actorName ?? 'System',
    actorRole: entry.actorRole ?? 'system',
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    fromStatus: entry.fromStatus ?? null,
    toStatus: entry.toStatus ?? null,
    summary: entry.summary,
    metadataJson: JSON.stringify(entry.metadata ?? {}),
    ipAddress: entry.ipAddress ?? null,
    createdAt: nowIso(),
  });
}

export async function createNotification(
  d1: D1Database,
  entry: {
    orgId: string;
    userId: string;
    type: string;
    severity?: 'info' | 'success' | 'warning' | 'error';
    title: string;
    message: string;
    link?: string;
    entityType?: string;
    entityId?: string;
    channels?: string[];
  },
): Promise<void> {
  const db = getDb(d1);
  await db.insert(schema.notifications).values({
    id: generateId('ntf'),
    orgId: entry.orgId,
    userId: entry.userId,
    type: entry.type,
    severity: entry.severity ?? 'info',
    title: entry.title,
    message: entry.message,
    link: entry.link ?? null,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    channelsSentJson: JSON.stringify(entry.channels ?? ['in_app']),
    createdAt: nowIso(),
  });
}
