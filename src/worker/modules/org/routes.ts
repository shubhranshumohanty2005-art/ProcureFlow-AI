import { Hono } from 'hono';
import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ROLES } from '@shared/constants.ts';
import { createInviteSchema } from '@shared/schemas.ts';
import { AUDIT_ACTIONS } from '@shared/events.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { isDesignatedAdminEmail } from '../../lib/admin-guard.ts';
import { generateOpaqueToken, sha256Hex } from '../../lib/crypto.ts';
import { requireRoles, requireTenant } from '../../middleware/rbac.ts';
import { logAudit } from '../../services/audit.ts';
import { buildInviteEmailHtml, buildInviteEmailText, sendEmail } from '../../services/email.ts';

export const orgRoutes = new Hono<AppEnv>();

const INTERNAL_ROLES = ['admin', 'employee', 'manager', 'finance', 'warehouse'] as const;

const createDepartmentSchema = z.object({
  name: z.string().trim().min(2, 'Department name must be at least 2 characters').max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{2,16}$/, 'Code must be 2–16 uppercase letters, digits, _ or -'),
});

const updateDepartmentSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{2,16}$/, 'Code must be 2–16 uppercase letters, digits, _ or -')
      .optional(),
  })
  .refine((v) => v.name !== undefined || v.code !== undefined, {
    message: 'Provide at least a name or code to update',
  });

const updateMemberSchema = z
  .object({
    role: z.enum(ROLES).optional(),
    departmentId: z.string().min(1).nullable().optional(),
  })
  .refine((v) => v.role !== undefined || v.departmentId !== undefined, {
    message: 'Provide role or departmentId to update',
  });

orgRoutes.use('*', requireTenant);

// ============================================================
// DEPARTMENTS CRUD
// ============================================================

// List departments (internal roles only — blocks external vendors)
orgRoutes.get('/departments', requireRoles(...INTERNAL_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const rows = await db
    .select()
    .from(schema.departments)
    .where(eq(schema.departments.orgId, tenant.orgId))
    .all();
  return ok(c, rows);
});

// Create department (admin only)
orgRoutes.post('/departments', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createDepartmentSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid department data', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const dup = await db
    .select({ id: schema.departments.id })
    .from(schema.departments)
    .where(
      and(eq(schema.departments.orgId, tenant.orgId), eq(schema.departments.code, parsed.data.code)),
    )
    .get();
  if (dup) {
    return fail(c, 'DUPLICATE_CODE', `Department code "${parsed.data.code}" already exists`, 409);
  }

  const id = generateId('dept');
  const createdAt = nowIso();
  await db.insert(schema.departments).values({
    id,
    orgId: tenant.orgId,
    name: parsed.data.name,
    code: parsed.data.code,
    createdAt,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'department',
    entityId: id,
    action: 'department.created',
    summary: `Created department ${parsed.data.name} (${parsed.data.code})`,
  });

  return ok(c, { id, orgId: tenant.orgId, name: parsed.data.name, code: parsed.data.code, headUserId: null, createdAt }, 201);
});

// Update department (admin only)
orgRoutes.patch('/departments/:id', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = updateDepartmentSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid department update', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(schema.departments)
    .where(and(eq(schema.departments.id, id), eq(schema.departments.orgId, tenant.orgId)))
    .get();
  if (!existing) {
    return fail(c, 'NOT_FOUND', 'Department not found', 404);
  }

  const nextCode = parsed.data.code ?? existing.code;
  const nextName = parsed.data.name ?? existing.name;

  if (parsed.data.code && parsed.data.code !== existing.code) {
    const dup = await db
      .select({ id: schema.departments.id })
      .from(schema.departments)
      .where(
        and(
          eq(schema.departments.orgId, tenant.orgId),
          eq(schema.departments.code, parsed.data.code),
          ne(schema.departments.id, id),
        ),
      )
      .get();
    if (dup) {
      return fail(c, 'DUPLICATE_CODE', `Department code "${parsed.data.code}" already exists`, 409);
    }
  }

  await db
    .update(schema.departments)
    .set({ name: nextName, code: nextCode })
    .where(and(eq(schema.departments.id, id), eq(schema.departments.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'department',
    entityId: id,
    action: 'department.updated',
    summary: `Updated department to ${nextName} (${nextCode})`,
  });

  return ok(c, { ...existing, name: nextName, code: nextCode });
});

// Delete department (admin only; blocked if referenced)
orgRoutes.delete('/departments/:id', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const id = c.req.param('id');
  const db = getDb(c.env.DB);

  const existing = await db
    .select()
    .from(schema.departments)
    .where(and(eq(schema.departments.id, id), eq(schema.departments.orgId, tenant.orgId)))
    .get();
  if (!existing) {
    return fail(c, 'NOT_FOUND', 'Department not found', 404);
  }

  const [memberRef, prRef, budgetRef] = await Promise.all([
    db
      .select({ id: schema.orgMemberships.id })
      .from(schema.orgMemberships)
      .where(and(eq(schema.orgMemberships.orgId, tenant.orgId), eq(schema.orgMemberships.departmentId, id)))
      .get(),
    db
      .select({ id: schema.purchaseRequests.id })
      .from(schema.purchaseRequests)
      .where(and(eq(schema.purchaseRequests.orgId, tenant.orgId), eq(schema.purchaseRequests.departmentId, id)))
      .get(),
    db
      .select({ id: schema.budgets.id })
      .from(schema.budgets)
      .where(and(eq(schema.budgets.orgId, tenant.orgId), eq(schema.budgets.departmentId, id)))
      .get(),
  ]);

  if (memberRef || prRef || budgetRef) {
    return fail(
      c,
      'DEPARTMENT_IN_USE',
      'Cannot delete department while members, purchase requests, or budgets reference it',
      409,
    );
  }

  await db
    .delete(schema.departments)
    .where(and(eq(schema.departments.id, id), eq(schema.departments.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'department',
    entityId: id,
    action: 'department.deleted',
    summary: `Deleted department ${existing.name} (${existing.code})`,
  });

  return ok(c, { id, deleted: true });
});

// ============================================================
// MEMBERS LIST, ROLE CHANGE & REMOVE
// ============================================================

// Members list (internal roles only — blocks external vendors from viewing staff directory)
orgRoutes.get('/members', requireRoles(...INTERNAL_ROLES), async (c) => {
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

// Update member role or department (admin only; prevents last-admin demotion & vendor escalation)
orgRoutes.patch('/members/:membershipId', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const membershipId = c.req.param('membershipId');
  const body = await c.req.json().catch(() => null);
  const parsed = updateMemberSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid member update', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const target = await db
    .select()
    .from(schema.orgMemberships)
    .where(
      and(
        eq(schema.orgMemberships.id, membershipId),
        eq(schema.orgMemberships.orgId, tenant.orgId),
      ),
    )
    .get();
  if (!target) {
    return fail(c, 'NOT_FOUND', 'Member not found', 404);
  }

  const nextRole = parsed.data.role ?? target.role;

  const targetUser = await db
    .select({
      name: schema.users.name,
      email: schema.users.email,
      emailVerified: schema.users.emailVerified,
    })
    .from(schema.users)
    .where(eq(schema.users.id, target.userId))
    .get();

  // Only the designated verified ADMIN_EMAIL may grant or revoke the admin role
  if (
    parsed.data.role !== undefined &&
    parsed.data.role !== target.role &&
    (nextRole === 'admin' || target.role === 'admin') &&
    !isDesignatedAdminEmail(c.env, user.email, user.emailVerified)
  ) {
    return fail(
      c,
      'ADMIN_EMAIL_RESTRICTED',
      'Only the designated administrator may assign or revoke the admin role.',
      403,
    );
  }

  // Prevent vendor role escalation or converting internal members to vendor accounts
  if (parsed.data.role !== undefined && parsed.data.role !== target.role) {
    if (target.role === 'vendor' || parsed.data.role === 'vendor') {
      return fail(
        c,
        'VENDOR_ROLE_CHANGE_FORBIDDEN',
        'Vendor portal memberships cannot be converted to or from internal roles. Revoke and send a fresh invite instead.',
        400,
      );
    }
  }

  // Prevent demoting the last active admin
  if (target.role === 'admin' && target.status === 'active' && nextRole !== 'admin') {
    const adminCountRow = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.orgMemberships)
      .where(
        and(
          eq(schema.orgMemberships.orgId, tenant.orgId),
          eq(schema.orgMemberships.role, 'admin'),
          eq(schema.orgMemberships.status, 'active'),
        ),
      )
      .get();
    if (Number(adminCountRow?.count ?? 0) <= 1) {
      return fail(
        c,
        'LAST_ADMIN_PROTECTED',
        'Cannot demote the last active admin in the organization',
        409,
      );
    }
  }

  // Validate departmentId belongs to caller's org if provided
  let nextDeptId = target.departmentId;
  if (parsed.data.departmentId !== undefined) {
    if (parsed.data.departmentId === null) {
      nextDeptId = null;
    } else {
      const dept = await db
        .select({ id: schema.departments.id })
        .from(schema.departments)
        .where(
          and(
            eq(schema.departments.id, parsed.data.departmentId),
            eq(schema.departments.orgId, tenant.orgId),
          ),
        )
        .get();
      if (!dept) {
        return fail(c, 'INVALID_DEPARTMENT', 'Department does not belong to this organization', 400);
      }
      nextDeptId = dept.id;
    }
  }

  await db
    .update(schema.orgMemberships)
    .set({ role: nextRole, departmentId: nextDeptId })
    .where(
      and(
        eq(schema.orgMemberships.id, membershipId),
        eq(schema.orgMemberships.orgId, tenant.orgId),
      ),
    );

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'membership',
    entityId: membershipId,
    action: AUDIT_ACTIONS.USER_ROLE_CHANGED,
    fromStatus: target.role,
    toStatus: nextRole,
    summary: `Updated ${targetUser?.email ?? target.userId} role ${target.role} → ${nextRole}`,
  });

  return ok(c, {
    membershipId,
    role: nextRole,
    departmentId: nextDeptId,
  });
});

// Remove member (admin only; prevents removing the last active admin)
orgRoutes.delete('/members/:membershipId', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const membershipId = c.req.param('membershipId');
  const db = getDb(c.env.DB);

  const target = await db
    .select()
    .from(schema.orgMemberships)
    .where(
      and(
        eq(schema.orgMemberships.id, membershipId),
        eq(schema.orgMemberships.orgId, tenant.orgId),
      ),
    )
    .get();
  if (!target) {
    return fail(c, 'NOT_FOUND', 'Member not found', 404);
  }

  if (
    target.role === 'admin' &&
    !isDesignatedAdminEmail(c.env, user.email, user.emailVerified)
  ) {
    return fail(
      c,
      'ADMIN_EMAIL_RESTRICTED',
      'Only the designated administrator may remove an admin member.',
      403,
    );
  }

  if (target.role === 'admin' && target.status === 'active') {
    const adminCountRow = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.orgMemberships)
      .where(
        and(
          eq(schema.orgMemberships.orgId, tenant.orgId),
          eq(schema.orgMemberships.role, 'admin'),
          eq(schema.orgMemberships.status, 'active'),
        ),
      )
      .get();
    if (Number(adminCountRow?.count ?? 0) <= 1) {
      return fail(
        c,
        'LAST_ADMIN_PROTECTED',
        'Cannot remove the last active admin from the organization',
        409,
      );
    }
  }

  await db
    .delete(schema.orgMemberships)
    .where(
      and(
        eq(schema.orgMemberships.id, membershipId),
        eq(schema.orgMemberships.orgId, tenant.orgId),
      ),
    );

  const targetUser = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, target.userId))
    .get();

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'membership',
    entityId: membershipId,
    action: 'user.removed',
    fromStatus: target.role,
    summary: `Removed ${targetUser?.email ?? target.userId} from organization`,
  });

  return ok(c, { membershipId, removed: true });
});

// ============================================================
// INVITES CREATE, LIST & REVOKE
// ============================================================

// List pending invites (admin only; never exposes tokenHash)
orgRoutes.get('/invites', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      id: schema.invites.id,
      email: schema.invites.email,
      role: schema.invites.role,
      departmentId: schema.invites.departmentId,
      vendorId: schema.invites.vendorId,
      expiresAt: schema.invites.expiresAt,
      acceptedAt: schema.invites.acceptedAt,
      invitedBy: schema.invites.invitedBy,
      createdAt: schema.invites.createdAt,
    })
    .from(schema.invites)
    .where(and(eq(schema.invites.orgId, tenant.orgId), isNull(schema.invites.acceptedAt)))
    .orderBy(desc(schema.invites.createdAt))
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

  const db = getDb(c.env.DB);
  const normalizedEmail = parsed.data.email.toLowerCase();

  // Only the designated verified ADMIN_EMAIL may invite someone with the admin role
  if (
    parsed.data.role === 'admin' &&
    !isDesignatedAdminEmail(c.env, user.email, user.emailVerified)
  ) {
    return fail(
      c,
      'ADMIN_EMAIL_RESTRICTED',
      'Only the designated administrator may invite someone with the admin role.',
      403,
    );
  }

  // Verify departmentId belongs to caller's org
  if (parsed.data.departmentId) {
    const dept = await db
      .select({ id: schema.departments.id })
      .from(schema.departments)
      .where(
        and(
          eq(schema.departments.id, parsed.data.departmentId),
          eq(schema.departments.orgId, tenant.orgId),
        ),
      )
      .get();
    if (!dept) {
      return fail(c, 'INVALID_DEPARTMENT', 'Department does not belong to this organization', 400);
    }
  }

  // Enforce strict vendor binding: vendor role requires org-owned vendorId; internal roles forbid vendorId
  if (parsed.data.role === 'vendor') {
    if (!parsed.data.vendorId) {
      return fail(c, 'VENDOR_REQUIRED', 'Vendor role invites must specify a vendor record', 400);
    }
    const vendor = await db
      .select({ id: schema.vendors.id })
      .from(schema.vendors)
      .where(
        and(eq(schema.vendors.id, parsed.data.vendorId), eq(schema.vendors.orgId, tenant.orgId)),
      )
      .get();
    if (!vendor) {
      return fail(c, 'INVALID_VENDOR', 'Vendor does not belong to this organization', 400);
    }
  } else if (parsed.data.vendorId) {
    return fail(c, 'INVALID_VENDOR', 'Only vendor-role invites may attach a vendorId', 400);
  }

  const token = generateOpaqueToken(24);
  const tokenHash = await sha256Hex(token);
  const id = generateId('inv');
  const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();

  await db.insert(schema.invites).values({
    id,
    orgId: tenant.orgId,
    email: normalizedEmail,
    role: parsed.data.role,
    departmentId: parsed.data.departmentId ?? null,
    vendorId: parsed.data.role === 'vendor' ? (parsed.data.vendorId ?? null) : null,
    tokenHash,
    expiresAt,
    invitedBy: user.id,
    createdAt: nowIso(),
  });

  const acceptUrl = `${c.env.APP_URL}/onboarding?invite=${token}`;
  const emailResult = await sendEmail(c.env, {
    to: normalizedEmail,
    subject: `You're invited to ${tenant.orgName} on ProcureFlow AI`,
    html: buildInviteEmailHtml({
      orgName: tenant.orgName,
      role: parsed.data.role,
      acceptUrl,
      inviteKey: token,
      inviterName: user.name,
      expiresInDays: 7,
    }),
    text: buildInviteEmailText({
      orgName: tenant.orgName,
      role: parsed.data.role,
      acceptUrl,
      inviteKey: token,
      inviterName: user.name,
      expiresInDays: 7,
    }),
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'invite',
    entityId: id,
    action: AUDIT_ACTIONS.USER_INVITED,
    summary: emailResult.sent
      ? `Invited ${normalizedEmail} as ${parsed.data.role} (email sent)`
      : `Invited ${normalizedEmail} as ${parsed.data.role} (email failed: ${emailResult.error ?? 'unknown error'})`,
  });

  return ok(
    c,
    {
      id,
      email: normalizedEmail,
      role: parsed.data.role,
      expiresAt,
      acceptUrl,
      inviteKey: token,
      emailSent: emailResult.sent,
      ...(emailResult.sent
        ? {}
        : { emailWarning: emailResult.error ?? 'Email not sent — share invite link manually.' }),
    },
    201,
  );
});

// Resend a pending invite: rotates the invite key, extends expiry, and re-sends the email
orgRoutes.post('/invites/:id/resend', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const id = c.req.param('id');
  const db = getDb(c.env.DB);

  const existing = await db
    .select({ id: schema.invites.id, email: schema.invites.email, role: schema.invites.role })
    .from(schema.invites)
    .where(
      and(
        eq(schema.invites.id, id),
        eq(schema.invites.orgId, tenant.orgId),
        isNull(schema.invites.acceptedAt),
      ),
    )
    .get();
  if (!existing) {
    return fail(c, 'NOT_FOUND', 'Pending invite not found', 404);
  }

  if (
    existing.role === 'admin' &&
    !isDesignatedAdminEmail(c.env, user.email, user.emailVerified)
  ) {
    return fail(
      c,
      'ADMIN_EMAIL_RESTRICTED',
      'Only the designated administrator may resend an admin invite.',
      403,
    );
  }

  const token = generateOpaqueToken(24);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();

  await db
    .update(schema.invites)
    .set({ tokenHash, expiresAt, invitedBy: user.id })
    .where(and(eq(schema.invites.id, id), eq(schema.invites.orgId, tenant.orgId)));

  const acceptUrl = `${c.env.APP_URL}/onboarding?invite=${token}`;
  const emailResult = await sendEmail(c.env, {
    to: existing.email,
    subject: `Reminder: You're invited to ${tenant.orgName} on ProcureFlow AI`,
    html: buildInviteEmailHtml({
      orgName: tenant.orgName,
      role: existing.role,
      acceptUrl,
      inviteKey: token,
      inviterName: user.name,
      expiresInDays: 7,
    }),
    text: buildInviteEmailText({
      orgName: tenant.orgName,
      role: existing.role,
      acceptUrl,
      inviteKey: token,
      inviterName: user.name,
      expiresInDays: 7,
    }),
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'invite',
    entityId: id,
    action: AUDIT_ACTIONS.USER_INVITED,
    summary: emailResult.sent
      ? `Resent invite to ${existing.email} as ${existing.role} (email sent)`
      : `Resent invite to ${existing.email} as ${existing.role} (email failed: ${emailResult.error ?? 'unknown error'})`,
  });

  return ok(c, {
    id,
    email: existing.email,
    role: existing.role,
    expiresAt,
    acceptUrl,
    inviteKey: token,
    emailSent: emailResult.sent,
    ...(emailResult.sent
      ? {}
      : { emailWarning: emailResult.error ?? 'Email not sent — share invite link manually.' }),
  });
});

// Revoke pending invite (admin only, strictly org-scoped)
orgRoutes.delete('/invites/:id', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const id = c.req.param('id');
  const db = getDb(c.env.DB);

  const existing = await db
    .select({ id: schema.invites.id, email: schema.invites.email, role: schema.invites.role })
    .from(schema.invites)
    .where(
      and(
        eq(schema.invites.id, id),
        eq(schema.invites.orgId, tenant.orgId),
        isNull(schema.invites.acceptedAt),
      ),
    )
    .get();
  if (!existing) {
    return fail(c, 'NOT_FOUND', 'Pending invite not found', 404);
  }

  if (
    existing.role === 'admin' &&
    !isDesignatedAdminEmail(c.env, user.email, user.emailVerified)
  ) {
    return fail(
      c,
      'ADMIN_EMAIL_RESTRICTED',
      'Only the designated administrator may revoke an admin invite.',
      403,
    );
  }

  await db
    .delete(schema.invites)
    .where(and(eq(schema.invites.id, id), eq(schema.invites.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'invite',
    entityId: id,
    action: 'invite.revoked',
    summary: `Revoked invite for ${existing.email} (${existing.role})`,
  });

  return ok(c, { id, revoked: true });
});

// ============================================================
// AUDIT LOG (admin, finance, manager only; org-scoped + paginated)
// ============================================================

orgRoutes.get('/audit-logs', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const entityType = c.req.query('entityType')?.trim();
  const search = c.req.query('search')?.trim().toLowerCase();
  const rawLimit = Number(c.req.query('limit') ?? 100);
  const rawOffset = Number(c.req.query('offset') ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 250) : 100;
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;
  const db = getDb(c.env.DB);

  const conds = [eq(schema.auditLogs.orgId, tenant.orgId)];
  if (entityType) {
    conds.push(eq(schema.auditLogs.entityType, entityType));
  }
  if (search) {
    const pattern = `%${search}%`;
    conds.push(
      sql`(lower(${schema.auditLogs.summary}) LIKE ${pattern} OR lower(${schema.auditLogs.actorName}) LIKE ${pattern} OR lower(${schema.auditLogs.action}) LIKE ${pattern} OR lower(${schema.auditLogs.entityId}) LIKE ${pattern})`,
    );
  }

  const rows = await db
    .select()
    .from(schema.auditLogs)
    .where(and(...conds))
    .orderBy(desc(schema.auditLogs.createdAt))
    .limit(limit)
    .offset(offset)
    .all();

  return ok(c, rows);
});
