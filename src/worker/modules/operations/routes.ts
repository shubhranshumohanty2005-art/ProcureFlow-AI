import { Hono } from 'hono';
import { and, desc, eq, inArray, ne, asc } from 'drizzle-orm';
import { z } from 'zod';
import {
  aiInvoiceExtractionSchema,
  createDisputeSchema,
  createGrnSchema,
  invoiceExtractInputSchema,
  updateDisputeSchema,
} from '@shared/schemas.ts';
import {
  DISPUTE_TRANSITIONS,
  INVOICE_TRANSITIONS,
  PO_TRANSITIONS,
  canTransition,
} from '@shared/state-machines.ts';
import { AUDIT_ACTIONS, NOTIFICATION_TYPES } from '@shared/events.ts';
import type { DisputeStatus, InvoiceStatus, PoStatus } from '@shared/constants.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { maskAccountNumber } from '../../lib/crypto.ts';
import { requireRoles, requireTenant } from '../../middleware/rbac.ts';
import { createNotification, logAudit } from '../../services/audit.ts';
import { extractDocumentTextWithAi, runStructuredAi, wrapUntrustedData } from '../../services/ai.ts';
import { getStorage, StorageError, validateUpload } from '../../services/storage.ts';
import { invalidateOrgCache } from '../../services/redis-cache.ts';
import {
  computeDueDates,
  computeThreeWayMatch,
  deriveInvoiceTotalsPaise,
  detectInvoiceFraud,
  extractPoNumberHint,
  generateDocNumber,
  normalizeDateString,
  normalizeExtractedLineItems,
  parseInvoiceFallback,
  type ExistingInvoiceRef,
  type MatchGrnItem,
  type MatchPoItem,
} from './service.ts';

export const operationsRoutes = new Hono<AppEnv>();

operationsRoutes.use('*', requireTenant);
operationsRoutes.use('*', async (c, next) => {
  await next();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && c.res.status < 400) {
    const tenant = c.get('tenant');
    if (tenant) {
      await invalidateOrgCache(c.env, tenant.orgId, ['dashboard', 'forecasting', 'bottlenecks']);
    }
  }
});

// ============================================================
// Helper: Load PO + GRN context & compute match
// ============================================================

async function loadPoAndGrnMatchContext(
  d1: D1Database,
  orgId: string,
  poId: string | null,
  preferredGrnId?: string | null,
) {
  if (!poId) {
    return {
      po: null,
      poItems: [] as (typeof schema.purchaseOrderItems.$inferSelect)[],
      grns: [] as (typeof schema.goodsReceipts.$inferSelect)[],
      grnItems: [] as (typeof schema.goodsReceiptItems.$inferSelect)[],
      matchPoItems: [] as MatchPoItem[],
      matchGrnItems: [] as MatchGrnItem[],
    };
  }

  const db = getDb(d1);
  const po = await db
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, poId), eq(schema.purchaseOrders.orgId, orgId)))
    .get();

  if (!po) {
    return {
      po: null,
      poItems: [],
      grns: [],
      grnItems: [],
      matchPoItems: [],
      matchGrnItems: [],
    };
  }

  const poItems = await db
    .select()
    .from(schema.purchaseOrderItems)
    .where(eq(schema.purchaseOrderItems.poId, po.id))
    .all();

  const grns = await db
    .select()
    .from(schema.goodsReceipts)
    .where(and(eq(schema.goodsReceipts.orgId, orgId), eq(schema.goodsReceipts.poId, po.id)))
    .orderBy(desc(schema.goodsReceipts.createdAt))
    .all();

  const grnIds = preferredGrnId && grns.some((g) => g.id === preferredGrnId)
    ? grns.map((g) => g.id)
    : grns.map((g) => g.id);

  const grnItems =
    grnIds.length > 0
      ? await db
          .select()
          .from(schema.goodsReceiptItems)
          .where(inArray(schema.goodsReceiptItems.grnId, grnIds))
          .all()
      : [];

  return {
    po,
    poItems,
    grns,
    grnItems,
    matchPoItems: poItems.map((pi) => ({
      id: pi.id,
      itemName: pi.itemName,
      sku: pi.sku,
      quantity: pi.quantity,
      receivedQuantity: pi.receivedQuantity,
      unitPricePaise: pi.unitPricePaise,
      taxRateBps: pi.taxRateBps,
    })),
    matchGrnItems: grnItems.map((gi) => ({
      poItemId: gi.poItemId,
      orderedQty: gi.orderedQty,
      receivedQty: gi.receivedQty,
      acceptedQty: gi.acceptedQty,
      rejectedQty: gi.rejectedQty,
      condition: gi.condition,
    })),
  };
}

async function computeHistoricalAvgPrices(
  d1: D1Database,
  orgId: string,
  vendorId: string,
): Promise<Record<string, number>> {
  const db = getDb(d1);
  const rows = await db
    .select({
      description: schema.invoiceLineItems.description,
      unitPricePaise: schema.invoiceLineItems.unitPricePaise,
    })
    .from(schema.invoiceLineItems)
    .innerJoin(schema.invoices, eq(schema.invoiceLineItems.invoiceId, schema.invoices.id))
    .where(
      and(
        eq(schema.invoices.orgId, orgId),
        eq(schema.invoices.vendorId, vendorId),
        ne(schema.invoices.status, 'rejected'),
      ),
    )
    .all();

  const sums = new Map<string, { total: number; count: number }>();
  for (const r of rows) {
    const key = r.description
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!key) continue;
    const prev = sums.get(key) ?? { total: 0, count: 0 };
    sums.set(key, { total: prev.total + r.unitPricePaise, count: prev.count + 1 });
  }
  const avg: Record<string, number> = {};
  for (const [k, v] of sums) {
    avg[k] = Math.round(v.total / v.count);
  }
  return avg;
}

// ============================================================
// 1. GOODS RECEIPTS (GRN)
// ============================================================

operationsRoutes.get(
  '/receipts/eligible-pos',
  requireRoles('admin', 'finance', 'manager', 'warehouse'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const pos = await db
    .select({
      id: schema.purchaseOrders.id,
      poNumber: schema.purchaseOrders.poNumber,
      vendorId: schema.purchaseOrders.vendorId,
      vendorName: schema.vendors.name,
      status: schema.purchaseOrders.status,
      totalPaise: schema.purchaseOrders.totalPaise,
      expectedDeliveryDate: schema.purchaseOrders.expectedDeliveryDate,
    })
    .from(schema.purchaseOrders)
    .innerJoin(schema.vendors, eq(schema.purchaseOrders.vendorId, schema.vendors.id))
    .where(
      and(
        eq(schema.purchaseOrders.orgId, tenant.orgId),
        inArray(schema.purchaseOrders.status, ['issued', 'acknowledged', 'partially_received']),
      ),
    )
    .orderBy(desc(schema.purchaseOrders.createdAt))
    .all();

  if (pos.length === 0) return ok(c, []);

  const items = await db
    .select()
    .from(schema.purchaseOrderItems)
    .where(
      inArray(
        schema.purchaseOrderItems.poId,
        pos.map((p) => p.id),
      ),
    )
    .all();

  const itemsByPo = new Map<string, typeof items>();
  for (const item of items) {
    const arr = itemsByPo.get(item.poId) ?? [];
    arr.push(item);
    itemsByPo.set(item.poId, arr);
  }

  return ok(
    c,
    pos.map((p) => ({
      ...p,
      items: (itemsByPo.get(p.id) ?? []).map((it) => ({
        ...it,
        pendingQty: Math.max(0, it.quantity - it.receivedQuantity),
      })),
    })),
  );
});

operationsRoutes.get(
  '/receipts',
  requireRoles('admin', 'finance', 'manager', 'warehouse'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const poIdFilter = c.req.query('poId');
  const statusFilter = c.req.query('status');
  const db = getDb(c.env.DB);

  const conditions = [eq(schema.goodsReceipts.orgId, tenant.orgId)];
  if (poIdFilter) conditions.push(eq(schema.goodsReceipts.poId, poIdFilter));
  if (statusFilter) conditions.push(eq(schema.goodsReceipts.status, statusFilter));

  const grns = await db
    .select({
      id: schema.goodsReceipts.id,
      grnNumber: schema.goodsReceipts.grnNumber,
      poId: schema.goodsReceipts.poId,
      poNumber: schema.purchaseOrders.poNumber,
      vendorId: schema.goodsReceipts.vendorId,
      vendorName: schema.vendors.name,
      receivedBy: schema.goodsReceipts.receivedBy,
      receivedByName: schema.users.name,
      receivedDate: schema.goodsReceipts.receivedDate,
      status: schema.goodsReceipts.status,
      deliveryNoteNumber: schema.goodsReceipts.deliveryNoteNumber,
      notes: schema.goodsReceipts.notes,
      createdAt: schema.goodsReceipts.createdAt,
    })
    .from(schema.goodsReceipts)
    .innerJoin(schema.purchaseOrders, eq(schema.goodsReceipts.poId, schema.purchaseOrders.id))
    .innerJoin(schema.vendors, eq(schema.goodsReceipts.vendorId, schema.vendors.id))
    .leftJoin(schema.users, eq(schema.goodsReceipts.receivedBy, schema.users.id))
    .where(and(...conditions))
    .orderBy(desc(schema.goodsReceipts.createdAt))
    .all();

  if (grns.length === 0) return ok(c, []);

  const grnItems = await db
    .select({
      id: schema.goodsReceiptItems.id,
      grnId: schema.goodsReceiptItems.grnId,
      poItemId: schema.goodsReceiptItems.poItemId,
      orderedQty: schema.goodsReceiptItems.orderedQty,
      receivedQty: schema.goodsReceiptItems.receivedQty,
      acceptedQty: schema.goodsReceiptItems.acceptedQty,
      rejectedQty: schema.goodsReceiptItems.rejectedQty,
      condition: schema.goodsReceiptItems.condition,
      notes: schema.goodsReceiptItems.notes,
      itemName: schema.purchaseOrderItems.itemName,
      sku: schema.purchaseOrderItems.sku,
      unit: schema.purchaseOrderItems.unit,
    })
    .from(schema.goodsReceiptItems)
    .leftJoin(
      schema.purchaseOrderItems,
      eq(schema.goodsReceiptItems.poItemId, schema.purchaseOrderItems.id),
    )
    .where(
      inArray(
        schema.goodsReceiptItems.grnId,
        grns.map((g) => g.id),
      ),
    )
    .all();

  const itemsByGrn = new Map<string, typeof grnItems>();
  for (const it of grnItems) {
    const list = itemsByGrn.get(it.grnId) ?? [];
    list.push(it);
    itemsByGrn.set(it.grnId, list);
  }

  return ok(
    c,
    grns.map((g) => ({
      ...g,
      items: itemsByGrn.get(g.id) ?? [],
    })),
  );
});

operationsRoutes.post('/receipts', requireRoles('warehouse', 'admin'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createGrnSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid goods receipt payload', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const po = await db
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, parsed.data.poId), eq(schema.purchaseOrders.orgId, tenant.orgId)))
    .get();

  if (!po) {
    return fail(c, 'NOT_FOUND', 'Purchase Order not found', 404);
  }
  if (!['issued', 'acknowledged', 'partially_received'].includes(po.status)) {
    return fail(
      c,
      'INVALID_STATE',
      `Cannot receive goods for PO in "${po.status}" status`,
      409,
    );
  }

  const poItems = await db
    .select()
    .from(schema.purchaseOrderItems)
    .where(eq(schema.purchaseOrderItems.poId, po.id))
    .all();
  const poItemMap = new Map(poItems.map((i) => [i.id, i]));

  // Validate line items
  let hasDiscrepancy = false;
  for (const line of parsed.data.items) {
    const poItem = poItemMap.get(line.poItemId);
    if (!poItem) {
      return fail(c, 'VALIDATION_ERROR', `PO item ${line.poItemId} does not belong to ${po.poNumber}`, 400);
    }
    if (line.acceptedQty + line.rejectedQty !== line.receivedQty) {
      return fail(
        c,
        'VALIDATION_ERROR',
        `For "${poItem.itemName}", accepted + rejected must equal received quantity`,
        400,
      );
    }
    if (line.rejectedQty > 0 || line.condition !== 'good') {
      hasDiscrepancy = true;
    }
  }

  const ts = nowIso();
  const grnId = generateId('grn');
  const grnNumber = generateDocNumber('GRN');

  // Track updated received quantities to determine PO status
  const updatedReceivedMap = new Map<string, number>(
    poItems.map((pi) => [pi.id, pi.receivedQuantity]),
  );

  for (const line of parsed.data.items) {
    const prev = updatedReceivedMap.get(line.poItemId) ?? 0;
    updatedReceivedMap.set(line.poItemId, prev + line.acceptedQty);
  }

  const allFullyReceived = poItems.every(
    (pi) => (updatedReceivedMap.get(pi.id) ?? 0) >= pi.quantity,
  );
  const anyReceived = poItems.some((pi) => (updatedReceivedMap.get(pi.id) ?? 0) > 0);
  const grnStatus = hasDiscrepancy
    ? 'discrepancy'
    : allFullyReceived
      ? 'confirmed'
      : 'partial';

  await db.insert(schema.goodsReceipts).values({
    id: grnId,
    orgId: tenant.orgId,
    grnNumber,
    poId: po.id,
    vendorId: po.vendorId,
    receivedBy: user.id,
    receivedDate: normalizeDateString(parsed.data.receivedDate) ?? ts.slice(0, 10),
    status: grnStatus,
    deliveryNoteNumber: parsed.data.deliveryNoteNumber ?? null,
    notes: parsed.data.notes ?? null,
    createdAt: ts,
  });

  const insertedItems: { poItemId: string; receivedQty: number; acceptedQty: number; rejectedQty: number; condition: string }[] = [];

  for (const line of parsed.data.items) {
    const poItem = poItemMap.get(line.poItemId)!;
    await db.insert(schema.goodsReceiptItems).values({
      id: generateId('grni'),
      grnId,
      poItemId: line.poItemId,
      orderedQty: poItem.quantity,
      receivedQty: line.receivedQty,
      acceptedQty: line.acceptedQty,
      rejectedQty: line.rejectedQty,
      condition: line.condition,
      notes: line.notes ?? null,
    });

    insertedItems.push({
      poItemId: line.poItemId,
      receivedQty: line.receivedQty,
      acceptedQty: line.acceptedQty,
      rejectedQty: line.rejectedQty,
      condition: line.condition,
    });

    // Update PO item receivedQuantity
    const newRecQty = updatedReceivedMap.get(line.poItemId) ?? poItem.receivedQuantity;
    await db
      .update(schema.purchaseOrderItems)
      .set({ receivedQuantity: newRecQty })
      .where(eq(schema.purchaseOrderItems.id, poItem.id));

    // Increment matching inventory item currentStock by acceptedQty
    if (line.acceptedQty > 0) {
      let invItem = poItem.inventoryItemId
        ? await db
            .select()
            .from(schema.inventoryItems)
            .where(
              and(
                eq(schema.inventoryItems.id, poItem.inventoryItemId),
                eq(schema.inventoryItems.orgId, tenant.orgId),
              ),
            )
            .get()
        : undefined;

      if (!invItem && poItem.sku) {
        invItem = await db
          .select()
          .from(schema.inventoryItems)
          .where(
            and(
              eq(schema.inventoryItems.orgId, tenant.orgId),
              eq(schema.inventoryItems.sku, poItem.sku),
            ),
          )
          .get();
      }

      if (invItem) {
        const nextStock = invItem.currentStock + line.acceptedQty;
        await db
          .update(schema.inventoryItems)
          .set({
            currentStock: nextStock,
            spareStockFlag: nextStock > invItem.reorderPoint * 2,
            lastRestockedAt: ts,
            updatedAt: ts,
          })
          .where(eq(schema.inventoryItems.id, invItem.id));
      }
    }
  }

  // Update PO status via state machine
  const targetPoStatus: PoStatus = allFullyReceived
    ? 'received'
    : anyReceived
      ? 'partially_received'
      : (po.status as PoStatus);

  if (
    targetPoStatus !== po.status &&
    canTransition(PO_TRANSITIONS, po.status as PoStatus, targetPoStatus)
  ) {
    await db
      .update(schema.purchaseOrders)
      .set({ status: targetPoStatus, updatedAt: ts })
      .where(eq(schema.purchaseOrders.id, po.id));
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'goods_receipt',
    entityId: grnId,
    action: AUDIT_ACTIONS.GRN_CONFIRMED,
    fromStatus: po.status,
    toStatus: targetPoStatus,
    summary: `Confirmed ${grnNumber} for ${po.poNumber} (${grnStatus})`,
    metadata: { poId: po.id, grnStatus, discrepancy: hasDiscrepancy },
  });

  await createNotification(c.env.DB, {
    orgId: tenant.orgId,
    userId: po.buyerId,
    type: NOTIFICATION_TYPES.DELIVERY_CONFIRMED,
    severity: hasDiscrepancy ? 'warning' : 'success',
    title: hasDiscrepancy
      ? `Delivery discrepancy on ${po.poNumber}`
      : `Delivery confirmed: ${grnNumber}`,
    message: hasDiscrepancy
      ? `${grnNumber} recorded rejected/damaged items against ${po.poNumber}.`
      : `${grnNumber} confirmed receipt for ${po.poNumber}. PO is now ${targetPoStatus.replace(/_/g, ' ')}.`,
    link: '/receipts',
    entityType: 'goods_receipt',
    entityId: grnId,
  });

  return ok(
    c,
    {
      id: grnId,
      grnNumber,
      poId: po.id,
      poNumber: po.poNumber,
      status: grnStatus,
      poStatus: targetPoStatus,
      items: insertedItems,
    },
    201,
  );
});

// ============================================================
// 2. INVENTORY REORDER
// ============================================================

operationsRoutes.get(
  '/inventory',
  requireRoles('admin', 'finance', 'manager', 'warehouse'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const lowStockOnly = c.req.query('lowStock') === 'true';
  const db = getDb(c.env.DB);

  const rows = await db
    .select({
      id: schema.inventoryItems.id,
      sku: schema.inventoryItems.sku,
      name: schema.inventoryItems.name,
      category: schema.inventoryItems.category,
      unit: schema.inventoryItems.unit,
      currentStock: schema.inventoryItems.currentStock,
      reorderPoint: schema.inventoryItems.reorderPoint,
      reorderQty: schema.inventoryItems.reorderQty,
      unitCostPaise: schema.inventoryItems.unitCostPaise,
      departmentId: schema.inventoryItems.departmentId,
      departmentName: schema.departments.name,
      warehouseLocation: schema.inventoryItems.warehouseLocation,
      preferredVendorId: schema.inventoryItems.preferredVendorId,
      preferredVendorName: schema.vendors.name,
      spareStockFlag: schema.inventoryItems.spareStockFlag,
      lastRestockedAt: schema.inventoryItems.lastRestockedAt,
      updatedAt: schema.inventoryItems.updatedAt,
    })
    .from(schema.inventoryItems)
    .leftJoin(schema.departments, eq(schema.inventoryItems.departmentId, schema.departments.id))
    .leftJoin(schema.vendors, eq(schema.inventoryItems.preferredVendorId, schema.vendors.id))
    .where(eq(schema.inventoryItems.orgId, tenant.orgId))
    .orderBy(asc(schema.inventoryItems.name))
    .all();

  // Check any open draft/pending reorder PRs referencing inventory items
  const openPrItems = await db
    .select({
      inventoryItemId: schema.purchaseRequestItems.inventoryItemId,
      prId: schema.purchaseRequests.id,
      prNumber: schema.purchaseRequests.prNumber,
      prStatus: schema.purchaseRequests.status,
    })
    .from(schema.purchaseRequestItems)
    .innerJoin(schema.purchaseRequests, eq(schema.purchaseRequestItems.prId, schema.purchaseRequests.id))
    .where(
      and(
        eq(schema.purchaseRequests.orgId, tenant.orgId),
        inArray(schema.purchaseRequests.status, ['draft', 'pending_approval', 'approved', 'rfq_sent', 'ordered']),
      ),
    )
    .all();

  const openPrByItem = new Map<string, { prId: string; prNumber: string; prStatus: string }>();
  for (const opi of openPrItems) {
    if (opi.inventoryItemId && !openPrByItem.has(opi.inventoryItemId)) {
      openPrByItem.set(opi.inventoryItemId, {
        prId: opi.prId,
        prNumber: opi.prNumber,
        prStatus: opi.prStatus,
      });
    }
  }

  // Compute spare stock across other departments (same category/SKU with spare stock > reorderPoint)
  const enriched = rows.map((item) => {
    const needsReorder = item.currentStock <= item.reorderPoint;
    const stockPct = item.reorderPoint > 0
      ? Math.min(200, Math.round((item.currentStock / item.reorderPoint) * 100))
      : 100;
    const spareInOtherDepts = rows
      .filter(
        (other) =>
          other.id !== item.id &&
          other.departmentId !== item.departmentId &&
          (other.sku.split('-')[0] === item.sku.split('-')[0] || other.category === item.category) &&
          other.spareStockFlag &&
          other.currentStock > other.reorderPoint,
      )
      .map((other) => ({
        id: other.id,
        sku: other.sku,
        name: other.name,
        departmentName: other.departmentName ?? 'Shared Warehouse',
        spareQty: Math.max(0, other.currentStock - other.reorderPoint),
      }));

    return {
      ...item,
      needsReorder,
      stockPct,
      reorderEstimatePaise: item.reorderQty * item.unitCostPaise,
      hasSpareStockAcrossDepts: item.spareStockFlag || spareInOtherDepts.length > 0,
      spareAlternatives: spareInOtherDepts,
      openReorderPr: openPrByItem.get(item.id) ?? null,
    };
  });

  const filtered = lowStockOnly ? enriched.filter((r) => r.needsReorder) : enriched;
  return ok(c, filtered);
});

const createInventoryItemSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(2).max(200),
  category: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(32).default('units'),
  currentStock: z.number().int().nonnegative().default(0),
  reorderPoint: z.number().int().nonnegative().default(10),
  reorderQty: z.number().int().positive().default(25),
  unitCostPaise: z.number().int().nonnegative().default(0),
  departmentId: z.string().trim().min(1).nullable().optional(),
  warehouseLocation: z.string().trim().max(120).nullable().optional(),
  preferredVendorId: z.string().trim().min(1).nullable().optional(),
});

const updateInventoryItemSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  unit: z.string().trim().min(1).max(32).optional(),
  currentStock: z.number().int().nonnegative().optional(),
  reorderPoint: z.number().int().nonnegative().optional(),
  reorderQty: z.number().int().positive().optional(),
  unitCostPaise: z.number().int().nonnegative().optional(),
  departmentId: z.string().trim().min(1).nullable().optional(),
  warehouseLocation: z.string().trim().max(120).nullable().optional(),
  preferredVendorId: z.string().trim().min(1).nullable().optional(),
});

operationsRoutes.post(
  '/inventory',
  requireRoles('warehouse', 'admin'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createInventoryItemSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid inventory item payload', 400, parsed.error.flatten());
    }

    const db = getDb(c.env.DB);
    const existing = await db
      .select({ id: schema.inventoryItems.id })
      .from(schema.inventoryItems)
      .where(
        and(
          eq(schema.inventoryItems.orgId, tenant.orgId),
          eq(schema.inventoryItems.sku, parsed.data.sku),
        ),
      )
      .get();
    if (existing) {
      return fail(c, 'DUPLICATE_SKU', `SKU "${parsed.data.sku}" already exists in this organization`, 409);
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
      if (!dept) return fail(c, 'NOT_FOUND', 'Department not found', 404);
    }

    if (parsed.data.preferredVendorId) {
      const vendor = await db
        .select({ id: schema.vendors.id })
        .from(schema.vendors)
        .where(
          and(
            eq(schema.vendors.id, parsed.data.preferredVendorId),
            eq(schema.vendors.orgId, tenant.orgId),
          ),
        )
        .get();
      if (!vendor) return fail(c, 'NOT_FOUND', 'Preferred vendor not found', 404);
    }

    const ts = nowIso();
    const id = generateId('inv_item');
    const spareStockFlag = parsed.data.currentStock > parsed.data.reorderPoint * 2;

    await db.insert(schema.inventoryItems).values({
      id,
      orgId: tenant.orgId,
      sku: parsed.data.sku,
      name: parsed.data.name,
      category: parsed.data.category,
      unit: parsed.data.unit,
      currentStock: parsed.data.currentStock,
      reorderPoint: parsed.data.reorderPoint,
      reorderQty: parsed.data.reorderQty,
      unitCostPaise: parsed.data.unitCostPaise,
      departmentId: parsed.data.departmentId ?? null,
      warehouseLocation: parsed.data.warehouseLocation ?? null,
      preferredVendorId: parsed.data.preferredVendorId ?? null,
      spareStockFlag,
      lastRestockedAt: parsed.data.currentStock > 0 ? ts : null,
      updatedAt: ts,
    });

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'inventory_item',
      entityId: id,
      action: 'inventory.created',
      summary: `Added inventory item ${parsed.data.sku} (${parsed.data.name})`,
    });

    return ok(
      c,
      {
        id,
        sku: parsed.data.sku,
        name: parsed.data.name,
        category: parsed.data.category,
        unit: parsed.data.unit,
        currentStock: parsed.data.currentStock,
        reorderPoint: parsed.data.reorderPoint,
        reorderQty: parsed.data.reorderQty,
        unitCostPaise: parsed.data.unitCostPaise,
        departmentId: parsed.data.departmentId ?? null,
        warehouseLocation: parsed.data.warehouseLocation ?? null,
        preferredVendorId: parsed.data.preferredVendorId ?? null,
        spareStockFlag,
        updatedAt: ts,
      },
      201,
    );
  },
);

operationsRoutes.patch(
  '/inventory/:id',
  requireRoles('warehouse', 'admin'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const itemId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = updateInventoryItemSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid inventory update payload', 400, parsed.error.flatten());
    }

    const db = getDb(c.env.DB);
    const existing = await db
      .select()
      .from(schema.inventoryItems)
      .where(and(eq(schema.inventoryItems.id, itemId), eq(schema.inventoryItems.orgId, tenant.orgId)))
      .get();
    if (!existing) return fail(c, 'NOT_FOUND', 'Inventory item not found', 404);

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
      if (!dept) return fail(c, 'NOT_FOUND', 'Department not found', 404);
    }

    if (parsed.data.preferredVendorId) {
      const vendor = await db
        .select({ id: schema.vendors.id })
        .from(schema.vendors)
        .where(
          and(
            eq(schema.vendors.id, parsed.data.preferredVendorId),
            eq(schema.vendors.orgId, tenant.orgId),
          ),
        )
        .get();
      if (!vendor) return fail(c, 'NOT_FOUND', 'Preferred vendor not found', 404);
    }

    const nextStock = parsed.data.currentStock ?? existing.currentStock;
    const nextReorderPoint = parsed.data.reorderPoint ?? existing.reorderPoint;
    const spareStockFlag = nextStock > nextReorderPoint * 2;
    const ts = nowIso();

    await db
      .update(schema.inventoryItems)
      .set({
        name: parsed.data.name ?? existing.name,
        category: parsed.data.category ?? existing.category,
        unit: parsed.data.unit ?? existing.unit,
        currentStock: nextStock,
        reorderPoint: nextReorderPoint,
        reorderQty: parsed.data.reorderQty ?? existing.reorderQty,
        unitCostPaise: parsed.data.unitCostPaise ?? existing.unitCostPaise,
        departmentId: parsed.data.departmentId !== undefined ? parsed.data.departmentId : existing.departmentId,
        warehouseLocation:
          parsed.data.warehouseLocation !== undefined ? parsed.data.warehouseLocation : existing.warehouseLocation,
        preferredVendorId:
          parsed.data.preferredVendorId !== undefined ? parsed.data.preferredVendorId : existing.preferredVendorId,
        spareStockFlag,
        lastRestockedAt: nextStock > existing.currentStock ? ts : existing.lastRestockedAt,
        updatedAt: ts,
      })
      .where(and(eq(schema.inventoryItems.id, existing.id), eq(schema.inventoryItems.orgId, tenant.orgId)));

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'inventory_item',
      entityId: existing.id,
      action: 'inventory.updated',
      summary: `Updated inventory item ${existing.sku} (stock: ${existing.currentStock} -> ${nextStock})`,
    });

    return ok(c, {
      id: existing.id,
      sku: existing.sku,
      currentStock: nextStock,
      reorderPoint: nextReorderPoint,
      spareStockFlag,
      updatedAt: ts,
    });
  },
);

operationsRoutes.delete(
  '/inventory/:id',
  requireRoles('warehouse', 'admin'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const itemId = c.req.param('id');
    const db = getDb(c.env.DB);

    const existing = await db
      .select()
      .from(schema.inventoryItems)
      .where(and(eq(schema.inventoryItems.id, itemId), eq(schema.inventoryItems.orgId, tenant.orgId)))
      .get();
    if (!existing) return fail(c, 'NOT_FOUND', 'Inventory item not found', 404);

    await db
      .delete(schema.inventoryItems)
      .where(and(eq(schema.inventoryItems.id, existing.id), eq(schema.inventoryItems.orgId, tenant.orgId)));

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'inventory_item',
      entityId: existing.id,
      action: 'inventory.deleted',
      summary: `Deleted inventory item ${existing.sku} (${existing.name})`,
    });

    return ok(c, { deleted: true, id: existing.id });
  },
);

operationsRoutes.post(
  '/inventory/:id/create-reorder-pr',
  requireRoles('admin', 'finance', 'manager', 'warehouse'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const itemId = c.req.param('id');
  const db = getDb(c.env.DB);

  const item = await db
    .select()
    .from(schema.inventoryItems)
    .where(and(eq(schema.inventoryItems.id, itemId), eq(schema.inventoryItems.orgId, tenant.orgId)))
    .get();

  if (!item) {
    return fail(c, 'NOT_FOUND', 'Inventory item not found', 404);
  }

  let departmentId = item.departmentId ?? tenant.departmentId;
  if (!departmentId) {
    const firstDept = await db
      .select({ id: schema.departments.id })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, tenant.orgId))
      .get();
    departmentId = firstDept?.id ?? null;
  }
  if (!departmentId) {
    return fail(c, 'MISSING_DEPARTMENT', 'No department available to assign reorder PR', 400);
  }

  const ts = nowIso();
  const prId = generateId('pr');
  const prNumber = generateDocNumber('PR');
  const estimatedTotalPaise = item.reorderQty * item.unitCostPaise;

  await db.insert(schema.purchaseRequests).values({
    id: prId,
    orgId: tenant.orgId,
    prNumber,
    requesterId: user.id,
    departmentId,
    category: item.category,
    title: `Reorder: ${item.name} (${item.reorderQty} ${item.unit})`,
    description: `Auto-generated draft reorder PR for SKU ${item.sku}. Current stock ${item.currentStock} ${item.unit} is at or below reorder point (${item.reorderPoint}).`,
    justification: `Inventory reorder threshold triggered (${item.currentStock}/${item.reorderPoint} ${item.unit}).`,
    priority: item.currentStock === 0 ? 'urgent' : 'high',
    estimatedTotalPaise,
    status: 'draft',
    source: 'reorder_alert',
    createdAt: ts,
    updatedAt: ts,
  });

  await db.insert(schema.purchaseRequestItems).values({
    id: generateId('pri'),
    prId,
    itemName: item.name,
    sku: item.sku,
    category: item.category,
    quantity: item.reorderQty,
    unit: item.unit,
    estimatedUnitPricePaise: item.unitCostPaise,
    estimatedTotalPaise,
    inventoryItemId: item.id,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'purchase_request',
    entityId: prId,
    action: AUDIT_ACTIONS.INVENTORY_REORDER_CREATED,
    fromStatus: null,
    toStatus: 'draft',
    summary: `Created draft reorder ${prNumber} for ${item.sku} (${item.reorderQty} ${item.unit})`,
    metadata: { inventoryItemId: item.id, sku: item.sku, estimatedTotalPaise },
  });

  await createNotification(c.env.DB, {
    orgId: tenant.orgId,
    userId: user.id,
    type: NOTIFICATION_TYPES.REORDER_ALERT,
    severity: 'info',
    title: `Draft reorder PR created: ${prNumber}`,
    message: `${item.reorderQty} ${item.unit} of ${item.name} queued for review.`,
    link: '/requests',
    entityType: 'purchase_request',
    entityId: prId,
  });

  return ok(
    c,
    {
      prId,
      prNumber,
      status: 'draft',
      source: 'reorder_alert',
      inventoryItemId: item.id,
      sku: item.sku,
      quantity: item.reorderQty,
      estimatedTotalPaise,
    },
    201,
  );
});

// ============================================================
// 3. INVOICES, AI EXTRACTION & 3-WAY MATCH
// ============================================================

operationsRoutes.get(
  '/invoices/meta',
  requireRoles('admin', 'finance', 'manager', 'warehouse'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const [vendorRows, poRows] = await Promise.all([
    db
      .select({
        id: schema.vendors.id,
        name: schema.vendors.name,
        gstin: schema.vendors.gstin,
        bankIfsc: schema.vendors.bankIfsc,
        bankAccountNumber: schema.vendors.bankAccountNumber,
        bankVerified: schema.vendors.bankVerified,
      })
      .from(schema.vendors)
      .where(eq(schema.vendors.orgId, tenant.orgId))
      .orderBy(asc(schema.vendors.name))
      .all(),
    db
      .select({
        id: schema.purchaseOrders.id,
        poNumber: schema.purchaseOrders.poNumber,
        vendorId: schema.purchaseOrders.vendorId,
        status: schema.purchaseOrders.status,
        totalPaise: schema.purchaseOrders.totalPaise,
        subtotalPaise: schema.purchaseOrders.subtotalPaise,
      })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.orgId, tenant.orgId))
      .orderBy(desc(schema.purchaseOrders.createdAt))
      .all(),
  ]);

  return ok(c, {
    vendors: vendorRows.map((v) => ({
      id: v.id,
      name: v.name,
      gstin: v.gstin,
      bankIfsc: v.bankIfsc,
      bankAccountMasked: maskAccountNumber(v.bankAccountNumber),
      bankVerified: v.bankVerified,
    })),
    purchaseOrders: poRows,
  });
});

operationsRoutes.get(
  '/invoices',
  requireRoles('admin', 'finance', 'manager', 'warehouse', 'vendor'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const isVendor = tenant.role === 'vendor';
  if (isVendor && !tenant.vendorId) {
    return ok(c, []);
  }
  const statusFilter = c.req.query('status');
  const matchFilter = c.req.query('matchStatus');
  const flaggedFilter = c.req.query('flagged');
  const search = c.req.query('search')?.trim().toLowerCase();
  const db = getDb(c.env.DB);

  const conditions = [eq(schema.invoices.orgId, tenant.orgId)];
  if (isVendor && tenant.vendorId) {
    conditions.push(eq(schema.invoices.vendorId, tenant.vendorId));
  }
  if (statusFilter && statusFilter !== 'all') {
    conditions.push(eq(schema.invoices.status, statusFilter));
  }
  if (matchFilter && matchFilter !== 'all') {
    conditions.push(eq(schema.invoices.matchStatus, matchFilter));
  }
  if (flaggedFilter === 'true') {
    conditions.push(eq(schema.invoices.status, 'flagged'));
  }

  const rows = await db
    .select({
      id: schema.invoices.id,
      invoiceNumber: schema.invoices.invoiceNumber,
      poId: schema.invoices.poId,
      poNumber: schema.purchaseOrders.poNumber,
      grnId: schema.invoices.grnId,
      grnNumber: schema.goodsReceipts.grnNumber,
      vendorId: schema.invoices.vendorId,
      vendorName: schema.vendors.name,
      departmentId: schema.invoices.departmentId,
      status: schema.invoices.status,
      matchStatus: schema.invoices.matchStatus,
      invoiceDate: schema.invoices.invoiceDate,
      dueDate: schema.invoices.dueDate,
      subtotalPaise: schema.invoices.subtotalPaise,
      taxPaise: schema.invoices.taxPaise,
      totalPaise: schema.invoices.totalPaise,
      overallConfidence: schema.invoices.overallConfidence,
      fraudScore: schema.invoices.fraudScore,
      fraudFlagsJson: schema.invoices.fraudFlagsJson,
      duplicateOfInvoiceId: schema.invoices.duplicateOfInvoiceId,
      priceAnomalyFlag: schema.invoices.priceAnomalyFlag,
      bankDetailsChangedFlag: schema.invoices.bankDetailsChangedFlag,
      paidAt: schema.invoices.paidAt,
      paymentRef: schema.invoices.paymentRef,
      createdAt: schema.invoices.createdAt,
    })
    .from(schema.invoices)
    .innerJoin(schema.vendors, eq(schema.invoices.vendorId, schema.vendors.id))
    .leftJoin(schema.purchaseOrders, eq(schema.invoices.poId, schema.purchaseOrders.id))
    .leftJoin(schema.goodsReceipts, eq(schema.invoices.grnId, schema.goodsReceipts.id))
    .where(and(...conditions))
    .orderBy(desc(schema.invoices.createdAt))
    .all();

  const openAlerts = isVendor
    ? []
    : await db
        .select({
          entityId: schema.fraudAlerts.entityId,
          severity: schema.fraudAlerts.severity,
        })
        .from(schema.fraudAlerts)
        .where(
          and(
            eq(schema.fraudAlerts.orgId, tenant.orgId),
            eq(schema.fraudAlerts.entityType, 'invoice'),
            inArray(schema.fraudAlerts.status, ['open', 'investigating']),
          ),
        )
        .all();

  const alertCountMap = new Map<string, number>();
  for (const a of openAlerts) {
    alertCountMap.set(a.entityId, (alertCountMap.get(a.entityId) ?? 0) + 1);
  }

  const enriched = rows
    .map((r) => ({
      ...r,
      fraudScore: isVendor ? 0 : r.fraudScore,
      fraudFlags: isVendor ? [] : (JSON.parse(r.fraudFlagsJson || '[]') as string[]),
      openAlertCount: isVendor ? 0 : (alertCountMap.get(r.id) ?? 0),
    }))
    .filter((r) => {
      if (flaggedFilter === 'false') {
        if (r.status === 'flagged' || r.fraudScore >= 30) return false;
      }
      if (search) {
        return (
          r.invoiceNumber.toLowerCase().includes(search) ||
          r.vendorName.toLowerCase().includes(search) ||
          (r.poNumber ?? '').toLowerCase().includes(search)
        );
      }
      return true;
    });

  return ok(c, enriched);
});

operationsRoutes.get(
  '/invoices/:id',
  requireRoles('admin', 'finance', 'manager', 'warehouse', 'vendor'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const isVendor = tenant.role === 'vendor';
  const invoiceId = c.req.param('id');
  const db = getDb(c.env.DB);

  const invoice = await db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.orgId, tenant.orgId)))
    .get();

  if (!invoice) {
    return fail(c, 'NOT_FOUND', 'Invoice not found', 404);
  }
  if (isVendor && (!tenant.vendorId || invoice.vendorId !== tenant.vendorId)) {
    return fail(c, 'NOT_FOUND', 'Invoice not found', 404);
  }

  const [vendor, lineItems, alerts, matchCtx, disputes, extractAudit] = await Promise.all([
    db
      .select()
      .from(schema.vendors)
      .where(and(eq(schema.vendors.id, invoice.vendorId), eq(schema.vendors.orgId, tenant.orgId)))
      .get(),
    db
      .select()
      .from(schema.invoiceLineItems)
      .where(eq(schema.invoiceLineItems.invoiceId, invoice.id))
      .all(),
    isVendor
      ? Promise.resolve([])
      : db
          .select()
          .from(schema.fraudAlerts)
          .where(
            and(
              eq(schema.fraudAlerts.orgId, tenant.orgId),
              eq(schema.fraudAlerts.entityType, 'invoice'),
              eq(schema.fraudAlerts.entityId, invoice.id),
            ),
          )
          .orderBy(desc(schema.fraudAlerts.createdAt))
          .all(),
    loadPoAndGrnMatchContext(c.env.DB, tenant.orgId, invoice.poId, invoice.grnId),
    db
      .select()
      .from(schema.returnsDisputes)
      .where(
        and(
          eq(schema.returnsDisputes.orgId, tenant.orgId),
          eq(schema.returnsDisputes.invoiceId, invoice.id),
        ),
      )
      .orderBy(desc(schema.returnsDisputes.createdAt))
      .all(),
    db
      .select({ metadataJson: schema.auditLogs.metadataJson })
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.orgId, tenant.orgId),
          eq(schema.auditLogs.entityType, 'invoice'),
          eq(schema.auditLogs.entityId, invoice.id),
          eq(schema.auditLogs.action, AUDIT_ACTIONS.INVOICE_EXTRACTED),
        ),
      )
      .orderBy(desc(schema.auditLogs.createdAt))
      .get(),
  ]);

  const extractionSource = (() => {
    if (!extractAudit?.metadataJson) return null;
    try {
      const meta = JSON.parse(extractAudit.metadataJson) as { usedAi?: boolean; model?: string };
      if (typeof meta.usedAi !== 'boolean') return null;
      return { usedAi: meta.usedAi, model: meta.model ?? 'deterministic-fallback' };
    } catch {
      return null;
    }
  })();

  // Also load direct GRN if invoice has grnId pointing outside poId
  let directGrn: typeof schema.goodsReceipts.$inferSelect | undefined;
  if (invoice.grnId && !matchCtx.grns.some((g) => g.id === invoice.grnId)) {
    directGrn = await db
      .select()
      .from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.id, invoice.grnId), eq(schema.goodsReceipts.orgId, tenant.orgId)))
      .get();
  }

  const liveMatch = computeThreeWayMatch({
    poId: matchCtx.po?.id ?? null,
    poSubtotalPaise: matchCtx.po?.subtotalPaise,
    poItems: matchCtx.matchPoItems,
    grnCount: matchCtx.grns.length + (directGrn ? 1 : 0),
    grnItems: matchCtx.matchGrnItems,
    invoiceSubtotalPaise: invoice.subtotalPaise,
    invoiceLines: lineItems.map((li) => ({
      id: li.id,
      poItemId: li.poItemId,
      description: li.description,
      sku: li.sku,
      quantity: li.quantity,
      unitPricePaise: li.unitPricePaise,
      taxRateBps: li.taxRateBps,
      totalPaise: li.totalPaise,
    })),
  });

  const confidence = (() => {
    try {
      return JSON.parse(invoice.aiConfidenceJson || '{}') as Record<string, number>;
    } catch {
      return {};
    }
  })();

  const fraudFlags = (() => {
    try {
      return JSON.parse(invoice.fraudFlagsJson || '[]') as string[];
    } catch {
      return [];
    }
  })();

  return ok(c, {
    invoice: {
      ...invoice,
      fraudScore: isVendor ? 0 : invoice.fraudScore,
      confidence,
      fraudFlags: isVendor ? [] : fraudFlags,
    },
    extractionSource,
    lineItems,
    vendor: vendor
      ? {
          id: vendor.id,
          name: vendor.name,
          code: vendor.code,
          gstin: vendor.gstin,
          email: vendor.email,
          bankAccountHolder: vendor.bankAccountHolder,
          bankAccountMasked: maskAccountNumber(vendor.bankAccountNumber),
          bankIfsc: vendor.bankIfsc,
          bankName: vendor.bankName,
          bankVerified: vendor.bankVerified,
          bankChangedAt: vendor.bankChangedAt,
          paymentTermsDays: vendor.paymentTermsDays,
        }
      : null,
    po: matchCtx.po,
    poItems: matchCtx.poItems,
    grns: directGrn ? [directGrn, ...matchCtx.grns] : matchCtx.grns,
    grnItems: matchCtx.grnItems,
    matchResult: liveMatch,
    fraudAlerts: alerts.map((a) => ({
      ...a,
      evidence: (() => {
        try {
          return JSON.parse(a.evidenceJson || '{}') as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
    })),
    disputes,
  });
});

operationsRoutes.post(
  '/invoices/extract',
  requireRoles('admin', 'finance', 'manager', 'vendor'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const isVendor = tenant.role === 'vendor';
  if (isVendor && !tenant.vendorId) {
    return fail(c, 'FORBIDDEN', 'Vendor membership is not linked to a vendor account', 403);
  }

  const contentType = c.req.header('Content-Type') ?? '';
  let rawText = '';
  let fileName: string | undefined;
  let uploadedBytes: ArrayBuffer | null = null;
  let uploadedMimeType = 'text/plain';
  let requestedPoId: string | null | undefined;
  let requestedVendorId: string | null | undefined;

  if (contentType.includes('multipart/form-data')) {
    const formData = await c.req.formData().catch(() => null);
    if (!formData) {
      return fail(c, 'INVALID_MULTIPART', 'Expected valid multipart/form-data payload', 400);
    }
    const rawTextField = formData.get('rawText');
    const poIdField = formData.get('poId');
    const vendorIdField = formData.get('vendorId');
    requestedPoId = poIdField && String(poIdField).trim() ? String(poIdField).trim() : null;
    requestedVendorId = vendorIdField && String(vendorIdField).trim() ? String(vendorIdField).trim() : null;
    if (typeof rawTextField === 'string' && rawTextField.trim()) {
      rawText = rawTextField;
    }

    const fileEntry = formData.get('file');
    if (fileEntry && typeof fileEntry !== 'string' && typeof (fileEntry as File).arrayBuffer === 'function') {
      const file = fileEntry as File;
      let validated: { safeName: string; normalizedMime: string };
      try {
        validated = validateUpload({
          fileName: file.name || 'invoice.txt',
          contentType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
        });
      } catch (err) {
        if (err instanceof StorageError) {
          return fail(c, err.code, err.message, err.status);
        }
        return fail(c, 'INVALID_FILE_TYPE', 'Invalid uploaded invoice file', 400);
      }
      fileName = validated.safeName;
      uploadedMimeType = validated.normalizedMime;
      uploadedBytes = await file.arrayBuffer();

      if (!rawText.trim()) {
        if (uploadedMimeType === 'text/plain' || uploadedMimeType === 'text/csv') {
          rawText = new TextDecoder('utf-8').decode(uploadedBytes);
        } else if (
          uploadedMimeType === 'application/pdf' ||
          uploadedMimeType === 'image/png' ||
          uploadedMimeType === 'image/jpeg' ||
          uploadedMimeType === 'image/webp'
        ) {
          const ocr = await extractDocumentTextWithAi(c.env, {
            bytes: uploadedBytes,
            mimeType: uploadedMimeType,
            fileName: fileName ?? 'invoice',
          });
          if (!ocr.text) {
            return fail(
              c,
              'TEXT_EXTRACTION_UNAVAILABLE',
              `Could not extract text from uploaded ${uploadedMimeType} file${ocr.error ? ` (${ocr.error})` : ''}. Please paste the invoice OCR text alongside the file.`,
              400,
            );
          }
          rawText = ocr.text;
        } else {
          return fail(
            c,
            'TEXT_EXTRACTION_UNAVAILABLE',
            `Uploaded ${uploadedMimeType} file cannot be parsed to text automatically. Please paste the invoice OCR text alongside the file.`,
            400,
          );
        }
      }
    }

    const validatedInput = invoiceExtractInputSchema.safeParse({
      rawText,
      poId: requestedPoId,
      vendorId: requestedVendorId,
      fileName,
    });
    if (!validatedInput.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid invoice extraction input', 400, validatedInput.error.flatten());
    }
    rawText = validatedInput.data.rawText;
    requestedPoId = validatedInput.data.poId;
    requestedVendorId = validatedInput.data.vendorId;
    fileName = validatedInput.data.fileName;
  } else {
    const body = await c.req.json().catch(() => null);
    const parsed = invoiceExtractInputSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid invoice extraction input', 400, parsed.error.flatten());
    }
    rawText = parsed.data.rawText;
    fileName = parsed.data.fileName;
    requestedPoId = parsed.data.poId;
    requestedVendorId = parsed.data.vendorId;
  }

  if (isVendor && requestedVendorId && requestedVendorId !== tenant.vendorId) {
    return fail(c, 'FORBIDDEN', 'Vendors can only upload invoices for their own vendor account', 403);
  }

  const db = getDb(c.env.DB);

  // Run AI extraction wrapped with prompt-injection guard + deterministic regex fallback
  const aiResult = await runStructuredAi(c.env, {
    tier: 'primary',
    systemPrompt: [
      'Extract structured Indian B2B GST tax invoice fields into JSON.',
      'Output keys: invoiceNumber, vendorName, vendorGstin, invoiceDate (YYYY-MM-DD), dueDate (YYYY-MM-DD), bankAccountNumber, bankIfsc, subtotalRupees, taxRupees, totalRupees, lineItems ([{description, quantity, unitPriceRupees, taxRatePct, totalRupees, confidence}]), confidence ({invoiceNumber, vendorName, dates, totals, bankDetails, overall}).',
      'Return null for text/amount fields not present. Do not invent numbers.',
      'For every confidence field, return a number between 0.0 and 1.0 (never null; use 0.0 when a field is missing, and 0.8-1.0 when clearly present in the document).',
      'If taxRatePct is missing for a line item, return 0 (never null).',
    ].join('\n'),
    userPrompt: wrapUntrustedData('invoice', rawText),
    schema: aiInvoiceExtractionSchema,
    fallback: () => parseInvoiceFallback(rawText),
    maxTokens: 1200,
  });

  const extracted = aiInvoiceExtractionSchema.parse(aiResult.data);

  // Resolve PO
  let poId = requestedPoId ?? null;
  if (!poId) {
    const poHint = extractPoNumberHint(rawText);
    if (poHint) {
      const matchedPo = await db
        .select({ id: schema.purchaseOrders.id })
        .from(schema.purchaseOrders)
        .where(
          and(
            eq(schema.purchaseOrders.orgId, tenant.orgId),
            eq(schema.purchaseOrders.poNumber, poHint),
          ),
        )
        .get();
      poId = matchedPo?.id ?? null;
    }
  }

  const matchCtx = await loadPoAndGrnMatchContext(c.env.DB, tenant.orgId, poId);
  if (poId && !matchCtx.po) {
    return fail(c, 'NOT_FOUND', 'Selected Purchase Order not found in organization', 404);
  }
  if (isVendor && matchCtx.po && matchCtx.po.vendorId !== tenant.vendorId) {
    return fail(c, 'FORBIDDEN', 'Purchase Order does not belong to your vendor account', 403);
  }

  // Resolve Vendor (vendor role locked -> explicit -> PO vendor -> GSTIN -> name match)
  let vendor: typeof schema.vendors.$inferSelect | undefined;
  const allVendors = await db
    .select()
    .from(schema.vendors)
    .where(eq(schema.vendors.orgId, tenant.orgId))
    .all();

  if (isVendor) {
    vendor = allVendors.find((v) => v.id === tenant.vendorId);
    if (!vendor) {
      return fail(c, 'VENDOR_NOT_FOUND', 'Linked vendor account not found in organization', 404);
    }
  } else if (requestedVendorId) {
    vendor = allVendors.find((v) => v.id === requestedVendorId);
    if (!vendor) {
      return fail(c, 'NOT_FOUND', 'Selected vendor not found in organization', 404);
    }
  }
  if (!vendor && matchCtx.po) {
    vendor = allVendors.find((v) => v.id === matchCtx.po!.vendorId);
  }
  if (!vendor && extracted.vendorGstin) {
    vendor = allVendors.find(
      (v) => v.gstin && v.gstin.toUpperCase() === extracted.vendorGstin!.toUpperCase(),
    );
  }
  if (!vendor && extracted.vendorName) {
    const needle = extracted.vendorName.toLowerCase();
    vendor = allVendors.find(
      (v) =>
        v.name.toLowerCase().includes(needle.slice(0, 12)) ||
        needle.includes(v.name.toLowerCase().slice(0, 10)),
    );
  }
  if (!vendor) {
    return fail(
      c,
      'VENDOR_NOT_FOUND',
      'Could not match invoice vendor automatically. Please select a vendor.',
      400,
    );
  }

  // Determine department
  let departmentId = matchCtx.po?.departmentId ?? tenant.departmentId;
  if (!departmentId) {
    const dept = await db
      .select({ id: schema.departments.id })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, tenant.orgId))
      .get();
    departmentId = dept?.id ?? null;
  }
  if (!departmentId) {
    return fail(c, 'MISSING_DEPARTMENT', 'No department available to assign invoice', 400);
  }

  const ts = nowIso();
  const invId = generateId('inv');
  const invoiceNumber = extracted.invoiceNumber?.trim() || generateDocNumber('INV');
  const invoiceDate = normalizeDateString(extracted.invoiceDate) ?? ts.slice(0, 10);

  const normalizedLines = normalizeExtractedLineItems(extracted);
  const { subtotalPaise, taxPaise, totalPaise } = deriveInvoiceTotalsPaise(
    extracted,
    normalizedLines,
  );

  const { dueDate, earlyPayDueDate, earlyPayDiscountPaise } = computeDueDates({
    invoiceDate,
    explicitDueDate: extracted.dueDate,
    paymentTermsDays: matchCtx.po?.paymentTermsDays ?? vendor.paymentTermsDays,
    earlyPayDiscountPct: matchCtx.po?.earlyPayDiscountPct ?? vendor.earlyPayDiscountPct,
    earlyPayDays: matchCtx.po?.earlyPayDays ?? vendor.earlyPayDays,
    totalPaise,
  });

  // Persist uploaded file bytes or raw document text to storage backend (KV or memory)
  const safeName = (fileName ?? `${invoiceNumber}.txt`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const candidateFileKey = `invoices/${tenant.orgId}/${invId}_${safeName}`;
  const storage = getStorage(c.env);
  let persistedFileKey: string | null = null;
  try {
    await storage.put(
      candidateFileKey,
      uploadedBytes ?? rawText,
      uploadedBytes ? uploadedMimeType : 'text/plain; charset=utf-8',
    );
    persistedFileKey = candidateFileKey;
  } catch (err) {
    if (err instanceof StorageError && uploadedBytes) {
      return fail(c, err.code, err.message, err.status);
    }
    console.warn('[Invoice:storage] Could not persist invoice file:', err instanceof Error ? err.message : 'unknown');
  }

  // 3-Way Match
  const matchResult = computeThreeWayMatch({
    poId: matchCtx.po?.id ?? null,
    poSubtotalPaise: matchCtx.po?.subtotalPaise,
    poItems: matchCtx.matchPoItems,
    grnCount: matchCtx.grns.length,
    grnItems: matchCtx.matchGrnItems,
    invoiceSubtotalPaise: subtotalPaise,
    invoiceLines: normalizedLines,
  });

  // Existing invoices & historical prices for deterministic fraud check
  const existingInvRows = await db
    .select({
      id: schema.invoices.id,
      invoiceNumber: schema.invoices.invoiceNumber,
      vendorId: schema.invoices.vendorId,
      poId: schema.invoices.poId,
      totalPaise: schema.invoices.totalPaise,
      invoiceDate: schema.invoices.invoiceDate,
      status: schema.invoices.status,
    })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.orgId, tenant.orgId), eq(schema.invoices.vendorId, vendor.id)))
    .all();

  const histPrices = await computeHistoricalAvgPrices(c.env.DB, tenant.orgId, vendor.id);

  const fraudResult = detectInvoiceFraud({
    invoiceId: invId,
    invoiceNumber,
    vendorId: vendor.id,
    vendorName: vendor.name,
    poId: matchCtx.po?.id ?? null,
    invoiceDate,
    totalPaise,
    subtotalPaise,
    extractedBankAccount: extracted.bankAccountNumber,
    extractedBankIfsc: extracted.bankIfsc,
    vendorBankAccount: vendor.bankAccountNumber,
    vendorBankIfsc: vendor.bankIfsc,
    vendorBankVerified: vendor.bankVerified,
    vendorBankChangedAt: vendor.bankChangedAt,
    existingInvoices: existingInvRows as ExistingInvoiceRef[],
    matchResult,
    historicalAvgUnitPrices: histPrices,
  });

  const hasSeriousAlert = fraudResult.alerts.some((a) =>
    ['critical', 'high', 'medium'].includes(a.severity),
  );
  const overallConfidence =
    typeof extracted.confidence?.overall === 'number' && Number.isFinite(extracted.confidence.overall)
      ? extracted.confidence.overall
      : 0;

  let status: InvoiceStatus;
  if (matchResult.matchStatus !== 'exact_match' || hasSeriousAlert) {
    status = 'flagged';
  } else if (overallConfidence >= 0.85) {
    status = 'matched';
  } else {
    status = 'needs_review';
  }

  const primaryGrnId = matchCtx.grns[0]?.id ?? null;

  await db.insert(schema.invoices).values({
    id: invId,
    orgId: tenant.orgId,
    invoiceNumber,
    poId: matchCtx.po?.id ?? null,
    grnId: primaryGrnId,
    vendorId: vendor.id,
    departmentId,
    status,
    invoiceDate,
    dueDate,
    earlyPayDueDate,
    earlyPayDiscountPaise,
    subtotalPaise,
    taxPaise,
    totalPaise,
    fileKey: persistedFileKey,
    fileName: safeName,
    fileMimeType: uploadedBytes ? uploadedMimeType : 'text/plain',
    ocrText: rawText,
    extractedBankAccount: extracted.bankAccountNumber,
    extractedBankIfsc: extracted.bankIfsc,
    aiExtractedJson: JSON.stringify(extracted),
    aiConfidenceJson: JSON.stringify(extracted.confidence),
    overallConfidence,
    matchStatus: matchResult.matchStatus,
    matchSummaryJson: JSON.stringify(matchResult),
    fraudScore: fraudResult.fraudScore,
    fraudFlagsJson: JSON.stringify(fraudResult.flags),
    duplicateOfInvoiceId: fraudResult.duplicateOfInvoiceId,
    priceAnomalyFlag: fraudResult.priceAnomalyFlag,
    bankDetailsChangedFlag: fraudResult.bankDetailsChangedFlag,
    createdAt: ts,
    updatedAt: ts,
  });

  for (let i = 0; i < normalizedLines.length; i++) {
    const li = normalizedLines[i]!;
    const mr = matchResult.lineResults[i];
    await db.insert(schema.invoiceLineItems).values({
      id: generateId('ili'),
      invoiceId: invId,
      poItemId: mr?.poItemId ?? null,
      description: li.description,
      quantity: li.quantity,
      unitPricePaise: li.unitPricePaise,
      taxRateBps: li.taxRateBps,
      totalPaise: li.totalPaise,
      matchedQty: mr?.matchedQty ?? null,
      matchedUnitPricePaise: mr?.matchedUnitPricePaise ?? null,
      variancePaise: mr?.variancePaise ?? 0,
      matchFlag: mr?.matchFlag ?? 'ok',
      confidence: li.confidence,
    });
  }

  // Auto-create fraudAlerts rows
  for (const alert of fraudResult.alerts) {
    const alertId = generateId('frd');
    await db.insert(schema.fraudAlerts).values({
      id: alertId,
      orgId: tenant.orgId,
      alertType: alert.alertType,
      severity: alert.severity,
      entityType: 'invoice',
      entityId: invId,
      title: alert.title,
      description: alert.description,
      evidenceJson: JSON.stringify(alert.evidence),
      status: 'open',
      createdAt: ts,
    });

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: 'system',
      actorName: 'ProcureFlow AI',
      actorRole: 'system',
      entityType: 'fraud_alert',
      entityId: alertId,
      action: AUDIT_ACTIONS.FRAUD_ALERT_CREATED,
      toStatus: 'open',
      summary: `${alert.title} on ${invoiceNumber}`,
      metadata: { alertType: alert.alertType, severity: alert.severity, invoiceId: invId },
    });
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'invoice',
    entityId: invId,
    action: AUDIT_ACTIONS.INVOICE_EXTRACTED,
    fromStatus: 'uploaded',
    toStatus: status,
    summary: `Extracted ${invoiceNumber} (${vendor.name}) — ${matchResult.matchStatus.replace(/_/g, ' ')}, fraud score ${fraudResult.fraudScore}`,
    metadata: {
      usedAi: aiResult.usedAi,
      model: aiResult.model,
      matchStatus: matchResult.matchStatus,
      fraudScore: fraudResult.fraudScore,
      alertCount: fraudResult.alerts.length,
    },
  });

  if (status === 'flagged') {
    await createNotification(c.env.DB, {
      orgId: tenant.orgId,
      userId: user.id,
      type: hasSeriousAlert ? NOTIFICATION_TYPES.FRAUD_ALERT : NOTIFICATION_TYPES.INVOICE_FLAGGED,
      severity: 'error',
      title: `Invoice flagged: ${invoiceNumber}`,
      message: `${matchResult.summaryText}${fraudResult.alerts.length ? ` · ${fraudResult.alerts.length} fraud alert(s)` : ''}`,
      link: '/invoices',
      entityType: 'invoice',
      entityId: invId,
    });
  }

  return ok(
    c,
    {
      id: invId,
      invoiceNumber,
      vendorId: vendor.id,
      vendorName: vendor.name,
      poId: matchCtx.po?.id ?? null,
      status,
      matchStatus: matchResult.matchStatus,
      totalPaise,
      overallConfidence,
      fraudScore: fraudResult.fraudScore,
      fraudFlags: fraudResult.flags,
      usedAi: aiResult.usedAi,
      model: aiResult.model,
      extractionSource: { usedAi: aiResult.usedAi, model: aiResult.model },
      storageBackend: storage.backend,
      warning: aiResult.warning,
      matchResult,
      fraudAlertsCreated: fraudResult.alerts.length,
    },
    201,
  );
});

const reviewInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80).optional(),
  invoiceDate: z.string().optional(),
  dueDate: z.string().optional(),
  poId: z.string().nullable().optional(),
  grnId: z.string().nullable().optional(),
  extractedBankAccount: z.string().nullable().optional(),
  extractedBankIfsc: z.string().nullable().optional(),
  subtotalPaise: z.number().int().nonnegative().optional(),
  taxPaise: z.number().int().nonnegative().optional(),
  totalPaise: z.number().int().nonnegative().optional(),
  lineItems: z
    .array(
      z.object({
        id: z.string().optional(),
        poItemId: z.string().nullable().optional(),
        description: z.string().min(1).max(300),
        quantity: z.number().int().positive(),
        unitPricePaise: z.number().int().nonnegative(),
        taxRateBps: z.number().int().min(0).max(5000).default(1800),
      }),
    )
    .optional(),
  confirmClean: z.boolean().optional(),
});

operationsRoutes.post(
  '/invoices/:id/review',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const invoiceId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = reviewInvoiceSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid review payload', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const inv = await db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.orgId, tenant.orgId)))
    .get();
  if (!inv) return fail(c, 'NOT_FOUND', 'Invoice not found', 404);
  if (inv.status === 'paid' || inv.status === 'rejected') {
    return fail(c, 'INVALID_STATE', `Cannot review invoice in "${inv.status}" status`, 409);
  }

  const vendor = await db
    .select()
    .from(schema.vendors)
    .where(and(eq(schema.vendors.id, inv.vendorId), eq(schema.vendors.orgId, tenant.orgId)))
    .get();

  const nextPoId = parsed.data.poId !== undefined ? parsed.data.poId : inv.poId;
  const nextGrnId = parsed.data.grnId !== undefined ? parsed.data.grnId : inv.grnId;
  if (parsed.data.poId) {
    const poCheck = await db
      .select({ id: schema.purchaseOrders.id })
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.id, parsed.data.poId), eq(schema.purchaseOrders.orgId, tenant.orgId)))
      .get();
    if (!poCheck) return fail(c, 'NOT_FOUND', 'Selected Purchase Order not found', 404);
  }
  if (parsed.data.grnId) {
    const grnCheck = await db
      .select({ id: schema.goodsReceipts.id })
      .from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.id, parsed.data.grnId), eq(schema.goodsReceipts.orgId, tenant.orgId)))
      .get();
    if (!grnCheck) return fail(c, 'NOT_FOUND', 'Selected Goods Receipt not found', 404);
  }
  const nextInvoiceNumber = parsed.data.invoiceNumber ?? inv.invoiceNumber;
  const nextInvoiceDate =
    normalizeDateString(parsed.data.invoiceDate) ?? inv.invoiceDate;
  const nextDueDate = normalizeDateString(parsed.data.dueDate) ?? inv.dueDate;
  const nextBankAccount =
    parsed.data.extractedBankAccount !== undefined
      ? parsed.data.extractedBankAccount
      : inv.extractedBankAccount;
  const nextBankIfsc =
    parsed.data.extractedBankIfsc !== undefined
      ? parsed.data.extractedBankIfsc
      : inv.extractedBankIfsc;

  let linesToUse = await db
    .select()
    .from(schema.invoiceLineItems)
    .where(eq(schema.invoiceLineItems.invoiceId, inv.id))
    .all();

  if (parsed.data.lineItems && parsed.data.lineItems.length > 0) {
    await db
      .delete(schema.invoiceLineItems)
      .where(eq(schema.invoiceLineItems.invoiceId, inv.id));

    const newLines: (typeof schema.invoiceLineItems.$inferSelect)[] = [];
    for (const li of parsed.data.lineItems) {
      const id = generateId('ili');
      const totalPaise = li.quantity * li.unitPricePaise;
      const row = {
        id,
        invoiceId: inv.id,
        poItemId: li.poItemId ?? null,
        description: li.description,
        sku: null,
        quantity: li.quantity,
        unitPricePaise: li.unitPricePaise,
        taxRateBps: li.taxRateBps,
        totalPaise,
        matchedQty: null,
        matchedUnitPricePaise: null,
        variancePaise: 0,
        matchFlag: 'ok',
        confidence: 1.0,
      };
      await db.insert(schema.invoiceLineItems).values(row);
      newLines.push(row);
    }
    linesToUse = newLines;
  }

  const nextSubtotal = parsed.data.subtotalPaise ?? inv.subtotalPaise;
  const nextTax = parsed.data.taxPaise ?? inv.taxPaise;
  const nextTotal = parsed.data.totalPaise ?? nextSubtotal + nextTax;

  const matchCtx = await loadPoAndGrnMatchContext(c.env.DB, tenant.orgId, nextPoId, nextGrnId);
  const matchResult = computeThreeWayMatch({
    poId: matchCtx.po?.id ?? null,
    poSubtotalPaise: matchCtx.po?.subtotalPaise,
    poItems: matchCtx.matchPoItems,
    grnCount: matchCtx.grns.length,
    grnItems: matchCtx.matchGrnItems,
    invoiceSubtotalPaise: nextSubtotal,
    invoiceLines: linesToUse.map((li) => ({
      id: li.id,
      poItemId: li.poItemId,
      description: li.description,
      sku: li.sku,
      quantity: li.quantity,
      unitPricePaise: li.unitPricePaise,
      taxRateBps: li.taxRateBps,
      totalPaise: li.totalPaise,
    })),
  });

  // Update per-line match flags
  for (let i = 0; i < linesToUse.length; i++) {
    const li = linesToUse[i]!;
    const mr = matchResult.lineResults[i];
    if (mr) {
      await db
        .update(schema.invoiceLineItems)
        .set({
          poItemId: mr.poItemId,
          matchedQty: mr.matchedQty,
          matchedUnitPricePaise: mr.matchedUnitPricePaise,
          variancePaise: mr.variancePaise,
          matchFlag: mr.matchFlag,
        })
        .where(eq(schema.invoiceLineItems.id, li.id));
    }
  }

  const existingInvRows = await db
    .select({
      id: schema.invoices.id,
      invoiceNumber: schema.invoices.invoiceNumber,
      vendorId: schema.invoices.vendorId,
      poId: schema.invoices.poId,
      totalPaise: schema.invoices.totalPaise,
      invoiceDate: schema.invoices.invoiceDate,
      status: schema.invoices.status,
    })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.orgId, tenant.orgId), eq(schema.invoices.vendorId, inv.vendorId)))
    .all();

  const histPrices = await computeHistoricalAvgPrices(c.env.DB, tenant.orgId, inv.vendorId);

  const fraudResult = detectInvoiceFraud({
    invoiceId: inv.id,
    invoiceNumber: nextInvoiceNumber,
    vendorId: inv.vendorId,
    vendorName: vendor?.name ?? 'Vendor',
    poId: matchCtx.po?.id ?? null,
    invoiceDate: nextInvoiceDate,
    totalPaise: nextTotal,
    subtotalPaise: nextSubtotal,
    extractedBankAccount: nextBankAccount,
    extractedBankIfsc: nextBankIfsc,
    vendorBankAccount: vendor?.bankAccountNumber,
    vendorBankIfsc: vendor?.bankIfsc,
    vendorBankVerified: vendor?.bankVerified,
    vendorBankChangedAt: vendor?.bankChangedAt,
    existingInvoices: existingInvRows as ExistingInvoiceRef[],
    matchResult,
    historicalAvgUnitPrices: histPrices,
  });

  const hasSeriousAlert = fraudResult.alerts.some((a) =>
    ['critical', 'high', 'medium'].includes(a.severity),
  );
  let targetStatus: InvoiceStatus = inv.status as InvoiceStatus;
  if (matchResult.matchStatus === 'exact_match' && !hasSeriousAlert) {
    targetStatus = 'matched';
  } else if (parsed.data.confirmClean && !hasSeriousAlert) {
    targetStatus = 'needs_review';
  } else {
    targetStatus = 'flagged';
  }

  if (
    targetStatus !== inv.status &&
    !canTransition(INVOICE_TRANSITIONS, inv.status as InvoiceStatus, targetStatus)
  ) {
    targetStatus = inv.status as InvoiceStatus;
  }

  const ts = nowIso();
  await db
    .update(schema.invoices)
    .set({
      invoiceNumber: nextInvoiceNumber,
      invoiceDate: nextInvoiceDate,
      dueDate: nextDueDate,
      poId: nextPoId,
      grnId: nextGrnId ?? matchCtx.grns[0]?.id ?? null,
      extractedBankAccount: nextBankAccount,
      extractedBankIfsc: nextBankIfsc,
      subtotalPaise: nextSubtotal,
      taxPaise: nextTax,
      totalPaise: nextTotal,
      matchStatus: matchResult.matchStatus,
      matchSummaryJson: JSON.stringify(matchResult),
      fraudScore: fraudResult.fraudScore,
      fraudFlagsJson: JSON.stringify(fraudResult.flags),
      duplicateOfInvoiceId: fraudResult.duplicateOfInvoiceId,
      priceAnomalyFlag: fraudResult.priceAnomalyFlag,
      bankDetailsChangedFlag: fraudResult.bankDetailsChangedFlag,
      status: targetStatus,
      reviewedBy: user.id,
      reviewedAt: ts,
      updatedAt: ts,
    })
    .where(eq(schema.invoices.id, inv.id));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'invoice',
    entityId: inv.id,
    action: AUDIT_ACTIONS.INVOICE_REVIEWED,
    fromStatus: inv.status,
    toStatus: targetStatus,
    summary: `Reviewed ${nextInvoiceNumber} and re-ran 3-way match (${matchResult.matchStatus.replace(/_/g, ' ')})`,
  });

  return ok(c, {
    id: inv.id,
    status: targetStatus,
    matchStatus: matchResult.matchStatus,
    matchResult,
    fraudScore: fraudResult.fraudScore,
    fraudFlags: fraudResult.flags,
  });
});

operationsRoutes.post(
  '/invoices/:id/approve-to-pay',
  requireRoles('finance', 'admin'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const invoiceId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { overrideReason?: string };
    const overrideReason = body?.overrideReason?.trim();

    const db = getDb(c.env.DB);
    const inv = await db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.orgId, tenant.orgId)))
      .get();

    if (!inv) return fail(c, 'NOT_FOUND', 'Invoice not found', 404);

    if (!canTransition(INVOICE_TRANSITIONS, inv.status as InvoiceStatus, 'approved_to_pay')) {
      return fail(
        c,
        'INVALID_TRANSITION',
        `Cannot approve invoice from "${inv.status}" to "approved_to_pay"`,
        409,
      );
    }

    // Refuse if unresolved critical duplicate alert unless explicit overrideReason provided
    const criticalDuplicates = await db
      .select()
      .from(schema.fraudAlerts)
      .where(
        and(
          eq(schema.fraudAlerts.orgId, tenant.orgId),
          eq(schema.fraudAlerts.entityType, 'invoice'),
          eq(schema.fraudAlerts.entityId, inv.id),
          eq(schema.fraudAlerts.alertType, 'duplicate_invoice'),
          eq(schema.fraudAlerts.severity, 'critical'),
          inArray(schema.fraudAlerts.status, ['open', 'investigating']),
        ),
      )
      .all();

    if (criticalDuplicates.length > 0 && (!overrideReason || overrideReason.length < 5)) {
      return fail(
        c,
        'DUPLICATE_INVOICE_BLOCKED',
        'Unresolved critical duplicate invoice alert blocks approval. Resolve the alert or provide an explicit overrideReason (min 5 chars).',
        409,
        { alertIds: criticalDuplicates.map((a) => a.id) },
      );
    }

    const ts = nowIso();
    await db
      .update(schema.invoices)
      .set({
        status: 'approved_to_pay',
        reviewedBy: user.id,
        reviewedAt: ts,
        updatedAt: ts,
      })
      .where(eq(schema.invoices.id, inv.id));

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'invoice',
      entityId: inv.id,
      action: AUDIT_ACTIONS.INVOICE_APPROVED,
      fromStatus: inv.status,
      toStatus: 'approved_to_pay',
      summary: overrideReason
        ? `Approved ${inv.invoiceNumber} to pay with override: ${overrideReason}`
        : `Approved ${inv.invoiceNumber} for payment`,
      metadata: overrideReason ? { overrideReason, duplicateAlertIds: criticalDuplicates.map((a) => a.id) } : {},
    });

    return ok(c, {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      status: 'approved_to_pay',
      overridden: Boolean(overrideReason && criticalDuplicates.length > 0),
    });
  },
);

operationsRoutes.post(
  '/invoices/:id/mark-paid',
  requireRoles('finance', 'admin'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const invoiceId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { paymentRef?: string };
    const paymentRef = body?.paymentRef?.trim() || generateDocNumber('UTR');

    const db = getDb(c.env.DB);
    const inv = await db
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.orgId, tenant.orgId)))
      .get();

    if (!inv) return fail(c, 'NOT_FOUND', 'Invoice not found', 404);

    if (!canTransition(INVOICE_TRANSITIONS, inv.status as InvoiceStatus, 'paid')) {
      return fail(
        c,
        'INVALID_TRANSITION',
        `Cannot mark invoice as paid from "${inv.status}" status. Approve to pay first.`,
        409,
      );
    }

    const ts = nowIso();
    await db
      .update(schema.invoices)
      .set({
        status: 'paid',
        paidAt: ts,
        paymentRef,
        updatedAt: ts,
      })
      .where(eq(schema.invoices.id, inv.id));

    // Update department budget spentPaise (most recent active budget row)
    const budget = await db
      .select()
      .from(schema.budgets)
      .where(
        and(
          eq(schema.budgets.orgId, tenant.orgId),
          eq(schema.budgets.departmentId, inv.departmentId),
        ),
      )
      .orderBy(desc(schema.budgets.updatedAt))
      .get();

    if (budget) {
      await db
        .update(schema.budgets)
        .set({
          spentPaise: budget.spentPaise + inv.totalPaise,
          updatedAt: ts,
        })
        .where(eq(schema.budgets.id, budget.id));
    }

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'invoice',
      entityId: inv.id,
      action: AUDIT_ACTIONS.INVOICE_PAID,
      fromStatus: inv.status,
      toStatus: 'paid',
      summary: `Marked ${inv.invoiceNumber} as paid (Ref: ${paymentRef})`,
      metadata: { paymentRef, totalPaise: inv.totalPaise, budgetId: budget?.id ?? null },
    });

    return ok(c, {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      status: 'paid',
      paidAt: ts,
      paymentRef,
      budgetUpdated: Boolean(budget),
    });
  },
);

operationsRoutes.get('/invoices/:id/document', async (c) => {
  const tenant = c.get('tenant')!;
  const invoiceId = c.req.param('id');
  const db = getDb(c.env.DB);

  const inv = await db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.orgId, tenant.orgId)))
    .get();

  if (!inv) return fail(c, 'NOT_FOUND', 'Invoice not found', 404);

  // Enforce role-based access on invoice documents
  if (
    tenant.role === 'vendor' &&
    (!tenant.vendorId || inv.vendorId !== tenant.vendorId)
  ) {
    return fail(c, 'FORBIDDEN', 'You do not have permission to view this invoice document', 403);
  }
  if (!['admin', 'finance', 'manager', 'warehouse', 'vendor'].includes(tenant.role)) {
    return fail(c, 'FORBIDDEN', 'Your role cannot download invoice documents', 403);
  }

  if (inv.fileKey) {
    const obj = await getStorage(c.env).get(inv.fileKey).catch(() => null);
    if (obj) {
      return new Response(obj.body, {
        status: 200,
        headers: {
          'Content-Type': obj.contentType || inv.fileMimeType || 'text/plain; charset=utf-8',
          'Content-Disposition': `inline; filename="${(inv.fileName ?? `${inv.invoiceNumber}.txt`).replace(/"/g, '')}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        },
      });
    }
  }

  const previewText =
    inv.ocrText ||
    [
      `TAX INVOICE: ${inv.invoiceNumber}`,
      `Date: ${inv.invoiceDate}   Due: ${inv.dueDate}`,
      `Subtotal: INR ${(inv.subtotalPaise / 100).toFixed(2)}`,
      `GST/Tax: INR ${(inv.taxPaise / 100).toFixed(2)}`,
      `Total: INR ${(inv.totalPaise / 100).toFixed(2)}`,
    ].join('\n');

  return new Response(previewText, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
});

// ============================================================
// 4. FRAUD ALERTS
// ============================================================

operationsRoutes.get(
  '/fraud-alerts',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const statusFilter = c.req.query('status');
  const severityFilter = c.req.query('severity');
  const typeFilter = c.req.query('alertType');
  const db = getDb(c.env.DB);

  const allOrgAlerts = await db
    .select()
    .from(schema.fraudAlerts)
    .where(eq(schema.fraudAlerts.orgId, tenant.orgId))
    .orderBy(desc(schema.fraudAlerts.createdAt))
    .all();

  // KPI counts across org
  const openAlerts = allOrgAlerts.filter((a) => a.status === 'open' || a.status === 'investigating');
  const kpis = {
    totalOpen: openAlerts.length,
    critical: openAlerts.filter((a) => a.severity === 'critical').length,
    high: openAlerts.filter((a) => a.severity === 'high').length,
    medium: openAlerts.filter((a) => a.severity === 'medium').length,
    low: openAlerts.filter((a) => a.severity === 'low').length,
    resolved: allOrgAlerts.filter((a) => a.status === 'resolved' || a.status === 'false_positive').length,
  };

  // Enrich entity labels
  const invoiceIds = allOrgAlerts
    .filter((a) => a.entityType === 'invoice')
    .map((a) => a.entityId);
  const poIds = allOrgAlerts
    .filter((a) => a.entityType === 'purchase_order')
    .map((a) => a.entityId);

  const [invRefs, poRefs] = await Promise.all([
    invoiceIds.length
      ? db
          .select({ id: schema.invoices.id, invoiceNumber: schema.invoices.invoiceNumber })
          .from(schema.invoices)
          .where(and(eq(schema.invoices.orgId, tenant.orgId), inArray(schema.invoices.id, invoiceIds)))
          .all()
      : Promise.resolve([]),
    poIds.length
      ? db
          .select({ id: schema.purchaseOrders.id, poNumber: schema.purchaseOrders.poNumber })
          .from(schema.purchaseOrders)
          .where(and(eq(schema.purchaseOrders.orgId, tenant.orgId), inArray(schema.purchaseOrders.id, poIds)))
          .all()
      : Promise.resolve([]),
  ]);

  const invMap = new Map(invRefs.map((i) => [i.id, i.invoiceNumber]));
  const poMap = new Map(poRefs.map((p) => [p.id, p.poNumber]));

  const filtered = allOrgAlerts
    .filter((a) => {
      if (statusFilter && statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (severityFilter && severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (typeFilter && typeFilter !== 'all' && a.alertType !== typeFilter) return false;
      return true;
    })
    .map((a) => ({
      ...a,
      entityLabel:
        a.entityType === 'invoice'
          ? (invMap.get(a.entityId) ?? a.entityId)
          : a.entityType === 'purchase_order'
            ? (poMap.get(a.entityId) ?? a.entityId)
            : a.entityId,
      evidence: (() => {
        try {
          return JSON.parse(a.evidenceJson || '{}') as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
    }));

  return ok(c, { alerts: filtered, kpis });
});

const resolveFraudAlertSchema = z.object({
  status: z.enum(['investigating', 'resolved', 'false_positive']),
  note: z.string().max(1000).optional(),
});

operationsRoutes.post(
  '/fraud-alerts/:id/resolve',
  requireRoles('admin', 'finance'),
  async (c) => {
    const tenant = c.get('tenant')!;
    const user = c.get('user')!;
    const alertId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = resolveFraudAlertSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 'VALIDATION_ERROR', 'Invalid resolution status', 400, parsed.error.flatten());
    }

    const db = getDb(c.env.DB);
    const alert = await db
      .select()
      .from(schema.fraudAlerts)
      .where(and(eq(schema.fraudAlerts.id, alertId), eq(schema.fraudAlerts.orgId, tenant.orgId)))
      .get();

    if (!alert) return fail(c, 'NOT_FOUND', 'Fraud alert not found', 404);

    const ts = nowIso();
    const isTerminal = parsed.data.status === 'resolved' || parsed.data.status === 'false_positive';
    await db
      .update(schema.fraudAlerts)
      .set({
        status: parsed.data.status,
        resolvedBy: isTerminal ? user.id : alert.resolvedBy,
        resolvedAt: isTerminal ? ts : alert.resolvedAt,
      })
      .where(eq(schema.fraudAlerts.id, alert.id));

    await logAudit(c.env.DB, {
      orgId: tenant.orgId,
      actorId: user.id,
      actorName: user.name,
      actorRole: tenant.role,
      entityType: 'fraud_alert',
      entityId: alert.id,
      action: AUDIT_ACTIONS.FRAUD_ALERT_RESOLVED,
      fromStatus: alert.status,
      toStatus: parsed.data.status,
      summary: `Marked fraud alert "${alert.title}" as ${parsed.data.status.replace(/_/g, ' ')}`,
      metadata: parsed.data.note ? { note: parsed.data.note } : {},
    });

    return ok(c, {
      id: alert.id,
      status: parsed.data.status,
      resolvedBy: isTerminal ? user.id : alert.resolvedBy,
      resolvedAt: isTerminal ? ts : alert.resolvedAt,
    });
  },
);

// ============================================================
// 5. RETURNS & DISPUTES
// ============================================================

operationsRoutes.get(
  '/disputes',
  requireRoles('admin', 'finance', 'manager', 'warehouse', 'vendor'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const isVendor = tenant.role === 'vendor';
  if (isVendor && !tenant.vendorId) {
    return ok(c, []);
  }
  const statusFilter = c.req.query('status');
  const db = getDb(c.env.DB);

  const conditions = [eq(schema.returnsDisputes.orgId, tenant.orgId)];
  if (isVendor && tenant.vendorId) {
    conditions.push(eq(schema.returnsDisputes.vendorId, tenant.vendorId));
  }
  if (statusFilter && statusFilter !== 'all') {
    conditions.push(eq(schema.returnsDisputes.status, statusFilter));
  }

  const cases = await db
    .select({
      id: schema.returnsDisputes.id,
      caseNumber: schema.returnsDisputes.caseNumber,
      type: schema.returnsDisputes.type,
      invoiceId: schema.returnsDisputes.invoiceId,
      invoiceNumber: schema.invoices.invoiceNumber,
      poId: schema.returnsDisputes.poId,
      poNumber: schema.purchaseOrders.poNumber,
      grnId: schema.returnsDisputes.grnId,
      grnNumber: schema.goodsReceipts.grnNumber,
      vendorId: schema.returnsDisputes.vendorId,
      vendorName: schema.vendors.name,
      openedBy: schema.returnsDisputes.openedBy,
      assignedTo: schema.returnsDisputes.assignedTo,
      status: schema.returnsDisputes.status,
      amountPaise: schema.returnsDisputes.amountPaise,
      creditNoteNumber: schema.returnsDisputes.creditNoteNumber,
      creditIssuedPaise: schema.returnsDisputes.creditIssuedPaise,
      reason: schema.returnsDisputes.reason,
      nextFollowUpAt: schema.returnsDisputes.nextFollowUpAt,
      followUpCount: schema.returnsDisputes.followUpCount,
      resolutionNotes: schema.returnsDisputes.resolutionNotes,
      resolvedAt: schema.returnsDisputes.resolvedAt,
      createdAt: schema.returnsDisputes.createdAt,
      updatedAt: schema.returnsDisputes.updatedAt,
    })
    .from(schema.returnsDisputes)
    .innerJoin(schema.vendors, eq(schema.returnsDisputes.vendorId, schema.vendors.id))
    .leftJoin(schema.invoices, eq(schema.returnsDisputes.invoiceId, schema.invoices.id))
    .leftJoin(schema.purchaseOrders, eq(schema.returnsDisputes.poId, schema.purchaseOrders.id))
    .leftJoin(schema.goodsReceipts, eq(schema.returnsDisputes.grnId, schema.goodsReceipts.id))
    .where(and(...conditions))
    .orderBy(desc(schema.returnsDisputes.createdAt))
    .all();

  if (cases.length === 0) return ok(c, []);

  const followUps = await db
    .select({
      id: schema.disputeFollowUps.id,
      caseId: schema.disputeFollowUps.caseId,
      actorId: schema.disputeFollowUps.actorId,
      actorName: schema.users.name,
      note: schema.disputeFollowUps.note,
      channel: schema.disputeFollowUps.channel,
      createdAt: schema.disputeFollowUps.createdAt,
    })
    .from(schema.disputeFollowUps)
    .leftJoin(schema.users, eq(schema.disputeFollowUps.actorId, schema.users.id))
    .where(
      inArray(
        schema.disputeFollowUps.caseId,
        cases.map((cs) => cs.id),
      ),
    )
    .orderBy(asc(schema.disputeFollowUps.createdAt))
    .all();

  const followUpsByCase = new Map<string, typeof followUps>();
  for (const fu of followUps) {
    const arr = followUpsByCase.get(fu.caseId) ?? [];
    arr.push(fu);
    followUpsByCase.set(fu.caseId, arr);
  }

  const today = new Date().toISOString().slice(0, 10);

  return ok(
    c,
    cases.map((cs) => ({
      ...cs,
      followUps: followUpsByCase.get(cs.id) ?? [],
      isOverdueFollowUp:
        Boolean(cs.nextFollowUpAt) &&
        !['credit_issued', 'closed'].includes(cs.status) &&
        cs.nextFollowUpAt!.slice(0, 10) < today,
    })),
  );
});

operationsRoutes.post(
  '/disputes',
  requireRoles('admin', 'finance', 'manager', 'warehouse'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createDisputeSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid dispute payload', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const vendor = await db
    .select({ id: schema.vendors.id, name: schema.vendors.name })
    .from(schema.vendors)
    .where(and(eq(schema.vendors.id, parsed.data.vendorId), eq(schema.vendors.orgId, tenant.orgId)))
    .get();
  if (!vendor) return fail(c, 'NOT_FOUND', 'Vendor not found', 404);

  if (parsed.data.invoiceId) {
    const inv = await db
      .select({ id: schema.invoices.id, vendorId: schema.invoices.vendorId })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.id, parsed.data.invoiceId), eq(schema.invoices.orgId, tenant.orgId)))
      .get();
    if (!inv) return fail(c, 'NOT_FOUND', 'Linked invoice not found', 404);
    if (inv.vendorId !== vendor.id) {
      return fail(c, 'VENDOR_MISMATCH', 'Invoice does not belong to selected vendor', 400);
    }
  }
  if (parsed.data.poId) {
    const po = await db
      .select({ id: schema.purchaseOrders.id, vendorId: schema.purchaseOrders.vendorId })
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.id, parsed.data.poId), eq(schema.purchaseOrders.orgId, tenant.orgId)))
      .get();
    if (!po) return fail(c, 'NOT_FOUND', 'Linked purchase order not found', 404);
    if (po.vendorId !== vendor.id) {
      return fail(c, 'VENDOR_MISMATCH', 'Purchase order does not belong to selected vendor', 400);
    }
  }
  if (parsed.data.grnId) {
    const grn = await db
      .select({ id: schema.goodsReceipts.id, vendorId: schema.goodsReceipts.vendorId })
      .from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.id, parsed.data.grnId), eq(schema.goodsReceipts.orgId, tenant.orgId)))
      .get();
    if (!grn) return fail(c, 'NOT_FOUND', 'Linked goods receipt not found', 404);
    if (grn.vendorId !== vendor.id) {
      return fail(c, 'VENDOR_MISMATCH', 'Goods receipt does not belong to selected vendor', 400);
    }
  }

  const ts = nowIso();
  const id = generateId('dsp');
  const caseNumber = generateDocNumber('DSP');

  await db.insert(schema.returnsDisputes).values({
    id,
    orgId: tenant.orgId,
    caseNumber,
    type: parsed.data.type,
    invoiceId: parsed.data.invoiceId ?? null,
    poId: parsed.data.poId ?? null,
    grnId: parsed.data.grnId ?? null,
    vendorId: vendor.id,
    openedBy: user.id,
    assignedTo: user.id,
    status: 'open',
    amountPaise: parsed.data.amountPaise,
    reason: parsed.data.reason,
    nextFollowUpAt: normalizeDateString(parsed.data.nextFollowUpAt) ?? null,
    followUpCount: 0,
    createdAt: ts,
    updatedAt: ts,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'dispute',
    entityId: id,
    action: AUDIT_ACTIONS.DISPUTE_OPENED,
    toStatus: 'open',
    summary: `Opened ${caseNumber} (${parsed.data.type}) with ${vendor.name}`,
    metadata: { amountPaise: parsed.data.amountPaise, invoiceId: parsed.data.invoiceId },
  });

  await createNotification(c.env.DB, {
    orgId: tenant.orgId,
    userId: user.id,
    type: NOTIFICATION_TYPES.DISPUTE_UPDATE,
    severity: 'warning',
    title: `Dispute opened: ${caseNumber}`,
    message: `${parsed.data.type} claim against ${vendor.name}: ${parsed.data.reason}`,
    link: '/disputes',
    entityType: 'dispute',
    entityId: id,
  });

  return ok(c, { id, caseNumber, status: 'open', vendorName: vendor.name }, 201);
});

operationsRoutes.patch(
  '/disputes/:id',
  requireRoles('admin', 'finance', 'manager'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const caseId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = updateDisputeSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid dispute update', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(schema.returnsDisputes)
    .where(and(eq(schema.returnsDisputes.id, caseId), eq(schema.returnsDisputes.orgId, tenant.orgId)))
    .get();
  if (!existing) return fail(c, 'NOT_FOUND', 'Dispute case not found', 404);

  const nextStatus = (parsed.data.status ?? existing.status) as DisputeStatus;
  if (
    parsed.data.status &&
    parsed.data.status !== existing.status &&
    !canTransition(DISPUTE_TRANSITIONS, existing.status as DisputeStatus, nextStatus)
  ) {
    return fail(
      c,
      'INVALID_TRANSITION',
      `Cannot transition dispute from "${existing.status}" to "${nextStatus}"`,
      409,
    );
  }

  const ts = nowIso();
  const creditIssued =
    parsed.data.creditIssuedPaise !== undefined && parsed.data.creditIssuedPaise !== null
      ? parsed.data.creditIssuedPaise
      : existing.creditIssuedPaise;
  const creditNoteNumber =
    parsed.data.creditNoteNumber !== undefined
      ? parsed.data.creditNoteNumber
      : existing.creditNoteNumber;
  const isResolved = nextStatus === 'credit_issued' || nextStatus === 'closed';

  await db
    .update(schema.returnsDisputes)
    .set({
      status: nextStatus,
      creditNoteNumber,
      creditIssuedPaise: creditIssued,
      resolutionNotes:
        parsed.data.resolutionNotes !== undefined
          ? parsed.data.resolutionNotes
          : existing.resolutionNotes,
      nextFollowUpAt:
        parsed.data.nextFollowUpAt !== undefined
          ? normalizeDateString(parsed.data.nextFollowUpAt)
          : existing.nextFollowUpAt,
      resolvedAt: isResolved ? (existing.resolvedAt ?? ts) : existing.resolvedAt,
      updatedAt: ts,
    })
    .where(eq(schema.returnsDisputes.id, existing.id));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'dispute',
    entityId: existing.id,
    action:
      creditNoteNumber && nextStatus === 'credit_issued'
        ? AUDIT_ACTIONS.DISPUTE_CREDIT_ISSUED
        : AUDIT_ACTIONS.DISPUTE_FOLLOWUP,
    fromStatus: existing.status,
    toStatus: nextStatus,
    summary: creditNoteNumber
      ? `Updated ${existing.caseNumber} to ${nextStatus} (CN: ${creditNoteNumber})`
      : `Updated ${existing.caseNumber} status to ${nextStatus}`,
  });

  return ok(c, {
    id: existing.id,
    caseNumber: existing.caseNumber,
    status: nextStatus,
    creditNoteNumber,
    creditIssuedPaise: creditIssued,
    resolvedAt: isResolved ? (existing.resolvedAt ?? ts) : existing.resolvedAt,
  });
});

const followUpSchema = z.object({
  note: z.string().trim().min(2).max(1500),
  channel: z.enum(['internal', 'email', 'telegram']).default('internal'),
  nextFollowUpAt: z.string().optional().nullable(),
});

operationsRoutes.post(
  '/disputes/:id/follow-up',
  requireRoles('admin', 'finance', 'manager', 'warehouse', 'vendor'),
  async (c) => {
  const tenant = c.get('tenant')!;
  const isVendor = tenant.role === 'vendor';
  const user = c.get('user')!;
  const caseId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = followUpSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid follow-up payload', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(schema.returnsDisputes)
    .where(and(eq(schema.returnsDisputes.id, caseId), eq(schema.returnsDisputes.orgId, tenant.orgId)))
    .get();
  if (!existing) return fail(c, 'NOT_FOUND', 'Dispute case not found', 404);
  if (isVendor && (!tenant.vendorId || existing.vendorId !== tenant.vendorId)) {
    return fail(c, 'NOT_FOUND', 'Dispute case not found', 404);
  }

  const ts = nowIso();
  const followUpId = generateId('dfu');
  await db.insert(schema.disputeFollowUps).values({
    id: followUpId,
    caseId: existing.id,
    actorId: user.id,
    note: parsed.data.note,
    channel: parsed.data.channel,
    createdAt: ts,
  });

  const nextCount = existing.followUpCount + 1;
  const nextDate =
    parsed.data.nextFollowUpAt !== undefined
      ? normalizeDateString(parsed.data.nextFollowUpAt)
      : existing.nextFollowUpAt;

  await db
    .update(schema.returnsDisputes)
    .set({
      followUpCount: nextCount,
      nextFollowUpAt: nextDate,
      updatedAt: ts,
    })
    .where(eq(schema.returnsDisputes.id, existing.id));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'dispute',
    entityId: existing.id,
    action: AUDIT_ACTIONS.DISPUTE_FOLLOWUP,
    summary: `Added follow-up #${nextCount} on ${existing.caseNumber} via ${parsed.data.channel}`,
  });

  return ok(
    c,
    {
      id: followUpId,
      caseId: existing.id,
      actorId: user.id,
      actorName: user.name,
      note: parsed.data.note,
      channel: parsed.data.channel,
      createdAt: ts,
      followUpCount: nextCount,
      nextFollowUpAt: nextDate,
    },
    201,
  );
});
