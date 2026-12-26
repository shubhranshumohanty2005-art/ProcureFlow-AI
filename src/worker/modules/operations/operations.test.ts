import { describe, expect, it } from 'vitest';
import {
  computeThreeWayMatch,
  detectInvoiceFraud,
  parseInvoiceFallback,
  type ExistingInvoiceRef,
  type MatchPoItem,
} from './service.ts';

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
    expect(result.confidence.overall).toBeGreaterThan(0.8);
  });

  it('parses multiplication-style line items and reconciles missing subtotal/total', () => {
    const raw = `
      From: OfficeSphere India
      Bill No: OS-9981
      Dated: 2026-12-10
      1. HP LaserJet 58X Toner - 10 x ₹6,800 = ₹68,000
      GST: ₹12,240
    `;

    const result = parseInvoiceFallback(raw);
    expect(result.invoiceNumber).toBe('OS-9981');
    expect(result.lineItems).toHaveLength(1);
    expect(result.lineItems[0]?.quantity).toBe(10);
    expect(result.lineItems[0]?.totalRupees).toBe(68000);
    expect(result.subtotalRupees).toBe(68000);
    expect(result.taxRupees).toBe(12240);
    expect(result.totalRupees).toBe(80240);
    expect(result.confidence.bankDetails).toBeLessThan(0.6);
  });
});

describe('computeThreeWayMatch', () => {
  const basePoItem: MatchPoItem = {
    id: 'poi_1',
    itemName: 'Workstation Laptop Bundle',
    sku: 'LAP-WS-01',
    quantity: 3,
    receivedQuantity: 3,
    unitPricePaise: 16_000_000, // ₹1,60,000
    taxRateBps: 1800,
  };

  it('returns exact_match when PO, GRN accepted qty, and Invoice align', () => {
    const res = computeThreeWayMatch({
      poId: 'po_202',
      poItems: [basePoItem],
      grnCount: 1,
      grnItems: [
        {
          poItemId: 'poi_1',
          orderedQty: 3,
          receivedQty: 3,
          acceptedQty: 3,
          rejectedQty: 0,
          condition: 'good',
        },
      ],
      invoiceSubtotalPaise: 48_000_000,
      invoiceLines: [
        {
          description: 'Workstation Laptop Bundle',
          quantity: 3,
          unitPricePaise: 16_000_000,
          totalPaise: 48_000_000,
        },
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
        {
          poItemId: 'poi_1',
          orderedQty: 10,
          receivedQty: 8,
          acceptedQty: 7,
          rejectedQty: 1,
          condition: 'damaged',
        },
      ],
      invoiceSubtotalPaise: 9_500_000,
      invoiceLines: [
        {
          description: 'Workstation Laptop Bundle',
          quantity: 10,
          unitPricePaise: 950_000,
          totalPaise: 9_500_000,
        },
      ],
    });

    expect(res.matchStatus).toBe('qty_mismatch');
    expect(res.qtyMismatchCount).toBe(1);
    expect(res.totalVariancePaise).toBe(2_850_000); // 3 extra units * ₹9,500
    expect(res.lineResults[0]?.matchFlag).toBe('qty_mismatch');
  });

  it('flags price_mismatch when unit price differs from PO', () => {
    const res = computeThreeWayMatch({
      poId: 'po_202',
      poItems: [basePoItem],
      grnCount: 1,
      grnItems: [
        {
          poItemId: 'poi_1',
          orderedQty: 3,
          receivedQty: 3,
          acceptedQty: 3,
          rejectedQty: 0,
          condition: 'good',
        },
      ],
      invoiceSubtotalPaise: 54_000_000,
      invoiceLines: [
        {
          description: 'Workstation Laptop Bundle',
          quantity: 3,
          unitPricePaise: 18_000_000, // ₹1,80,000 vs ₹1,60,000
          totalPaise: 54_000_000,
        },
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
        {
          description: 'Workstation Laptop Bundle',
          quantity: 3,
          unitPricePaise: 16_000_000,
          totalPaise: 48_000_000,
        },
      ],
    });

    expect(res.matchStatus).toBe('missing_grn');
    expect(res.hasPo).toBe(true);
    expect(res.hasGrn).toBe(false);
  });
});

describe('detectInvoiceFraud', () => {
  const cleanMatch = computeThreeWayMatch({
    poId: 'po_202',
    poItems: [
      {
        id: 'poi_1',
        itemName: 'Laptop Bundle',
        sku: 'LAP-01',
        quantity: 3,
        receivedQuantity: 3,
        unitPricePaise: 10_000_000,
        taxRateBps: 1800,
      },
    ],
    grnCount: 1,
    grnItems: [
      {
        poItemId: 'poi_1',
        orderedQty: 3,
        receivedQty: 3,
        acceptedQty: 3,
        rejectedQty: 0,
        condition: 'good',
      },
    ],
    invoiceSubtotalPaise: 30_000_000,
    invoiceLines: [
      {
        description: 'Laptop Bundle',
        quantity: 3,
        unitPricePaise: 10_000_000,
        totalPaise: 30_000_000,
      },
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
    expect(res.flags).toContain('bank_change'.replace('change', 'details_changed'));
    expect(res.alerts.some((a) => a.alertType === 'bank_change' && a.severity === 'high')).toBe(true);
  });

  it('detects price anomaly >15% above PO unit price', () => {
    const highPriceMatch = computeThreeWayMatch({
      poId: 'po_202',
      poItems: [
        {
          id: 'poi_1',
          itemName: 'Laptop Bundle',
          sku: 'LAP-01',
          quantity: 3,
          receivedQuantity: 3,
          unitPricePaise: 10_000_000,
          taxRateBps: 1800,
        },
      ],
      grnCount: 1,
      grnItems: [
        {
          poItemId: 'poi_1',
          orderedQty: 3,
          receivedQty: 3,
          acceptedQty: 3,
          rejectedQty: 0,
          condition: 'good',
        },
      ],
      invoiceSubtotalPaise: 36_000_000,
      invoiceLines: [
        {
          description: 'Laptop Bundle',
          quantity: 3,
          unitPricePaise: 12_000_000, // +20% above PO
          totalPaise: 36_000_000,
        },
      ],
    });

    const res = detectInvoiceFraud({
      invoiceId: 'inv_price',
      invoiceNumber: 'INV-TC-2026-505',
      vendorId: 'vnd_techcore',
      vendorName: 'TechCore',
      poId: 'po_202',
      invoiceDate: '2026-12-16', // Wednesday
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
        {
          description: 'Toner Cartridge 58X',
          quantity: 10,
          unitPricePaise: 1_500_000,
          totalPaise: 15_000_000,
        },
      ],
    });

    const res = detectInvoiceFraud({
      invoiceId: 'inv_hist',
      invoiceNumber: 'INV-OS-777',
      vendorId: 'vnd_officesphere',
      vendorName: 'OfficeSphere',
      poId: null,
      invoiceDate: '2026-12-13', // Sunday
      totalPaise: 10_000_000, // Exact ₹1,00,000 round sum
      subtotalPaise: 15_000_000,
      existingInvoices: [],
      matchResult: noPoMatch,
      historicalAvgUnitPrices: {
        'toner cartridge 58x': 1_000_000, // +50% above historical avg
      },
    });

    expect(res.priceAnomalyFlag).toBe(true);
    expect(res.flags).toContain('price_anomaly');
    expect(res.flags).toContain('weekend_invoice');
    expect(res.flags).toContain('round_sum');
  });
});
