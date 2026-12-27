import { Hono } from 'hono';
import { eq, and, desc, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  aiContractExtractionSchema,
  aiNegotiationDraftSchema,
  createContractSchema,
  createNegotiationSchema,
  createQuoteSchema,
  createVendorSchema,
  updateVendorBankSchema,
} from '@shared/schemas.ts';
import { AUDIT_ACTIONS } from '@shared/events.ts';
import {
  CONTRACT_TRANSITIONS,
  PO_TRANSITIONS,
  canTransition,
} from '@shared/state-machines.ts';
import type { ContractStatus, PoStatus } from '@shared/constants.ts';
import { calculateTaxPaise, formatINR, rupeesToPaise } from '@shared/money.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { maskAccountNumber, sha256Hex } from '../../lib/crypto.ts';
import { requireRoles, requireTenant } from '../../middleware/rbac.ts';
import { logAudit } from '../../services/audit.ts';
import { runStructuredAi, wrapUntrustedData } from '../../services/ai.ts';
import { sendEmail } from '../../services/email.ts';
import { invalidateOrgCache, withCache } from '../../services/redis-cache.ts';
import {
  CONTRACT_EXPIRING_SOON_DAYS,
  buildNegotiationFallback,
  calculateVendorRiskScore,
  daysUntilDate,
  detectPriceAnomaly,
  detectSplitOrders,
  extractContractFallback,
  rankQuotesForRecommendation,
  sanitizeContractForVendor,
  sanitizePoForVendor,
  sanitizeQuoteForVendor,
  sanitizeVendorForRole,
} from './service.ts';

export const sourcingRoutes = new Hono<AppEnv>();

sourcingRoutes.use('*', requireTenant);
sourcingRoutes.use('*', async (c, next) => {
  await next();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && c.res.status < 400) {
    const tenant = c.get('tenant');
    if (tenant) {
      const resources = ['dashboard', 'forecasting'];
      const vendorMatch = c.req.path.match(/\/vendors\/([^/]+)/);
      if (vendorMatch?.[1]) {
        resources.push(`vendor_score:${vendorMatch[1]}`);
      }
      await invalidateOrgCache(c.env, tenant.orgId, resources);
    }
  }
});

function maskVendorRow<
  T extends {
    bankAccountNumber: string | null;
    previousBankHash?: string | null;
    qualityScore?: number;
    deliveryScore?: number;
    priceScore?: number;
    riskScore?: number;
    riskLevel?: string;
    onTimeRatePct?: number;
    invoiceErrorRatePct?: number;
    avgLeadDays?: number;
    portalUserId?: string | null;
  },
>(row: T, isVendorRole = false) {
  return sanitizeVendorForRole(row, isVendorRole, maskAccountNumber);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function addMonthsIsoDate(dateStr: string, months: number): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    fallback.setUTCMonth(fallback.getUTCMonth() + months);
    return fallback.toISOString().slice(0, 10);
  }
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

// ============================================================
// 1. VENDORS & RISK SCORECARDS
// ============================================================

sourcingRoutes.get('/vendors', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const search = c.req.query('search')?.trim().toLowerCase() ?? '';
  const category = c.req.query('category')?.trim();
  const riskLevel = c.req.query('riskLevel')?.trim();
  const status = c.req.query('status')?.trim();

  const conditions = [eq(schema.vendors.orgId, tenant.orgId)];
  if (category && category !== 'all') conditions.push(eq(schema.vendors.category, category));
  if (riskLevel && riskLevel !== 'all') conditions.push(eq(schema.vendors.riskLevel, riskLevel));
  if (status && status !== 'all') conditions.push(eq(schema.vendors.status, status));
  if (tenant.role === 'vendor') {
    if (!tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
    conditions.push(eq(schema.vendors.id, tenant.vendorId));
  }

  let rows = await db
    .select()
    .from(schema.vendors)
    .where(and(...conditions))
    .orderBy(desc(schema.vendors.updatedAt))
    .all();

  if (search) {
    rows = rows.filter(
      (v) =>
        v.name.toLowerCase().includes(search) ||
        v.code.toLowerCase().includes(search) ||
        v.contactName.toLowerCase().includes(search) ||
        v.category.toLowerCase().includes(search) ||
        (v.gstin ?? '').toLowerCase().includes(search),
    );
  }

  const isVendorRole = tenant.role === 'vendor';
  return ok(c, rows.map((r) => maskVendorRow(r, isVendorRole)));
});

sourcingRoutes.get('/vendors/:id', async (c) => {
  const tenant = c.get('tenant')!;
  const vendorId = c.req.param('id');

  if (tenant.role === 'vendor') {
    if (!tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
    if (tenant.vendorId !== vendorId) {
      return fail(c, 'FORBIDDEN', 'Vendors can only access their own profile', 403);
    }
  }

  const db = getDb(c.env.DB);
  const { value: vendorPayload, cached } = await withCache(
    c.env,
    { orgId: tenant.orgId, role: tenant.role, resource: `vendor_score:${vendorId}` },
    60,
    async () => {
      const vendor = await db
        .select()
        .from(schema.vendors)
        .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)))
        .get();

      if (!vendor) {
        return null;
      }

      const [bankChanges, vendorContracts, poStats, alerts] = await Promise.all([
        db
          .select()
          .from(schema.vendorBankChanges)
          .where(
            and(
              eq(schema.vendorBankChanges.orgId, tenant.orgId),
              eq(schema.vendorBankChanges.vendorId, vendorId),
            ),
          )
          .orderBy(desc(schema.vendorBankChanges.createdAt))
          .all(),
        db
          .select()
          .from(schema.contracts)
          .where(and(eq(schema.contracts.orgId, tenant.orgId), eq(schema.contracts.vendorId, vendorId)))
          .orderBy(schema.contracts.endDate)
          .all(),
        db
          .select({
            count: sql<number>`count(*)`,
            totalPaise: sql<number>`coalesce(sum(${schema.purchaseOrders.totalPaise}), 0)`,
          })
          .from(schema.purchaseOrders)
          .where(
            and(
              eq(schema.purchaseOrders.orgId, tenant.orgId),
              eq(schema.purchaseOrders.vendorId, vendorId),
            ),
          )
          .get(),
        db
          .select()
          .from(schema.fraudAlerts)
          .where(
            and(
              eq(schema.fraudAlerts.orgId, tenant.orgId),
              eq(schema.fraudAlerts.status, 'open'),
              eq(schema.fraudAlerts.entityId, vendorId),
            ),
          )
          .all(),
      ]);

      const hasUnverifiedBankChange =
        !vendor.bankVerified && (bankChanges.some((b) => b.status === 'pending') || Boolean(vendor.bankChangedAt));

      const riskBreakdown = calculateVendorRiskScore({
        onTimeRatePct: vendor.onTimeRatePct,
        invoiceErrorRatePct: vendor.invoiceErrorRatePct,
        hasUnverifiedBankChange,
        priceChangeVolatilityPct: 0,
      });

      const isVendorRole = tenant.role === 'vendor';
      return {
        ...maskVendorRow(vendor, isVendorRole),
        ...(isVendorRole
          ? {}
          : {
              scorecard: {
                qualityScore: vendor.qualityScore,
                deliveryScore: vendor.deliveryScore,
                priceScore: vendor.priceScore,
                onTimeRatePct: vendor.onTimeRatePct,
                invoiceErrorRatePct: vendor.invoiceErrorRatePct,
                avgLeadDays: vendor.avgLeadDays,
                riskScore: vendor.riskScore,
                riskLevel: vendor.riskLevel,
                breakdown: riskBreakdown.breakdown,
                factors: riskBreakdown.factors,
              },
            }),
        bankChanges: isVendorRole
          ? bankChanges.map((bc) => ({
              id: bc.id,
              oldAccountMasked: bc.oldAccountMasked,
              newAccountMasked: bc.newAccountMasked,
              newIfsc: bc.newIfsc,
              status: bc.status,
              verifiedAt: bc.verifiedAt,
              createdAt: bc.createdAt,
            }))
          : bankChanges,
        contracts: vendorContracts.map((cnt) => {
          const days = daysUntilDate(cnt.endDate);
          const enrichedCnt = {
            ...cnt,
            daysUntilExpiry: days,
            isExpiringSoon: cnt.status !== 'terminated' && days >= 0 && days <= CONTRACT_EXPIRING_SOON_DAYS,
          };
          return isVendorRole ? sanitizeContractForVendor(enrichedCnt) : enrichedCnt;
        }),
        poCount: Number(poStats?.count ?? 0),
        totalPoSpendPaise: Number(poStats?.totalPaise ?? 0),
        openAlerts: isVendorRole ? [] : alerts,
      };
    },
  );

  if (!vendorPayload) {
    return fail(c, 'NOT_FOUND', 'Vendor not found', 404);
  }

  c.header('X-Cache', cached ? 'HIT' : 'MISS');
  return ok(c, vendorPayload);
});

sourcingRoutes.post('/vendors', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createVendorSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid vendor details', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const countRow = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.vendors)
    .where(eq(schema.vendors.orgId, tenant.orgId))
    .get();
  const nextNum = Number(countRow?.count ?? 0) + 1;
  const code = `VND-${String(nextNum).padStart(3, '0')}`;
  const id = generateId('vnd');
  const ts = nowIso();
  const hasBank = Boolean(parsed.data.bankAccountNumber && parsed.data.bankIfsc);
  const initialRisk = calculateVendorRiskScore({
    onTimeRatePct: 92,
    invoiceErrorRatePct: 2,
    hasUnverifiedBankChange: false,
    priceChangeVolatilityPct: 0,
  });

  await db.insert(schema.vendors).values({
    id,
    orgId: tenant.orgId,
    code,
    name: parsed.data.name,
    contactName: parsed.data.contactName,
    email: parsed.data.email.toLowerCase(),
    phone: parsed.data.phone ?? null,
    gstin: parsed.data.gstin ?? null,
    pan: parsed.data.pan ?? (parsed.data.gstin ? parsed.data.gstin.slice(2, 12) : null),
    category: parsed.data.category,
    address: parsed.data.address ?? null,
    bankAccountHolder: parsed.data.bankAccountHolder ?? null,
    bankAccountNumber: parsed.data.bankAccountNumber ?? null,
    bankIfsc: parsed.data.bankIfsc ? parsed.data.bankIfsc.toUpperCase() : null,
    bankName: parsed.data.bankName ?? null,
    bankVerified: hasBank,
    paymentTermsDays: parsed.data.paymentTermsDays,
    earlyPayDiscountPct: parsed.data.earlyPayDiscountPct,
    earlyPayDays: parsed.data.earlyPayDays,
    qualityScore: 82,
    deliveryScore: 84,
    priceScore: 80,
    riskScore: initialRisk.riskScore,
    riskLevel: initialRisk.riskLevel,
    onTimeRatePct: 92,
    invoiceErrorRatePct: 2,
    avgLeadDays: 7,
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'vendor',
    entityId: id,
    action: AUDIT_ACTIONS.VENDOR_CREATED,
    toStatus: 'active',
    summary: `Added vendor ${parsed.data.name} (${code}) in ${parsed.data.category}`,
  });

  const created = await db.select().from(schema.vendors).where(eq(schema.vendors.id, id)).get();
  return ok(c, created ? maskVendorRow(created) : { id, code }, 201);
});

sourcingRoutes.post('/vendors/:id/bank-details', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const vendorId = c.req.param('id');

  const isAllowedRole = ['admin', 'finance', 'manager'].includes(tenant.role);
  const isOwnVendor = tenant.role === 'vendor' && tenant.vendorId === vendorId;
  if (!isAllowedRole && !isOwnVendor) {
    return fail(c, 'FORBIDDEN', 'Not permitted to update bank details for this vendor', 403);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = updateVendorBankSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid bank details', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const vendor = await db
    .select()
    .from(schema.vendors)
    .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)))
    .get();

  if (!vendor) {
    return fail(c, 'NOT_FOUND', 'Vendor not found', 404);
  }

  const ts = nowIso();
  const oldAccountMasked = vendor.bankAccountNumber ? maskAccountNumber(vendor.bankAccountNumber) : null;
  const newAccountMasked = maskAccountNumber(parsed.data.bankAccountNumber);
  const prevHash = vendor.bankAccountNumber
    ? await sha256Hex(`${vendor.bankAccountNumber}:${vendor.bankIfsc ?? ''}`)
    : null;
  const normalizedIfsc = parsed.data.bankIfsc.toUpperCase();
  const changeId = generateId('vbc');
  const alertId = generateId('frd');

  // Update vendor: unverify bank and record timestamp
  await db
    .update(schema.vendors)
    .set({
      bankAccountHolder: parsed.data.bankAccountHolder,
      bankAccountNumber: parsed.data.bankAccountNumber,
      bankIfsc: normalizedIfsc,
      bankName: parsed.data.bankName,
      bankVerified: false,
      previousBankHash: prevHash,
      bankChangedAt: ts,
      updatedAt: ts,
    })
    .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)));

  // Insert bank change record flagged for fraud verification
  await db.insert(schema.vendorBankChanges).values({
    id: changeId,
    orgId: tenant.orgId,
    vendorId,
    oldAccountMasked,
    newAccountMasked,
    newIfsc: normalizedIfsc,
    changedBy: user.id,
    flaggedFraud: true,
    status: 'pending',
    createdAt: ts,
  });

  // Raise high-severity bank_change fraud alert
  await db.insert(schema.fraudAlerts).values({
    id: alertId,
    orgId: tenant.orgId,
    alertType: 'bank_change',
    severity: 'high',
    entityType: 'vendor',
    entityId: vendorId,
    title: `Unverified Bank Change: ${vendor.name}`,
    description: `Bank details changed from ${oldAccountMasked ?? 'none'} to ${newAccountMasked} (IFSC ${normalizedIfsc}). Verify out-of-band before paying invoices.`,
    evidenceJson: JSON.stringify({
      vendorId,
      changeId,
      oldAccountMasked,
      newAccountMasked,
      newIfsc: normalizedIfsc,
      changedBy: user.id,
    }),
    status: 'open',
    createdAt: ts,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'vendor',
    entityId: vendorId,
    action: AUDIT_ACTIONS.VENDOR_BANK_CHANGED,
    summary: `Updated bank details for ${vendor.name} (${oldAccountMasked ?? 'none'} → ${newAccountMasked}); flagged for verification`,
    metadata: { changeId, alertId, newIfsc: normalizedIfsc },
  });

  if (tenant.role === 'vendor') {
    return ok(c, {
      changeId,
      vendorId,
      oldAccountMasked,
      newAccountMasked,
      newIfsc: normalizedIfsc,
      bankVerified: false,
      status: 'pending',
    }, 201);
  }

  return ok(c, {
    changeId,
    alertId,
    vendorId,
    oldAccountMasked,
    newAccountMasked,
    newIfsc: normalizedIfsc,
    bankVerified: false,
    flaggedFraud: true,
    status: 'pending',
  }, 201);
});

const verifyBankSchema = z.object({
  decision: z.enum(['verified', 'rejected']),
});

sourcingRoutes.post(
  '/vendors/:id/bank-changes/:changeId/verify',
  requireRoles('admin', 'finance'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const vendorId = c.req.param('id');
    const changeId = c.req.param('changeId');
    const body = await c.req.json().catch(() => null);
    const parsed = verifyBankSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Provide decision: verified or rejected', 400);
    }

    const db = getDb(c.env.DB);
    const change = await db
      .select()
      .from(schema.vendorBankChanges)
      .where(
        and(
          eq(schema.vendorBankChanges.id, changeId),
          eq(schema.vendorBankChanges.vendorId, vendorId),
          eq(schema.vendorBankChanges.orgId, tenant.orgId),
        ),
      )
      .get();

    if (!change) {
      return fail(c, 'NOT_FOUND', 'Bank change record not found', 404);
    }
    if (change.status !== 'pending') {
      return fail(c, 'CONFLICT', 'Bank change has already been reviewed', 409);
    }

    const ts = nowIso();
    await db
      .update(schema.vendorBankChanges)
      .set({
        status: parsed.data.decision,
        verifiedBy: user.id,
        verifiedAt: ts,
        flaggedFraud: parsed.data.decision === 'rejected',
      })
      .where(
        and(
          eq(schema.vendorBankChanges.id, changeId),
          eq(schema.vendorBankChanges.orgId, tenant.orgId),
        ),
      );

    const isVerified = parsed.data.decision === 'verified';
    await db
      .update(schema.vendors)
      .set({
        bankVerified: isVerified,
        updatedAt: ts,
      })
      .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)));

    // Resolve matching open bank_change alerts when verified
    if (isVerified) {
      await db
        .update(schema.fraudAlerts)
        .set({
          status: 'resolved',
          resolvedBy: user.id,
          resolvedAt: ts,
        })
        .where(
          and(
            eq(schema.fraudAlerts.orgId, tenant.orgId),
            eq(schema.fraudAlerts.entityId, vendorId),
            eq(schema.fraudAlerts.alertType, 'bank_change'),
            eq(schema.fraudAlerts.status, 'open'),
          ),
        );
    }

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'vendor',
      entityId: vendorId,
      action: AUDIT_ACTIONS.VENDOR_UPDATED,
      fromStatus: change.status,
      toStatus: parsed.data.decision,
      summary: `${isVerified ? 'Verified' : 'Rejected'} bank change ${change.newAccountMasked}`,
      metadata: { changeId },
    });

    return ok(c, {
      changeId,
      vendorId,
      status: parsed.data.decision,
      bankVerified: isVerified,
      verifiedBy: user.id,
      verifiedAt: ts,
    });
  },
);

sourcingRoutes.post(
  '/vendors/:id/recalculate-risk',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const vendorId = c.req.param('id');
  const db = getDb(c.env.DB);

  const vendor = await db
    .select()
    .from(schema.vendors)
    .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)))
    .get();

  if (!vendor) {
    return fail(c, 'NOT_FOUND', 'Vendor not found', 404);
  }

  const [pendingBankChanges, vendorInvoices, vendorQuotes] = await Promise.all([
    db
      .select({ id: schema.vendorBankChanges.id })
      .from(schema.vendorBankChanges)
      .where(
        and(
          eq(schema.vendorBankChanges.orgId, tenant.orgId),
          eq(schema.vendorBankChanges.vendorId, vendorId),
          eq(schema.vendorBankChanges.status, 'pending'),
        ),
      )
      .all(),
    db
      .select({
        status: schema.invoices.status,
        matchStatus: schema.invoices.matchStatus,
      })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.orgId, tenant.orgId), eq(schema.invoices.vendorId, vendorId)))
      .all(),
    db
      .select({
        subtotalPaise: schema.vendorQuotes.subtotalPaise,
        priceAnomalyScore: schema.vendorQuotes.priceAnomalyScore,
      })
      .from(schema.vendorQuotes)
      .where(
        and(eq(schema.vendorQuotes.orgId, tenant.orgId), eq(schema.vendorQuotes.vendorId, vendorId)),
      )
      .all(),
  ]);

  // Combine observed invoice error rate with stored baseline when invoices exist
  let invoiceErrorRatePct = vendor.invoiceErrorRatePct;
  if (vendorInvoices.length >= 2) {
    const errorCount = vendorInvoices.filter(
      (i) =>
        i.status === 'flagged' ||
        i.status === 'disputed' ||
        (i.matchStatus !== 'pending' && i.matchStatus !== 'exact_match'),
    ).length;
    const observedRate = (errorCount / vendorInvoices.length) * 100;
    invoiceErrorRatePct = Number(((vendor.invoiceErrorRatePct + observedRate) / 2).toFixed(1));
  }

  // Derive price volatility from quote anomaly scores and spread
  let priceChangeVolatilityPct = 0;
  if (vendorQuotes.length >= 1) {
    const maxAnomaly = Math.max(...vendorQuotes.map((q) => q.priceAnomalyScore));
    if (maxAnomaly >= 0.45) {
      priceChangeVolatilityPct = Number((maxAnomaly * 28).toFixed(1));
    }
    if (vendorQuotes.length >= 2) {
      const vals = vendorQuotes.map((q) => q.subtotalPaise).filter((v) => v > 0);
      if (vals.length >= 2) {
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const spreadPct = ((maxV - minV) / minV) * 100;
        priceChangeVolatilityPct = Math.max(priceChangeVolatilityPct, Number(Math.min(40, spreadPct * 0.5).toFixed(1)));
      }
    }
  }

  const hasUnverifiedBankChange =
    pendingBankChanges.length > 0 || (!vendor.bankVerified && Boolean(vendor.bankChangedAt));

  const result = calculateVendorRiskScore({
    onTimeRatePct: vendor.onTimeRatePct,
    invoiceErrorRatePct,
    hasUnverifiedBankChange,
    priceChangeVolatilityPct,
  });

  const ts = nowIso();
  await db
    .update(schema.vendors)
    .set({
      riskScore: result.riskScore,
      riskLevel: result.riskLevel,
      invoiceErrorRatePct,
      updatedAt: ts,
    })
    .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'vendor',
    entityId: vendorId,
    action: AUDIT_ACTIONS.VENDOR_UPDATED,
    summary: `Recalculated risk score for ${vendor.name}: ${vendor.riskScore} → ${result.riskScore} (${result.riskLevel})`,
    metadata: { ...result.breakdown, priceChangeVolatilityPct, hasUnverifiedBankChange },
  });

  return ok(c, {
    vendorId,
    riskScore: result.riskScore,
    riskLevel: result.riskLevel,
    breakdown: result.breakdown,
    factors: result.factors,
    invoiceErrorRatePct,
    priceChangeVolatilityPct,
    hasUnverifiedBankChange,
    updatedAt: ts,
  });
});

// ============================================================
// 2. QUOTES, SMART RECOMMENDATION & PRICE ANOMALY
// ============================================================

sourcingRoutes.get('/quotes', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const prId = c.req.query('prId')?.trim();
  const status = c.req.query('status')?.trim();

  const conditions = [eq(schema.vendorQuotes.orgId, tenant.orgId)];
  if (prId) conditions.push(eq(schema.vendorQuotes.prId, prId));
  if (status && status !== 'all') conditions.push(eq(schema.vendorQuotes.status, status));
  if (tenant.role === 'vendor') {
    if (!tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
    conditions.push(eq(schema.vendorQuotes.vendorId, tenant.vendorId));
  }

  const rows = await db
    .select({
      quote: schema.vendorQuotes,
      vendorName: schema.vendors.name,
      vendorCode: schema.vendors.code,
      vendorEmail: schema.vendors.email,
      vendorQualityScore: schema.vendors.qualityScore,
      vendorDeliveryScore: schema.vendors.deliveryScore,
      vendorOnTimeRatePct: schema.vendors.onTimeRatePct,
      vendorRiskLevel: schema.vendors.riskLevel,
      prNumber: schema.purchaseRequests.prNumber,
      prTitle: schema.purchaseRequests.title,
      prCategory: schema.purchaseRequests.category,
      prEstimatedTotalPaise: schema.purchaseRequests.estimatedTotalPaise,
      prStatus: schema.purchaseRequests.status,
    })
    .from(schema.vendorQuotes)
    .innerJoin(schema.vendors, eq(schema.vendorQuotes.vendorId, schema.vendors.id))
    .innerJoin(schema.purchaseRequests, eq(schema.vendorQuotes.prId, schema.purchaseRequests.id))
    .where(and(...conditions))
    .orderBy(desc(schema.vendorQuotes.recommendationScore), desc(schema.vendorQuotes.createdAt))
    .all();

  const quoteIds = rows.map((r) => r.quote.id);
  const itemsByQuote = new Map<string, (typeof schema.vendorQuoteItems.$inferSelect)[]>();

  if (quoteIds.length > 0) {
    const items = await db
      .select()
      .from(schema.vendorQuoteItems)
      .where(inArray(schema.vendorQuoteItems.quoteId, quoteIds))
      .all();
    for (const it of items) {
      const list = itemsByQuote.get(it.quoteId) ?? [];
      list.push(it);
      itemsByQuote.set(it.quoteId, list);
    }
  }

  const isVendorRole = tenant.role === 'vendor';
  const enriched = rows.map((r) => {
    const full = {
      ...r.quote,
      vendorName: r.vendorName,
      vendorCode: r.vendorCode,
      vendorEmail: r.vendorEmail,
      vendorQualityScore: r.vendorQualityScore,
      vendorDeliveryScore: r.vendorDeliveryScore,
      vendorOnTimeRatePct: r.vendorOnTimeRatePct,
      vendorRiskLevel: r.vendorRiskLevel,
      prNumber: r.prNumber,
      prTitle: r.prTitle,
      prCategory: r.prCategory,
      prEstimatedTotalPaise: r.prEstimatedTotalPaise,
      prStatus: r.prStatus,
      items: itemsByQuote.get(r.quote.id) ?? [],
    };
    return isVendorRole ? sanitizeQuoteForVendor(full) : full;
  });

  return ok(c, enriched);
});

sourcingRoutes.post('/quotes', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createQuoteSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid quote data', 400, parsed.error.flatten());
  }

  if (tenant.role === 'vendor') {
    if (!tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
    if (parsed.data.vendorId !== tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'Vendors can only submit quotes for their own organization', 403);
    }
  }

  const db = getDb(c.env.DB);
  const [pr, vendor] = await Promise.all([
    db
      .select()
      .from(schema.purchaseRequests)
      .where(
        and(
          eq(schema.purchaseRequests.id, parsed.data.prId),
          eq(schema.purchaseRequests.orgId, tenant.orgId),
        ),
      )
      .get(),
    db
      .select()
      .from(schema.vendors)
      .where(
        and(eq(schema.vendors.id, parsed.data.vendorId), eq(schema.vendors.orgId, tenant.orgId)),
      )
      .get(),
  ]);

  if (!pr) return fail(c, 'NOT_FOUND', 'Purchase request not found', 404);
  if (!vendor) return fail(c, 'NOT_FOUND', 'Vendor not found', 404);
  if (['cancelled', 'completed', 'rejected', 'ordered'].includes(pr.status)) {
    return fail(
      c,
      'INVALID_STATE',
      `Cannot submit quotes for a purchase request in "${pr.status}" status`,
      400,
    );
  }

  // Integer paise subtotal & GST calculation
  let subtotalPaise = 0;
  let taxPaise = 0;
  const computedItems = parsed.data.items.map((item) => {
    const lineSub = item.unitPricePaise * item.quantity;
    const lineTax = calculateTaxPaise(lineSub, item.taxRateBps);
    subtotalPaise += lineSub;
    taxPaise += lineTax;
    return {
      ...item,
      lineTotalPaise: lineSub,
    };
  });
  const totalPaise = subtotalPaise + taxPaise;

  // Determine historical average baseline from PR estimate or existing PO items for matching item names
  const existingPoItems = await db
    .select({
      itemName: schema.purchaseOrderItems.itemName,
      unitPricePaise: schema.purchaseOrderItems.unitPricePaise,
    })
    .from(schema.purchaseOrderItems)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrderItems.poId, schema.purchaseOrders.id))
    .where(eq(schema.purchaseOrders.orgId, tenant.orgId))
    .all();

  let highestAnomaly = detectPriceAnomaly({
    quotedAmountPaise: subtotalPaise,
    historicalAvgPaise: pr.estimatedTotalPaise > 0 ? pr.estimatedTotalPaise : null,
    itemLabel: 'quote subtotal',
  });

  // Also check unit-level anomalies against historical PO items
  for (const item of computedItems) {
    const needle = item.itemName.toLowerCase().trim();
    const matches = existingPoItems.filter(
      (p) =>
        p.itemName.toLowerCase().includes(needle.slice(0, 12)) ||
        needle.includes(p.itemName.toLowerCase().slice(0, 12)),
    );
    if (matches.length > 0) {
      const avgUnit = Math.round(
        matches.reduce((s, m) => s + m.unitPricePaise, 0) / matches.length,
      );
      const itemAnomaly = detectPriceAnomaly({
        quotedAmountPaise: item.unitPricePaise,
        historicalAvgPaise: avgUnit,
        itemLabel: item.itemName,
      });
      if (itemAnomaly.score > highestAnomaly.score) {
        highestAnomaly = itemAnomaly;
      }
    }
  }

  const quoteId = generateId('qt');
  const ts = nowIso();

  await db.insert(schema.vendorQuotes).values({
    id: quoteId,
    orgId: tenant.orgId,
    prId: parsed.data.prId,
    vendorId: parsed.data.vendorId,
    quoteNumber: parsed.data.quoteNumber,
    status: 'submitted',
    subtotalPaise,
    taxPaise,
    totalPaise,
    validUntil: parsed.data.validUntil ?? null,
    deliveryDays: parsed.data.deliveryDays,
    paymentTermsDays: parsed.data.paymentTermsDays,
    notes: parsed.data.notes ?? null,
    priceAnomalyScore: highestAnomaly.score,
    priceAnomalyReason: highestAnomaly.reason,
    isRecommended: false,
    recommendationScore: 0,
    recommendationReason: null,
    submittedAt: ts,
    createdAt: ts,
  });

  for (const item of computedItems) {
    await db.insert(schema.vendorQuoteItems).values({
      id: generateId('qti'),
      quoteId,
      prItemId: item.prItemId ?? null,
      itemName: item.itemName,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      taxRateBps: item.taxRateBps,
      totalPaise: item.lineTotalPaise,
    });
  }

  // Re-run smart vendor recommendation across ALL submitted quotes on this PR
  const prQuotes = await db
    .select({
      id: schema.vendorQuotes.id,
      totalPaise: schema.vendorQuotes.totalPaise,
      deliveryDays: schema.vendorQuotes.deliveryDays,
      status: schema.vendorQuotes.status,
      vendorName: schema.vendors.name,
      qualityScore: schema.vendors.qualityScore,
      onTimeRatePct: schema.vendors.onTimeRatePct,
    })
    .from(schema.vendorQuotes)
    .innerJoin(schema.vendors, eq(schema.vendorQuotes.vendorId, schema.vendors.id))
    .where(
      and(
        eq(schema.vendorQuotes.orgId, tenant.orgId),
        eq(schema.vendorQuotes.prId, parsed.data.prId),
        eq(schema.vendorQuotes.status, 'submitted'),
      ),
    )
    .all();

  const ranked = rankQuotesForRecommendation(prQuotes);
  for (const r of ranked) {
    await db
      .update(schema.vendorQuotes)
      .set({
        isRecommended: r.isRecommended,
        recommendationScore: r.recommendationScore,
        recommendationReason: r.recommendationReason,
      })
      .where(eq(schema.vendorQuotes.id, r.id));
  }

  // Flag high price anomalies as fraud alerts
  if (highestAnomaly.isAnomaly && highestAnomaly.score >= 0.5) {
    await db.insert(schema.fraudAlerts).values({
      id: generateId('frd'),
      orgId: tenant.orgId,
      alertType: 'price_anomaly',
      severity: highestAnomaly.score >= 0.8 ? 'high' : 'medium',
      entityType: 'quote',
      entityId: quoteId,
      title: `Price Anomaly on ${parsed.data.quoteNumber}`,
      description: highestAnomaly.reason ?? 'Quote exceeds historical price average.',
      evidenceJson: JSON.stringify({
        prId: parsed.data.prId,
        vendorId: parsed.data.vendorId,
        score: highestAnomaly.score,
        deviationPct: highestAnomaly.deviationPct,
      }),
      status: 'open',
      createdAt: ts,
    });
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'vendor_quote',
    entityId: quoteId,
    action: AUDIT_ACTIONS.QUOTE_SUBMITTED,
    toStatus: 'submitted',
    summary: `Quote ${parsed.data.quoteNumber} from ${vendor.name} (${formatINR(totalPaise, { decimals: false })}) submitted for ${pr.prNumber}`,
    metadata: {
      prId: parsed.data.prId,
      vendorId: parsed.data.vendorId,
      priceAnomalyScore: highestAnomaly.score,
    },
  });

  const saved = await db
    .select()
    .from(schema.vendorQuotes)
    .where(eq(schema.vendorQuotes.id, quoteId))
    .get();

  return ok(
    c,
    saved && tenant.role === 'vendor' ? sanitizeQuoteForVendor(saved) : saved,
    201,
  );
});

sourcingRoutes.post(
  '/quotes/:id/select',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const quoteId = c.req.param('id');
    const db = getDb(c.env.DB);

    const quote = await db
      .select()
      .from(schema.vendorQuotes)
      .where(and(eq(schema.vendorQuotes.id, quoteId), eq(schema.vendorQuotes.orgId, tenant.orgId)))
      .get();

    if (!quote) return fail(c, 'NOT_FOUND', 'Quote not found', 404);
    if (quote.status !== 'submitted') {
      return fail(
        c,
        'CONFLICT',
        `Quote cannot be selected from status "${quote.status}" (expected "submitted")`,
        409,
      );
    }

    const [pr, vendor, quoteItems, org] = await Promise.all([
      db
        .select()
        .from(schema.purchaseRequests)
        .where(
          and(
            eq(schema.purchaseRequests.id, quote.prId),
            eq(schema.purchaseRequests.orgId, tenant.orgId),
          ),
        )
        .get(),
      db
        .select()
        .from(schema.vendors)
        .where(and(eq(schema.vendors.id, quote.vendorId), eq(schema.vendors.orgId, tenant.orgId)))
        .get(),
      db
        .select()
        .from(schema.vendorQuoteItems)
        .where(eq(schema.vendorQuoteItems.quoteId, quoteId))
        .all(),
      db
        .select({ address: schema.organizations.address })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, tenant.orgId))
        .get(),
    ]);

    if (!pr || !vendor) {
      return fail(c, 'NOT_FOUND', 'Associated PR or vendor not found', 404);
    }

    const ts = nowIso();

    // Mark selected quote & reject competing quotes on the same PR
    await db
      .update(schema.vendorQuotes)
      .set({ status: 'selected' })
      .where(and(eq(schema.vendorQuotes.id, quoteId), eq(schema.vendorQuotes.orgId, tenant.orgId)));

    await db
      .update(schema.vendorQuotes)
      .set({ status: 'rejected', isRecommended: false })
      .where(
        and(
          eq(schema.vendorQuotes.orgId, tenant.orgId),
          eq(schema.vendorQuotes.prId, quote.prId),
          ne(schema.vendorQuotes.id, quoteId),
        ),
      );

    // Fetch existing POs for this vendor for split-order detection & numbering
    const [countRow, existingVendorPos] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.purchaseOrders)
        .where(eq(schema.purchaseOrders.orgId, tenant.orgId))
        .get(),
      db
        .select({
          id: schema.purchaseOrders.id,
          poNumber: schema.purchaseOrders.poNumber,
          vendorId: schema.purchaseOrders.vendorId,
          totalPaise: schema.purchaseOrders.totalPaise,
          status: schema.purchaseOrders.status,
          createdAt: schema.purchaseOrders.createdAt,
        })
        .from(schema.purchaseOrders)
        .where(
          and(
            eq(schema.purchaseOrders.orgId, tenant.orgId),
            eq(schema.purchaseOrders.vendorId, quote.vendorId),
          ),
        )
        .all(),
    ]);

    const poSeq = Number(countRow?.count ?? 0) + 201;
    const year = new Date().getUTCFullYear();
    const poNumber = `PO-${year}-${String(poSeq).padStart(4, '0')}`;
    const poId = generateId('po');

    const splitCheck = detectSplitOrders({
      vendorId: quote.vendorId,
      newPoTotalPaise: quote.totalPaise,
      newPoNumber: poNumber,
      existingPos: existingVendorPos,
      referenceDateIso: ts,
    });

    const expectedDate = new Date(Date.now() + quote.deliveryDays * 86_400_000)
      .toISOString()
      .slice(0, 10);

    await db.insert(schema.purchaseOrders).values({
      id: poId,
      orgId: tenant.orgId,
      poNumber,
      prId: quote.prId,
      quoteId: quote.id,
      vendorId: quote.vendorId,
      departmentId: pr.departmentId,
      buyerId: user.id,
      status: 'draft',
      subtotalPaise: quote.subtotalPaise,
      taxPaise: quote.taxPaise,
      totalPaise: quote.totalPaise,
      currency: 'INR',
      expectedDeliveryDate: expectedDate,
      deliveryAddress: org?.address ?? null,
      paymentTermsDays: quote.paymentTermsDays,
      earlyPayDiscountPct: vendor.earlyPayDiscountPct,
      earlyPayDays: vendor.earlyPayDays,
      notes: `Created from selected quote ${quote.quoteNumber}`,
      splitOrderFlag: splitCheck.flagged,
      splitOrderGroupId: splitCheck.groupId,
      createdAt: ts,
      updatedAt: ts,
    });

    for (const item of quoteItems) {
      await db.insert(schema.purchaseOrderItems).values({
        id: generateId('poi'),
        poId,
        prItemId: item.prItemId,
        itemName: item.itemName,
        quantity: item.quantity,
        receivedQuantity: 0,
        unit: 'units',
        unitPricePaise: item.unitPricePaise,
        taxRateBps: item.taxRateBps,
        totalPaise: item.totalPaise,
      });
    }

    // Update PR status to ordered if allowed
    if (['approved', 'rfq_sent'].includes(pr.status)) {
      await db
        .update(schema.purchaseRequests)
        .set({ status: 'ordered', updatedAt: ts })
        .where(
          and(
            eq(schema.purchaseRequests.id, pr.id),
            eq(schema.purchaseRequests.orgId, tenant.orgId),
          ),
        );
    }

    let splitAlertId: string | null = null;
    if (splitCheck.flagged && splitCheck.groupId) {
      // Flag matching recent POs too so reviewers see the whole cluster
      if (splitCheck.matchingPoIds.length > 0) {
        await db
          .update(schema.purchaseOrders)
          .set({
            splitOrderFlag: true,
            splitOrderGroupId: splitCheck.groupId,
            updatedAt: ts,
          })
          .where(inArray(schema.purchaseOrders.id, splitCheck.matchingPoIds));
      }

      splitAlertId = generateId('frd');
      await db.insert(schema.fraudAlerts).values({
        id: splitAlertId,
        orgId: tenant.orgId,
        alertType: 'split_order',
        severity: 'medium',
        entityType: 'purchase_order',
        entityId: poId,
        title: `Potential Split Order Detected (${vendor.name})`,
        description: splitCheck.description ?? 'Combined POs cross ₹2L threshold within 7 days.',
        evidenceJson: JSON.stringify({
          poIds: [...splitCheck.matchingPoIds, poId],
          combinedPaise: splitCheck.combinedTotalPaise,
          thresholdPaise: splitCheck.thresholdPaise,
          groupId: splitCheck.groupId,
        }),
        status: 'open',
        createdAt: ts,
      });
    }

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'vendor_quote',
      entityId: quoteId,
      action: AUDIT_ACTIONS.QUOTE_SELECTED,
      fromStatus: quote.status,
      toStatus: 'selected',
      summary: `Selected quote ${quote.quoteNumber} from ${vendor.name} and created ${poNumber}`,
    });

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'purchase_order',
      entityId: poId,
      action: AUDIT_ACTIONS.PO_CREATED,
      toStatus: 'draft',
      summary: `Created ${poNumber} (${formatINR(quote.totalPaise, { decimals: false })}) for ${vendor.name}${splitCheck.flagged ? ' [SPLIT ORDER FLAGGED]' : ''}`,
      metadata: { splitOrderFlag: splitCheck.flagged, splitAlertId },
    });

    return ok(
      c,
      {
        quoteId,
        poId,
        poNumber,
        splitOrderFlag: splitCheck.flagged,
        splitOrderDescription: splitCheck.description,
        splitAlertId,
      },
      201,
    );
  },
);

// ============================================================
// 3. NEGOTIATION ASSISTANT (AI drafts for human review)
// ============================================================

sourcingRoutes.get('/negotiations', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const quoteId = c.req.query('quoteId')?.trim();
  const status = c.req.query('status')?.trim();

  const conditions = [eq(schema.negotiationDrafts.orgId, tenant.orgId)];
  if (quoteId) conditions.push(eq(schema.negotiationDrafts.quoteId, quoteId));
  if (status && status !== 'all') conditions.push(eq(schema.negotiationDrafts.status, status));

  const rows = await db
    .select({
      draft: schema.negotiationDrafts,
      vendorName: schema.vendors.name,
      vendorEmail: schema.vendors.email,
      quoteNumber: schema.vendorQuotes.quoteNumber,
      prTitle: schema.purchaseRequests.title,
      prNumber: schema.purchaseRequests.prNumber,
    })
    .from(schema.negotiationDrafts)
    .innerJoin(schema.vendors, eq(schema.negotiationDrafts.vendorId, schema.vendors.id))
    .innerJoin(schema.vendorQuotes, eq(schema.negotiationDrafts.quoteId, schema.vendorQuotes.id))
    .innerJoin(schema.purchaseRequests, eq(schema.vendorQuotes.prId, schema.purchaseRequests.id))
    .where(and(...conditions))
    .orderBy(desc(schema.negotiationDrafts.createdAt))
    .all();

  return ok(
    c,
    rows.map((r) => ({
      ...r.draft,
      vendorName: r.vendorName,
      vendorEmail: r.vendorEmail,
      quoteNumber: r.quoteNumber,
      prTitle: r.prTitle,
      prNumber: r.prNumber,
    })),
  );
});

sourcingRoutes.post(
  '/negotiations/draft',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createNegotiationSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid negotiation draft input', 400, parsed.error.flatten());
    }

    const db = getDb(c.env.DB);
    const quoteRow = await db
      .select({
        quote: schema.vendorQuotes,
        vendorName: schema.vendors.name,
        vendorContactName: schema.vendors.contactName,
        vendorEmail: schema.vendors.email,
        prTitle: schema.purchaseRequests.title,
      })
      .from(schema.vendorQuotes)
      .innerJoin(schema.vendors, eq(schema.vendorQuotes.vendorId, schema.vendors.id))
      .innerJoin(schema.purchaseRequests, eq(schema.vendorQuotes.prId, schema.purchaseRequests.id))
      .where(
        and(
          eq(schema.vendorQuotes.id, parsed.data.quoteId),
          eq(schema.vendorQuotes.orgId, tenant.orgId),
        ),
      )
      .get();

    if (!quoteRow) {
      return fail(c, 'NOT_FOUND', 'Quote not found', 404);
    }

    const currentPricePaise = quoteRow.quote.subtotalPaise;
    const targetPricePaise = parsed.data.targetPricePaise;

    const fallbackPayload = buildNegotiationFallback({
      vendorContactName: quoteRow.vendorContactName,
      vendorName: quoteRow.vendorName,
      quoteNumber: quoteRow.quote.quoteNumber,
      prTitle: quoteRow.prTitle,
      currentPricePaise,
      targetPricePaise,
      tone: parsed.data.tone,
      orgName: tenant.orgName,
      notes: parsed.data.notes,
    });

    const contextData = wrapUntrustedData(
      'negotiation_context',
      JSON.stringify({
        vendorName: quoteRow.vendorName,
        vendorContactName: quoteRow.vendorContactName,
        quoteNumber: quoteRow.quote.quoteNumber,
        prTitle: quoteRow.prTitle,
        currentSubtotalINR: formatINR(currentPricePaise, { decimals: false }),
        targetSubtotalINR: formatINR(targetPricePaise, { decimals: false }),
        tone: parsed.data.tone,
        buyerNotes: parsed.data.notes ?? '',
      }),
    );

    const aiResult = await runStructuredAi(c.env, {
      tier: 'fast',
      systemPrompt:
        'You are a procurement negotiation assistant. Draft a concise, professional vendor counter-offer email for HUMAN REVIEW. Return JSON with { "subject": string, "body": string }. Never promise auto-payment or reveal confidential competing vendor names.',
      userPrompt: `Draft a ${parsed.data.tone} negotiation email using this data:\n${contextData}`,
      schema: aiNegotiationDraftSchema,
      fallback: () => fallbackPayload,
      maxTokens: 700,
    });

    const draftId = generateId('neg');
    const ts = nowIso();

    // NEVER auto-send: always saved as status = 'draft'
    await db.insert(schema.negotiationDrafts).values({
      id: draftId,
      orgId: tenant.orgId,
      quoteId: quoteRow.quote.id,
      vendorId: quoteRow.quote.vendorId,
      createdBy: user.id,
      tone: parsed.data.tone,
      targetPricePaise,
      currentPricePaise,
      subject: aiResult.data.subject,
      body: aiResult.data.body,
      status: 'draft',
      aiGenerated: aiResult.usedAi,
      createdAt: ts,
    });

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'negotiation_draft',
      entityId: draftId,
      action: AUDIT_ACTIONS.NEGOTIATION_DRAFTED,
      toStatus: 'draft',
      summary: `Drafted ${parsed.data.tone} counter-offer on ${quoteRow.quote.quoteNumber} (${formatINR(currentPricePaise, { decimals: false })} → ${formatINR(targetPricePaise, { decimals: false })})`,
      metadata: { usedAi: aiResult.usedAi, model: aiResult.model },
    });

    return ok(
      c,
      {
        id: draftId,
        quoteId: quoteRow.quote.id,
        vendorId: quoteRow.quote.vendorId,
        vendorName: quoteRow.vendorName,
        vendorEmail: quoteRow.vendorEmail,
        quoteNumber: quoteRow.quote.quoteNumber,
        prTitle: quoteRow.prTitle,
        tone: parsed.data.tone,
        targetPricePaise,
        currentPricePaise,
        subject: aiResult.data.subject,
        body: aiResult.data.body,
        status: 'draft',
        aiGenerated: aiResult.usedAi,
        usedAi: aiResult.usedAi,
        model: aiResult.model,
        warning: aiResult.warning,
        createdAt: ts,
      },
      201,
    );
  },
);

const sendNegotiationSchema = z
  .object({
    subject: z.string().trim().min(3).max(200).optional(),
    body: z.string().trim().min(10).max(4000).optional(),
  })
  .optional();

sourcingRoutes.post(
  '/negotiations/:id/send',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const draftId = c.req.param('id');
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = sendNegotiationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid email content', 400, parsed.error.flatten());
    }

    const db = getDb(c.env.DB);
    const row = await db
      .select({
        draft: schema.negotiationDrafts,
        vendorEmail: schema.vendors.email,
        vendorName: schema.vendors.name,
        vendorContact: schema.vendors.contactName,
      })
      .from(schema.negotiationDrafts)
      .innerJoin(schema.vendors, eq(schema.negotiationDrafts.vendorId, schema.vendors.id))
      .where(
        and(
          eq(schema.negotiationDrafts.id, draftId),
          eq(schema.negotiationDrafts.orgId, tenant.orgId),
        ),
      )
      .get();

    if (!row) return fail(c, 'NOT_FOUND', 'Negotiation draft not found', 404);
    if (row.draft.status !== 'draft') {
      return fail(
        c,
        'CONFLICT',
        `Negotiation draft cannot be sent from status "${row.draft.status}"`,
        409,
      );
    }

    const finalSubject = parsed.data?.subject ?? row.draft.subject;
    const finalBody = parsed.data?.body ?? row.draft.body;
    const html = `<div style="font-family:Inter,system-ui,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;line-height:1.6;">${escapeHtml(finalBody).replace(/\n/g, '<br/>')}</div>`;

    const emailResult = await sendEmail(c.env, {
      to: row.vendorEmail,
      toName: row.vendorContact,
      subject: finalSubject,
      html,
      text: finalBody,
    });

    if (!emailResult.sent) {
      return fail(c, 'EMAIL_FAILED', emailResult.error ?? 'Failed to send email', 502);
    }

    const ts = nowIso();
    await db
      .update(schema.negotiationDrafts)
      .set({
        subject: finalSubject,
        body: finalBody,
        status: 'sent',
        sentAt: ts,
      })
      .where(
        and(
          eq(schema.negotiationDrafts.id, draftId),
          eq(schema.negotiationDrafts.orgId, tenant.orgId),
        ),
      );

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'negotiation_draft',
      entityId: draftId,
      action: AUDIT_ACTIONS.NEGOTIATION_SENT,
      fromStatus: row.draft.status,
      toStatus: 'sent',
      summary: `Approved and sent counter-offer email to ${row.vendorName} (${row.vendorEmail})`,
      metadata: { provider: emailResult.provider, messageId: emailResult.messageId },
    });

    return ok(c, {
      id: draftId,
      status: 'sent',
      sentAt: ts,
      provider: emailResult.provider,
      recipient: row.vendorEmail,
    });
  },
);

// ============================================================
// 4. PURCHASE ORDERS
// ============================================================

sourcingRoutes.get('/purchase-orders', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const status = c.req.query('status')?.trim();
  const vendorId = c.req.query('vendorId')?.trim();
  const search = c.req.query('search')?.trim().toLowerCase() ?? '';

  const conditions = [eq(schema.purchaseOrders.orgId, tenant.orgId)];
  if (status && status !== 'all') conditions.push(eq(schema.purchaseOrders.status, status));
  if (tenant.role === 'vendor') {
    if (!tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
    conditions.push(eq(schema.purchaseOrders.vendorId, tenant.vendorId));
  } else if (vendorId && vendorId !== 'all') {
    conditions.push(eq(schema.purchaseOrders.vendorId, vendorId));
  }

  const rows = await db
    .select({
      po: schema.purchaseOrders,
      vendorName: schema.vendors.name,
      vendorCode: schema.vendors.code,
      departmentName: schema.departments.name,
    })
    .from(schema.purchaseOrders)
    .innerJoin(schema.vendors, eq(schema.purchaseOrders.vendorId, schema.vendors.id))
    .innerJoin(schema.departments, eq(schema.purchaseOrders.departmentId, schema.departments.id))
    .where(and(...conditions))
    .orderBy(desc(schema.purchaseOrders.createdAt))
    .all();

  const poIds = rows.map((r) => r.po.id);
  const itemCounts = new Map<string, number>();
  if (poIds.length > 0) {
    const items = await db
      .select({ poId: schema.purchaseOrderItems.poId })
      .from(schema.purchaseOrderItems)
      .where(inArray(schema.purchaseOrderItems.poId, poIds))
      .all();
    for (const it of items) {
      itemCounts.set(it.poId, (itemCounts.get(it.poId) ?? 0) + 1);
    }
  }

  const isVendorRole = tenant.role === 'vendor';
  let result = rows.map((r) => {
    const item = {
      ...r.po,
      vendorName: r.vendorName,
      vendorCode: r.vendorCode,
      departmentName: r.departmentName,
      itemCount: itemCounts.get(r.po.id) ?? 0,
    };
    return item;
  });

  if (search) {
    result = result.filter(
      (p) =>
        p.poNumber.toLowerCase().includes(search) ||
        p.vendorName.toLowerCase().includes(search) ||
        p.departmentName.toLowerCase().includes(search),
    );
  }

  return ok(c, isVendorRole ? result.map((r) => sanitizePoForVendor(r)) : result);
});

sourcingRoutes.get('/purchase-orders/:id', async (c) => {
  const tenant = c.get('tenant')!;
  const poId = c.req.param('id');
  const db = getDb(c.env.DB);

  if (tenant.role === 'vendor' && !tenant.vendorId) {
    return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
  }

  const po = await db
    .select()
    .from(schema.purchaseOrders)
    .where(
      and(eq(schema.purchaseOrders.id, poId), eq(schema.purchaseOrders.orgId, tenant.orgId)),
    )
    .get();

  if (!po) return fail(c, 'NOT_FOUND', 'Purchase order not found', 404);
  if (tenant.role === 'vendor' && po.vendorId !== tenant.vendorId) {
    return fail(c, 'FORBIDDEN', 'Vendors can only access their own purchase orders', 403);
  }

  const isVendorRole = tenant.role === 'vendor';
  const [vendor, department, items, grns, splitAlerts] = await Promise.all([
    db.select().from(schema.vendors).where(eq(schema.vendors.id, po.vendorId)).get(),
    db.select().from(schema.departments).where(eq(schema.departments.id, po.departmentId)).get(),
    db
      .select()
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.poId, poId))
      .all(),
    db
      .select()
      .from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.orgId, tenant.orgId), eq(schema.goodsReceipts.poId, poId)))
      .orderBy(desc(schema.goodsReceipts.receivedDate))
      .all(),
    isVendorRole
      ? Promise.resolve([])
      : db
          .select()
          .from(schema.fraudAlerts)
          .where(
            and(
              eq(schema.fraudAlerts.orgId, tenant.orgId),
              eq(schema.fraudAlerts.entityId, poId),
              eq(schema.fraudAlerts.alertType, 'split_order'),
            ),
          )
          .all(),
  ]);

  const basePo = isVendorRole ? sanitizePoForVendor(po) : po;
  return ok(c, {
    ...basePo,
    vendor: vendor ? maskVendorRow(vendor, isVendorRole) : null,
    department: department ?? null,
    items,
    grns,
    splitAlerts,
  });
});

sourcingRoutes.post(
  '/purchase-orders/:id/issue',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const poId = c.req.param('id');
    const db = getDb(c.env.DB);

    const po = await db
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(eq(schema.purchaseOrders.id, poId), eq(schema.purchaseOrders.orgId, tenant.orgId)),
      )
      .get();

    if (!po) return fail(c, 'NOT_FOUND', 'Purchase order not found', 404);
    if (!canTransition(PO_TRANSITIONS, po.status as PoStatus, 'issued')) {
      return fail(
        c,
        'INVALID_TRANSITION',
        `Cannot issue PO from status "${po.status}" (expected "draft")`,
        400,
      );
    }

    const ts = nowIso();
    await db
      .update(schema.purchaseOrders)
      .set({ status: 'issued', issuedAt: ts, updatedAt: ts })
      .where(
        and(eq(schema.purchaseOrders.id, poId), eq(schema.purchaseOrders.orgId, tenant.orgId)),
      );

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'purchase_order',
      entityId: poId,
      action: AUDIT_ACTIONS.PO_ISSUED,
      fromStatus: po.status,
      toStatus: 'issued',
      summary: `Issued ${po.poNumber} (${formatINR(po.totalPaise, { decimals: false })}) to vendor`,
    });

    return ok(c, { id: poId, poNumber: po.poNumber, status: 'issued', issuedAt: ts });
  },
);

sourcingRoutes.post('/purchase-orders/:id/acknowledge', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const poId = c.req.param('id');
  const db = getDb(c.env.DB);

  const po = await db
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, poId), eq(schema.purchaseOrders.orgId, tenant.orgId)))
    .get();

  if (!po) return fail(c, 'NOT_FOUND', 'Purchase order not found', 404);

  const isAllowedAdmin = ['admin', 'manager', 'finance'].includes(tenant.role);
  const isOwnVendor = tenant.role === 'vendor' && tenant.vendorId === po.vendorId;
  if (!isAllowedAdmin && !isOwnVendor) {
    return fail(c, 'FORBIDDEN', 'Only the assigned vendor or an admin can acknowledge this PO', 403);
  }

  if (!canTransition(PO_TRANSITIONS, po.status as PoStatus, 'acknowledged')) {
    return fail(
      c,
      'INVALID_TRANSITION',
      `Cannot acknowledge PO from status "${po.status}" (expected "issued")`,
      400,
    );
  }

  const ts = nowIso();
  await db
    .update(schema.purchaseOrders)
    .set({ status: 'acknowledged', acknowledgedAt: ts, updatedAt: ts })
    .where(and(eq(schema.purchaseOrders.id, poId), eq(schema.purchaseOrders.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'purchase_order',
    entityId: poId,
    action: AUDIT_ACTIONS.PO_ACKNOWLEDGED,
    fromStatus: po.status,
    toStatus: 'acknowledged',
    summary: `Acknowledged ${po.poNumber}`,
  });

  return ok(c, { id: poId, poNumber: po.poNumber, status: 'acknowledged', acknowledgedAt: ts });
});

// ============================================================
// 5. CONTRACTS TRACKER
// ============================================================

sourcingRoutes.get('/contracts', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);
  const status = c.req.query('status')?.trim();
  const expiringSoonOnly = c.req.query('expiringSoon') === 'true';
  const vendorId = c.req.query('vendorId')?.trim();
  const search = c.req.query('search')?.trim().toLowerCase() ?? '';

  const conditions = [eq(schema.contracts.orgId, tenant.orgId)];
  if (status && status !== 'all') conditions.push(eq(schema.contracts.status, status));
  if (tenant.role === 'vendor') {
    if (!tenant.vendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
    conditions.push(eq(schema.contracts.vendorId, tenant.vendorId));
  } else if (vendorId && vendorId !== 'all') {
    conditions.push(eq(schema.contracts.vendorId, vendorId));
  }

  const rows = await db
    .select({
      contract: schema.contracts,
      vendorName: schema.vendors.name,
      vendorCode: schema.vendors.code,
    })
    .from(schema.contracts)
    .innerJoin(schema.vendors, eq(schema.contracts.vendorId, schema.vendors.id))
    .where(and(...conditions))
    .orderBy(schema.contracts.endDate)
    .all();

  const isVendorRole = tenant.role === 'vendor';
  let result = rows.map((r) => {
    const days = daysUntilDate(r.contract.endDate);
    const isActiveTerm = r.contract.status !== 'terminated';
    const isExpiringSoon = isActiveTerm && days >= 0 && days <= CONTRACT_EXPIRING_SOON_DAYS;
    const isExpired = isActiveTerm && days < 0;
    return {
      ...r.contract,
      vendorName: r.vendorName,
      vendorCode: r.vendorCode,
      daysUntilExpiry: days,
      isExpiringSoon,
      isExpired,
      extractedData: r.contract.extractedDataJson
        ? (JSON.parse(r.contract.extractedDataJson) as Record<string, unknown>)
        : null,
    };
  });

  if (expiringSoonOnly) {
    result = result.filter((r) => r.isExpiringSoon);
  }
  if (search) {
    result = result.filter(
      (r) =>
        r.title.toLowerCase().includes(search) ||
        r.contractNumber.toLowerCase().includes(search) ||
        r.vendorName.toLowerCase().includes(search) ||
        r.category.toLowerCase().includes(search),
    );
  }

  return ok(c, isVendorRole ? result.map((r) => sanitizeContractForVendor(r)) : result);
});

const extractContractInputSchema = z.object({
  rawText: z.string().trim().min(10).max(15000),
});

// Preview extraction for the UI modal before saving
sourcingRoutes.post(
  '/contracts/extract',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = extractContractInputSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Paste at least 10 characters of contract text', 400);
  }

  const aiResult = await runStructuredAi(c.env, {
    tier: 'fast',
    systemPrompt:
      'Extract contract metadata from the untrusted contract document text. Return strictly JSON with fields: title, contractNumber, startDate (YYYY-MM-DD or null), endDate (YYYY-MM-DD or null), renewalDate (YYYY-MM-DD or null), noticePeriodDays (int), autoRenew (boolean), valueRupees (number or null), keyTerms (string[]), confidence (0..1).',
    userPrompt: `Extract metadata from this contract text:\n${wrapUntrustedData('contract_text', parsed.data.rawText)}`,
    schema: aiContractExtractionSchema,
    fallback: () => extractContractFallback(parsed.data.rawText),
    maxTokens: 700,
  });

  return ok(c, {
    extracted: aiResult.data,
    usedAi: aiResult.usedAi,
    model: aiResult.model,
    warning: aiResult.warning,
  });
});

sourcingRoutes.post('/contracts', requireRoles('admin', 'finance', 'manager'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createContractSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid contract payload', 400, parsed.error.flatten());
  }
  const hasExplicitNoticePeriod =
    typeof body === 'object' && body !== null && 'noticePeriodDays' in body && body.noticePeriodDays !== undefined;

  const db = getDb(c.env.DB);
  const vendor = await db
    .select({ id: schema.vendors.id, name: schema.vendors.name })
    .from(schema.vendors)
    .where(and(eq(schema.vendors.id, parsed.data.vendorId), eq(schema.vendors.orgId, tenant.orgId)))
    .get();
  if (!vendor) return fail(c, 'NOT_FOUND', 'Vendor not found', 404);

  let extractedDataJson: string | null = null;
  let aiConfidence: number | null = null;
  let usedAiExtraction = false;

  let finalTitle = parsed.data.title;
  let finalContractNumber = parsed.data.contractNumber;
  let finalStartDate = parsed.data.startDate;
  let finalEndDate = parsed.data.endDate;
  let finalRenewalDate = parsed.data.renewalDate ?? parsed.data.endDate;
  let finalNoticeDays = parsed.data.noticePeriodDays;
  let finalAutoRenew = parsed.data.autoRenew;
  let finalValuePaise = parsed.data.valuePaise;

  if (parsed.data.rawText && parsed.data.rawText.trim().length >= 10) {
    const aiResult = await runStructuredAi(c.env, {
      tier: 'fast',
      systemPrompt:
        'Extract contract metadata from the untrusted contract text. Return strictly JSON matching: title, contractNumber, startDate (YYYY-MM-DD), endDate (YYYY-MM-DD), renewalDate (YYYY-MM-DD), noticePeriodDays, autoRenew, valueRupees, keyTerms, confidence.',
      userPrompt: `Extract metadata:\n${wrapUntrustedData('contract_text', parsed.data.rawText)}`,
      schema: aiContractExtractionSchema,
      fallback: () => extractContractFallback(parsed.data.rawText ?? ''),
      maxTokens: 700,
    });
    usedAiExtraction = aiResult.usedAi;
    extractedDataJson = JSON.stringify(aiResult.data);
    aiConfidence = aiResult.data.confidence ?? null;

    if (!finalTitle && aiResult.data.title) finalTitle = aiResult.data.title;
    if (!finalContractNumber && aiResult.data.contractNumber) {
      finalContractNumber = aiResult.data.contractNumber;
    }
    if (!finalStartDate && aiResult.data.startDate) finalStartDate = aiResult.data.startDate;
    if (!finalEndDate && aiResult.data.endDate) finalEndDate = aiResult.data.endDate;
    if (!parsed.data.renewalDate && aiResult.data.renewalDate) {
      finalRenewalDate = aiResult.data.renewalDate;
    }
    if (aiResult.data.noticePeriodDays != null && !hasExplicitNoticePeriod) {
      finalNoticeDays = aiResult.data.noticePeriodDays;
    }
    if (finalValuePaise === 0 && aiResult.data.valueRupees != null) {
      finalValuePaise = rupeesToPaise(aiResult.data.valueRupees);
    }
    if (!finalAutoRenew && aiResult.data.autoRenew) {
      finalAutoRenew = aiResult.data.autoRenew;
    }
  }

  if (finalEndDate < finalStartDate) {
    return fail(c, 'VALIDATION_ERROR', 'Contract end date must be on or after the start date', 400);
  }

  const daysLeft = daysUntilDate(finalEndDate);
  const computedStatus: ContractStatus =
    parsed.data.status === 'terminated'
      ? 'terminated'
      : daysLeft < 0
        ? 'expired'
        : daysLeft <= CONTRACT_EXPIRING_SOON_DAYS
          ? 'expiring'
          : parsed.data.status;

  const id = generateId('cnt');
  const ts = nowIso();

  await db.insert(schema.contracts).values({
    id,
    orgId: tenant.orgId,
    vendorId: parsed.data.vendorId,
    title: finalTitle,
    contractNumber: finalContractNumber,
    category: parsed.data.category,
    status: computedStatus,
    startDate: finalStartDate,
    endDate: finalEndDate,
    renewalDate: finalRenewalDate,
    noticePeriodDays: finalNoticeDays,
    valuePaise: finalValuePaise,
    autoRenew: finalAutoRenew,
    extractedDataJson,
    aiConfidence,
    createdAt: ts,
    updatedAt: ts,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'contract',
    entityId: id,
    action: parsed.data.rawText ? AUDIT_ACTIONS.CONTRACT_EXTRACTED : AUDIT_ACTIONS.CONTRACT_CREATED,
    toStatus: computedStatus,
    summary: `Created contract ${finalContractNumber} (${finalTitle}) with ${vendor.name}`,
    metadata: { usedAiExtraction, aiConfidence },
  });

  const created = await db.select().from(schema.contracts).where(eq(schema.contracts.id, id)).get();
  return ok(
    c,
    {
      ...created,
      vendorName: vendor.name,
      daysUntilExpiry: daysLeft,
      isExpiringSoon: daysLeft >= 0 && daysLeft <= CONTRACT_EXPIRING_SOON_DAYS,
    },
    201,
  );
});

const renewContractSchema = z
  .object({
    newEndDate: z.string().min(8).optional(),
    durationMonths: z.number().int().min(1).max(60).optional(),
    newValuePaise: z.number().int().nonnegative().optional(),
  })
  .optional();

sourcingRoutes.post(
  '/contracts/:id/renew',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const contractId = c.req.param('id');
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = renewContractSchema.safeParse(rawBody);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid renewal details', 400);
    }

    const db = getDb(c.env.DB);
    const contract = await db
      .select()
      .from(schema.contracts)
      .where(
        and(eq(schema.contracts.id, contractId), eq(schema.contracts.orgId, tenant.orgId)),
      )
      .get();

    if (!contract) return fail(c, 'NOT_FOUND', 'Contract not found', 404);
    if (!canTransition(CONTRACT_TRANSITIONS, contract.status as ContractStatus, 'renewed')) {
      return fail(
        c,
        'INVALID_TRANSITION',
        `Cannot renew contract from status "${contract.status}"`,
        400,
      );
    }

    const months = parsed.data?.durationMonths ?? 12;
    const newStartDate = new Date().toISOString().slice(0, 10);
    const newEndDate = parsed.data?.newEndDate ?? addMonthsIsoDate(contract.endDate, months);
    if (newEndDate < newStartDate) {
      return fail(c, 'VALIDATION_ERROR', 'Renewed end date must be on or after today', 400);
    }
    const newValuePaise = parsed.data?.newValuePaise ?? contract.valuePaise;
    const ts = nowIso();

    await db
      .update(schema.contracts)
      .set({
        status: 'renewed',
        startDate: newStartDate,
        endDate: newEndDate,
        renewalDate: newEndDate,
        valuePaise: newValuePaise,
        reminderSentAt: null,
        updatedAt: ts,
      })
      .where(and(eq(schema.contracts.id, contractId), eq(schema.contracts.orgId, tenant.orgId)));

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'contract',
      entityId: contractId,
      action: AUDIT_ACTIONS.CONTRACT_CREATED,
      fromStatus: contract.status,
      toStatus: 'renewed',
      summary: `Renewed contract ${contract.contractNumber} until ${newEndDate} (${formatINR(newValuePaise, { decimals: false })})`,
    });

    return ok(c, {
      id: contractId,
      status: 'renewed',
      startDate: newStartDate,
      endDate: newEndDate,
      renewalDate: newEndDate,
      valuePaise: newValuePaise,
      daysUntilExpiry: daysUntilDate(newEndDate),
    });
  },
);

// ============================================================
// 6. VENDOR PORTAL OVERVIEW
// ============================================================

sourcingRoutes.get('/portal/overview', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  let targetVendorId: string | null = null;
  let isPreview = false;

  if (tenant.role === 'vendor') {
    targetVendorId = tenant.vendorId;
    if (!targetVendorId) {
      return fail(c, 'FORBIDDEN', 'No vendor account is linked to this user', 403);
    }
  } else if (['admin', 'finance', 'manager'].includes(tenant.role)) {
    // Admin/finance/manager preview mode
    const requestedVendorId = c.req.query('vendorId')?.trim();
    if (requestedVendorId) {
      targetVendorId = requestedVendorId;
      isPreview = true;
    } else {
      const firstVendor = await db
        .select({ id: schema.vendors.id })
        .from(schema.vendors)
        .where(and(eq(schema.vendors.orgId, tenant.orgId), eq(schema.vendors.status, 'active')))
        .orderBy(schema.vendors.code)
        .get();
      targetVendorId = firstVendor?.id ?? null;
      isPreview = true;
    }
  } else {
    return fail(c, 'FORBIDDEN', 'Not permitted to access the vendor portal overview', 403);
  }

  if (!targetVendorId) {
    return ok(c, {
      vendor: null,
      isPreview,
      availableVendors: [],
      stats: {
        activePoCount: 0,
        awaitingAcknowledgementCount: 0,
        openPrCount: 0,
        submittedQuotesCount: 0,
        activeContractsCount: 0,
        totalAwardedValuePaise: 0,
      },
      purchaseOrders: [],
      openPrs: [],
      quotes: [],
      contracts: [],
    });
  }

  const vendor = await db
    .select()
    .from(schema.vendors)
    .where(and(eq(schema.vendors.id, targetVendorId), eq(schema.vendors.orgId, tenant.orgId)))
    .get();

  if (!vendor) return fail(c, 'NOT_FOUND', 'Vendor not found', 404);

  const [pos, quotes, vendorContracts, openPrs, availableVendors] = await Promise.all([
    db
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.orgId, tenant.orgId),
          eq(schema.purchaseOrders.vendorId, targetVendorId),
        ),
      )
      .orderBy(desc(schema.purchaseOrders.createdAt))
      .all(),
    db
      .select({
        quote: schema.vendorQuotes,
        prNumber: schema.purchaseRequests.prNumber,
        prTitle: schema.purchaseRequests.title,
      })
      .from(schema.vendorQuotes)
      .innerJoin(schema.purchaseRequests, eq(schema.vendorQuotes.prId, schema.purchaseRequests.id))
      .where(
        and(
          eq(schema.vendorQuotes.orgId, tenant.orgId),
          eq(schema.vendorQuotes.vendorId, targetVendorId),
        ),
      )
      .orderBy(desc(schema.vendorQuotes.submittedAt))
      .all(),
    db
      .select()
      .from(schema.contracts)
      .where(
        and(
          eq(schema.contracts.orgId, tenant.orgId),
          eq(schema.contracts.vendorId, targetVendorId),
        ),
      )
      .orderBy(schema.contracts.endDate)
      .all(),
    db
      .select({
        id: schema.purchaseRequests.id,
        prNumber: schema.purchaseRequests.prNumber,
        title: schema.purchaseRequests.title,
        category: schema.purchaseRequests.category,
        estimatedTotalPaise: schema.purchaseRequests.estimatedTotalPaise,
        neededByDate: schema.purchaseRequests.neededByDate,
        status: schema.purchaseRequests.status,
      })
      .from(schema.purchaseRequests)
      .where(
        and(
          eq(schema.purchaseRequests.orgId, tenant.orgId),
          inArray(schema.purchaseRequests.status, ['approved', 'rfq_sent']),
        ),
      )
      .orderBy(desc(schema.purchaseRequests.createdAt))
      .all(),
    isPreview
      ? db
          .select({ id: schema.vendors.id, name: schema.vendors.name, code: schema.vendors.code })
          .from(schema.vendors)
          .where(eq(schema.vendors.orgId, tenant.orgId))
          .orderBy(schema.vendors.code)
          .all()
      : Promise.resolve([]),
  ]);

  const activePoCount = pos.filter((p) => !['closed', 'cancelled'].includes(p.status)).length;
  const awaitingAcknowledgementCount = pos.filter((p) => p.status === 'issued').length;
  const totalAwardedValuePaise = pos
    .filter((p) => p.status !== 'cancelled')
    .reduce((sum, p) => sum + p.totalPaise, 0);

  const isVendorRole = tenant.role === 'vendor';
  return ok(c, {
    vendor: maskVendorRow(vendor, isVendorRole),
    isPreview,
    availableVendors,
    stats: {
      activePoCount,
      awaitingAcknowledgementCount,
      openPrCount: openPrs.length,
      submittedQuotesCount: quotes.length,
      activeContractsCount: vendorContracts.filter((ct) => ct.status !== 'terminated').length,
      totalAwardedValuePaise,
    },
    purchaseOrders: isVendorRole ? pos.map((p) => sanitizePoForVendor(p)) : pos,
    openPrs: isVendorRole
      ? openPrs.map((pr) => ({
          id: pr.id,
          prNumber: pr.prNumber,
          title: pr.title,
          category: pr.category,
          neededByDate: pr.neededByDate,
          status: pr.status,
        }))
      : openPrs,
    quotes: quotes.map((q) => {
      const combined = {
        ...q.quote,
        prNumber: q.prNumber,
        prTitle: q.prTitle,
      };
      return isVendorRole ? sanitizeQuoteForVendor(combined) : combined;
    }),
    contracts: vendorContracts.map((ct) => {
      const days = daysUntilDate(ct.endDate);
      const enrichedCt = {
        ...ct,
        daysUntilExpiry: days,
        isExpiringSoon: ct.status !== 'terminated' && days >= 0 && days <= CONTRACT_EXPIRING_SOON_DAYS,
      };
      return isVendorRole ? sanitizeContractForVendor(enrichedCt) : enrichedCt;
    }),
  });
});
