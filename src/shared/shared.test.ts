import { describe, expect, it } from 'vitest';
import {
  formatINR,
  formatINRCompact,
  calculateTaxPaise,
  calculateEarlyPayDiscountPaise,
  calculateImpliedApr,
  rupeesToPaise,
} from './money.ts';
import {
  PR_TRANSITIONS,
  INVOICE_TRANSITIONS,
  canTransition,
  assertTransition,
  canSelfApprove,
} from './state-machines.ts';
import { aiInvoiceExtractionSchema, createPrSchema } from './schemas.ts';

describe('INR & integer paise helpers', () => {
  it('converts rupees to exact integer paise', () => {
    expect(rupeesToPaise(1999.99)).toBe(199999);
    expect(rupeesToPaise(100)).toBe(10000);
  });

  it('formats INR with Indian grouping', () => {
    expect(formatINR(12500000, { decimals: false })).toBe('₹1,25,000');
    expect(formatINRCompact(15000000)).toBe('₹1.50L');
    expect(formatINRCompact(2500000000)).toBe('₹2.50Cr');
  });

  it('calculates GST tax and early payment discount in integer paise', () => {
    expect(calculateTaxPaise(100000, 1800)).toBe(18000);
    expect(calculateEarlyPayDiscountPaise(56640000, 2)).toBe(1132800);
  });

  it('computes implied APR for 2/10 Net 30', () => {
    const apr = calculateImpliedApr(2, 30, 10);
    expect(apr).toBeGreaterThan(36);
    expect(apr).toBeLessThan(38);
  });
});

describe('Strict state machines & self-approval guard', () => {
  it('allows valid PR transitions and rejects illegal ones', () => {
    expect(canTransition(PR_TRANSITIONS, 'draft', 'pending_approval')).toBe(true);
    expect(canTransition(PR_TRANSITIONS, 'draft', 'completed')).toBe(false);
    expect(() => assertTransition('PR', PR_TRANSITIONS, 'cancelled', 'approved')).toThrow();
  });

  it('blocks transitions out of paid invoice state', () => {
    expect(canTransition(INVOICE_TRANSITIONS, 'paid', 'disputed')).toBe(false);
    expect(canTransition(INVOICE_TRANSITIONS, 'approved_to_pay', 'paid')).toBe(true);
  });

  it('prevents self-approval', () => {
    expect(canSelfApprove('usr_1', 'usr_1')).toBe(false);
    expect(canSelfApprove('usr_1', 'usr_2')).toBe(true);
  });
});

describe('Zod schemas & AI safety validation', () => {
  it('validates createPrSchema with integer paise items', () => {
    const result = createPrSchema.safeParse({
      departmentId: 'dept_eng',
      category: 'IT Hardware',
      title: 'Monitors for QA',
      items: [
        {
          itemName: 'Dell 27" Monitor',
          category: 'IT Hardware',
          quantity: 2,
          unit: 'units',
          estimatedUnitPricePaise: 4200000,
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rejects negative estimated price in PR items', () => {
    const result = createPrSchema.safeParse({
      departmentId: 'dept_eng',
      category: 'IT Hardware',
      title: 'Invalid item',
      items: [
        {
          itemName: 'Bad item',
          category: 'IT Hardware',
          quantity: 1,
          unit: 'units',
          estimatedUnitPricePaise: -500,
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('validates structured AI invoice output safely', () => {
    const parsed = aiInvoiceExtractionSchema.safeParse({
      invoiceNumber: 'INV-101',
      vendorName: 'TechCore',
      vendorGstin: '29AABCT1122K1Z9',
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      bankAccountNumber: '50200048192011',
      bankIfsc: 'HDFC0001234',
      subtotalRupees: 10000,
      taxRupees: 1800,
      totalRupees: 11800,
      lineItems: [],
      confidence: { overall: 0.94 },
    });
    expect(parsed.success).toBe(true);
  });
});
