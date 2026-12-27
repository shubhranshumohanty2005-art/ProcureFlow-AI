import { z } from 'zod';
import {
  CONTRACT_STATUSES,
  DISPUTE_STATUSES,
  PRIORITIES,
  PR_SOURCES,
  ROLES,
} from './constants.ts';

// --- Auth & Onboarding ---
export const requestOtpSchema = z.object({
  email: z.string().trim().email().max(254),
});

export const verifyOtpSchema = z.object({
  email: z.string().trim().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter a 6-digit code'),
  name: z.string().trim().min(1).max(120).optional(),
});

export const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Only lowercase letters, numbers, and hyphens')
    .min(2)
    .max(60),
});

export const createInviteSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(ROLES),
  departmentId: z.string().min(1).optional().nullable(),
  vendorId: z.string().min(1).optional().nullable(),
});

export const acceptInviteSchema = z.object({
  token: z.string().min(8),
});

// --- Purchase Requests ---
export const prItemInputSchema = z.object({
  itemName: z.string().trim().min(1).max(200),
  sku: z.string().trim().max(64).optional().nullable(),
  description: z.string().trim().max(500).optional().nullable(),
  category: z.string().trim().min(1).max(80),
  quantity: z.number().int().positive().max(1_000_000),
  unit: z.string().trim().min(1).max(32).default('units'),
  estimatedUnitPricePaise: z.number().int().nonnegative(),
  inventoryItemId: z.string().optional().nullable(),
});

export const createPrSchema = z.object({
  departmentId: z.string().min(1),
  category: z.string().trim().min(1).max(80),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  justification: z.string().trim().max(1000).optional().nullable(),
  priority: z.enum(PRIORITIES).default('medium'),
  neededByDate: z.string().optional().nullable(),
  source: z.enum(PR_SOURCES).default('web'),
  items: z.array(prItemInputSchema).min(1).max(50),
  submitImmediately: z.boolean().default(false),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(1000).optional(),
});

// --- Budgets & Rules ---
export const upsertBudgetSchema = z.object({
  departmentId: z.string().min(1),
  fiscalYear: z.string().trim().min(4).max(16),
  period: z.enum(['annual', 'quarterly', 'monthly']).default('quarterly'),
  periodKey: z.string().trim().min(2).max(24),
  allocatedPaise: z.number().int().positive(),
  alertThresholdPct: z.number().int().min(10).max(100).default(80),
});

export const upsertApprovalRuleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  departmentId: z.string().optional().nullable(),
  category: z.string().optional().nullable(),
  minAmountPaise: z.number().int().nonnegative(),
  maxAmountPaise: z.number().int().positive().optional().nullable(),
  approverRole: z.enum(ROLES),
  specificUserId: z.string().optional().nullable(),
  autoEscalateHours: z.number().int().min(1).max(720).default(24),
  priority: z.number().int().min(1).max(100).default(10),
  isActive: z.boolean().default(true),
});

// --- Vendors & Contracts ---
export const createVendorSchema = z.object({
  name: z.string().trim().min(2).max(160),
  contactName: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  phone: z.string().trim().max(32).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  pan: z.string().trim().max(12).optional().nullable(),
  category: z.string().trim().min(1).max(80),
  address: z.string().trim().max(400).optional().nullable(),
  bankAccountHolder: z.string().trim().max(160).optional().nullable(),
  bankAccountNumber: z.string().trim().max(40).optional().nullable(),
  bankIfsc: z.string().trim().max(20).optional().nullable(),
  bankName: z.string().trim().max(120).optional().nullable(),
  paymentTermsDays: z.number().int().min(0).max(180).default(30),
  earlyPayDiscountPct: z.number().min(0).max(25).default(0),
  earlyPayDays: z.number().int().min(0).max(90).default(0),
});

export const updateVendorBankSchema = z.object({
  bankAccountHolder: z.string().trim().min(2).max(160),
  bankAccountNumber: z.string().trim().min(6).max(40),
  bankIfsc: z.string().trim().min(4).max(20),
  bankName: z.string().trim().min(2).max(120),
});

export const createContractSchema = z.object({
  vendorId: z.string().min(1),
  title: z.string().trim().min(3).max(200),
  contractNumber: z.string().trim().min(2).max(64),
  category: z.string().trim().min(1).max(80),
  status: z.enum(CONTRACT_STATUSES).default('active'),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  renewalDate: z.string().optional().nullable(),
  noticePeriodDays: z.number().int().min(0).max(365).default(30),
  valuePaise: z.number().int().nonnegative(),
  autoRenew: z.boolean().default(false),
  rawText: z.string().max(12000).optional(),
});

// --- Quotes & POs ---
export const createQuoteSchema = z.object({
  prId: z.string().min(1),
  vendorId: z.string().min(1),
  quoteNumber: z.string().trim().min(1).max(64),
  validUntil: z.string().optional().nullable(),
  deliveryDays: z.number().int().min(1).max(365).default(7),
  paymentTermsDays: z.number().int().min(0).max(180).default(30),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        prItemId: z.string().optional().nullable(),
        itemName: z.string().trim().min(1).max(200),
        quantity: z.number().int().positive(),
        unitPricePaise: z.number().int().nonnegative(),
        taxRateBps: z.number().int().min(0).max(5000).default(1800),
      }),
    )
    .min(1),
});

export const createNegotiationSchema = z.object({
  quoteId: z.string().min(1),
  targetPricePaise: z.number().int().positive(),
  tone: z.enum(['collaborative', 'firm', 'urgent']).default('collaborative'),
  notes: z.string().max(500).optional(),
});

// --- Goods Receipts ---
export const createGrnSchema = z.object({
  poId: z.string().min(1),
  receivedDate: z.string().min(8),
  deliveryNoteNumber: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        poItemId: z.string().min(1),
        receivedQty: z.number().int().nonnegative(),
        acceptedQty: z.number().int().nonnegative(),
        rejectedQty: z.number().int().nonnegative(),
        condition: z.enum(['good', 'damaged', 'missing', 'wrong_item']).default('good'),
        notes: z.string().max(400).optional().nullable(),
      }),
    )
    .min(1),
});

// --- Invoices ---
export const invoiceExtractInputSchema = z.object({
  poId: z.string().optional().nullable(),
  vendorId: z.string().optional().nullable(),
  rawText: z.string().min(10).max(30_000),
  fileName: z.string().max(255).optional(),
});

// --- Returns & Disputes ---
export const createDisputeSchema = z.object({
  type: z.enum(['return', 'dispute', 'shortage', 'damage', 'overcharge']),
  vendorId: z.string().min(1),
  invoiceId: z.string().optional().nullable(),
  poId: z.string().optional().nullable(),
  grnId: z.string().optional().nullable(),
  amountPaise: z.number().int().positive(),
  reason: z.string().trim().min(5).max(1500),
  nextFollowUpAt: z.string().optional().nullable(),
});

export const updateDisputeSchema = z.object({
  status: z.enum(DISPUTE_STATUSES).optional(),
  creditNoteNumber: z.string().max(80).optional().nullable(),
  creditIssuedPaise: z.number().int().nonnegative().optional().nullable(),
  resolutionNotes: z.string().max(1500).optional().nullable(),
  nextFollowUpAt: z.string().optional().nullable(),
});

// --- Carbon & Spend Chat ---
export const updateEmissionFactorSchema = z.object({
  category: z.string().trim().min(1).max(80),
  vendorId: z.string().optional().nullable(),
  factorKgCo2PerInr: z.number().positive().max(10),
  sourceNote: z.string().trim().max(300).optional(),
});

export const spendChatInputSchema = z.object({
  message: z.string().trim().min(2).max(500),
});

// --- AI Output Validation Schemas (STRICT!) ---
const nullableConfidence = z
  .preprocess(
    (v) => (v === null || v === undefined || v === '' ? 0 : typeof v === 'string' ? Number(v) : v),
    z.number().min(0).max(1),
  )
  .default(0);

const nullableNonNegNumber = z.preprocess(
  (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'string') {
      const cleaned = v.replace(/[₹,\s]/g, '');
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : v;
    }
    return v;
  },
  z.number().nonnegative().nullable(),
);

const nonNegNumber = z.preprocess(
  (v) => {
    if (typeof v === 'string') {
      const cleaned = v.replace(/[₹,\s]/g, '');
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : v;
    }
    return v;
  },
  z.number().nonnegative(),
);

export const aiInvoiceExtractionSchema = z.object({
  invoiceNumber: z.string().min(1).nullable(),
  vendorName: z.string().nullable(),
  vendorGstin: z.string().nullable(),
  invoiceDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  bankAccountNumber: z.string().nullable(),
  bankIfsc: z.string().nullable(),
  subtotalRupees: nullableNonNegNumber,
  taxRupees: nullableNonNegNumber,
  totalRupees: nullableNonNegNumber,
  lineItems: z
    .array(
      z.object({
        description: z.string(),
        quantity: nonNegNumber,
        unitPriceRupees: nonNegNumber,
        taxRatePct: z
          .preprocess(
            (v) => (v === null || v === undefined || v === '' ? 0 : typeof v === 'string' ? Number(v) : v),
            z.number().min(0).max(50),
          )
          .default(0),
        totalRupees: nonNegNumber,
        confidence: nullableConfidence,
      }),
    )
    .default([]),
  confidence: z
    .object({
      invoiceNumber: nullableConfidence,
      vendorName: nullableConfidence,
      dates: nullableConfidence,
      totals: nullableConfidence,
      bankDetails: nullableConfidence,
      overall: nullableConfidence,
    })
    .default({}),
});

export type AiInvoiceExtraction = z.infer<typeof aiInvoiceExtractionSchema>;

export const aiContractExtractionSchema = z.object({
  title: z.string().nullable().default(null),
  contractNumber: z.string().nullable().default(null),
  startDate: z.string().nullable().default(null),
  endDate: z.string().nullable().default(null),
  renewalDate: z.string().nullable().default(null),
  noticePeriodDays: z.number().int().min(0).max(365).nullable().default(30),
  autoRenew: z.boolean().nullable().default(false),
  valueRupees: z.number().nonnegative().nullable().default(null),
  keyTerms: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).default(0.7),
});

export const aiVoicePrSchema = z.object({
  title: z.string().min(2).max(200),
  category: z.string().min(1).max(80),
  priority: z.enum(PRIORITIES).default('medium'),
  justification: z.string().max(1000).optional().default(''),
  neededByDate: z.string().nullable().optional().default(null),
  items: z
    .array(
      z.object({
        itemName: z.string().min(1).max(200),
        quantity: z.number().int().positive().default(1),
        unit: z.string().default('units'),
        estimatedUnitPriceRupees: z.number().nonnegative().default(0),
      }),
    )
    .min(1),
});

export const aiNegotiationDraftSchema = z.object({
  subject: z.string().min(3).max(200),
  body: z.string().min(20).max(4000),
});

export const SPEND_CHAT_QUERY_KEYS = [
  'spend_by_department',
  'spend_by_category',
  'spend_by_vendor',
  'monthly_spend_trend',
  'budget_vs_actual',
  'flagged_invoices_summary',
  'pending_approvals_summary',
  'early_pay_opportunities',
  'carbon_by_category',
] as const;

export type SpendChatQueryKey = (typeof SPEND_CHAT_QUERY_KEYS)[number];

export const aiChatIntentSchema = z.object({
  queryKey: z.enum(SPEND_CHAT_QUERY_KEYS),
  explanation: z.string().max(400).optional().default(''),
});
