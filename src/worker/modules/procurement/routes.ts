import { Hono } from 'hono';
import { eq, and, desc, asc, isNull } from 'drizzle-orm';
import type { PrStatus, Role } from '@shared/constants.ts';
import { AUDIT_ACTIONS } from '@shared/events.ts';
import { formatINR } from '@shared/money.ts';
import {
  approvalDecisionSchema,
  createPrSchema,
  upsertApprovalRuleSchema,
  upsertBudgetSchema,
} from '@shared/schemas.ts';
import { PR_TRANSITIONS, assertTransition, canSelfApprove } from '@shared/state-machines.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { sha256Hex } from '../../lib/crypto.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { requireRoles, requireTenant } from '../../middleware/rbac.ts';
import { logAudit } from '../../services/audit.ts';
import { invalidateOrgCache, withCache } from '../../services/redis-cache.ts';
import {
  HttpServiceError,
  computeBottleneckAnalytics,
  computeBudgetReleaseOnCancel,
  computeBudgetUtilization,
  computePrTotals,
  decidePurchaseRequestStep,
  generateNextPrNumber,
  runDuplicateCheckForOrg,
  submitPurchaseRequest,
  type DuplicateWarning,
} from './service.ts';

export const procurementRoutes = new Hono<AppEnv>();

function safeParseDuplicateWarning(raw: string | null): DuplicateWarning | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DuplicateWarning;
  } catch {
    return null;
  }
}

function handleServiceError(c: Parameters<typeof fail>[0], err: unknown) {
  if (err instanceof HttpServiceError) {
    return fail(c, err.code, err.message, err.status);
  }
  throw err;
}

// ============================================================
// PUBLIC EMAIL APPROVAL ENDPOINTS (NO requireTenant!)
// ============================================================

/**
 * GET /api/procurement/email-approvals/:token
 * Read-only preview for the confirmation page. NEVER mutates state on GET.
 */
procurementRoutes.get('/email-approvals/:token', async (c) => {
  const rawToken = c.req.param('token')?.trim();
  if (!rawToken || rawToken.length < 16) {
    return fail(c, 'INVALID_TOKEN', 'Invalid approval link token', 400);
  }

  const db = getDb(c.env.DB);
  const tokenHash = await sha256Hex(rawToken);
  const tokenRow = await db
    .select()
    .from(schema.emailApprovalTokens)
    .where(eq(schema.emailApprovalTokens.tokenHash, tokenHash))
    .get();

  if (!tokenRow) {
    return fail(c, 'TOKEN_NOT_FOUND', 'Approval link is invalid or has been revoked', 404);
  }

  const step = await db
    .select()
    .from(schema.approvalSteps)
    .where(
      and(
        eq(schema.approvalSteps.id, tokenRow.approvalStepId),
        eq(schema.approvalSteps.orgId, tokenRow.orgId),
      ),
    )
    .get();

  if (!step) {
    return fail(c, 'STEP_NOT_FOUND', 'Associated approval step was not found', 404);
  }

  const pr = await db
    .select()
    .from(schema.purchaseRequests)
    .where(
      and(
        eq(schema.purchaseRequests.id, step.entityId),
        eq(schema.purchaseRequests.orgId, tokenRow.orgId),
      ),
    )
    .get();

  if (!pr) {
    return fail(c, 'PR_NOT_FOUND', 'Associated purchase request was not found', 404);
  }

  const [org, dept, requester, approver, items] = await Promise.all([
    db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, tokenRow.orgId))
      .get(),
    db
      .select({ name: schema.departments.name })
      .from(schema.departments)
      .where(and(eq(schema.departments.id, pr.departmentId), eq(schema.departments.orgId, tokenRow.orgId)))
      .get(),
    db
      .select({ name: schema.users.name, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, pr.requesterId))
      .get(),
    db
      .select({ name: schema.users.name, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, tokenRow.approverId))
      .get(),
    db
      .select()
      .from(schema.purchaseRequestItems)
      .where(eq(schema.purchaseRequestItems.prId, pr.id))
      .all(),
  ]);

  const now = Date.now();
  const expired = new Date(tokenRow.expiresAt).getTime() <= now;
  const alreadyUsed = Boolean(tokenRow.usedAt) || step.status !== 'pending';
  const isSelfApproval = !canSelfApprove(pr.requesterId, tokenRow.approverId);

  return ok(c, {
    organizationName: org?.name ?? 'ProcureFlow AI',
    prId: pr.id,
    prNumber: pr.prNumber,
    title: pr.title,
    description: pr.description,
    justification: pr.justification,
    category: pr.category,
    priority: pr.priority,
    prStatus: pr.status,
    amountPaise: pr.estimatedTotalPaise,
    amountFormatted: formatINR(pr.estimatedTotalPaise),
    requesterName: requester?.name ?? 'Requester',
    requesterEmail: requester?.email ?? null,
    departmentName: dept?.name ?? 'Department',
    approverName: approver?.name ?? 'Approver',
    approverRole: step.approverRole,
    stepOrder: step.stepOrder,
    stepStatus: step.status,
    expiresAt: tokenRow.expiresAt,
    expired,
    alreadyUsed,
    usedAt: tokenRow.usedAt,
    decision: tokenRow.decision ?? (step.status !== 'pending' ? step.status : null),
    isSelfApproval,
    duplicateWarning: safeParseDuplicateWarning(pr.duplicateWarningJson),
    items: items.map((it) => ({
      id: it.id,
      itemName: it.itemName,
      sku: it.sku,
      quantity: it.quantity,
      unit: it.unit,
      estimatedUnitPricePaise: it.estimatedUnitPricePaise,
      estimatedTotalPaise: it.estimatedTotalPaise,
    })),
    submittedAt: pr.submittedAt,
    neededByDate: pr.neededByDate,
  });
});

/**
 * POST /api/procurement/email-approvals/:token/decide
 * Explicit user confirmation POST. Enforces expiry, single-use, and anti-self-approval.
 */
procurementRoutes.post('/email-approvals/:token/decide', async (c) => {
  const rawToken = c.req.param('token')?.trim();
  if (!rawToken || rawToken.length < 16) {
    return fail(c, 'INVALID_TOKEN', 'Invalid approval link token', 400);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = approvalDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Provide decision: approved or rejected', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const tokenHash = await sha256Hex(rawToken);
  const tokenRow = await db
    .select()
    .from(schema.emailApprovalTokens)
    .where(eq(schema.emailApprovalTokens.tokenHash, tokenHash))
    .get();

  if (!tokenRow) {
    return fail(c, 'TOKEN_NOT_FOUND', 'Approval link is invalid or has been revoked', 404);
  }

  if (tokenRow.usedAt) {
    return fail(c, 'TOKEN_ALREADY_USED', 'This approval link has already been used', 409);
  }

  if (new Date(tokenRow.expiresAt).getTime() <= Date.now()) {
    return fail(c, 'TOKEN_EXPIRED', 'This approval link has expired', 410);
  }

  const step = await db
    .select()
    .from(schema.approvalSteps)
    .where(
      and(
        eq(schema.approvalSteps.id, tokenRow.approvalStepId),
        eq(schema.approvalSteps.orgId, tokenRow.orgId),
      ),
    )
    .get();

  if (!step || step.status !== 'pending') {
    return fail(c, 'STEP_ALREADY_DECIDED', 'This approval step has already been decided', 409);
  }

  const pr = await db
    .select()
    .from(schema.purchaseRequests)
    .where(
      and(
        eq(schema.purchaseRequests.id, step.entityId),
        eq(schema.purchaseRequests.orgId, tokenRow.orgId),
      ),
    )
    .get();

  if (!pr) {
    return fail(c, 'PR_NOT_FOUND', 'Purchase request not found', 404);
  }

  if (!canSelfApprove(pr.requesterId, tokenRow.approverId)) {
    return fail(c, 'SELF_APPROVAL_FORBIDDEN', 'You cannot approve or reject your own purchase request', 403);
  }

  const approverMembership = await db
    .select({ role: schema.orgMemberships.role, status: schema.orgMemberships.status })
    .from(schema.orgMemberships)
    .where(
      and(
        eq(schema.orgMemberships.orgId, tokenRow.orgId),
        eq(schema.orgMemberships.userId, tokenRow.approverId),
        eq(schema.orgMemberships.status, 'active'),
      ),
    )
    .get();

  if (!approverMembership || approverMembership.role === 'vendor' || approverMembership.role === 'employee') {
    return fail(
      c,
      'APPROVER_INACTIVE',
      'Approver no longer has permission to approve requests in this organization',
      403,
    );
  }

  const approver = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, tokenRow.approverId))
    .get();

  // Atomically mark token consumed to prevent concurrent replay
  const claimedAt = nowIso();
  const claimed = await db
    .update(schema.emailApprovalTokens)
    .set({
      usedAt: claimedAt,
      decision: parsed.data.decision,
    })
    .where(
      and(
        eq(schema.emailApprovalTokens.id, tokenRow.id),
        isNull(schema.emailApprovalTokens.usedAt),
      ),
    )
    .returning({ id: schema.emailApprovalTokens.id })
    .get();

  if (!claimed) {
    return fail(c, 'TOKEN_ALREADY_USED', 'This approval link has already been used', 409);
  }

  try {
    const result = await decidePurchaseRequestStep(c.env, {
      orgId: tokenRow.orgId,
      prId: pr.id,
      stepId: step.id,
      actorId: tokenRow.approverId,
      actorName: approver?.name ?? 'Email Approver',
      actorRole: step.approverRole as Role,
      decision: parsed.data.decision,
      comment: parsed.data.comment,
      channel: 'email',
      ipAddress: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for') ?? null,
    });
    await invalidateOrgCache(c.env, tokenRow.orgId, ['dashboard', 'forecasting', 'bottlenecks']);
    return ok(c, { ...result, channel: 'email', decidedAt: claimedAt });
  } catch (err) {
    // Release token lock if business validation failed unexpectedly
    await db
      .update(schema.emailApprovalTokens)
      .set({ usedAt: null, decision: null })
      .where(eq(schema.emailApprovalTokens.id, tokenRow.id));
    return handleServiceError(c, err);
  }
});

// ============================================================
// TENANT-PROTECTED PROCUREMENT ROUTES
// ============================================================

procurementRoutes.use('/requests', requireTenant, requireRoles('admin', 'finance', 'manager', 'warehouse', 'employee'));
procurementRoutes.use('/requests/*', requireTenant, requireRoles('admin', 'finance', 'manager', 'warehouse', 'employee'));
procurementRoutes.use('/approvals/*', requireTenant, requireRoles('admin', 'finance', 'manager', 'warehouse', 'employee'));
procurementRoutes.use('/budgets', requireTenant);
procurementRoutes.use('/budgets/*', requireTenant);
procurementRoutes.use('/rules', requireTenant);
procurementRoutes.use('/rules/*', requireTenant);
procurementRoutes.use('/analytics/*', requireTenant, requireRoles('admin', 'finance', 'manager', 'warehouse', 'employee'));

procurementRoutes.use('*', async (c, next) => {
  await next();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && c.res.status < 400) {
    const tenant = c.get('tenant');
    if (tenant) {
      await invalidateOrgCache(c.env, tenant.orgId, ['dashboard', 'forecasting', 'bottlenecks']);
    }
  }
});

// --- Duplicate Detector (must be registered BEFORE /requests/:id) ---
procurementRoutes.get('/requests/check-duplicates', async (c) => {
  const tenant = c.get('tenant')!;
  const itemName = c.req.query('itemName') ?? '';
  const sku = c.req.query('sku') ?? null;
  const category = c.req.query('category') ?? null;
  const departmentId = c.req.query('departmentId') ?? tenant.departmentId;

  if (!itemName.trim() && !sku?.trim()) {
    return ok(c, {
      hasWarning: false,
      matchCount: 0,
      summary: 'Enter an item name or SKU to check for duplicates.',
      matches: [],
    });
  }

  const result = await runDuplicateCheckForOrg(
    c.env.DB,
    tenant.orgId,
    [{ itemName, sku, category }],
    { requesterDepartmentId: departmentId },
  );

  return ok(c, result);
});

// --- List Purchase Requests ---
procurementRoutes.get('/requests', async (c) => {
  const tenant = c.get('tenant')!;
  const statusFilter = c.req.query('status');
  const departmentFilter = c.req.query('departmentId');
  const search = (c.req.query('search') ?? '').trim().toLowerCase();

  const db = getDb(c.env.DB);

  const conditions = [eq(schema.purchaseRequests.orgId, tenant.orgId)];
  if (statusFilter && statusFilter !== 'all') {
    conditions.push(eq(schema.purchaseRequests.status, statusFilter));
  }
  if (departmentFilter && departmentFilter !== 'all') {
    conditions.push(eq(schema.purchaseRequests.departmentId, departmentFilter));
  }

  const [rows, usersRows, deptRows, itemRows] = await Promise.all([
    db
      .select()
      .from(schema.purchaseRequests)
      .where(and(...conditions))
      .orderBy(desc(schema.purchaseRequests.createdAt))
      .all(),
    db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
      .from(schema.orgMemberships)
      .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
      .where(eq(schema.orgMemberships.orgId, tenant.orgId))
      .all(),
    db
      .select({ id: schema.departments.id, name: schema.departments.name, code: schema.departments.code })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, tenant.orgId))
      .all(),
    db
      .select({ prId: schema.purchaseRequestItems.prId })
      .from(schema.purchaseRequestItems)
      .innerJoin(
        schema.purchaseRequests,
        eq(schema.purchaseRequestItems.prId, schema.purchaseRequests.id),
      )
      .where(eq(schema.purchaseRequests.orgId, tenant.orgId))
      .all(),
  ]);

  const userMap = new Map(usersRows.map((u) => [u.id, u]));
  const deptMap = new Map(deptRows.map((d) => [d.id, d]));
  const itemCounts = new Map<string, number>();
  for (const it of itemRows) {
    itemCounts.set(it.prId, (itemCounts.get(it.prId) ?? 0) + 1);
  }

  let data = rows.map((r) => {
    const reqUser = userMap.get(r.requesterId);
    const dept = deptMap.get(r.departmentId);
    const approver = r.currentApproverId ? userMap.get(r.currentApproverId) : undefined;
    const dup = safeParseDuplicateWarning(r.duplicateWarningJson);
    return {
      ...r,
      requesterName: reqUser?.name ?? 'Unknown',
      requesterEmail: reqUser?.email ?? null,
      departmentName: dept?.name ?? 'Unknown',
      departmentCode: dept?.code ?? null,
      currentApproverName: approver?.name ?? null,
      itemCount: itemCounts.get(r.id) ?? 0,
      hasDuplicateWarning: Boolean(dup?.hasWarning),
      duplicateWarning: dup,
    };
  });

  if (search) {
    data = data.filter(
      (r) =>
        r.prNumber.toLowerCase().includes(search) ||
        r.title.toLowerCase().includes(search) ||
        r.category.toLowerCase().includes(search) ||
        r.requesterName.toLowerCase().includes(search) ||
        r.departmentName.toLowerCase().includes(search),
    );
  }

  return ok(c, data, 200, { total: data.length });
});

// --- Purchase Request Details ---
procurementRoutes.get('/requests/:id', async (c) => {
  const tenant = c.get('tenant')!;
  const id = c.req.param('id');
  const db = getDb(c.env.DB);

  const pr = await db
    .select()
    .from(schema.purchaseRequests)
    .where(and(eq(schema.purchaseRequests.id, id), eq(schema.purchaseRequests.orgId, tenant.orgId)))
    .get();

  if (!pr) {
    return fail(c, 'NOT_FOUND', 'Purchase request not found', 404);
  }

  const [items, steps, auditHistory, dept, usersRows] = await Promise.all([
    db
      .select()
      .from(schema.purchaseRequestItems)
      .where(eq(schema.purchaseRequestItems.prId, pr.id))
      .all(),
    db
      .select()
      .from(schema.approvalSteps)
      .where(
        and(
          eq(schema.approvalSteps.orgId, tenant.orgId),
          eq(schema.approvalSteps.entityType, 'purchase_request'),
          eq(schema.approvalSteps.entityId, pr.id),
        ),
      )
      .orderBy(asc(schema.approvalSteps.stepOrder))
      .all(),
    db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.orgId, tenant.orgId),
          eq(schema.auditLogs.entityType, 'purchase_request'),
          eq(schema.auditLogs.entityId, pr.id),
        ),
      )
      .orderBy(desc(schema.auditLogs.createdAt))
      .all(),
    db
      .select()
      .from(schema.departments)
      .where(and(eq(schema.departments.id, pr.departmentId), eq(schema.departments.orgId, tenant.orgId)))
      .get(),
    db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
      .from(schema.orgMemberships)
      .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
      .where(eq(schema.orgMemberships.orgId, tenant.orgId))
      .all(),
  ]);

  const userMap = new Map(usersRows.map((u) => [u.id, u]));

  return ok(c, {
    ...pr,
    requesterName: userMap.get(pr.requesterId)?.name ?? 'Unknown',
    requesterEmail: userMap.get(pr.requesterId)?.email ?? null,
    departmentName: dept?.name ?? 'Unknown',
    departmentCode: dept?.code ?? null,
    currentApproverName: pr.currentApproverId
      ? (userMap.get(pr.currentApproverId)?.name ?? null)
      : null,
    duplicateWarning: safeParseDuplicateWarning(pr.duplicateWarningJson),
    items,
    approvalSteps: steps.map((s) => ({
      ...s,
      approverName: userMap.get(s.approverId)?.name ?? 'Unknown',
      approverEmail: userMap.get(s.approverId)?.email ?? null,
    })),
    auditHistory: auditHistory.map((a) => ({
      ...a,
      metadata: (() => {
        try {
          return JSON.parse(a.metadataJson) as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
    })),
  });
});

// --- Create Purchase Request ---
procurementRoutes.post('/requests', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createPrSchema.safeParse(body);

  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid purchase request payload', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const dept = await db
    .select()
    .from(schema.departments)
    .where(
      and(
        eq(schema.departments.id, parsed.data.departmentId),
        eq(schema.departments.orgId, tenant.orgId),
      ),
    )
    .get();

  if (!dept) {
    return fail(c, 'INVALID_DEPARTMENT', 'Selected department does not belong to this organization', 400);
  }

  // Strictly compute totals server-side in integer paise
  let computed: ReturnType<typeof computePrTotals>;
  try {
    computed = computePrTotals(parsed.data.items);
  } catch (err) {
    return fail(c, 'INVALID_TOTALS', err instanceof Error ? err.message : 'Invalid line item totals', 400);
  }

  // Deterministic duplicate check
  const duplicateWarning = await runDuplicateCheckForOrg(
    c.env.DB,
    tenant.orgId,
    parsed.data.items.map((it) => ({
      itemName: it.itemName,
      sku: it.sku,
      category: it.category,
    })),
    { requesterDepartmentId: parsed.data.departmentId },
  );

  // Pre-check approver eligibility if submitting immediately to avoid leaving orphan drafts
  if (parsed.data.submitImmediately) {
    const members = await db
      .select({
        userId: schema.orgMemberships.userId,
        role: schema.orgMemberships.role,
        status: schema.orgMemberships.status,
      })
      .from(schema.orgMemberships)
      .where(
        and(
          eq(schema.orgMemberships.orgId, tenant.orgId),
          eq(schema.orgMemberships.status, 'active'),
        ),
      )
      .all();
    const hasEligibleApprover = members.some(
      (m) =>
        m.userId !== user.id &&
        ['admin', 'finance', 'manager'].includes(m.role),
    );
    if (!hasEligibleApprover) {
      return fail(
        c,
        'NO_ELIGIBLE_APPROVER',
        'No eligible non-requester approver found in this organization. Save as draft or invite a manager, finance member, or admin.',
        422,
      );
    }
  }

  const prId = generateId('pr');
  const prNumber = await generateNextPrNumber(c.env.DB, tenant.orgId);
  const ts = nowIso();

  await db.insert(schema.purchaseRequests).values({
    id: prId,
    orgId: tenant.orgId,
    prNumber,
    requesterId: user.id,
    departmentId: parsed.data.departmentId,
    category: parsed.data.category,
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    justification: parsed.data.justification ?? null,
    priority: parsed.data.priority,
    estimatedTotalPaise: computed.estimatedTotalPaise,
    neededByDate: parsed.data.neededByDate ?? null,
    status: 'draft',
    source: parsed.data.source,
    duplicateWarningJson: JSON.stringify(duplicateWarning),
    createdAt: ts,
    updatedAt: ts,
  });

  for (const item of computed.items) {
    await db.insert(schema.purchaseRequestItems).values({
      id: generateId('pri'),
      prId,
      itemName: item.itemName,
      sku: item.sku ?? null,
      description: item.description ?? null,
      category: item.category,
      quantity: item.quantity,
      unit: item.unit,
      estimatedUnitPricePaise: item.estimatedUnitPricePaise,
      estimatedTotalPaise: item.estimatedTotalPaise,
      inventoryItemId: item.inventoryItemId ?? null,
    });
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'purchase_request',
    entityId: prId,
    action: AUDIT_ACTIONS.PR_CREATED,
    fromStatus: null,
    toStatus: 'draft',
    summary: `Created ${prNumber}: ${parsed.data.title} (${formatINR(computed.estimatedTotalPaise)})`,
    metadata: {
      itemCount: computed.items.length,
      estimatedTotalPaise: computed.estimatedTotalPaise,
      duplicateMatchCount: duplicateWarning.matchCount,
    },
    ipAddress: c.req.header('cf-connecting-ip') ?? null,
  });

  let submission: Awaited<ReturnType<typeof submitPurchaseRequest>> | null = null;
  if (parsed.data.submitImmediately) {
    try {
      submission = await submitPurchaseRequest(c.env, {
        orgId: tenant.orgId,
        prId,
        actorId: user.id,
        actorName: user.name,
        actorRole: tenant.role,
        ipAddress: c.req.header('cf-connecting-ip') ?? null,
      });
    } catch (err) {
      return handleServiceError(c, err);
    }
  }

  return ok(
    c,
    {
      id: prId,
      prNumber,
      status: submission?.status ?? 'draft',
      estimatedTotalPaise: computed.estimatedTotalPaise,
      duplicateWarning: submission?.duplicateWarning ?? duplicateWarning,
      ...(submission ? { submission } : {}),
    },
    201,
  );
});

// --- Submit Draft Request ---
procurementRoutes.post('/requests/:id/submit', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const prId = c.req.param('id');

  try {
    const result = await submitPurchaseRequest(c.env, {
      orgId: tenant.orgId,
      prId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      ipAddress: c.req.header('cf-connecting-ip') ?? null,
    });
    return ok(c, result);
  } catch (err) {
    return handleServiceError(c, err);
  }
});

// --- Approve / Reject Step ---
procurementRoutes.post('/requests/:id/decision', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const prId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = approvalDecisionSchema.safeParse(body);

  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid approval decision', 400, parsed.error.flatten());
  }

  try {
    const result = await decidePurchaseRequestStep(c.env, {
      orgId: tenant.orgId,
      prId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      decision: parsed.data.decision,
      comment: parsed.data.comment,
      channel: 'web',
      ipAddress: c.req.header('cf-connecting-ip') ?? null,
    });
    return ok(c, result);
  } catch (err) {
    return handleServiceError(c, err);
  }
});

// --- Cancel Purchase Request ---
procurementRoutes.post('/requests/:id/cancel', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const prId = c.req.param('id');
  const db = getDb(c.env.DB);

  const pr = await db
    .select()
    .from(schema.purchaseRequests)
    .where(and(eq(schema.purchaseRequests.id, prId), eq(schema.purchaseRequests.orgId, tenant.orgId)))
    .get();

  if (!pr) {
    return fail(c, 'NOT_FOUND', 'Purchase request not found', 404);
  }

  if (pr.requesterId !== user.id && !['admin', 'manager', 'finance'].includes(tenant.role)) {
    return fail(c, 'FORBIDDEN', 'Only the requester or an admin/manager can cancel this request', 403);
  }

  try {
    assertTransition('PR', PR_TRANSITIONS, pr.status as PrStatus, 'cancelled');
  } catch (err) {
    return fail(c, 'INVALID_TRANSITION', err instanceof Error ? err.message : 'Cannot cancel request', 409);
  }

  const ts = nowIso();
  await db
    .update(schema.purchaseRequests)
    .set({ status: 'cancelled', currentApproverId: null, updatedAt: ts })
    .where(and(eq(schema.purchaseRequests.id, pr.id), eq(schema.purchaseRequests.orgId, tenant.orgId)));

  // Release committed budget if this PR had already been approved
  if (pr.status === 'approved' || pr.status === 'rfq_sent') {
    const deptBudgets = await db
      .select()
      .from(schema.budgets)
      .where(
        and(
          eq(schema.budgets.orgId, tenant.orgId),
          eq(schema.budgets.departmentId, pr.departmentId),
        ),
      )
      .all();
    if (deptBudgets.length > 0) {
      deptBudgets.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const budget = deptBudgets[0]!;
      const nextCommitted = computeBudgetReleaseOnCancel(
        pr.status,
        budget.committedPaise,
        pr.estimatedTotalPaise,
      );
      await db
        .update(schema.budgets)
        .set({ committedPaise: nextCommitted, updatedAt: ts })
        .where(and(eq(schema.budgets.id, budget.id), eq(schema.budgets.orgId, tenant.orgId)));
    }
  }

  // Skip any pending steps and expire unused email approval tokens
  const pendingSteps = await db
    .select({ id: schema.approvalSteps.id })
    .from(schema.approvalSteps)
    .where(
      and(
        eq(schema.approvalSteps.orgId, tenant.orgId),
        eq(schema.approvalSteps.entityType, 'purchase_request'),
        eq(schema.approvalSteps.entityId, pr.id),
        eq(schema.approvalSteps.status, 'pending'),
      ),
    )
    .all();

  for (const s of pendingSteps) {
    await db
      .update(schema.approvalSteps)
      .set({ status: 'skipped', decisionAt: ts })
      .where(eq(schema.approvalSteps.id, s.id));
    await db
      .update(schema.emailApprovalTokens)
      .set({ usedAt: ts, decision: 'cancelled' })
      .where(
        and(
          eq(schema.emailApprovalTokens.approvalStepId, s.id),
          isNull(schema.emailApprovalTokens.usedAt),
        ),
      );
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'purchase_request',
    entityId: pr.id,
    action: AUDIT_ACTIONS.PR_CANCELLED,
    fromStatus: pr.status,
    toStatus: 'cancelled',
    summary: `Cancelled ${pr.prNumber}`,
    ipAddress: c.req.header('cf-connecting-ip') ?? null,
  });

  return ok(c, { id: pr.id, prNumber: pr.prNumber, status: 'cancelled' });
});

// --- Pending Approvals Queue ---
procurementRoutes.get('/approvals/pending', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const db = getDb(c.env.DB);
  const canViewAll = tenant.role === 'admin' || tenant.role === 'finance';

  const [steps, prs, usersRows, deptRows] = await Promise.all([
    db
      .select()
      .from(schema.approvalSteps)
      .where(
        and(
          eq(schema.approvalSteps.orgId, tenant.orgId),
          eq(schema.approvalSteps.entityType, 'purchase_request'),
          eq(schema.approvalSteps.status, 'pending'),
        ),
      )
      .orderBy(asc(schema.approvalSteps.createdAt))
      .all(),
    db
      .select()
      .from(schema.purchaseRequests)
      .where(
        and(
          eq(schema.purchaseRequests.orgId, tenant.orgId),
          eq(schema.purchaseRequests.status, 'pending_approval'),
        ),
      )
      .all(),
    db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
      .from(schema.orgMemberships)
      .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
      .where(eq(schema.orgMemberships.orgId, tenant.orgId))
      .all(),
    db
      .select({ id: schema.departments.id, name: schema.departments.name })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, tenant.orgId))
      .all(),
  ]);

  const prMap = new Map(prs.map((p) => [p.id, p]));
  const userMap = new Map(usersRows.map((u) => [u.id, u]));
  const deptMap = new Map(deptRows.map((d) => [d.id, d.name]));

  // Only surface the earliest pending step per PR
  const earliestStepByPr = new Map<string, (typeof steps)[number]>();
  for (const s of steps) {
    const existing = earliestStepByPr.get(s.entityId);
    if (!existing || s.stepOrder < existing.stepOrder) {
      earliestStepByPr.set(s.entityId, s);
    }
  }

  const nowMs = Date.now();
  const queue = Array.from(earliestStepByPr.values())
    .filter((s) => {
      if (canViewAll) return true;
      return s.approverId === user.id || s.approverRole === tenant.role;
    })
    .map((s) => {
      const pr = prMap.get(s.entityId);
      if (!pr) return null;
      const isSelfRequest = !canSelfApprove(pr.requesterId, user.id);
      const canRoleAct =
        tenant.role === 'admin' || s.approverId === user.id || s.approverRole === tenant.role;
      const ageHours = Number(((nowMs - new Date(s.createdAt).getTime()) / 3_600_000).toFixed(1));
      return {
        stepId: s.id,
        stepOrder: s.stepOrder,
        approverId: s.approverId,
        approverName: userMap.get(s.approverId)?.name ?? 'Unknown',
        approverRole: s.approverRole,
        createdAt: s.createdAt,
        ageHours,
        prId: pr.id,
        prNumber: pr.prNumber,
        title: pr.title,
        category: pr.category,
        priority: pr.priority,
        estimatedTotalPaise: pr.estimatedTotalPaise,
        requesterId: pr.requesterId,
        requesterName: userMap.get(pr.requesterId)?.name ?? 'Unknown',
        departmentId: pr.departmentId,
        departmentName: deptMap.get(pr.departmentId) ?? 'Department',
        neededByDate: pr.neededByDate,
        duplicateWarning: safeParseDuplicateWarning(pr.duplicateWarningJson),
        isSelfRequest,
        canAct: canRoleAct && !isSelfRequest,
        blockedReason: isSelfRequest
          ? 'Self-approval blocked: you submitted this request'
          : !canRoleAct
            ? `Requires ${s.approverRole} role`
            : null,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  return ok(c, queue, 200, { total: queue.length });
});

// --- Budgets ---
procurementRoutes.get('/budgets', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const [budgetRows, deptRows] = await Promise.all([
    db.select().from(schema.budgets).where(eq(schema.budgets.orgId, tenant.orgId)).all(),
    db
      .select({ id: schema.departments.id, name: schema.departments.name, code: schema.departments.code })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, tenant.orgId))
      .all(),
  ]);

  const deptMap = new Map(deptRows.map((d) => [d.id, d]));

  const data = budgetRows.map((b) => {
    const util = computeBudgetUtilization(b);
    const dept = deptMap.get(b.departmentId);
    return {
      ...b,
      departmentName: dept?.name ?? 'Unknown',
      departmentCode: dept?.code ?? null,
      ...util,
    };
  });

  data.sort((a, b) => b.utilizationPct - a.utilizationPct);

  const totalAllocatedPaise = data.reduce((sum, b) => sum + b.allocatedPaise, 0);
  const totalCommittedPaise = data.reduce((sum, b) => sum + b.committedPaise, 0);
  const totalSpentPaise = data.reduce((sum, b) => sum + b.spentPaise, 0);
  const alertCount = data.filter((b) => b.isAlert).length;

  return ok(c, {
    budgets: data,
    summary: {
      totalAllocatedPaise,
      totalCommittedPaise,
      totalSpentPaise,
      totalRemainingPaise: totalAllocatedPaise - (totalCommittedPaise + totalSpentPaise),
      overallUtilizationPct:
        totalAllocatedPaise > 0
          ? Number((((totalCommittedPaise + totalSpentPaise) / totalAllocatedPaise) * 100).toFixed(1))
          : 0,
      alertCount,
    },
  });
});

procurementRoutes.post('/budgets', requireRoles('admin', 'finance'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = upsertBudgetSchema.safeParse(body);

  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid budget payload', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const dept = await db
    .select()
    .from(schema.departments)
    .where(
      and(
        eq(schema.departments.id, parsed.data.departmentId),
        eq(schema.departments.orgId, tenant.orgId),
      ),
    )
    .get();

  if (!dept) {
    return fail(c, 'INVALID_DEPARTMENT', 'Department not found in this organization', 400);
  }

  const existing = await db
    .select()
    .from(schema.budgets)
    .where(
      and(
        eq(schema.budgets.orgId, tenant.orgId),
        eq(schema.budgets.departmentId, parsed.data.departmentId),
        eq(schema.budgets.periodKey, parsed.data.periodKey),
      ),
    )
    .get();

  const ts = nowIso();
  let budgetId: string;
  if (existing) {
    budgetId = existing.id;
    await db
      .update(schema.budgets)
      .set({
        fiscalYear: parsed.data.fiscalYear,
        period: parsed.data.period,
        allocatedPaise: parsed.data.allocatedPaise,
        alertThresholdPct: parsed.data.alertThresholdPct,
        updatedAt: ts,
      })
      .where(and(eq(schema.budgets.id, existing.id), eq(schema.budgets.orgId, tenant.orgId)));
  } else {
    budgetId = generateId('bdg');
    await db.insert(schema.budgets).values({
      id: budgetId,
      orgId: tenant.orgId,
      departmentId: parsed.data.departmentId,
      fiscalYear: parsed.data.fiscalYear,
      period: parsed.data.period,
      periodKey: parsed.data.periodKey,
      allocatedPaise: parsed.data.allocatedPaise,
      committedPaise: 0,
      spentPaise: 0,
      alertThresholdPct: parsed.data.alertThresholdPct,
      updatedAt: ts,
    });
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'budget',
    entityId: budgetId,
    action: AUDIT_ACTIONS.BUDGET_UPDATED,
    summary: `${existing ? 'Updated' : 'Created'} budget for ${dept.name} (${parsed.data.periodKey}): ${formatINR(parsed.data.allocatedPaise)}`,
    metadata: parsed.data,
  });

  const saved = await db.select().from(schema.budgets).where(eq(schema.budgets.id, budgetId)).get();
  const util = computeBudgetUtilization(saved!);
  return ok(c, { ...saved, departmentName: dept.name, departmentCode: dept.code, ...util }, existing ? 200 : 201);
});

// --- Approval Rules ---
procurementRoutes.get('/rules', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const [rules, deptRows, usersRows] = await Promise.all([
    db
      .select()
      .from(schema.approvalRules)
      .where(eq(schema.approvalRules.orgId, tenant.orgId))
      .orderBy(asc(schema.approvalRules.priority), asc(schema.approvalRules.minAmountPaise))
      .all(),
    db
      .select({ id: schema.departments.id, name: schema.departments.name })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, tenant.orgId))
      .all(),
    db
      .select({ id: schema.users.id, name: schema.users.name })
      .from(schema.orgMemberships)
      .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
      .where(eq(schema.orgMemberships.orgId, tenant.orgId))
      .all(),
  ]);

  const deptMap = new Map(deptRows.map((d) => [d.id, d.name]));
  const userMap = new Map(usersRows.map((u) => [u.id, u.name]));

  return ok(
    c,
    rules.map((r) => ({
      ...r,
      departmentName: r.departmentId ? (deptMap.get(r.departmentId) ?? 'Unknown') : 'All Departments',
      specificUserName: r.specificUserId ? (userMap.get(r.specificUserId) ?? null) : null,
    })),
  );
});

procurementRoutes.post('/rules', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = upsertApprovalRuleSchema.safeParse(body);

  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid approval rule data', 400, parsed.error.flatten());
  }

  if (
    parsed.data.maxAmountPaise !== null &&
    parsed.data.maxAmountPaise !== undefined &&
    parsed.data.maxAmountPaise < parsed.data.minAmountPaise
  ) {
    return fail(c, 'VALIDATION_ERROR', 'Max amount must be greater than or equal to min amount', 400);
  }

  const db = getDb(c.env.DB);
  if (parsed.data.approverRole === 'vendor') {
    return fail(c, 'INVALID_APPROVER_ROLE', 'Vendors cannot be assigned as approvers', 400);
  }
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
      return fail(c, 'INVALID_DEPARTMENT', 'Selected department does not belong to this organization', 400);
    }
  }
  if (parsed.data.specificUserId) {
    const member = await db
      .select({ id: schema.orgMemberships.id, role: schema.orgMemberships.role })
      .from(schema.orgMemberships)
      .where(
        and(
          eq(schema.orgMemberships.orgId, tenant.orgId),
          eq(schema.orgMemberships.userId, parsed.data.specificUserId),
          eq(schema.orgMemberships.status, 'active'),
        ),
      )
      .get();
    if (!member || member.role === 'vendor') {
      return fail(
        c,
        'INVALID_APPROVER',
        'Specific approver must be an active non-vendor member of this organization',
        400,
      );
    }
  }

  const id = generateId('rul');
  const ts = nowIso();

  await db.insert(schema.approvalRules).values({
    id,
    orgId: tenant.orgId,
    name: parsed.data.name,
    departmentId: parsed.data.departmentId || null,
    category: parsed.data.category || null,
    minAmountPaise: parsed.data.minAmountPaise,
    maxAmountPaise: parsed.data.maxAmountPaise ?? null,
    approverRole: parsed.data.approverRole,
    specificUserId: parsed.data.specificUserId || null,
    autoEscalateHours: parsed.data.autoEscalateHours,
    priority: parsed.data.priority,
    isActive: parsed.data.isActive,
    createdAt: ts,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'approval_rule',
    entityId: id,
    action: AUDIT_ACTIONS.RULE_SAVED,
    summary: `Created approval rule "${parsed.data.name}" (${parsed.data.approverRole})`,
    metadata: parsed.data,
  });

  const saved = await db.select().from(schema.approvalRules).where(eq(schema.approvalRules.id, id)).get();
  return ok(c, saved, 201);
});

procurementRoutes.delete('/rules/:id', requireRoles('admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const ruleId = c.req.param('id');
  const db = getDb(c.env.DB);

  const existing = await db
    .select()
    .from(schema.approvalRules)
    .where(and(eq(schema.approvalRules.id, ruleId), eq(schema.approvalRules.orgId, tenant.orgId)))
    .get();

  if (!existing) {
    return fail(c, 'NOT_FOUND', 'Approval rule not found', 404);
  }

  await db
    .delete(schema.approvalRules)
    .where(and(eq(schema.approvalRules.id, ruleId), eq(schema.approvalRules.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'approval_rule',
    entityId: ruleId,
    action: AUDIT_ACTIONS.RULE_SAVED,
    summary: `Deleted approval rule "${existing.name}"`,
  });

  return ok(c, { id: ruleId, deleted: true });
});

// --- Approval Bottleneck Analytics ---
procurementRoutes.get('/analytics/bottlenecks', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const { value: analytics, cached } = await withCache(
    c.env,
    { orgId: tenant.orgId, role: tenant.role, resource: 'bottlenecks' },
    90,
    async () => {
      const [steps, prs, usersRows, deptRows] = await Promise.all([
        db
          .select({
            id: schema.approvalSteps.id,
            entityId: schema.approvalSteps.entityId,
            approverId: schema.approvalSteps.approverId,
            approverRole: schema.approvalSteps.approverRole,
            status: schema.approvalSteps.status,
            createdAt: schema.approvalSteps.createdAt,
            decisionAt: schema.approvalSteps.decisionAt,
          })
          .from(schema.approvalSteps)
          .where(
            and(
              eq(schema.approvalSteps.orgId, tenant.orgId),
              eq(schema.approvalSteps.entityType, 'purchase_request'),
            ),
          )
          .all(),
        db
          .select({
            id: schema.purchaseRequests.id,
            departmentId: schema.purchaseRequests.departmentId,
            estimatedTotalPaise: schema.purchaseRequests.estimatedTotalPaise,
            status: schema.purchaseRequests.status,
          })
          .from(schema.purchaseRequests)
          .where(eq(schema.purchaseRequests.orgId, tenant.orgId))
          .all(),
        db
          .select({ id: schema.users.id, name: schema.users.name, role: schema.orgMemberships.role })
          .from(schema.orgMemberships)
          .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
          .where(eq(schema.orgMemberships.orgId, tenant.orgId))
          .all(),
        db
          .select({ id: schema.departments.id, name: schema.departments.name })
          .from(schema.departments)
          .where(eq(schema.departments.orgId, tenant.orgId))
          .all(),
      ]);

      const usersById = new Map(usersRows.map((u) => [u.id, { name: u.name, role: u.role }]));
      const deptsById = new Map(deptRows.map((d) => [d.id, d.name]));

      return computeBottleneckAnalytics(steps, prs, usersById, deptsById);
    },
  );

  c.header('X-Cache', cached ? 'HIT' : 'MISS');
  return ok(c, analytics);
});
