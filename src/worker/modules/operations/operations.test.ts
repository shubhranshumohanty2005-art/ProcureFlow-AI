import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Role } from '@shared/constants.ts';
import type { AppEnv, Env } from '../../env.ts';
import { operationsRoutes } from './routes.ts';
import {
  computeThreeWayMatch,
  detectInvoiceFraud,
  parseInvoiceFallback,
  type ExistingInvoiceRef,
  type MatchPoItem,
} from './service.ts';

// ============================================================
// Lightweight node:sqlite -> D1Database adapter for route tests
// ============================================================

function createTestD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  for (const file of fs.readdirSync(migrationsDir).sort()) {
    if (file.endsWith('.sql')) {
      sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
  }

  function makeStatement(sql: string, params: unknown[] = []) {
    return {
      bind(...nextParams: unknown[]) {
        return makeStatement(sql, nextParams);
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...(params as never[])) as Record<string, unknown>[];
        return { success: true, results, meta: {} };
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(sql);
        const row = (stmt.get(...(params as never[])) as Record<string, unknown> | undefined) ?? null;
        if (!row) return null;
        return (colName ? row[colName] : row) as T;
      },
      async raw() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...(params as never[])) as Record<string, unknown>[];
        return rows.map((r) => Object.values(r));
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...(params as never[]));
        return {
          success: true,
          results: [],
          meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
        };
      },
    };
  }

  return {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: { all: () => Promise<unknown> }[]) {
      const out = [];
      for (const s of statements) out.push(await s.all());
      return out;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 0, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;
}

interface TestActor {
  userId: string;
  name: string;
  email: string;
  orgId: string;
  role: Role;
  departmentId?: string | null;
  vendorId?: string | null;
}

function createTestApp(db: D1Database, actor: TestActor) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'req_test');
    c.set('user', {
      id: actor.userId,
      firebaseUid: null,
      email: actor.email,
      name: actor.name,
      avatarUrl: null,
      emailVerified: true,
      telegramChatId: null,
    });
    c.set('tenant', {
      orgId: actor.orgId,
      orgName: `Org ${actor.orgId}`,
      orgSlug: actor.orgId,
      role: actor.role,
      departmentId: actor.departmentId ?? null,
      vendorId: actor.vendorId ?? null,
    });
    await next();
  });
  app.route('/operations', operationsRoutes);
  const env = {
    DB: db,
    ENVIRONMENT: 'test',
    DEMO_MODE: 'false',
    STORAGE_BACKEND: 'memory',
  } as unknown as Env;
  return {
    request: (url: string, init?: RequestInit) => app.request(url, init, env),
    env,
  };
}

async function seedFixtures(db: D1Database) {
  const ts = '2026-12-10T10:00:00.000Z';
  await db.exec(`
    INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES
      ('org_a', 'Alpha Corp', 'alpha-corp', '${ts}', '${ts}'),
      ('org_b', 'Beta Corp', 'beta-corp', '${ts}', '${ts}'),
      ('org_empty', 'Empty Corp', 'empty-corp', '${ts}', '${ts}');

    INSERT INTO departments (id, org_id, name, code, created_at) VALUES
      ('dept_a', 'org_a', 'IT', 'IT', '${ts}'),
      ('dept_b', 'org_b', 'Ops', 'OPS', '${ts}');

    INSERT INTO users (id, email, name, created_at, updated_at) VALUES
      ('u_admin_a', 'admin@alpha.test', 'Admin A', '${ts}', '${ts}'),
      ('u_fin_a', 'fin@alpha.test', 'Finance A', '${ts}', '${ts}'),
      ('u_wh_a', 'wh@alpha.test', 'Warehouse A', '${ts}', '${ts}'),
      ('u_emp_a', 'emp@alpha.test', 'Employee A', '${ts}', '${ts}'),
      ('u_vnd_a1', 'v1@alpha.test', 'Vendor 1', '${ts}', '${ts}'),
      ('u_admin_b', 'admin@beta.test', 'Admin B', '${ts}', '${ts}');

    INSERT INTO budgets (id, org_id, department_id, fiscal_year, period, period_key, allocated_paise, committed_paise, spent_paise, alert_threshold_pct, updated_at) VALUES
      ('bgt_a', 'org_a', 'dept_a', 'FY26', 'quarterly', 'FY26-Q3', 100000000, 0, 0, 80, '${ts}');

    INSERT INTO vendors (id, org_id, code, name, contact_name, email, gstin, category, bank_account_number, bank_ifsc, bank_verified, payment_terms_days, created_at, updated_at) VALUES
      ('vnd_a1', 'org_a', 'V-A1', 'Northstar Supply Pvt Ltd', 'Contact 1', 'v1@northstar.test', '29AABCN1122K1Z9', 'IT Hardware', '50200011112222', 'HDFC0001234', 1, 30, '${ts}', '${ts}'),
      ('vnd_a2', 'org_a', 'V-A2', 'Meridian Freight LLP', 'Contact 2', 'v2@meridian.test', '29AABCM3344K1Z1', 'Logistics', '50200033334444', 'ICIC0005678', 1, 30, '${ts}', '${ts}'),
      ('vnd_b1', 'org_b', 'V-B1', 'Beta Vendor Ltd', 'Contact B', 'vb@beta.test', '27AABCB5566K1Z2', 'Office Supplies', '50200055556666', 'SBIN0001111', 1, 30, '${ts}', '${ts}');

    INSERT INTO inventory_items (id, org_id, sku, name, category, unit, current_stock, reorder_point, reorder_qty, unit_cost_paise, department_id, preferred_vendor_id, spare_stock_flag, updated_at) VALUES
      ('item_a1', 'org_a', 'SKU-LAP-1', 'Workstation Laptop', 'IT Hardware', 'units', 2, 5, 10, 10000000, 'dept_a', 'vnd_a1', 0, '${ts}'),
      ('item_b1', 'org_b', 'SKU-BETA-1', 'Beta Paper', 'Office Supplies', 'reams', 3, 10, 20, 50000, 'dept_b', 'vnd_b1', 0, '${ts}');

    INSERT INTO purchase_orders (id, org_id, po_number, vendor_id, department_id, buyer_id, status, subtotal_paise, tax_paise, total_paise, created_at, updated_at) VALUES
      ('po_a1', 'org_a', 'PO-2026-1001', 'vnd_a1', 'dept_a', 'u_admin_a', 'issued', 30000000, 5400000, 35400000, '${ts}', '${ts}'),
      ('po_a2', 'org_a', 'PO-2026-1002', 'vnd_a2', 'dept_a', 'u_admin_a', 'issued', 10000000, 1800000, 11800000, '${ts}', '${ts}'),
      ('po_b1', 'org_b', 'PO-2026-9001', 'vnd_b1', 'dept_b', 'u_admin_b', 'issued', 5000000, 900000, 5900000, '${ts}', '${ts}');

    INSERT INTO purchase_order_items (id, po_id, inventory_item_id, item_name, sku, quantity, received_quantity, unit, unit_price_paise, tax_rate_bps, total_paise) VALUES
      ('poi_a1', 'po_a1', 'item_a1', 'Workstation Laptop', 'SKU-LAP-1', 3, 0, 'units', 10000000, 1800, 30000000),
      ('poi_a2', 'po_a2', NULL, 'Freight Service', NULL, 10, 0, 'trips', 1000000, 1800, 10000000),
      ('poi_b1', 'po_b1', 'item_b1', 'Beta Paper', 'SKU-BETA-1', 10, 0, 'reams', 500000, 1800, 5000000);
  `);
}

// ============================================================
// Unit Tests: Service Layer
// ============================================================

describe('parseInvoiceFallback (deterministic regex parser)', () => {
  it('extracts Indian GST tax invoice fields and pipe-delimited line items', () => {
    const raw = `
      TAX INVOICE
      Vendor: TechCore Systems Pvt Ltd
      GSTIN: 29AABCT1122K1Z9
      Invoice No: INV-TC-2026-410
      Invoice Date: 12/12/2026
      Due Date: 11/01/2027
      PO Reference: PO-2026-0202
      Account No: 50200048192011
      IFSC: HDFC0001234

      Item | Qty | Unit Price | Amount
      Workstation Laptop Bundle | 3 | 160000 | 480000

      Subtotal: INR 4,80,000
      GST (18%): INR 86,400
      Grand Total: INR 5,66,400
    `;

    const result = parseInvoiceFallback(raw);
    expect(result.invoiceNumber).toBe('INV-TC-2026-410');
    expect(result.vendorName).toBe('TechCore Systems Pvt Ltd');
    expect(result.vendorGstin).toBe('29AABCT1122K1Z9');
    expect(result.invoiceDate).toBe('2026-12-12');
    expect(result.dueDate).toBe('2027-01-11');
    expect(result.bankAccountNumber).toBe('50200048192011');
    expect(result.bankIfsc).toBe('HDFC0001234');
    expect(result.subtotalRupees).toBe(480000);
    expect(result.taxRupees).toBe(86400);
    expect(result.totalRupees).toBe(566400);
    expect(result.lineItems).toHaveLength(1);
    expect(result.lineItems[0]?.quantity).toBe(3);
    expect(result.lineItems[0]?.unitPriceRupees).toBe(160000);
    expect(result.lineItems[0]?.taxRatePct).toBe(18);
    expect(result.confidence.overall).toBeGreaterThan(0.8);
  });

  it('parses multiplication-style line items, detects GST rate, and reports 0 confidence for absent fields', () => {
    const raw = `
      From: OfficeSphere India
      Bill No: OS-9981
      Dated: 2026-12-10
      1. HP LaserJet 58X Toner - 10 x ₹6,800 = ₹68,000
      GST (12%): ₹8,160
    `;

    const result = parseInvoiceFallback(raw);
    expect(result.invoiceNumber).toBe('OS-9981');
    expect(result.lineItems).toHaveLength(1);
    expect(result.lineItems[0]?.quantity).toBe(10);
    expect(result.lineItems[0]?.taxRatePct).toBe(12);
    expect(result.lineItems[0]?.totalRupees).toBe(68000);
    expect(result.subtotalRupees).toBe(68000);
    expect(result.taxRupees).toBe(8160);
    expect(result.totalRupees).toBe(76160);
    expect(result.confidence.bankDetails).toBe(0);
  });

  it('reports zero confidence across missing fields instead of faking scores', () => {
    const result = parseInvoiceFallback('TAX INVOICE');
    expect(result.invoiceNumber).toBeNull();
    expect(result.confidence.invoiceNumber).toBe(0);
    expect(result.confidence.vendorName).toBe(0);
    expect(result.confidence.dates).toBe(0);
    expect(result.confidence.totals).toBe(0);
    expect(result.confidence.bankDetails).toBe(0);
    expect(result.confidence.overall).toBe(0);
  });
});

describe('computeThreeWayMatch', () => {
  const basePoItem: MatchPoItem = {
    id: 'poi_1',
    itemName: 'Workstation Laptop Bundle',
    sku: 'LAP-WS-01',
    quantity: 3,
    receivedQuantity: 3,
    unitPricePaise: 16_000_000,
    taxRateBps: 1800,
  };

  it('returns exact_match when PO, GRN accepted qty, and Invoice align', () => {
    const res = computeThreeWayMatch({
      poId: 'po_202',
      poItems: [basePoItem],
      grnCount: 1,
      grnItems: [
        { poItemId: 'poi_1', orderedQty: 3, receivedQty: 3, acceptedQty: 3, rejectedQty: 0, condition: 'good' },
      ],
      invoiceSubtotalPaise: 48_000_000,
      invoiceLines: [
        { description: 'Workstation Laptop Bundle', quantity: 3, unitPricePaise: 16_000_000, totalPaise: 48_000_000 },
      ],
    });

    expect(res.matchStatus).toBe('exact_match');
    expect(res.totalVariancePaise).toBe(0);
    expect(res.qtyMismatchCount).toBe(0);
    expect(res.priceMismatchCount).toBe(0);
    expect(res.lineResults[0]?.matchFlag).toBe('ok');
  });

  it('flags qty_mismatch when invoiced quantity exceeds GRN accepted quantity', () => {
    const res = computeThreeWayMatch({
      poId: 'po_203',
      poItems: [{ ...basePoItem, quantity: 10, receivedQuantity: 7, unitPricePaise: 950_000 }],
      grnCount: 1,
      grnItems: [
        { poItemId: 'poi_1', orderedQty: 10, receivedQty: 8, acceptedQty: 7, rejectedQty: 1, condition: 'damaged' },
      ],
      invoiceSubtotalPaise: 9_500_000,
      invoiceLines: [
        { description: 'Workstation Laptop Bundle', quantity: 10, unitPricePaise: 950_000, totalPaise: 9_500_000 },
      ],
    });

    expect(res.matchStatus).toBe('qty_mismatch');
    expect(res.qtyMismatchCount).toBe(1);
    expect(res.totalVariancePaise).toBe(2_850_000);
    expect(res.lineResults[0]?.matchFlag).toBe('qty_mismatch');
  });

  it('flags qty_mismatch on header-only invoice exceeding accepted GRN value', () => {
    const res = computeThreeWayMatch({
      poId: 'po_203',
      poItems: [{ ...basePoItem, quantity: 3, receivedQuantity: 2 }],
      grnCount: 1,
      grnItems: [
        { poItemId: 'poi_1', orderedQty: 3, receivedQty: 3, acceptedQty: 2, rejectedQty: 1, condition: 'damaged' },
      ],
      invoiceSubtotalPaise: 48_000_000, // billed for 3 while only 2 accepted
      invoiceLines: [],
    });

    expect(res.matchStatus).toBe('qty_mismatch');
    expect(res.qtyMismatchCount).toBe(1);
    expect(res.totalVariancePaise).toBe(16_000_000);
  });

  it('flags price_mismatch when unit price differs from PO', () => {
    const res = computeThreeWayMatch({
      poId: 'po_202',
      poItems: [basePoItem],
      grnCount: 1,
      grnItems: [
        { poItemId: 'poi_1', orderedQty: 3, receivedQty: 3, acceptedQty: 3, rejectedQty: 0, condition: 'good' },
      ],
      invoiceSubtotalPaise: 54_000_000,
      invoiceLines: [
        { description: 'Workstation Laptop Bundle', quantity: 3, unitPricePaise: 18_000_000, totalPaise: 54_000_000 },
      ],
    });

    expect(res.matchStatus).toBe('price_mismatch');
    expect(res.priceMismatchCount).toBe(1);
    expect(res.totalVariancePaise).toBe(6_000_000);
    expect(res.lineResults[0]?.matchFlag).toBe('price_mismatch');
    expect(res.lineResults[0]?.priceDiffPct).toBe(12.5);
  });

  it('flags missing_grn when PO matches cleanly but no goods receipt exists', () => {
    const res = computeThreeWayMatch({
      poId: 'po_201',
      poItems: [basePoItem],
      grnCount: 0,
      grnItems: [],
      invoiceSubtotalPaise: 48_000_000,
      invoiceLines: [
        { description: 'Workstation Laptop Bundle', quantity: 3, unitPricePaise: 16_000_000, totalPaise: 48_000_000 },
      ],
    });

    expect(res.matchStatus).toBe('missing_grn');
    expect(res.hasPo).toBe(true);
    expect(res.hasGrn).toBe(false);
  });

  it('flags missing_po when no PO is linked', () => {
    const res = computeThreeWayMatch({
      poId: null,
      poItems: [],
      grnCount: 0,
      grnItems: [],
      invoiceSubtotalPaise: 10_000_000,
      invoiceLines: [],
    });
    expect(res.matchStatus).toBe('missing_po');
    expect(res.hasPo).toBe(false);
  });
});

describe('detectInvoiceFraud', () => {
  const cleanMatch = computeThreeWayMatch({
    poId: 'po_202',
    poItems: [
      { id: 'poi_1', itemName: 'Laptop Bundle', sku: 'LAP-01', quantity: 3, receivedQuantity: 3, unitPricePaise: 10_000_000, taxRateBps: 1800 },
    ],
    grnCount: 1,
    grnItems: [
      { poItemId: 'poi_1', orderedQty: 3, receivedQty: 3, acceptedQty: 3, rejectedQty: 0, condition: 'good' },
    ],
    invoiceSubtotalPaise: 30_000_000,
    invoiceLines: [
      { description: 'Laptop Bundle', quantity: 3, unitPricePaise: 10_000_000, totalPaise: 30_000_000 },
    ],
  });

  const existing: ExistingInvoiceRef[] = [
    {
      id: 'inv_301',
      invoiceNumber: 'INV-TC-2026-301',
      vendorId: 'vnd_techcore',
      poId: 'po_202',
      totalPaise: 35_400_000,
      invoiceDate: '2026-12-10',
      status: 'approved_to_pay',
    },
  ];

  it('detects duplicate invoices by number prefix, PO, and exact total', () => {
    const res = detectInvoiceFraud({
      invoiceId: 'inv_new',
      invoiceNumber: 'INV-TC-2026-301-DUP',
      vendorId: 'vnd_techcore',
      vendorName: 'TechCore',
      poId: 'po_202',
      invoiceDate: '2026-12-11',
      totalPaise: 35_400_000,
      subtotalPaise: 30_000_000,
      vendorBankAccount: '50200048192011',
      vendorBankIfsc: 'HDFC0001234',
      extractedBankAccount: '50200048192011',
      extractedBankIfsc: 'HDFC0001234',
      existingInvoices: existing,
      matchResult: cleanMatch,
    });

    expect(res.duplicateOfInvoiceId).toBe('inv_301');
    expect(res.flags).toContain('duplicate_invoice');
    expect(res.alerts.some((a) => a.alertType === 'duplicate_invoice' && a.severity === 'critical')).toBe(true);
    expect(res.fraudScore).toBeGreaterThanOrEqual(65);
  });

  it('ignores rejected invoices when checking duplicates', () => {
    const res = detectInvoiceFraud({
      invoiceId: 'inv_retry',
      invoiceNumber: 'INV-TC-2026-301',
      vendorId: 'vnd_techcore',
      vendorName: 'TechCore',
      poId: 'po_202',
      invoiceDate: '2026-12-11',
      totalPaise: 35_400_000,
      subtotalPaise: 30_000_000,
      existingInvoices: [{ ...existing[0]!, status: 'rejected' }],
      matchResult: cleanMatch,
    });
    expect(res.duplicateOfInvoiceId).toBeNull();
    expect(res.flags).not.toContain('duplicate_invoice');
  });

  it('detects bank account and IFSC change mismatch', () => {
    const res = detectInvoiceFraud({
      invoiceId: 'inv_bank',
      invoiceNumber: 'INV-TC-2026-999',
      vendorId: 'vnd_techcore',
      vendorName: 'TechCore',
      poId: 'po_999',
      invoiceDate: '2026-12-15',
      totalPaise: 12_345_600,
      subtotalPaise: 10_462_373,
      vendorBankAccount: '50200048192011',
      vendorBankIfsc: 'HDFC0001234',
      extractedBankAccount: '99887766554433',
      extractedBankIfsc: 'UTIB0000512',
      existingInvoices: existing,
      matchResult: cleanMatch,
    });

    expect(res.bankDetailsChangedFlag).toBe(true);
    expect(res.flags).toContain('bank_details_changed');
    expect(res.alerts.some((a) => a.alertType === 'bank_change' && a.severity === 'high')).toBe(true);
  });

  it('detects price anomaly >15% above PO unit price', () => {
    const highPriceMatch = computeThreeWayMatch({
      poId: 'po_202',
      poItems: [
        { id: 'poi_1', itemName: 'Laptop Bundle', sku: 'LAP-01', quantity: 3, receivedQuantity: 3, unitPricePaise: 10_000_000, taxRateBps: 1800 },
      ],
      grnCount: 1,
      grnItems: [
        { poItemId: 'poi_1', orderedQty: 3, receivedQty: 3, acceptedQty: 3, rejectedQty: 0, condition: 'good' },
      ],
      invoiceSubtotalPaise: 36_000_000,
      invoiceLines: [
        { description: 'Laptop Bundle', quantity: 3, unitPricePaise: 12_000_000, totalPaise: 36_000_000 },
      ],
    });

    const res = detectInvoiceFraud({
      invoiceId: 'inv_price',
      invoiceNumber: 'INV-TC-2026-505',
      vendorId: 'vnd_techcore',
      vendorName: 'TechCore',
      poId: 'po_202',
      invoiceDate: '2026-12-16',
      totalPaise: 42_480_000,
      subtotalPaise: 36_000_000,
      existingInvoices: existing,
      matchResult: highPriceMatch,
    });

    expect(res.priceAnomalyFlag).toBe(true);
    expect(res.flags).toContain('price_anomaly');
    expect(res.alerts.some((a) => a.alertType === 'price_anomaly')).toBe(true);
  });

  it('detects price anomaly >15% above historical average when PO price is missing', () => {
    const noPoMatch = computeThreeWayMatch({
      poId: null,
      poItems: [],
      grnCount: 0,
      grnItems: [],
      invoiceSubtotalPaise: 15_000_000,
      invoiceLines: [
        { description: 'Toner Cartridge 58X', quantity: 10, unitPricePaise: 1_500_000, totalPaise: 15_000_000 },
      ],
    });

    const res = detectInvoiceFraud({
      invoiceId: 'inv_hist',
      invoiceNumber: 'INV-OS-777',
      vendorId: 'vnd_officesphere',
      vendorName: 'OfficeSphere',
      poId: null,
      invoiceDate: '2026-12-13', // Sunday
      totalPaise: 10_000_000,
      subtotalPaise: 15_000_000,
      existingInvoices: [],
      matchResult: noPoMatch,
      historicalAvgUnitPrices: {
        'toner cartridge 58x': 1_000_000,
      },
    });

    expect(res.priceAnomalyFlag).toBe(true);
    expect(res.flags).toContain('price_anomaly');
    expect(res.flags).toContain('weekend_invoice');
    expect(res.flags).toContain('round_sum');
  });
});

// ============================================================
// Route Integration Tests: RBAC, Tenant Isolation, E2E Flows
// ============================================================

describe('operationsRoutes RBAC & cross-org isolation', () => {
  it('blocks vendor role from internal receipts, inventory, fraud alerts, and invoice metadata', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const vendorApp = createTestApp(db, {
      userId: 'u_vnd_a1',
      name: 'Vendor 1',
      email: 'v1@alpha.test',
      orgId: 'org_a',
      role: 'vendor',
      vendorId: 'vnd_a1',
    });

    for (const url of [
      '/operations/receipts/eligible-pos',
      '/operations/receipts',
      '/operations/inventory',
      '/operations/invoices/meta',
      '/operations/fraud-alerts',
    ]) {
      const res = await vendorApp.request(url);
      expect(res.status, `expected 403 on ${url}`).toBe(403);
    }

    const postInv = await vendorApp.request('/operations/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'BAD-1', name: 'Nope', category: 'IT', unitCostPaise: 100 }),
    });
    expect(postInv.status).toBe(403);

    const postDispute = await vendorApp.request('/operations/disputes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'damage', vendorId: 'vnd_a1', amountPaise: 1000, reason: 'Unauthorized attempt' }),
    });
    expect(postDispute.status).toBe(403);
  });

  it('scopes vendor invoice uploads/views to own vendorId and hides internal fraud alerts', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const adminA = createTestApp(db, {
      userId: 'u_admin_a',
      name: 'Admin A',
      email: 'admin@alpha.test',
      orgId: 'org_a',
      role: 'admin',
      departmentId: 'dept_a',
    });
    const vendor1 = createTestApp(db, {
      userId: 'u_vnd_a1',
      name: 'Vendor 1',
      email: 'v1@alpha.test',
      orgId: 'org_a',
      role: 'vendor',
      vendorId: 'vnd_a1',
    });

    // Vendor 1 tries uploading for Vendor 2 -> 403
    const crossVendor = await vendor1.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: 'vnd_a2',
        rawText: 'Invoice No: INV-X-1\nVendor: Meridian\nTotal: 50000',
      }),
    });
    expect(crossVendor.status).toBe(403);

    // Admin creates an invoice for Vendor 2
    const inv2Res = await adminA.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: 'vnd_a2',
        poId: 'po_a2',
        rawText: 'Invoice No: INV-M-101\nInvoice Date: 2026-12-13\nSubtotal: 100000\nGST (18%): 18000\nGrand Total: 118000',
      }),
    });
    expect(inv2Res.status).toBe(201);
    const inv2 = ((await inv2Res.json()) as { data: { id: string } }).data;

    // Vendor 1 creates own invoice (with weekend + round-sum flags)
    const inv1Res = await vendor1.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        poId: 'po_a1',
        rawText: 'Invoice No: INV-N-101\nInvoice Date: 2026-12-13\nSubtotal: 300000\nGST (18%): 54000\nGrand Total: 354000',
      }),
    });
    expect(inv1Res.status).toBe(201);
    const inv1 = ((await inv1Res.json()) as { data: { id: string } }).data;

    // Vendor 1 cannot read Vendor 2's invoice -> 404
    expect((await vendor1.request(`/operations/invoices/${inv2.id}`)).status).toBe(404);

    // Vendor 1 list shows only own invoice, with fraud data stripped
    const listRes = await vendor1.request('/operations/invoices');
    const listBody = (await listRes.json()) as { data: { id: string; fraudScore: number; fraudFlags: string[] }[] };
    expect(listBody.data.map((i) => i.id)).toEqual([inv1.id]);
    expect(listBody.data[0]?.fraudScore).toBe(0);
    expect(listBody.data[0]?.fraudFlags).toEqual([]);

    // Vendor 1 detail hides fraudAlerts
    const detailRes = await vendor1.request(`/operations/invoices/${inv1.id}`);
    const detailBody = (await detailRes.json()) as { data: { fraudAlerts: unknown[]; extractionSource: { usedAi: boolean } } };
    expect(detailBody.data.fraudAlerts).toEqual([]);
    expect(detailBody.data.extractionSource.usedAi).toBe(false);

    // Vendor 1 cannot review own invoice -> 403
    const reviewRes = await vendor1.request(`/operations/invoices/${inv1.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceNumber: 'INV-TAMPERED' }),
    });
    expect(reviewRes.status).toBe(403);
  });

  it('enforces cross-org isolation on inventory, GRNs, invoices, fraud alerts, and disputes', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const adminA = createTestApp(db, {
      userId: 'u_admin_a',
      name: 'Admin A',
      email: 'admin@alpha.test',
      orgId: 'org_a',
      role: 'admin',
      departmentId: 'dept_a',
    });
    const adminB = createTestApp(db, {
      userId: 'u_admin_b',
      name: 'Admin B',
      email: 'admin@beta.test',
      orgId: 'org_b',
      role: 'admin',
      departmentId: 'dept_b',
    });

    // Org A cannot modify Org B inventory item
    expect(
      (
        await adminA.request('/operations/inventory/item_b1', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentStock: 999 }),
        })
      ).status,
    ).toBe(404);
    expect((await adminA.request('/operations/inventory/item_b1', { method: 'DELETE' })).status).toBe(404);

    // Org A cannot create a dispute referencing Org B PO
    const crossDispute = await adminA.request('/operations/disputes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'damage',
        vendorId: 'vnd_a1',
        poId: 'po_b1',
        amountPaise: 50000,
        reason: 'Cross-org PO test',
      }),
    });
    expect(crossDispute.status).toBe(404);

    // Org B creates invoice, Org A cannot view it
    const bInvRes = await adminB.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: 'vnd_b1',
        poId: 'po_b1',
        rawText: 'Invoice No: INV-BETA-1\nInvoice Date: 2026-12-16\nSubtotal: 50000\nGST (18%): 9000\nGrand Total: 59000',
      }),
    });
    expect(bInvRes.status).toBe(201);
    const bInv = ((await bInvRes.json()) as { data: { id: string } }).data;
    expect((await adminA.request(`/operations/invoices/${bInv.id}`)).status).toBe(404);
  });
});

describe('operationsRoutes end-to-end flows', () => {
  it('supports inventory CRUD, duplicate SKU rejection, and reorder PR creation', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const wh = createTestApp(db, {
      userId: 'u_wh_a',
      name: 'Warehouse A',
      email: 'wh@alpha.test',
      orgId: 'org_a',
      role: 'warehouse',
      departmentId: 'dept_a',
    });

    const createRes = await wh.request('/operations/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'SKU-MON-9',
        name: '27-inch Monitor',
        category: 'IT Hardware',
        unit: 'units',
        currentStock: 3,
        reorderPoint: 5,
        reorderQty: 12,
        unitCostPaise: 2_500_000,
        departmentId: 'dept_a',
        warehouseLocation: 'Rack B2',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { data: { id: string; sku: string } }).data;

    // Duplicate SKU returns 409
    const dupRes = await wh.request('/operations/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'SKU-MON-9',
        name: 'Duplicate Monitor',
        category: 'IT Hardware',
      }),
    });
    expect(dupRes.status).toBe(409);

    // Update stock above 2x reorderPoint sets spareStockFlag
    const patchRes = await wh.request(`/operations/inventory/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentStock: 15 }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { data: { spareStockFlag: boolean } }).data.spareStockFlag).toBe(true);

    // Create reorder PR
    const prRes = await wh.request(`/operations/inventory/${created.id}/create-reorder-pr`, { method: 'POST' });
    expect(prRes.status).toBe(201);
    expect(((await prRes.json()) as { data: { status: string; source: string } }).data).toMatchObject({
      status: 'draft',
      source: 'reorder_alert',
    });

    // Delete item
    expect((await wh.request(`/operations/inventory/${created.id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('handles missing department, explicit invalid vendorId, and multipart invoice uploads honestly', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const adminA = createTestApp(db, {
      userId: 'u_admin_a',
      name: 'Admin A',
      email: 'admin@alpha.test',
      orgId: 'org_a',
      role: 'admin',
      departmentId: 'dept_a',
    });

    // Explicit non-existent vendorId returns 404 instead of silent fallback
    const badVendor = await adminA.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: 'vnd_does_not_exist',
        rawText: 'Invoice No: INV-1\nVendor: Northstar Supply Pvt Ltd\nTotal: 1000',
      }),
    });
    expect(badVendor.status).toBe(404);

    // Multipart binary PDF without OCR text fails honestly (never fabricates extraction)
    const pdfForm = new FormData();
    pdfForm.append('file', new File([new Uint8Array([37, 80, 68, 70])], 'invoice.pdf', { type: 'application/pdf' }));
    const pdfRes = await adminA.request('/operations/invoices/extract', { method: 'POST', body: pdfForm });
    expect(pdfRes.status).toBe(400);
    expect(((await pdfRes.json()) as { error: { code: string } }).error.code).toBe('TEXT_EXTRACTION_UNAVAILABLE');

    // Multipart .txt invoice extracts deterministically, stores document, and returns honest usedAi: false
    const txtContent = [
      'TAX INVOICE',
      'Vendor: Northstar Supply Pvt Ltd',
      'Invoice No: INV-TXT-01',
      'Invoice Date: 2026-12-16',
      'PO Reference: PO-2026-1001',
      'Workstation Laptop | 3 | 100000 | 300000',
      'Subtotal: 300000',
      'GST (18%): 54000',
      'Grand Total: 354000',
    ].join('\n');
    const txtForm = new FormData();
    txtForm.append('file', new File([txtContent], 'northstar.txt', { type: 'text/plain' }));
    const txtRes = await adminA.request('/operations/invoices/extract', { method: 'POST', body: txtForm });
    expect(txtRes.status).toBe(201);
    const txtData = ((await txtRes.json()) as { data: { id: string; usedAi: boolean; extractionSource: { usedAi: boolean } } }).data;
    expect(txtData.usedAi).toBe(false);
    expect(txtData.extractionSource.usedAi).toBe(false);

    const docRes = await adminA.request(`/operations/invoices/${txtData.id}/document`);
    expect(docRes.status).toBe(200);
    expect(await docRes.text()).toContain('INV-TXT-01');

    // Org with no departments returns 400 MISSING_DEPARTMENT (no hardcoded 'dept_ops')
    await db.exec(`
      INSERT INTO vendors (id, org_id, code, name, contact_name, email, category, created_at, updated_at)
      VALUES ('vnd_empty', 'org_empty', 'V-E1', 'Empty Vendor', 'C', 'e@e.test', 'IT', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z');
    `);
    const emptyOrgAdmin = createTestApp(db, {
      userId: 'u_admin_a',
      name: 'Empty Admin',
      email: 'empty@test',
      orgId: 'org_empty',
      role: 'admin',
      departmentId: null,
    });
    const noDeptRes = await emptyOrgAdmin.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: 'vnd_empty',
        rawText: 'Invoice No: INV-E-1\nTotal: 5000',
      }),
    });
    expect(noDeptRes.status).toBe(400);
    expect(((await noDeptRes.json()) as { error: { code: string } }).error.code).toBe('MISSING_DEPARTMENT');
  });

  it('runs GRN partial/damaged receipt -> exact invoice match -> duplicate block -> resolve -> approve & pay', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const wh = createTestApp(db, {
      userId: 'u_wh_a',
      name: 'Warehouse A',
      email: 'wh@alpha.test',
      orgId: 'org_a',
      role: 'warehouse',
      departmentId: 'dept_a',
    });
    const fin = createTestApp(db, {
      userId: 'u_fin_a',
      name: 'Finance A',
      email: 'fin@alpha.test',
      orgId: 'org_a',
      role: 'finance',
      departmentId: 'dept_a',
    });

    // Partial/damaged GRN: 3 received, 2 accepted, 1 damaged
    const grnRes = await wh.request('/operations/receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        poId: 'po_a1',
        receivedDate: '2026-12-15',
        deliveryNoteNumber: 'DN-001',
        items: [{ poItemId: 'poi_a1', receivedQty: 3, acceptedQty: 2, rejectedQty: 1, condition: 'damaged', notes: 'Cracked screen' }],
      }),
    });
    expect(grnRes.status).toBe(201);
    const grn = ((await grnRes.json()) as { data: { status: string; poStatus: string } }).data;
    expect(grn.status).toBe('discrepancy');
    expect(grn.poStatus).toBe('partially_received');

    // Inventory stock incremented only by acceptedQty (2 -> 4)
    const invRows = ((await (await wh.request('/operations/inventory')).json()) as { data: { id: string; currentStock: number }[] }).data;
    expect(invRows.find((r) => r.id === 'item_a1')?.currentStock).toBe(4);

    // Clean invoice for 2 accepted units -> exact_match
    const cleanInvRes = await fin.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        poId: 'po_a1',
        rawText: 'Vendor: Northstar Supply Pvt Ltd\nInvoice No: INV-NS-201\nInvoice Date: 2026-12-16\nWorkstation Laptop | 2 | 100000 | 200000\nSubtotal: 200000\nGST (18%): 36000\nGrand Total: 236000',
      }),
    });
    expect(cleanInvRes.status).toBe(201);
    const cleanInv = ((await cleanInvRes.json()) as { data: { id: string; matchStatus: string } }).data;
    expect(cleanInv.matchStatus).toBe('exact_match');

    // Duplicate invoice -> critical alert blocks approval
    const dupInvRes = await fin.request('/operations/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        poId: 'po_a1',
        rawText: 'Vendor: Northstar Supply Pvt Ltd\nInvoice No: INV-NS-201\nInvoice Date: 2026-12-16\nWorkstation Laptop | 2 | 100000 | 200000\nSubtotal: 200000\nGST (18%): 36000\nGrand Total: 236000',
      }),
    });
    expect(dupInvRes.status).toBe(201);
    const dupInv = ((await dupInvRes.json()) as { data: { id: string; fraudAlertsCreated: number } }).data;
    expect(dupInv.fraudAlertsCreated).toBeGreaterThanOrEqual(1);

    const blocked = await fin.request(`/operations/invoices/${dupInv.id}/approve-to-pay`, { method: 'POST' });
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('DUPLICATE_INVOICE_BLOCKED');

    // Resolve the duplicate alert -> persists and allows approval
    const alertsBody = (await (await fin.request('/operations/fraud-alerts?alertType=duplicate_invoice')).json()) as {
      data: { alerts: { id: string }[] };
    };
    expect(alertsBody.data.alerts.length).toBeGreaterThanOrEqual(1);
    const resolveRes = await fin.request(`/operations/fraud-alerts/${alertsBody.data.alerts[0]!.id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'false_positive', note: 'Verified replacement invoice' }),
    });
    expect(resolveRes.status).toBe(200);

    const approved = await fin.request(`/operations/invoices/${dupInv.id}/approve-to-pay`, { method: 'POST' });
    expect(approved.status).toBe(200);

    const paid = await fin.request(`/operations/invoices/${dupInv.id}/mark-paid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentRef: 'UTR-TEST-001' }),
    });
    expect(paid.status).toBe(200);
    expect(((await paid.json()) as { data: { status: string; budgetUpdated: boolean } }).data).toMatchObject({
      status: 'paid',
      budgetUpdated: true,
    });

    // Non-finance role cannot mark paid or approve
    expect((await wh.request(`/operations/invoices/${cleanInv.id}/approve-to-pay`, { method: 'POST' })).status).toBe(403);
  });

  it('enforces dispute state machine transitions, follow-ups, and credit note persistence', async () => {
    const db = createTestD1();
    await seedFixtures(db);
    const fin = createTestApp(db, {
      userId: 'u_fin_a',
      name: 'Finance A',
      email: 'fin@alpha.test',
      orgId: 'org_a',
      role: 'finance',
      departmentId: 'dept_a',
    });

    const createRes = await fin.request('/operations/disputes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'damage',
        vendorId: 'vnd_a1',
        poId: 'po_a1',
        amountPaise: 10_000_000,
        reason: 'Damaged laptop delivered',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { data: { id: string } }).data;

    // Invalid jump open -> credit_issued returns 409
    const invalid = await fin.request(`/operations/disputes/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'credit_issued', creditNoteNumber: 'CN-1' }),
    });
    expect(invalid.status).toBe(409);

    // Follow-up persists
    const fuRes = await fin.request(`/operations/disputes/${created.id}/follow-up`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Sent damage photos to vendor', channel: 'email' }),
    });
    expect(fuRes.status).toBe(201);

    // Valid progression: open -> vendor_notified -> in_review -> credit_issued -> closed
    for (const patch of [
      { status: 'vendor_notified' },
      { status: 'in_review' },
      { status: 'credit_issued', creditNoteNumber: 'CN-2026-42', creditIssuedPaise: 10_000_000 },
      { status: 'closed', resolutionNotes: 'Credit applied' },
    ]) {
      const res = await fin.request(`/operations/disputes/${created.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      expect(res.status).toBe(200);
    }

    const listBody = (await (await fin.request('/operations/disputes')).json()) as {
      data: { id: string; status: string; creditNoteNumber: string; followUpCount: number }[];
    };
    const finalCase = listBody.data.find((d) => d.id === created.id);
    expect(finalCase?.status).toBe('closed');
    expect(finalCase?.creditNoteNumber).toBe('CN-2026-42');
    expect(finalCase?.followUpCount).toBe(1);
  });
});
