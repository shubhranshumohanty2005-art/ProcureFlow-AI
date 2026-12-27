import { z } from 'zod';
import {
  DEFAULT_EMISSION_FACTORS_KG_PER_INR,
  type SpendChatQueryKey,
} from '@shared/index.ts';
import {
  SPEND_CHAT_QUERY_KEYS,
} from '@shared/schemas.ts';
import {
  calculateEarlyPayDiscountPaise,
  calculateImpliedApr,
  calculateTaxPaise,
  formatINRCompact,
  percentageChange,
} from '@shared/money.ts';
import type { SpendChatChart } from '@shared/types.ts';

// ============================================================
// 1. SPEND CHAT — SAFE DETERMINISTIC INTENT CLASSIFIER
//    CRITICAL: NEVER generate or execute AI-authored SQL!
// ============================================================

const ALLOWED_QUERY_KEY_SET = new Set<string>(SPEND_CHAT_QUERY_KEYS);

export function isWhitelistedSpendChatKey(key: string): key is SpendChatQueryKey {
  return ALLOWED_QUERY_KEY_SET.has(key);
}

const INTENT_RULES: { key: SpendChatQueryKey; keywords: string[]; weight: number }[] = [
  {
    key: 'early_pay_opportunities',
    keywords: ['early pay', 'early payment', 'discount', '2/10', 'apr', 'net 30', 'save cash', 'cutoff'],
    weight: 3,
  },
  {
    key: 'carbon_by_category',
    keywords: ['carbon', 'co2', 'co2e', 'emission', 'emissions', 'footprint', 'green', 'sustainability', 'climate', 'scope 3'],
    weight: 3,
  },
  {
    key: 'flagged_invoices_summary',
    keywords: ['flagged', 'fraud', 'duplicate', 'mismatch', 'disputed', 'anomaly', 'suspicious', 'bank change', 'blocked invoice'],
    weight: 3,
  },
  {
    key: 'pending_approvals_summary',
    keywords: ['pending approval', 'approval', 'approvals', 'waiting', 'queue', 'bottleneck', 'unapproved', 'needs approval'],
    weight: 3,
  },
  {
    key: 'budget_vs_actual',
    keywords: ['budget', 'vs actual', 'allocated', 'remaining', 'over budget', 'utilization', 'forecast', 'burn'],
    weight: 2,
  },
  {
    key: 'monthly_spend_trend',
    keywords: ['month', 'monthly', 'trend', 'over time', 'timeline', 'last 6 months', 'history', 'quarter', 'growth'],
    weight: 2,
  },
  {
    key: 'spend_by_vendor',
    keywords: ['vendor', 'vendors', 'supplier', 'suppliers', 'who did we pay', 'top vendor', 'partner'],
    weight: 2,
  },
  {
    key: 'spend_by_category',
    keywords: ['category', 'categories', 'hardware', 'cloud', 'saas', 'logistics', 'marketing', 'office', 'facilities', 'type of spend'],
    weight: 2,
  },
  {
    key: 'spend_by_department',
    keywords: ['department', 'departments', 'team', 'teams', 'engineering', 'operations', 'finance', 'dept', 'division'],
    weight: 2,
  },
];

/**
 * Classifies a natural-language question deterministically into one of the
 * strictly whitelisted SPEND_CHAT_QUERY_KEYS. Never produces or accepts SQL.
 */
export function classifySpendChatIntentDeterministic(message: string): SpendChatQueryKey {
  const normalized = message.toLowerCase().trim();
  let bestKey: SpendChatQueryKey = 'spend_by_department';
  let bestScore = 0;

  for (const rule of INTENT_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (normalized.includes(kw)) {
        score += kw.includes(' ') ? rule.weight + 2 : rule.weight;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestKey = rule.key;
    }
  }

  return bestKey;
}

export interface SpendChatExecutionResult {
  queryKey: SpendChatQueryKey;
  content: string;
  chart: SpendChatChart;
}

export const SPEND_CHAT_QUERY_LABELS: Record<SpendChatQueryKey, string> = {
  spend_by_department: 'Spend by Department',
  spend_by_category: 'Spend by Category',
  spend_by_vendor: 'Top Vendors by Spend',
  monthly_spend_trend: 'Monthly Spend vs Budget Trend',
  budget_vs_actual: 'Budget vs Actual Utilization',
  flagged_invoices_summary: 'Flagged & High-Risk Invoices',
  pending_approvals_summary: 'Pending Approvals Summary',
  early_pay_opportunities: 'Early Payment Discount Opportunities',
  carbon_by_category: 'Estimated Carbon Emissions by Category',
};

// ============================================================
// 2. FORECASTING ENGINE (PURE, INTEGER PAISE)
// ============================================================

export type ForecastRiskStatus = 'on_track' | 'watch' | 'over_budget';

export interface DepartmentBudgetInput {
  budgetId: string;
  departmentId: string;
  departmentName: string;
  departmentCode: string;
  periodKey: string;
  fiscalYear: string;
  allocatedPaise: number;
  committedPaise: number;
  spentPaise: number;
  alertThresholdPct: number;
}

export interface DepartmentForecast extends DepartmentBudgetInput {
  totalCommittedAndSpentPaise: number;
  remainingPaise: number;
  utilizationPct: number;
  burnRatePerDayPaise: number;
  projectedEndOfQuarterPaise: number;
  variancePaise: number; // positive = projected overrun, negative = projected underspend
  daysElapsed: number;
  daysRemaining: number;
  riskStatus: ForecastRiskStatus;
}

export function getQuarterWindow(now: Date = new Date()): {
  daysElapsed: number;
  daysRemaining: number;
  totalDays: number;
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const qStartMonth = Math.floor(month / 3) * 3;
  const start = Date.UTC(year, qStartMonth, 1);
  const end = Date.UTC(year, qStartMonth + 3, 1);
  const current = Date.UTC(year, month, now.getUTCDate());
  const totalDays = Math.max(Math.round((end - start) / 86_400_000), 1);
  const rawElapsed = Math.round((current - start) / 86_400_000) + 1;
  const daysElapsed = Math.min(Math.max(rawElapsed, 15), totalDays);
  const daysRemaining = Math.max(totalDays - daysElapsed, 0);
  return { daysElapsed, daysRemaining, totalDays };
}

export function computeDepartmentForecast(
  input: DepartmentBudgetInput,
  quarterWindow?: { daysElapsed: number; daysRemaining: number; totalDays: number },
): DepartmentForecast {
  const window = quarterWindow ?? getQuarterWindow();
  const allocated = Math.max(0, Math.round(input.allocatedPaise));
  const committed = Math.max(0, Math.round(input.committedPaise));
  const spent = Math.max(0, Math.round(input.spentPaise));
  const totalCommittedAndSpentPaise = spent + committed;
  const remainingPaise = allocated - totalCommittedAndSpentPaise;

  const utilizationPct =
    allocated > 0
      ? Number(((totalCommittedAndSpentPaise / allocated) * 100).toFixed(1))
      : 0;

  const burnRatePerDayPaise =
    window.daysElapsed > 0 ? Math.round(spent / window.daysElapsed) : 0;

  const projectedAdditionalSpend =
    window.daysElapsed > 0
      ? Math.round((spent * window.daysRemaining) / window.daysElapsed)
      : 0;
  const projectedEndOfQuarterPaise = Math.max(
    totalCommittedAndSpentPaise,
    spent + Math.max(committed, projectedAdditionalSpend),
  );

  const variancePaise = projectedEndOfQuarterPaise - allocated;
  const projectedUtilPct =
    allocated > 0 ? (projectedEndOfQuarterPaise / allocated) * 100 : 0;

  let riskStatus: ForecastRiskStatus = 'on_track';
  if (totalCommittedAndSpentPaise > allocated || projectedEndOfQuarterPaise > allocated) {
    riskStatus = 'over_budget';
  } else if (
    utilizationPct >= input.alertThresholdPct ||
    projectedUtilPct >= input.alertThresholdPct
  ) {
    riskStatus = 'watch';
  }

  return {
    ...input,
    allocatedPaise: allocated,
    committedPaise: committed,
    spentPaise: spent,
    totalCommittedAndSpentPaise,
    remainingPaise,
    utilizationPct,
    burnRatePerDayPaise,
    projectedEndOfQuarterPaise,
    variancePaise,
    daysElapsed: window.daysElapsed,
    daysRemaining: window.daysRemaining,
    riskStatus,
  };
}

// ============================================================
// 3. WHAT-IF SIMULATOR (PURE, INTEGER PAISE)
// ============================================================

export const whatIfVendorSwitchSchema = z.object({
  mode: z.literal('vendor_switch'),
  label: z.string().trim().max(120).optional(),
  category: z.string().trim().min(1).max(80).default('IT Hardware'),
  quantity: z.number().int().positive().max(1_000_000),
  baselineUnitPricePaise: z.number().int().nonnegative(),
  targetUnitPricePaise: z.number().int().nonnegative(),
  taxRateBps: z.number().int().min(0).max(5000).default(1800),
  baselinePaymentTermsDays: z.number().int().min(0).max(180).default(30),
  targetPaymentTermsDays: z.number().int().min(0).max(180).default(30),
  costOfCapitalPct: z.number().min(0).max(50).default(12),
  baselineEmissionFactor: z.number().min(0).max(10).optional(),
  targetEmissionFactor: z.number().min(0).max(10).optional(),
  baselineVendorName: z.string().trim().max(120).optional(),
  targetVendorName: z.string().trim().max(120).optional(),
});

export const whatIfBulkDiscountSchema = z.object({
  mode: z.literal('bulk_discount'),
  label: z.string().trim().max(120).optional(),
  category: z.string().trim().min(1).max(80).default('Office Supplies'),
  annualQuantity: z.number().int().positive().max(10_000_000),
  unitPricePaise: z.number().int().nonnegative(),
  bulkDiscountPct: z.number().min(0).max(60),
  taxRateBps: z.number().int().min(0).max(5000).default(1800),
  baselineOrdersPerYear: z.number().int().min(1).max(365).default(12),
  bulkOrdersPerYear: z.number().int().min(1).max(365).default(4),
  shippingCostPerOrderPaise: z.number().int().nonnegative().default(0),
  holdingCostPct: z.number().min(0).max(50).default(4),
  emissionFactor: z.number().min(0).max(10).optional(),
});

export const whatIfSimulatorSchema = z.discriminatedUnion('mode', [
  whatIfVendorSwitchSchema,
  whatIfBulkDiscountSchema,
]);

export type WhatIfSimulatorInput = z.infer<typeof whatIfSimulatorSchema>;

export interface WhatIfSimulatorResult {
  mode: 'vendor_switch' | 'bulk_discount';
  title: string;
  baseline: {
    subtotalPaise: number;
    taxPaise: number;
    extraCostPaise: number; // shipping
    totalPaise: number;
    cashWorkingCapitalImpactPaise: number;
    estimatedKgCo2e: number;
  };
  scenario: {
    subtotalPaise: number;
    taxPaise: number;
    extraCostPaise: number; // shipping + holding
    totalPaise: number;
    cashWorkingCapitalImpactPaise: number;
    estimatedKgCo2e: number;
  };
  delta: {
    netSavingsPaise: number; // positive = savings, negative = higher cost
    savingsPct: number;
    cashFlowImpactPaise: number; // positive = cash freed/beneficial, negative = extra cash tied up
    carbonDeltaKgCo2e: number; // negative = reduction, positive = increase
  };
  recommendation: string;
  disclaimer: string;
}

export function calculateWhatIfScenario(input: WhatIfSimulatorInput): WhatIfSimulatorResult {
  const defaultFactor =
    DEFAULT_EMISSION_FACTORS_KG_PER_INR[input.category]?.factor ?? 0.005;

  if (input.mode === 'vendor_switch') {
    const baseSub = Math.round(input.quantity * input.baselineUnitPricePaise);
    const baseTax = calculateTaxPaise(baseSub, input.taxRateBps);
    const baseTotal = baseSub + baseTax;

    const scenSub = Math.round(input.quantity * input.targetUnitPricePaise);
    const scenTax = calculateTaxPaise(scenSub, input.taxRateBps);
    const scenTotal = scenSub + scenTax;

    const netSavingsPaise = baseTotal - scenTotal;
    const savingsPct =
      baseTotal > 0 ? Number(((netSavingsPaise / baseTotal) * 100).toFixed(2)) : 0;

    // Working capital benefit = annual value * (terms delta / 365) * cost of capital
    const termsDeltaDays = input.targetPaymentTermsDays - input.baselinePaymentTermsDays;
    const baseWcValue = Math.round(
      (baseTotal * input.baselinePaymentTermsDays * (input.costOfCapitalPct / 100)) / 365,
    );
    const scenWcValue = Math.round(
      (scenTotal * input.targetPaymentTermsDays * (input.costOfCapitalPct / 100)) / 365,
    );
    const cashFlowImpactPaise = scenWcValue - baseWcValue;

    const baseFactor = input.baselineEmissionFactor ?? defaultFactor;
    const scenFactor = input.targetEmissionFactor ?? defaultFactor;
    const baseCo2 = Number(((baseTotal / 100) * baseFactor).toFixed(1));
    const scenCo2 = Number(((scenTotal / 100) * scenFactor).toFixed(1));
    const carbonDelta = Number((scenCo2 - baseCo2).toFixed(1));

    const label =
      input.label ||
      `Vendor switch (${input.baselineVendorName || 'Current'} → ${input.targetVendorName || 'Alternative'})`;

    const recommendation =
      netSavingsPaise > 0
        ? `Recommended: saves ${formatINRCompact(netSavingsPaise)} (${savingsPct}%) with ${termsDeltaDays >= 0 ? `+${termsDeltaDays}d` : `${termsDeltaDays}d`} payment terms impact.`
        : netSavingsPaise === 0
          ? 'Cost-neutral switch. Evaluate based on delivery reliability, quality, and payment terms.'
          : `Higher cost by ${formatINRCompact(Math.abs(netSavingsPaise))} (${Math.abs(savingsPct)}%). Consider switching only if risk or lead-time gains justify the premium.`;

    return {
      mode: 'vendor_switch',
      title: label,
      baseline: {
        subtotalPaise: baseSub,
        taxPaise: baseTax,
        extraCostPaise: 0,
        totalPaise: baseTotal,
        cashWorkingCapitalImpactPaise: baseWcValue,
        estimatedKgCo2e: baseCo2,
      },
      scenario: {
        subtotalPaise: scenSub,
        taxPaise: scenTax,
        extraCostPaise: 0,
        totalPaise: scenTotal,
        cashWorkingCapitalImpactPaise: scenWcValue,
        estimatedKgCo2e: scenCo2,
      },
      delta: {
        netSavingsPaise,
        savingsPct,
        cashFlowImpactPaise,
        carbonDeltaKgCo2e: carbonDelta,
      },
      recommendation,
      disclaimer:
        'Scenario uses integer-paise math and rough spend-based CO2e factors for directional planning.',
    };
  }

  // Bulk discount mode
  const baseSub = Math.round(input.annualQuantity * input.unitPricePaise);
  const baseTax = calculateTaxPaise(baseSub, input.taxRateBps);
  const baseShipping = Math.round(input.baselineOrdersPerYear * input.shippingCostPerOrderPaise);
  const baseTotal = baseSub + baseTax + baseShipping;

  const discountedUnitPricePaise = Math.round(
    input.unitPricePaise * (1 - input.bulkDiscountPct / 100),
  );
  const scenSub = Math.round(input.annualQuantity * discountedUnitPricePaise);
  const scenTax = calculateTaxPaise(scenSub, input.taxRateBps);
  const scenShipping = Math.round(input.bulkOrdersPerYear * input.shippingCostPerOrderPaise);

  // Average inventory value tied up per order cycle
  const baseAvgInvPaise = Math.round((baseSub + baseTax) / input.baselineOrdersPerYear / 2);
  const scenAvgInvPaise = Math.round((scenSub + scenTax) / input.bulkOrdersPerYear / 2);
  const incrementalInvPaise = Math.max(scenAvgInvPaise - baseAvgInvPaise, 0);
  const holdingCostPaise = Math.round(incrementalInvPaise * (input.holdingCostPct / 100));

  const scenExtra = scenShipping + holdingCostPaise;
  const scenTotal = scenSub + scenTax + scenExtra;

  const netSavingsPaise = baseTotal - scenTotal;
  const savingsPct =
    baseTotal > 0 ? Number(((netSavingsPaise / baseTotal) * 100).toFixed(2)) : 0;

  // Cash flow impact: negative if more cash is tied up in average inventory
  const cashFlowImpactPaise = baseAvgInvPaise - scenAvgInvPaise;

  const factor = input.emissionFactor ?? defaultFactor;
  const baseCo2 = Number(((baseTotal / 100) * factor).toFixed(1));
  const shipmentReductionFactor = Math.max(
    0.85,
    1 - Math.max(input.baselineOrdersPerYear - input.bulkOrdersPerYear, 0) * 0.008,
  );
  const scenCo2 = Number((((scenSub + scenTax) / 100) * factor * shipmentReductionFactor).toFixed(1));
  const carbonDelta = Number((scenCo2 - baseCo2).toFixed(1));

  const recommendation =
    netSavingsPaise > 0
      ? `Recommended: bulk ordering (${input.bulkDiscountPct}% off, ${input.bulkOrdersPerYear} orders/yr) saves ${formatINRCompact(netSavingsPaise)} net of holding costs.`
      : `Not recommended at ${input.bulkDiscountPct}% discount: inventory holding costs outweigh the bulk savings by ${formatINRCompact(Math.abs(netSavingsPaise))}.`;

  return {
    mode: 'bulk_discount',
    title: input.label || `Bulk Buying (${input.bulkDiscountPct}% discount)`,
    baseline: {
      subtotalPaise: baseSub,
      taxPaise: baseTax,
      extraCostPaise: baseShipping,
      totalPaise: baseTotal,
      cashWorkingCapitalImpactPaise: -baseAvgInvPaise,
      estimatedKgCo2e: baseCo2,
    },
    scenario: {
      subtotalPaise: scenSub,
      taxPaise: scenTax,
      extraCostPaise: scenExtra,
      totalPaise: scenTotal,
      cashWorkingCapitalImpactPaise: -scenAvgInvPaise,
      estimatedKgCo2e: scenCo2,
    },
    delta: {
      netSavingsPaise,
      savingsPct,
      cashFlowImpactPaise,
      carbonDeltaKgCo2e: carbonDelta,
    },
    recommendation,
    disclaimer:
      'Holding costs are estimated from average cycle inventory delta. Carbon uses rough spend-based proxy adjusted slightly for shipment consolidation.',
  };
}

// ============================================================
// 4. EARLY PAYMENT OPTIMIZER (PURE, INTEGER PAISE)
// ============================================================

export interface EarlyPayCandidate {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  departmentName: string;
  status: string;
  totalPaise: number;
  invoiceDate: string;
  dueDate: string;
  earlyPayDueDate: string | null;
  invoiceEarlyPayDiscountPaise: number;
  vendorPaymentTermsDays: number;
  vendorEarlyPayDiscountPct: number;
  vendorEarlyPayDays: number;
}

export interface EarlyPayOpportunity {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  departmentName: string;
  status: string;
  totalPaise: number;
  discountPaise: number;
  discountPct: number;
  netPayablePaise: number;
  dueDate: string;
  cutoffDate: string;
  daysUntilCutoff: number;
  daysAccelerated: number;
  impliedApr: number;
  exceedsHurdle: boolean;
  recommendation: 'take_discount' | 'hold_cash' | 'expiring_soon' | 'expired';
  reason: string;
}

function diffDays(laterDateIso: string, earlierDateIso: string): number {
  const a = new Date(laterDateIso.slice(0, 10) + 'T00:00:00Z').getTime();
  const b = new Date(earlierDateIso.slice(0, 10) + 'T00:00:00Z').getTime();
  return Math.round((a - b) / 86_400_000);
}

function addDaysIso(dateIso: string, days: number): string {
  const base = new Date(dateIso.slice(0, 10) + 'T00:00:00Z').getTime();
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

export function rankEarlyPayOpportunities(
  candidates: EarlyPayCandidate[],
  hurdleRatePct = 12,
  todayIso: string = new Date().toISOString().slice(0, 10),
): {
  hurdleRatePct: number;
  opportunities: EarlyPayOpportunity[];
  excludedFlaggedCount: number;
  totalDiscountAvailablePaise: number;
  recommendedDiscountPaise: number;
  recommendedCount: number;
  avgImpliedApr: number;
} {
  let excludedFlaggedCount = 0;
  const opportunities: EarlyPayOpportunity[] = [];

  for (const c of candidates) {
    if (c.status === 'flagged' || c.status === 'disputed' || c.status === 'rejected') {
      excludedFlaggedCount++;
      continue;
    }
    if (!['approved_to_pay', 'scheduled', 'matched', 'needs_review'].includes(c.status)) {
      continue;
    }

    const discountPaise =
      c.invoiceEarlyPayDiscountPaise > 0
        ? c.invoiceEarlyPayDiscountPaise
        : c.vendorEarlyPayDiscountPct > 0
          ? calculateEarlyPayDiscountPaise(c.totalPaise, c.vendorEarlyPayDiscountPct)
          : 0;

    if (discountPaise <= 0 || c.totalPaise <= 0) continue;

    const cutoffDate =
      c.earlyPayDueDate?.slice(0, 10) ??
      addDaysIso(c.invoiceDate, c.vendorEarlyPayDays > 0 ? c.vendorEarlyPayDays : 10);

    const effectiveDiscountPct =
      c.vendorEarlyPayDiscountPct > 0
        ? Number(c.vendorEarlyPayDiscountPct.toFixed(2))
        : Number(((discountPaise / c.totalPaise) * 100).toFixed(2));

  const nextDays = Math.max(diffDays(c.dueDate, c.invoiceDate), c.vendorPaymentTermsDays || 30);
    const earlyDays = Math.max(diffDays(cutoffDate, c.invoiceDate), 0);
    const rawAccelerated = diffDays(c.dueDate, cutoffDate);
    const daysAccelerated = rawAccelerated > 0 ? rawAccelerated : 0;
    const daysUntilCutoff = diffDays(cutoffDate, todayIso);

    const impliedApr =
      daysAccelerated > 0
        ? calculateImpliedApr(
            effectiveDiscountPct,
            nextDays,
            Math.max(earlyDays, nextDays - daysAccelerated),
          )
        : 0;

    const exceedsHurdle = impliedApr >= hurdleRatePct;
    let recommendation: EarlyPayOpportunity['recommendation'] = 'hold_cash';
    let reason = `Implied APR ${impliedApr}% is below your ${hurdleRatePct}% cost of capital.`;

    if (daysUntilCutoff < 0) {
      recommendation = 'expired';
      reason = `Early-pay cutoff (${cutoffDate}) has passed.`;
    } else if (exceedsHurdle && daysUntilCutoff <= 3) {
      recommendation = 'expiring_soon';
      reason = `Act quickly: ${impliedApr}% APR beats ${hurdleRatePct}% hurdle and expires in ${daysUntilCutoff}d.`;
    } else if (exceedsHurdle) {
      recommendation = 'take_discount';
      reason = `Strong return: ${impliedApr}% APR beats ${hurdleRatePct}% hurdle (+${(impliedApr - hurdleRatePct).toFixed(1)}% spread).`;
    }

    opportunities.push({
      invoiceId: c.invoiceId,
      invoiceNumber: c.invoiceNumber,
      vendorId: c.vendorId,
      vendorName: c.vendorName,
      departmentName: c.departmentName,
      status: c.status,
      totalPaise: c.totalPaise,
      discountPaise,
      discountPct: effectiveDiscountPct,
      netPayablePaise: Math.max(c.totalPaise - discountPaise, 0),
      dueDate: c.dueDate.slice(0, 10),
      cutoffDate,
      daysUntilCutoff,
      daysAccelerated,
      impliedApr,
      exceedsHurdle,
      recommendation,
      reason,
    });
  }

  // Sort: actionable first, then highest implied APR, then highest discountPaise
  const statusWeight: Record<EarlyPayOpportunity['recommendation'], number> = {
    expiring_soon: 0,
    take_discount: 1,
    hold_cash: 2,
    expired: 3,
  };
  opportunities.sort((a, b) => {
    const wDiff = statusWeight[a.recommendation] - statusWeight[b.recommendation];
    if (wDiff !== 0) return wDiff;
    if (b.impliedApr !== a.impliedApr) return b.impliedApr - a.impliedApr;
    return b.discountPaise - a.discountPaise;
  });

  const actionable = opportunities.filter((o) => o.recommendation !== 'expired');
  const recommended = actionable.filter(
    (o) => o.recommendation === 'take_discount' || o.recommendation === 'expiring_soon',
  );
  const totalDiscountAvailablePaise = actionable.reduce((s, o) => s + o.discountPaise, 0);
  const recommendedDiscountPaise = recommended.reduce((s, o) => s + o.discountPaise, 0);
  const avgImpliedApr =
    actionable.length > 0
      ? Number(
          (actionable.reduce((s, o) => s + o.impliedApr, 0) / actionable.length).toFixed(2),
        )
      : 0;

  return {
    hurdleRatePct,
    opportunities,
    excludedFlaggedCount,
    totalDiscountAvailablePaise,
    recommendedDiscountPaise,
    recommendedCount: recommended.length,
    avgImpliedApr,
  };
}

// ============================================================
// 5. CASH FLOW CALENDAR BUILDER
// ============================================================

export type CashFlowEventType =
  | 'paid'
  | 'scheduled'
  | 'due'
  | 'early_pay_cutoff'
  | 'contract_expiry';

export interface CashFlowEvent {
  id: string;
  date: string; // YYYY-MM-DD
  type: CashFlowEventType;
  title: string;
  subtitle: string;
  amountPaise: number;
  discountPaise?: number;
  entityType: 'invoice' | 'contract';
  entityId: string;
  status: string;
}

export function buildCashFlowCalendar(params: {
  invoices: {
    id: string;
    invoiceNumber: string;
    vendorName: string;
    status: string;
    totalPaise: number;
    dueDate: string;
    earlyPayDueDate: string | null;
    earlyPayDiscountPaise: number;
    paidAt: string | null;
  }[];
  contracts: {
    id: string;
    contractNumber: string;
    title: string;
    vendorName: string;
    endDate: string;
    valuePaise: number;
    status: string;
  }[];
  todayIso?: string;
}) {
  const today = (params.todayIso ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
  const windowStart = addDaysIso(today, -30);
  const windowEnd = addDaysIso(today, 60);
  const next7 = addDaysIso(today, 7);
  const next30 = addDaysIso(today, 30);

  const inWindow = (d: string) => d >= windowStart && d <= windowEnd;
  const events: CashFlowEvent[] = [];

  for (const inv of params.invoices) {
    if (inv.status === 'paid' && inv.paidAt) {
      const d = inv.paidAt.slice(0, 10);
      if (inWindow(d)) {
        events.push({
          id: `paid_${inv.id}`,
          date: d,
          type: 'paid',
          title: inv.invoiceNumber,
          subtitle: `${inv.vendorName} · Settled`,
          amountPaise: inv.totalPaise,
          entityType: 'invoice',
          entityId: inv.id,
          status: inv.status,
        });
      }
      continue;
    }

    if (['rejected', 'disputed'].includes(inv.status)) continue;

    const due = inv.dueDate.slice(0, 10);
    if (inWindow(due)) {
      events.push({
        id: `due_${inv.id}`,
        date: due,
        type: inv.status === 'scheduled' ? 'scheduled' : 'due',
        title: inv.invoiceNumber,
        subtitle: `${inv.vendorName} · ${inv.status === 'scheduled' ? 'Scheduled payout' : 'Invoice due'}`,
        amountPaise: inv.totalPaise,
        entityType: 'invoice',
        entityId: inv.id,
        status: inv.status,
      });
    }

    if (
      inv.earlyPayDueDate &&
      inv.earlyPayDiscountPaise > 0 &&
      ['approved_to_pay', 'scheduled', 'matched', 'needs_review'].includes(inv.status)
    ) {
      const cut = inv.earlyPayDueDate.slice(0, 10);
      if (inWindow(cut)) {
        events.push({
          id: `ep_${inv.id}`,
          date: cut,
          type: 'early_pay_cutoff',
          title: `Early-Pay: ${inv.invoiceNumber}`,
          subtitle: `${inv.vendorName} · Save ${formatINRCompact(inv.earlyPayDiscountPaise)}`,
          amountPaise: inv.totalPaise - inv.earlyPayDiscountPaise,
          discountPaise: inv.earlyPayDiscountPaise,
          entityType: 'invoice',
          entityId: inv.id,
          status: inv.status,
        });
      }
    }
  }

  for (const cnt of params.contracts) {
    if (cnt.status === 'terminated' || cnt.status === 'expired') continue;
    const end = cnt.endDate.slice(0, 10);
    if (inWindow(end)) {
      events.push({
        id: `cnt_${cnt.id}`,
        date: end,
        type: 'contract_expiry',
        title: cnt.title,
        subtitle: `${cnt.vendorName} · ${cnt.contractNumber}`,
        amountPaise: cnt.valuePaise,
        entityType: 'contract',
        entityId: cnt.id,
        status: cnt.status,
      });
    }
  }

  events.sort((a, b) => a.date.localeCompare(b.date));

  const groupedByDate: Record<string, CashFlowEvent[]> = {};
  for (const ev of events) {
    const bucket = groupedByDate[ev.date] ?? [];
    bucket.push(ev);
    groupedByDate[ev.date] = bucket;
  }

  const paidLast30Paise = events
    .filter((e) => e.type === 'paid' && e.date >= windowStart && e.date <= today)
    .reduce((s, e) => s + e.amountPaise, 0);

  const dueNext7Paise = events
    .filter((e) => (e.type === 'due' || e.type === 'scheduled') && e.date >= today && e.date <= next7)
    .reduce((s, e) => s + e.amountPaise, 0);

  const dueNext30Paise = events
    .filter((e) => (e.type === 'due' || e.type === 'scheduled') && e.date >= today && e.date <= next30)
    .reduce((s, e) => s + e.amountPaise, 0);

  const dueNext60Paise = events
    .filter((e) => (e.type === 'due' || e.type === 'scheduled') && e.date >= today && e.date <= windowEnd)
    .reduce((s, e) => s + e.amountPaise, 0);

  const earlyPaySavingsWindowPaise = events
    .filter((e) => e.type === 'early_pay_cutoff' && e.date >= today)
    .reduce((s, e) => s + (e.discountPaise ?? 0), 0);

  const expiringContractsCount = events.filter(
    (e) => e.type === 'contract_expiry' && e.date >= today,
  ).length;

  return {
    windowStart,
    windowEnd,
    today,
    summary: {
      paidLast30Paise,
      dueNext7Paise,
      dueNext30Paise,
      dueNext60Paise,
      earlyPaySavingsWindowPaise,
      expiringContractsCount,
    },
    events,
    groupedByDate,
  };
}

// ============================================================
// 6. CARBON ESTIMATE ENGINE (ROUGH SPEND-BASED PROXY)
// ============================================================

export const CARBON_DISCLAIMER =
  'Rough spend-based estimate only — computed as (invoice spend in INR × category/vendor emission factor). Not an audited GHG inventory. Refine factors below with supplier-specific data.';

export interface CarbonFactorRow {
  id: string;
  category: string;
  vendorId: string | null;
  vendorName?: string | null;
  factorKgCo2PerInr: number;
  unit: string;
  sourceNote: string;
  isCustom: boolean;
  updatedAt: string;
}

export interface CarbonInvoiceInput {
  id: string;
  vendorId: string;
  vendorName: string;
  category: string;
  status: string;
  totalPaise: number;
}

export function computeCarbonEstimate(
  invoiceRows: CarbonInvoiceInput[],
  factorRows: CarbonFactorRow[],
) {
  const vendorFactorMap = new Map<string, CarbonFactorRow>();
  const categoryFactorMap = new Map<string, CarbonFactorRow>();

  for (const f of factorRows) {
    if (f.vendorId) {
      vendorFactorMap.set(`${f.vendorId}::${f.category}`, f);
    } else {
      categoryFactorMap.set(f.category, f);
    }
  }

  const eligible = invoiceRows.filter((inv) =>
    ['paid', 'approved_to_pay', 'scheduled'].includes(inv.status),
  );

  const categoryBuckets = new Map<
    string,
    { category: string; spendPaise: number; kgCo2e: number; factorUsed: number; invoiceCount: number; isCustom: boolean }
  >();
  const vendorBuckets = new Map<
    string,
    { vendorId: string; vendorName: string; category: string; spendPaise: number; kgCo2e: number; factorUsed: number; invoiceCount: number }
  >();

  let totalSpendPaise = 0;
  let totalKgCo2e = 0;

  for (const inv of eligible) {
    const customVendor = vendorFactorMap.get(`${inv.vendorId}::${inv.category}`);
    const catFactor = categoryFactorMap.get(inv.category);
    const defaultProxy = DEFAULT_EMISSION_FACTORS_KG_PER_INR[inv.category];

    const factor =
      customVendor?.factorKgCo2PerInr ??
      catFactor?.factorKgCo2PerInr ??
      defaultProxy?.factor ??
      0.005;
    const isCustom = Boolean(customVendor?.isCustom || catFactor?.isCustom);

    const spendRupees = inv.totalPaise / 100;
    const kgCo2e = spendRupees * factor;

    totalSpendPaise += inv.totalPaise;
    totalKgCo2e += kgCo2e;

    const cb = categoryBuckets.get(inv.category) ?? {
      category: inv.category,
      spendPaise: 0,
      kgCo2e: 0,
      factorUsed: factor,
      invoiceCount: 0,
      isCustom,
    };
    cb.spendPaise += inv.totalPaise;
    cb.kgCo2e += kgCo2e;
    cb.invoiceCount += 1;
    cb.isCustom = cb.isCustom || isCustom;
    categoryBuckets.set(inv.category, cb);

    const vb = vendorBuckets.get(inv.vendorId) ?? {
      vendorId: inv.vendorId,
      vendorName: inv.vendorName,
      category: inv.category,
      spendPaise: 0,
      kgCo2e: 0,
      factorUsed: factor,
      invoiceCount: 0,
    };
    vb.spendPaise += inv.totalPaise;
    vb.kgCo2e += kgCo2e;
    vb.invoiceCount += 1;
    vendorBuckets.set(inv.vendorId, vb);
  }

  const byCategory = Array.from(categoryBuckets.values())
    .map((c) => ({
      ...c,
      kgCo2e: Number(c.kgCo2e.toFixed(1)),
      tonnesCo2e: Number((c.kgCo2e / 1000).toFixed(3)),
    }))
    .sort((a, b) => b.kgCo2e - a.kgCo2e);

  const byVendor = Array.from(vendorBuckets.values())
    .map((v) => ({
      ...v,
      kgCo2e: Number(v.kgCo2e.toFixed(1)),
      tonnesCo2e: Number((v.kgCo2e / 1000).toFixed(3)),
    }))
    .sort((a, b) => b.kgCo2e - a.kgCo2e);

  const roundedTotalKg = Number(totalKgCo2e.toFixed(1));
  const totalTonnesCo2e = Number((totalKgCo2e / 1000).toFixed(2));
  const spendLakhs = totalSpendPaise / 100 / 100_000;
  const avgIntensityKgPerLakhInr =
    spendLakhs > 0 ? Number((totalKgCo2e / spendLakhs).toFixed(1)) : 0;

  const mergedFactors: CarbonFactorRow[] = factorRows.map((f) => ({ ...f }));
  for (const [category, proxy] of Object.entries(DEFAULT_EMISSION_FACTORS_KG_PER_INR)) {
    if (!categoryFactorMap.has(category)) {
      mergedFactors.push({
        id: `default:${category}`,
        category,
        vendorId: null,
        vendorName: null,
        factorKgCo2PerInr: proxy.factor,
        unit: 'kg CO2e / INR',
        sourceNote: proxy.source,
        isCustom: false,
        updatedAt: '',
      });
    }
  }
  mergedFactors.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category);
    if (catCmp !== 0) return catCmp;
    if (!a.vendorId && b.vendorId) return -1;
    if (a.vendorId && !b.vendorId) return 1;
    return (a.vendorName ?? '').localeCompare(b.vendorName ?? '');
  });

  return {
    isEstimate: true as const,
    methodology: 'spend_based_proxy',
    disclaimer: CARBON_DISCLAIMER,
    invoiceCount: eligible.length,
    totalSpendPaise,
    totalKgCo2e: roundedTotalKg,
    totalTonnesCo2e,
    avgIntensityKgPerLakhInr,
    byCategory,
    byVendor,
    factors: mergedFactors,
  };
}

// ============================================================
// 7. MONTHLY SPEND SERIES (STRICTLY ACTUAL D1 DATA — NO SYNTHETIC WEIGHTS)
// ============================================================

export interface MonthlySpendInvoiceInput {
  status: string;
  invoiceDate: string;
  paidAt: string | null;
  totalPaise: number;
}

export interface MonthlyBudgetInput {
  allocatedPaise: number;
  period?: string;
}

export function computeMonthlyBudgetPaise(budgets: MonthlyBudgetInput[]): number {
  let monthlyTotal = 0;
  for (const b of budgets) {
    const alloc = Math.max(b.allocatedPaise, 0);
    if (b.period === 'annual') {
      monthlyTotal += alloc / 12;
    } else if (b.period === 'monthly') {
      monthlyTotal += alloc;
    } else {
      monthlyTotal += alloc / 3;
    }
  }
  return Math.max(Math.round(monthlyTotal), 0);
}

/**
 * Builds the 6-month actual spend vs monthly budget series from real invoice rows.
 * Months without qualifying invoices strictly report `spendPaise: 0` (never fabricated).
 */
export function buildMonthlySpendSeries(
  invRows: MonthlySpendInvoiceInput[],
  budgetRows: MonthlyBudgetInput[],
  now: Date = new Date(),
): { month: string; spendPaise: number; budgetPaise: number }[] {
  const monthlyBudgetPaise = computeMonthlyBudgetPaise(budgetRows);
  const months: { key: string; label: string }[] = [];

  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });
    months.push({ key, label });
  }

  const bucket = new Map<string, number>();
  for (const inv of invRows) {
    if (!['paid', 'approved_to_pay', 'scheduled'].includes(inv.status)) continue;
    const dateKey = (inv.paidAt ?? inv.invoiceDate).slice(0, 7);
    bucket.set(dateKey, (bucket.get(dateKey) ?? 0) + inv.totalPaise);
  }

  return months.map((m) => ({
    month: m.label,
    spendPaise: bucket.get(m.key) ?? 0,
    budgetPaise: monthlyBudgetPaise,
  }));
}

// Re-export helper used by dashboard builder
export { percentageChange };
