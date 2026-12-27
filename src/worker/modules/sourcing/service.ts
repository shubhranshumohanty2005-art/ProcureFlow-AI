import type { RiskLevel } from '@shared/constants.ts';
import { formatINR } from '@shared/money.ts';

export const SPLIT_ORDER_THRESHOLD_PAISE = 200_000 * 100; // ₹2,00,000
export const SPLIT_ORDER_WINDOW_DAYS = 7;
export const PRICE_ANOMALY_THRESHOLD_PCT = 15;
export const CONTRACT_EXPIRING_SOON_DAYS = 30;

// ============================================================
// 1. DETERMINISTIC VENDOR RISK SCORE
// ============================================================

export interface VendorRiskInput {
  onTimeRatePct: number; // 0-100
  invoiceErrorRatePct: number; // 0-100
  hasUnverifiedBankChange: boolean;
  priceChangeVolatilityPct?: number; // avg absolute % price swing (0-100+)
}

export interface VendorRiskBreakdown {
  lateDeliveryPoints: number; // max 35
  invoiceErrorPoints: number; // max 25
  bankChangePoints: number; // max 25
  priceChangePoints: number; // max 15
}

export interface VendorRiskResult {
  riskScore: number; // 0-100 (higher = riskier)
  riskLevel: RiskLevel;
  breakdown: VendorRiskBreakdown;
  factors: string[];
}

export function classifyRiskLevel(score: number): RiskLevel {
  if (score >= 75) return 'critical';
  if (score >= 50) return 'high';
  if (score >= 25) return 'medium';
  return 'low';
}

/**
 * Deterministic vendor risk score (0–100, higher = riskier).
 * Weights:
 * - Late delivery rate: up to 35 points
 * - Invoice error rate: up to 25 points
 * - Unverified bank account change flag: 25 points
 * - Price change volatility: up to 15 points
 */
export function calculateVendorRiskScore(input: VendorRiskInput): VendorRiskResult {
  const safeOnTime = Math.min(100, Math.max(0, Number.isFinite(input.onTimeRatePct) ? input.onTimeRatePct : 92));
  const lateRatePct = 100 - safeOnTime;
  const safeErrRate = Math.min(100, Math.max(0, Number.isFinite(input.invoiceErrorRatePct) ? input.invoiceErrorRatePct : 0));
  const safePriceVol = Math.max(0, Number.isFinite(input.priceChangeVolatilityPct ?? 0) ? (input.priceChangeVolatilityPct ?? 0) : 0);

  // Late deliveries: 40% late rate maxes out the 35-point bucket
  const lateDeliveryPoints = Math.round(Math.min(35, (lateRatePct / 40) * 35));
  // Invoice error rate: 15% error rate maxes out the 25-point bucket
  const invoiceErrorPoints = Math.round(Math.min(25, (safeErrRate / 15) * 25));
  // Bank change flag: binary 25-point critical risk penalty until verified
  const bankChangePoints = input.hasUnverifiedBankChange ? 25 : 0;
  // Price volatility: 30% swing maxes out the 15-point bucket
  const priceChangePoints = Math.round(Math.min(15, (safePriceVol / 30) * 15));

  const riskScore = Math.min(
    100,
    Math.max(0, lateDeliveryPoints + invoiceErrorPoints + bankChangePoints + priceChangePoints),
  );
  const riskLevel = classifyRiskLevel(riskScore);

  const factors: string[] = [];
  if (lateRatePct >= 20) {
    factors.push(`High late delivery rate (${lateRatePct.toFixed(1)}%)`);
  } else if (lateRatePct >= 10) {
    factors.push(`Moderate late deliveries (${lateRatePct.toFixed(1)}%)`);
  }
  if (safeErrRate >= 5) {
    factors.push(`Elevated invoice error rate (${safeErrRate.toFixed(1)}%)`);
  }
  if (input.hasUnverifiedBankChange) {
    factors.push('Unverified bank account change flagged for fraud review');
  }
  if (safePriceVol >= 15) {
    factors.push(`Significant price change volatility (${safePriceVol.toFixed(1)}%)`);
  }
  if (factors.length === 0) {
    factors.push('Strong delivery reliability, clean invoicing, and verified bank details');
  }

  return {
    riskScore,
    riskLevel,
    breakdown: {
      lateDeliveryPoints,
      invoiceErrorPoints,
      bankChangePoints,
      priceChangePoints,
    },
    factors,
  };
}

// ============================================================
// 2. PRICE ANOMALY DETECTION
// ============================================================

export interface PriceAnomalyResult {
  score: number; // 0.0 - 1.0
  isAnomaly: boolean;
  deviationPct: number;
  reason: string | null;
}

/**
 * Deterministic price anomaly detector comparing quoted total/unit price against historical average.
 * Deviation > 15% above historical average triggers an anomaly score scaling from 0.45 up to 1.0.
 */
export function detectPriceAnomaly(params: {
  quotedAmountPaise: number;
  historicalAvgPaise: number | null | undefined;
  itemLabel?: string;
}): PriceAnomalyResult {
  const { quotedAmountPaise, historicalAvgPaise, itemLabel } = params;
  if (!historicalAvgPaise || historicalAvgPaise <= 0 || quotedAmountPaise <= 0) {
    return {
      score: 0,
      isAnomaly: false,
      deviationPct: 0,
      reason: null,
    };
  }

  const deviationPct = Number(
    (((quotedAmountPaise - historicalAvgPaise) / historicalAvgPaise) * 100).toFixed(1),
  );

  if (deviationPct <= 0) {
    return { score: 0, isAnomaly: false, deviationPct, reason: null };
  }

  if (deviationPct <= PRICE_ANOMALY_THRESHOLD_PCT) {
    // Low benign variance between 0% and 15%
    const mildScore = Number(((deviationPct / PRICE_ANOMALY_THRESHOLD_PCT) * 0.25).toFixed(2));
    return { score: mildScore, isAnomaly: false, deviationPct, reason: null };
  }

  // Above 15%: scale smoothly from 0.45 (at 15.1%) to 1.0 (at 45%+)
  const excess = deviationPct - PRICE_ANOMALY_THRESHOLD_PCT;
  const score = Number(Math.min(1, 0.45 + (excess / 30) * 0.55).toFixed(2));
  const prefix = itemLabel ? `Quoted price for ${itemLabel}` : 'Quoted price';
  const reason = `${prefix} (${formatINR(quotedAmountPaise, { decimals: false })}) is ${deviationPct}% above historical average (${formatINR(historicalAvgPaise, { decimals: false })}).`;

  return {
    score,
    isAnomaly: true,
    deviationPct,
    reason,
  };
}

// ============================================================
// 3. SMART VENDOR RECOMMENDATION (45% price, 30% quality, 25% delivery)
// ============================================================

export interface QuoteCandidate {
  id: string;
  vendorName: string;
  totalPaise: number;
  deliveryDays: number;
  qualityScore: number; // 0-100
  onTimeRatePct?: number; // 0-100
}

export interface RankedQuoteResult {
  id: string;
  recommendationScore: number; // 0-100
  isRecommended: boolean;
  recommendationReason: string;
  breakdown: {
    priceComponent: number; // 0-100 raw
    qualityComponent: number; // 0-100 raw
    deliveryComponent: number; // 0-100 raw
  };
}

/**
 * Deterministic smart vendor recommendation ranking quotes on:
 * - Price: 45% (relative to lowest quote in batch; lower is better)
 * - Quality: 30% (vendor quality score 0–100)
 * - Delivery time: 25% (relative to fastest delivery in batch; faster is better)
 */
export function rankQuotesForRecommendation(candidates: QuoteCandidate[]): RankedQuoteResult[] {
  if (candidates.length === 0) return [];

  const positiveTotals = candidates.map((c) => Math.max(c.totalPaise, 1));
  const minTotal = Math.min(...positiveTotals);
  const avgTotal = positiveTotals.reduce((acc, v) => acc + v, 0) / positiveTotals.length;

  const positiveDays = candidates.map((c) => Math.max(c.deliveryDays, 1));
  const minDays = Math.min(...positiveDays);

  const scored = candidates.map((c) => {
    const safeTotal = Math.max(c.totalPaise, 1);
    const safeDays = Math.max(c.deliveryDays, 1);

    // Price score (0-100): lowest quote gets 100, proportional drop-off
    const priceComponent = Math.min(100, Math.max(0, (minTotal / safeTotal) * 100));
    // Quality score (0-100)
    const qualityComponent = Math.min(100, Math.max(0, c.qualityScore));
    // Delivery score (0-100): fastest delivery gets 100
    const deliveryComponent = Math.min(100, Math.max(0, (minDays / safeDays) * 100));

    const weighted = priceComponent * 0.45 + qualityComponent * 0.3 + deliveryComponent * 0.25;
    const recommendationScore = Number(weighted.toFixed(1));

    const priceDeltaVsAvg = avgTotal > 0 ? Number((((safeTotal - avgTotal) / avgTotal) * 100).toFixed(1)) : 0;
    const priceDeltaVsMin = minTotal > 0 ? Number((((safeTotal - minTotal) / minTotal) * 100).toFixed(1)) : 0;

    return {
      candidate: c,
      recommendationScore,
      priceComponent: Number(priceComponent.toFixed(1)),
      qualityComponent: Number(qualityComponent.toFixed(1)),
      deliveryComponent: Number(deliveryComponent.toFixed(1)),
      priceDeltaVsAvg,
      priceDeltaVsMin,
    };
  });

  // Sort descending by recommendationScore, tie-break by lower totalPaise, then faster deliveryDays
  scored.sort((a, b) => {
    if (b.recommendationScore !== a.recommendationScore) {
      return b.recommendationScore - a.recommendationScore;
    }
    if (a.candidate.totalPaise !== b.candidate.totalPaise) {
      return a.candidate.totalPaise - b.candidate.totalPaise;
    }
    return a.candidate.deliveryDays - b.candidate.deliveryDays;
  });

  return scored.map((entry, idx) => {
    const isRecommended = idx === 0;
    const reasons: string[] = [];

    if (candidates.length === 1) {
      reasons.push(`Sole submitted quote with quality score ${entry.candidate.qualityScore}/100`);
      reasons.push(`${entry.candidate.deliveryDays}-day delivery`);
    } else if (isRecommended) {
      if (entry.priceDeltaVsMin === 0) {
        const avgNote = entry.priceDeltaVsAvg < 0 ? ` (${entry.priceDeltaVsAvg}% vs avg)` : '';
        reasons.push(`Lowest total landed cost${avgNote}`);
      } else {
        reasons.push(`Balanced value (+${entry.priceDeltaVsMin}% vs lowest)`);
      }
      if (entry.candidate.onTimeRatePct !== undefined) {
        reasons.push(`${entry.candidate.onTimeRatePct.toFixed(0)}% on-time (${entry.candidate.qualityScore}/100 quality)`);
      } else {
        reasons.push(`${entry.candidate.qualityScore}/100 quality score`);
      }
      reasons.push(`${entry.candidate.deliveryDays}-day lead time`);
    } else {
      if (entry.priceDeltaVsMin > 10) {
        reasons.push(`Strong quality (${entry.candidate.qualityScore}) but +${entry.priceDeltaVsMin}% above lowest quote`);
      } else if (entry.candidate.deliveryDays > minDays + 2) {
        reasons.push(`Competitive price, slower ${entry.candidate.deliveryDays}-day delivery`);
      } else {
        reasons.push(`Scored ${entry.recommendationScore} vs top pick (${scored[0]?.recommendationScore ?? 0})`);
      }
    }

    return {
      id: entry.candidate.id,
      recommendationScore: entry.recommendationScore,
      isRecommended,
      recommendationReason: `${reasons.join(', ')}.`,
      breakdown: {
        priceComponent: entry.priceComponent,
        qualityComponent: entry.qualityComponent,
        deliveryComponent: entry.deliveryComponent,
      },
    };
  });
}

// ============================================================
// 4. SPLIT-ORDER DETECTOR (Same vendor within 7 days crossing ₹2L)
// ============================================================

export interface ExistingPoForSplitCheck {
  id: string;
  poNumber: string;
  vendorId: string;
  totalPaise: number;
  status: string;
  createdAt: string;
}

export interface SplitOrderResult {
  flagged: boolean;
  groupId: string | null;
  combinedTotalPaise: number;
  thresholdPaise: number;
  windowDays: number;
  matchingPoIds: string[];
  matchingPoNumbers: string[];
  description: string | null;
}

/**
 * Detects potential split orders: multiple non-cancelled POs to the same vendor
 * within a 7-day window whose combined total crosses the ₹2L admin approval threshold,
 * where at least one individual PO stays below the threshold.
 */
export function detectSplitOrders(params: {
  vendorId: string;
  newPoTotalPaise: number;
  newPoNumber?: string;
  existingPos: ExistingPoForSplitCheck[];
  referenceDateIso?: string;
  thresholdPaise?: number;
  windowDays?: number;
}): SplitOrderResult {
  const thresholdPaise = params.thresholdPaise ?? SPLIT_ORDER_THRESHOLD_PAISE;
  const windowDays = params.windowDays ?? SPLIT_ORDER_WINDOW_DAYS;
  const refMs = params.referenceDateIso ? new Date(params.referenceDateIso).getTime() : Date.now();
  const windowMs = windowDays * 86_400 * 1000;

  const recentSameVendor = params.existingPos.filter((po) => {
    if (po.vendorId !== params.vendorId) return false;
    if (po.status === 'cancelled') return false;
    const poMs = new Date(po.createdAt).getTime();
    if (Number.isNaN(poMs)) return false;
    return Math.abs(refMs - poMs) <= windowMs;
  });

  if (recentSameVendor.length === 0) {
    return {
      flagged: false,
      groupId: null,
      combinedTotalPaise: params.newPoTotalPaise,
      thresholdPaise,
      windowDays,
      matchingPoIds: [],
      matchingPoNumbers: [],
      description: null,
    };
  }

  const combinedTotalPaise =
    params.newPoTotalPaise + recentSameVendor.reduce((sum, po) => sum + po.totalPaise, 0);

  const anyIndividualBelowThreshold =
    params.newPoTotalPaise < thresholdPaise ||
    recentSameVendor.some((po) => po.totalPaise < thresholdPaise);

  const crossesThreshold = combinedTotalPaise >= thresholdPaise && anyIndividualBelowThreshold;
  if (!crossesThreshold) {
    return {
      flagged: false,
      groupId: null,
      combinedTotalPaise,
      thresholdPaise,
      windowDays,
      matchingPoIds: recentSameVendor.map((p) => p.id),
      matchingPoNumbers: recentSameVendor.map((p) => p.poNumber),
      description: null,
    };
  }

  const dateKey = new Date(refMs).toISOString().slice(0, 10).replace(/-/g, '');
  const groupId = `grp_split_${params.vendorId.slice(-6)}_${dateKey}`;
  const poListLabel = [
    ...recentSameVendor.map((p) => `${p.poNumber} (${formatINR(p.totalPaise, { decimals: false })})`),
    `${params.newPoNumber ?? 'New PO'} (${formatINR(params.newPoTotalPaise, { decimals: false })})`,
  ].join(', ');

  return {
    flagged: true,
    groupId,
    combinedTotalPaise,
    thresholdPaise,
    windowDays,
    matchingPoIds: recentSameVendor.map((p) => p.id),
    matchingPoNumbers: recentSameVendor.map((p) => p.poNumber),
    description: `Multiple POs within ${windowDays} days (${poListLabel}) sum to ${formatINR(combinedTotalPaise, { decimals: false })}, crossing the ${formatINR(thresholdPaise, { decimals: false })} approval threshold.`,
  };
}

// ============================================================
// 5. CONTRACT TEXT REGEX EXTRACTION FALLBACK
// ============================================================

export interface ExtractedContractData {
  title: string | null;
  contractNumber: string | null;
  startDate: string | null;
  endDate: string | null;
  renewalDate: string | null;
  noticePeriodDays: number | null;
  autoRenew: boolean | null;
  valueRupees: number | null;
  keyTerms: string[];
  confidence: number;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function normalizeDateCandidate(raw: string): string | null {
  const cleaned = raw.trim();

  // YYYY-MM-DD
  const iso = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso?.[1] && iso[2] && iso[3]) {
    const m = iso[2].padStart(2, '0');
    const d = iso[3].padStart(2, '0');
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${iso[1]}-${m}-${d}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (Indian convention)
  const dmy = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy?.[1] && dmy[2] && dmy[3]) {
    const d = dmy[1].padStart(2, '0');
    const m = dmy[2].padStart(2, '0');
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${dmy[3]}-${m}-${d}`;
    }
  }

  // "15 April 2026" or "15 Apr, 2026"
  const dMonY = cleaned.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/);
  if (dMonY?.[1] && dMonY[2] && dMonY[3]) {
    const m = MONTH_MAP[dMonY[2].toLowerCase()];
    if (m) {
      return `${dMonY[3]}-${m}-${dMonY[1].padStart(2, '0')}`;
    }
  }

  // "April 15, 2026"
  const monDY = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (monDY?.[1] && monDY[2] && monDY[3]) {
    const m = MONTH_MAP[monDY[1].toLowerCase()];
    if (m) {
      return `${monDY[3]}-${m}-${monDY[2].padStart(2, '0')}`;
    }
  }

  return null;
}

function findDateByLabel(text: string, labelPattern: RegExp): string | null {
  const match = text.match(labelPattern);
  if (!match?.[1]) return null;
  return normalizeDateCandidate(match[1]);
}

function extractRupeesValue(text: string): number | null {
  // Check Crores first: e.g. "₹1.5 Cr" or "INR 2 Crore"
  const crMatch = text.match(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s*(?:cr|crore|crores)\b/i);
  if (crMatch?.[1]) {
    const n = Number(crMatch[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n * 10_000_000);
  }

  // Check Lakhs: e.g. "₹18.5 Lakh" or "Rs. 12 L"
  const lakhMatch = text.match(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs)\b/i);
  if (lakhMatch?.[1]) {
    const n = Number(lakhMatch[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n * 100_000);
  }

  // Explicit labeled contract value
  const labeledMatch = text.match(
    /(?:total\s+value|contract\s+value|annual\s+value|agreement\s+value|amount|fees?)\s*[:=-]?\s*(?:₹|INR|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i,
  );
  if (labeledMatch?.[1]) {
    const n = Number(labeledMatch[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }

  // Fallback currency symbol amount
  const genericMatch = text.match(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (genericMatch?.[1]) {
    const n = Number(genericMatch[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }

  return null;
}

/**
 * Deterministic regex fallback for contract metadata extraction when Workers AI
 * is unavailable or fails schema validation.
 */
export function extractContractFallback(rawText: string): ExtractedContractData {
  const text = rawText.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Title heuristic: explicit "Title:" / "Agreement:" line, or first short heading line
  let title: string | null = null;
  const titleMatch = text.match(/(?:title|agreement|subject)\s*[:=-]\s*([^\n]{3,120})/i);
  if (titleMatch?.[1]) {
    title = titleMatch[1].trim();
  } else if (lines[0] && lines[0].length >= 4 && lines[0].length <= 120) {
    title = lines[0].replace(/^#+\s*/, '').trim();
  }

  // Contract number: MSA-2026-011, HW/2026/004, Contract No: CNT-99
  let contractNumber: string | null = null;
  const numLabeled = text.match(
    /(?:contract|agreement|reference|ref|msa)\s*(?:no\.?|number|#|:)\s*([A-Z0-9][A-Z0-9\-/]{2,40})/i,
  );
  if (numLabeled?.[1]) {
    contractNumber = numLabeled[1].trim();
  } else {
    const codeMatch = text.match(/\b([A-Z]{2,6}-\d{4}-\d{2,5})\b/);
    if (codeMatch?.[1]) contractNumber = codeMatch[1];
  }

  const dateToken = '(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{4}|\\d{1,2}\\s+[A-Za-z]+,?\\s+\\d{4}|[A-Za-z]+\\s+\\d{1,2},?\\s+\\d{4})';

  const startDate = findDateByLabel(
    text,
    new RegExp(`(?:start\\s*date|effective\\s*date|commencement\\s*date|valid\\s*from|from)\\s*[:=-]?\\s*${dateToken}`, 'i'),
  );
  const endDate = findDateByLabel(
    text,
    new RegExp(`(?:end\\s*date|expir(?:y|ation)\\s*date|valid\\s*(?:until|till|through)|terminat(?:es|ion)\\s*on|to)\\s*[:=-]?\\s*${dateToken}`, 'i'),
  );
  const renewalDate =
    findDateByLabel(
      text,
      new RegExp(`(?:renewal\\s*date|renew(?:s)?\\s*on)\\s*[:=-]?\\s*${dateToken}`, 'i'),
    ) ?? endDate;

  // Notice period days
  let noticePeriodDays: number | null = 30;
  const noticeMatch = text.match(
    /(?:notice\s*period(?:\s*of)?|written\s*notice(?:\s*of)?|terminate\s*with)\s*[:=-]?\s*(\d{1,3})\s*days?/i,
  );
  const reverseNotice = text.match(/(\d{1,3})\s*days?(?:'|\s+prior|\s+written)?\s+notice/i);
  if (noticeMatch?.[1]) {
    noticePeriodDays = Math.min(365, Number(noticeMatch[1]));
  } else if (reverseNotice?.[1]) {
    noticePeriodDays = Math.min(365, Number(reverseNotice[1]));
  }

  // Auto-renew detection
  const autoRenewNegative = /\b(?:no\s+auto[- ]?renew(?:al)?|does\s+not\s+automatically\s+renew|non[- ]?auto[- ]?renew(?:ing|al)?|auto[- ]?renew(?:al)?\s*[:=-]\s*(?:no|false|off))\b/i.test(text);
  const autoRenewPositive = /\b(?:auto[- ]?renew(?:s|al)?|automatically\s+renew(?:ed|s)?|evergreen)\b/i.test(text);
  const autoRenew = autoRenewNegative ? false : autoRenewPositive;

  const valueRupees = extractRupeesValue(text);

  // Extract concise key terms
  const keyTerms: string[] = [];
  if (noticePeriodDays !== null) keyTerms.push(`${noticePeriodDays}-day termination/renewal notice`);
  if (autoRenew) keyTerms.push('Auto-renewal clause detected');
  const paymentTermsMatch = text.match(/\b(?:net\s*(\d{1,3})|payment\s*(?:within|terms?)\s*[:=-]?\s*(\d{1,3})\s*days?)/i);
  const netDays = paymentTermsMatch?.[1] ?? paymentTermsMatch?.[2];
  if (netDays) keyTerms.push(`Payment terms: Net ${netDays} days`);
  if (/\bgst\b/i.test(text)) keyTerms.push('GST applicable as per statutory norms');
  if (/\bsla\b|service level|uptime/i.test(text)) keyTerms.push('Service Level Agreement (SLA) included');
  if (/\bconfidential|nda\b/i.test(text)) keyTerms.push('Confidentiality obligations included');

  // Confidence scales with fields successfully extracted
  let hits = 0;
  if (title) hits++;
  if (contractNumber) hits++;
  if (startDate) hits++;
  if (endDate) hits++;
  if (valueRupees !== null) hits++;
  const confidence = Number((0.35 + (hits / 5) * 0.45).toFixed(2));

  return {
    title,
    contractNumber,
    startDate,
    endDate,
    renewalDate,
    noticePeriodDays,
    autoRenew,
    valueRupees,
    keyTerms,
    confidence,
  };
}

// ============================================================
// 6. NEGOTIATION DRAFT TEMPLATE FALLBACK
// ============================================================

export function buildNegotiationFallback(params: {
  vendorContactName: string;
  vendorName: string;
  quoteNumber: string;
  prTitle: string;
  currentPricePaise: number;
  targetPricePaise: number;
  tone: 'collaborative' | 'firm' | 'urgent';
  orgName: string;
  notes?: string;
}): { subject: string; body: string } {
  const currentLabel = formatINR(params.currentPricePaise, { decimals: false });
  const targetLabel = formatINR(params.targetPricePaise, { decimals: false });
  const savingsPct =
    params.currentPricePaise > 0
      ? Number((((params.currentPricePaise - params.targetPricePaise) / params.currentPricePaise) * 100).toFixed(1))
      : 0;
  const noteLine = params.notes?.trim() ? `\n\nAdditional context: ${params.notes.trim()}` : '';

  if (params.tone === 'firm') {
    return {
      subject: `Revised Pricing Request for Quote ${params.quoteNumber} — ${params.prTitle}`,
      body: `Dear ${params.vendorContactName},\n\nThank you for submitting quote ${params.quoteNumber} (${currentLabel}) for ${params.prTitle}. Following our benchmark review of competing bids and historical rates, our approved budget ceiling for this order is ${targetLabel} (${savingsPct > 0 ? `${savingsPct}% reduction` : 'revised target'}).\n\nPlease confirm by end of business tomorrow whether ${params.vendorName} can meet ${targetLabel} so we can proceed to issuing the purchase order.${noteLine}\n\nRegards,\n${params.orgName} Procurement Team`,
    };
  }

  if (params.tone === 'urgent') {
    return {
      subject: `Urgent Counter-Offer on ${params.quoteNumber} — Ready to Issue PO`,
      body: `Hi ${params.vendorContactName},\n\nWe need to finalize PO placement for ${params.prTitle} immediately. We have reviewed quote ${params.quoteNumber} (${currentLabel}) and can issue the purchase order today if ${params.vendorName} can revise the total to ${targetLabel}${savingsPct > 0 ? ` (-${savingsPct}%)` : ''}.\n\nPlease reply as soon as possible with your updated quote confirmation so we can lock in delivery timelines.${noteLine}\n\nThanks,\n${params.orgName} Procurement Team`,
    };
  }

  return {
    subject: `Counter-offer on Quote ${params.quoteNumber} — ${params.prTitle}`,
    body: `Hi ${params.vendorContactName},\n\nThank you for sending quote ${params.quoteNumber} (${currentLabel}) for ${params.prTitle}. We value our partnership with ${params.vendorName} and would love to award this order to your team.\n\nBased on our internal benchmarks and recurring volume, we are targeting ${targetLabel}${savingsPct > 0 ? ` (approx. ${savingsPct}% savings)` : ''}. If you can sharpen your pricing closer to this target, we are ready to move forward with the PO right away.${noteLine}\n\nBest regards,\n${params.orgName} Procurement Team`,
  };
}

// ============================================================
// 7. CONTRACT EXPIRY HELPERS
// ============================================================

export function daysUntilDate(dateStr: string, referenceDate = new Date()): number {
  const target = new Date(dateStr);
  if (Number.isNaN(target.getTime())) return 999;
  const startOfRef = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate()),
  );
  const startOfTarget = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate()),
  );
  return Math.round((startOfTarget.getTime() - startOfRef.getTime()) / 86_400_000);
}

// ============================================================
// 8. VENDOR-PORTAL SANITIZATION (Zero Internal Org Leakage)
// ============================================================

export function sanitizeVendorForRole<
  T extends {
    bankAccountNumber?: string | null;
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
>(vendor: T, isVendorRole: boolean, maskFn: (acc: string) => string): Record<string, unknown> {
  const base: Record<string, unknown> = {
    ...vendor,
    bankAccountNumber: vendor.bankAccountNumber ? maskFn(vendor.bankAccountNumber) : null,
  };
  delete base.previousBankHash;
  if (isVendorRole) {
    delete base.qualityScore;
    delete base.deliveryScore;
    delete base.priceScore;
    delete base.riskScore;
    delete base.riskLevel;
    delete base.onTimeRatePct;
    delete base.invoiceErrorRatePct;
    delete base.avgLeadDays;
    delete base.portalUserId;
  }
  return base;
}

export function sanitizeQuoteForVendor(quote: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...quote };
  delete copy.priceAnomalyScore;
  delete copy.priceAnomalyReason;
  delete copy.isRecommended;
  delete copy.recommendationScore;
  delete copy.recommendationReason;
  delete copy.prEstimatedTotalPaise;
  delete copy.vendorQualityScore;
  delete copy.vendorDeliveryScore;
  delete copy.vendorOnTimeRatePct;
  delete copy.vendorRiskLevel;
  return copy;
}

export function sanitizePoForVendor(po: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...po };
  delete copy.splitOrderFlag;
  delete copy.splitOrderGroupId;
  delete copy.buyerId;
  return copy;
}

export function sanitizeContractForVendor(contract: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...contract };
  delete copy.extractedData;
  delete copy.extractedDataJson;
  delete copy.aiConfidence;
  delete copy.fileKey;
  delete copy.reminderSentAt;
  return copy;
}
