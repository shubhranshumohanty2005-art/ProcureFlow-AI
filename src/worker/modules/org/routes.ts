import { Hono } from 'hono';
import { eq, and, desc } from 'drizzle-orm';
import { createInviteSchema } from '@shared/schemas.ts';
import { AUDIT_ACTIONS } from '@shared/events.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { generateOpaqueToken, sha256Hex } from '../../lib/crypto.ts';
import { requireRoles, requireTenant } from '../../middleware/rbac.ts';
import { logAudit } from '../../services/audit.ts';
import { sendEmail } from '../../services/email.ts';

export const orgRoutes = new Hono<AppEnv>();

orgRoutes.use('*', requireTenant);

// Current org info + departments
orgRoutes.get('/departments', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const rows = await db
    .select()
    .from(schema.departments)
    .where(eq(schema.departments.orgId, tenant.orgId))
    .all();
  return ok(c, rows);
});

// Members list
orgRoutes.get('/members', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      membershipId: schema.orgMemberships.id,
      userId: schema.users.id,
      email: schema.users.email,
      name: schema.users.name,
      avatarUrl: schema.users.avatarUrl,
      role: schema.orgMemberships.role,
      departmentId: schema.orgMemberships.departmentId,
      vendorId: schema.orgMemberships.vendorId,
      status: schema.orgMemberships.status,
      createdAt: schema.orgMemberships.createdAt,
    })
    .from(schema.orgMemberships)
    .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
    .where(eq(schema.orgMemberships.orgId, tenant.orgId))
    .all();
  return ok(c, rows);
});

// Invite member (admin only)
orgRoutes.post('/invites', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createInviteSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid invite data', 400, parsed.error.flatten());
  }

  const token = generateOpaqueToken(24);
  const tokenHash = await sha256Hex(token);
  const id = generateId('inv');
  const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();

  const db = getDb(c.env.DB);
  await db.insert(schema.invites).values({
    id,
    orgId: tenant.orgId,
    email: parsed.data.email.toLowerCase(),
    role: parsed.data.role,
    departmentId: parsed.data.departmentId ?? null,
    vendorId: parsed.data.vendorId ?? null,
    tokenHash,
    expiresAt,
    invitedBy: user.id,
    createdAt: nowIso(),
  });

  const acceptUrl = `${c.env.APP_URL}/onboarding?invite=${token}`;
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const emailResult = await sendEmail(c.env, {
    to: parsed.data.email,
    subject: `You're invited to ${tenant.orgName} on ProcureFlow AI`,
    html: `<p>You have been invited to join <strong>${escape(tenant.orgName)}</strong> as <strong>${escape(parsed.data.role)}</strong>.</p><p><a href="${escape(acceptUrl)}">Accept Invitation</a></p>`,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'invite',
    entityId: id,
    action: AUDIT_ACTIONS.USER_INVITED,
    summary: `Invited ${parsed.data.email} as ${parsed.data.role}`,
  });

  return ok(
    c,
    {
      id,
      email: parsed.data.email,
      role: parsed.data.role,
      expiresAt,
      acceptUrl,
      emailSent: emailResult.sent,
      ...(emailResult.sent
        ? {}
        : { emailWarning: emailResult.error ?? 'Email not sent — share invite link manually.' }),
    },
    201,
  );
});

// Audit log (admin & finance)
orgRoutes.get('/audit-logs', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const entityType = c.req.query('entityType');
  const limit = Math.min(Number(c.req.query('limit') ?? 100), 250);
  const db = getDb(c.env.DB);

  const conditions = entityType
    ? and(eq(schema.auditLogs.orgId, tenant.orgId), eq(schema.auditLogs.entityType, entityType))
    : eq(schema.auditLogs.orgId, tenant.orgId);

  const rows = await db
    .select()
    .from(schema.auditLogs)
    .where(conditions)
    .orderBy(desc(schema.auditLogs.createdAt))
    .limit(limit)
    .all();

  return ok(c, rows);
});
