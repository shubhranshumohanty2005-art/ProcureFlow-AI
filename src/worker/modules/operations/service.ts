import {
  aiInvoiceExtractionSchema,
  type AiInvoiceExtraction,
} from '@shared/schemas.ts';
import type { FraudAlertType, MatchStatus } from '@shared/constants.ts';
import { calculateEarlyPayDiscountPaise, calculateTaxPaise, rupeesToPaise } from '@shared/money.ts';

// ============================================================
// ID / Number Helpers
// ============================================================

export function generateDocNumber(prefix: string): string {
  const year = new Date().getUTCFullYear();
  const suffix = Math.floor(1000 + Math.random() * 9000);
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 3).toUpperCase();
  return `${prefix}-${year}-${suffix}${rand}`;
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

export function normalizeDateString(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  // YYYY-MM-DD
  const isoMatch = trimmed.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = trimmed.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD MMM YYYY (e.g. 12 Dec 2026)
  const textMatch = trimmed.match(/(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/);
  if (textMatch && textMatch[2]) {
    const mm = MONTH_MAP[textMatch[2].toLowerCase()];
    const d = Number(textMatch[1]);
    const y = Number(textMatch[3]);
    if (mm && d >= 1 && d <= 31) {
      return `${y}-${mm}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

export function addDaysToDate(dateStr: string, days: number): string {
  const base = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  }
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function computeDueDates(params: {
  invoiceDate: string;
  explicitDueDate?: string | null;
  paymentTermsDays: number;
  earlyPayDiscountPct: number;
  earlyPayDays: number;
  totalPaise: number;
}): {
  dueDate: string;
  earlyPayDueDate: string | null;
  earlyPayDiscountPaise: number;
} {
  const dueDate =
    normalizeDateString(params.explicitDueDate) ??
    addDaysToDate(params.invoiceDate, params.paymentTermsDays || 30);
  const hasEarlyPay = params.earlyPayDiscountPct > 0 && params.earlyPayDays > 0;
  return {
    dueDate,
    earlyPayDueDate: hasEarlyPay ? addDaysToDate(params.invoiceDate, params.earlyPayDays) : null,
    earlyPayDiscountPaise: hasEarlyPay
      ? calculateEarlyPayDiscountPaise(params.totalPaise, params.earlyPayDiscountPct)
      : 0,
  };
}

// ============================================================
// Deterministic Invoice Regex Fallback Parser
// ============================================================

function parseNumberToken(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[,₹$\s]/g, '').replace(/^(INR|Rs\.?)/i, '');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function normalizeTokenText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseInvoiceFallback(rawText: string): AiInvoiceExtraction {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Invoice Number
  const invNoMatch =
    rawText.match(
      /(?:invoice\s*(?:no|number|#)|inv\s*(?:no|#)|bill\s*(?:no|number))\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{2,40})/i,
    ) ?? rawText.match(/\b(INV[-_/][A-Z0-9][A-Z0-9/_-]{2,35})\b/i);
  const invoiceNumber = invNoMatch?.[1]?.trim() ?? null;

  // Vendor Name
  const vendorLabelMatch = rawText.match(
    /(?:vendor|supplier|seller|from|billed\s+by)\s*[:|-]\s*([^\n\r]{2,120})/i,
  );
  let vendorName = vendorLabelMatch?.[1]?.trim() ?? null;
  if (!vendorName) {
    const firstNonHeader = lines.find(
      (l) =>
        !/^(tax\s+invoice|invoice|bill|proforma|receipt|original|copy|duplicate)/i.test(l) &&
        !/^\d+$/.test(l) &&
        l.length >= 3 &&
        l.length <= 80,
    );
    vendorName = firstNonHeader ?? null;
  }

  // GSTIN
  const gstinMatch = rawText.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/i);
  const vendorGstin = gstinMatch?.[1]?.toUpperCase() ?? null;

  // Dates
  const invDateMatch = rawText.match(
    /(?:invoice\s+date|date\s+of\s+issue|dated|inv\s+date|date)\s*[:|-]?\s*([0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2}|[0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{4}|[0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{4})/i,
  );
  const dueDateMatch = rawText.match(
    /(?:due\s+date|payment\s+due|pay\s+by)\s*[:|-]?\s*([0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2}|[0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{4}|[0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{4})/i,
  );
  const invoiceDate = normalizeDateString(invDateMatch?.[1]);
  const dueDate = normalizeDateString(dueDateMatch?.[1]);

  // Bank Details
  const bankAccMatch = rawText.match(
    /(?:account\s*(?:no|number|#)|a\/c\s*(?:no|#)?|bank\s*account)\s*[:|-]?\s*([0-9]{6,22})/i,
  );
  const bankAccountNumber = bankAccMatch?.[1]?.trim() ?? null;
  const ifscMatch = rawText.match(/\b([A-Z]{4}0[A-Z0-9]{6})\b/i);
  const bankIfsc = ifscMatch?.[1]?.toUpperCase() ?? null;

  // Monetary Totals
  const gstRateMatch = rawText.match(
    /(?:gst|igst|cgst\s*\+?\s*sgst|tax)\s*\(\s*(\d+(?:\.\d+)?)\s*%\s*\)/i,
  );
  const detectedTaxRatePct = gstRateMatch?.[1] ? Number.parseFloat(gstRateMatch[1]) : null;
  const subtotalMatch = rawText.match(
    /(?:sub\s*-?\s*total|taxable\s+(?:amount|value)|net\s+amount)\s*[:|-]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
  );
  const taxMatch = rawText.match(
    /(?:gst|cgst\s*\+?\s*sgst|igst|tax)(?:\s*\([^)]*\))?\s*[:|-]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
  );
  const totalMatch = rawText.match(
    /(?:grand\s+total|total\s+(?:amount|payable|due)|invoice\s+total|amount\s+payable|^total)\s*[:|-]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/im,
  );

  let subtotalRupees = parseNumberToken(subtotalMatch?.[1]);
  let taxRupees = parseNumberToken(taxMatch?.[1]);
  let totalRupees = parseNumberToken(totalMatch?.[1]);
  const lineTaxRatePct =
    detectedTaxRatePct !== null && Number.isFinite(detectedTaxRatePct) && detectedTaxRatePct >= 0 && detectedTaxRatePct <= 50
      ? detectedTaxRatePct
      : taxRupees === 0
        ? 0
        : 18;

  // Line Items
  const lineItems: AiInvoiceExtraction['lineItems'] = [];
  for (const line of lines) {
    // Pattern 1: "Item Name | 3 | 160000 | 480000"
    const pipeParts = line.split('|').map((p) => p.trim());
    if (pipeParts.length >= 3) {
      const desc = pipeParts[0] ?? '';
      const qty = parseNumberToken(pipeParts[1]);
      const third = parseNumberToken(pipeParts[2]);
      const fourth = pipeParts[3] ? parseNumberToken(pipeParts[3]) : null;
      if (
        desc &&
        qty !== null &&
        qty > 0 &&
        third !== null &&
        !/^(item|description|particulars|qty)/i.test(desc)
      ) {
        const unitPrice = third;
        const lineTotal = fourth ?? qty * unitPrice;
        lineItems.push({
          description: desc,
          quantity: qty,
          unitPriceRupees: unitPrice,
          taxRatePct: lineTaxRatePct,
          totalRupees: lineTotal,
          confidence: 0.82,
        });
        continue;
      }
    }

    // Pattern 2: "Workstation Laptop Bundle - 3 x ₹1,60,000 = ₹4,80,000" or "3 x 160000"
    const multMatch = line.match(
      /^(.+?)\s*[-–:]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)(?:\s*(?:=|\|)\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?))?/i,
    );
    if (multMatch && multMatch[1]) {
      const qty = parseNumberToken(multMatch[2]);
      const unitPrice = parseNumberToken(multMatch[3]);
      const explicitTotal = parseNumberToken(multMatch[4]);
      if (qty !== null && qty > 0 && unitPrice !== null) {
        lineItems.push({
          description: multMatch[1].replace(/^\d+[.)]\s*/, '').trim(),
          quantity: qty,
          unitPriceRupees: unitPrice,
          taxRatePct: lineTaxRatePct,
          totalRupees: explicitTotal ?? qty * unitPrice,
          confidence: 0.78,
        });
      }
    }
  }

  // Reconcile missing totals from line items
  if (subtotalRupees === null && lineItems.length > 0) {
    subtotalRupees = Number(
      lineItems.reduce((sum, li) => sum + li.totalRupees, 0).toFixed(2),
    );
  }
  if (totalRupees === null && subtotalRupees !== null) {
    totalRupees = Number((subtotalRupees + (taxRupees ?? 0)).toFixed(2));
  }
  if (subtotalRupees === null && totalRupees !== null && taxRupees !== null) {
    subtotalRupees = Number(Math.max(0, totalRupees - taxRupees).toFixed(2));
  }
  if (taxRupees === null && totalRupees !== null && subtotalRupees !== null) {
    taxRupees = Number(Math.max(0, totalRupees - subtotalRupees).toFixed(2));
  }

  const invConf = invoiceNumber ? 0.86 : 0;
  const vendorConf = vendorGstin ? 0.92 : vendorName ? 0.74 : 0;
  const datesConf = invoiceDate && dueDate ? 0.88 : invoiceDate ? 0.72 : 0;
  const totalsConf =
    subtotalRupees !== null && totalRupees !== null
      ? taxRupees !== null
        ? 0.9
        : 0.78
      : totalRupees !== null
        ? 0.65
        : 0;
  const bankConf = bankAccountNumber && bankIfsc ? 0.84 : bankAccountNumber || bankIfsc ? 0.62 : 0;
  const overall = Number(
    ((invConf + vendorConf + datesConf + totalsConf + bankConf) / 5).toFixed(2),
  );

  return aiInvoiceExtractionSchema.parse({
    invoiceNumber,
    vendorName,
    vendorGstin,
    invoiceDate,
    dueDate,
    bankAccountNumber,
    bankIfsc,
    subtotalRupees,
    taxRupees,
    totalRupees,
    lineItems,
    confidence: {
      invoiceNumber: invConf,
      vendorName: vendorConf,
      dates: datesConf,
      totals: totalsConf,
      bankDetails: bankConf,
      overall,
    },
  });
}

// Also extract PO number hint from raw invoice text
export function extractPoNumberHint(rawText: string): string | null {
  const m =
    rawText.match(/(?:po\s*(?:no|number|#|ref)|purchase\s+order)\s*[:#-]?\s*(PO[-_/][A-Z0-9-]{3,30})/i) ??
    rawText.match(/\b(PO-\d{4}-\d{3,6})\b/i);
  return m?.[1]?.toUpperCase() ?? null;
}

// ============================================================
// Deterministic 3-Way Match Engine (PO vs GRN vs Invoice)
// ============================================================

export interface MatchPoItem {
  id: string;
  itemName: string;
  sku: string | null;
  quantity: number;
  receivedQuantity: number;
  unitPricePaise: number;
  taxRateBps: number;
}

export interface MatchGrnItem {
  poItemId: string;
  orderedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  condition: string;
}

export interface MatchInvoiceLine {
  id?: string;
  poItemId?: string | null;
  description: string;
  sku?: string | null;
  quantity: number;
  unitPricePaise: number;
  taxRateBps?: number;
  totalPaise: number;
}

export interface LineMatchResult {
  index: number;
  poItemId: string | null;
  description: string;
  orderedQty: number | null;
  acceptedQty: number | null;
  invoicedQty: number;
  poUnitPricePaise: number | null;
  invoicedUnitPricePaise: number;
  matchedQty: number | null;
  matchedUnitPricePaise: number | null;
  variancePaise: number;
  priceDiffPct: number | null;
  matchFlag: 'ok' | 'qty_mismatch' | 'price_mismatch' | 'extra_item';
}

export interface ThreeWayMatchResult {
  matchStatus: MatchStatus;
  hasPo: boolean;
  hasGrn: boolean;
  poSubtotalPaise: number;
  acceptedValuePaise: number;
  invoicedSubtotalPaise: number;
  totalVariancePaise: number;
  qtyMismatchCount: number;
  priceMismatchCount: number;
  extraItemCount: number;
  lineResults: LineMatchResult[];
  summaryText: string;
}

function tokenOverlapScore(a: string, b: string): number {
  const ta = new Set(normalizeTokenText(a).split(' ').filter((w) => w.length > 1));
  const tb = new Set(normalizeTokenText(b).split(' ').filter((w) => w.length > 1));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const w of ta) {
    if (tb.has(w)) shared++;
  }
  return shared / Math.min(ta.size, tb.size);
}

export function computeThreeWayMatch(input: {
  poId: string | null;
  poSubtotalPaise?: number;
  poItems: MatchPoItem[];
  grnCount: number;
  grnItems: MatchGrnItem[];
  invoiceSubtotalPaise: number;
  invoiceLines: MatchInvoiceLine[];
}): ThreeWayMatchResult {
  const hasPo = Boolean(input.poId) && input.poItems.length > 0;
  const hasGrn = input.grnCount > 0;

  if (!hasPo) {
    return {
      matchStatus: 'missing_po',
      hasPo: false,
      hasGrn,
      poSubtotalPaise: 0,
      acceptedValuePaise: 0,
      invoicedSubtotalPaise: input.invoiceSubtotalPaise,
      totalVariancePaise: input.invoiceSubtotalPaise,
      qtyMismatchCount: 0,
      priceMismatchCount: 0,
      extraItemCount: input.invoiceLines.length,
      lineResults: input.invoiceLines.map((li, index) => ({
        index,
        poItemId: null,
        description: li.description,
        orderedQty: null,
        acceptedQty: null,
        invoicedQty: li.quantity,
        poUnitPricePaise: null,
        invoicedUnitPricePaise: li.unitPricePaise,
        matchedQty: null,
        matchedUnitPricePaise: null,
        variancePaise: li.totalPaise,
        priceDiffPct: null,
        matchFlag: 'extra_item',
      })),
      summaryText: 'No linked Purchase Order found for 3-way matching.',
    };
  }

  // Sum accepted quantities per PO item across linked GRNs
  const acceptedByPoItem = new Map<string, number>();
  for (const gi of input.grnItems) {
    acceptedByPoItem.set(gi.poItemId, (acceptedByPoItem.get(gi.poItemId) ?? 0) + gi.acceptedQty);
  }

  const poSubtotalPaise =
    input.poSubtotalPaise ??
    input.poItems.reduce((sum, pi) => sum + pi.quantity * pi.unitPricePaise, 0);

  const acceptedValuePaise = hasGrn
    ? input.poItems.reduce((sum, pi) => {
        const acc = acceptedByPoItem.get(pi.id) ?? 0;
        return sum + acc * pi.unitPricePaise;
      }, 0)
    : 0;

  let qtyMismatchCount = 0;
  let priceMismatchCount = 0;
  let extraItemCount = 0;
  let totalVariancePaise = 0;
  const lineResults: LineMatchResult[] = [];

  for (let i = 0; i < input.invoiceLines.length; i++) {
    const li = input.invoiceLines[i]!;
    // Find best matching PO item
    let matchedPo = li.poItemId ? input.poItems.find((p) => p.id === li.poItemId) : undefined;
    if (!matchedPo && li.sku) {
      matchedPo = input.poItems.find(
        (p) => p.sku && p.sku.toLowerCase() === li.sku!.toLowerCase(),
      );
    }
    if (!matchedPo) {
      let bestScore = 0;
      for (const candidate of input.poItems) {
        const score = tokenOverlapScore(li.description, candidate.itemName);
        if (score > bestScore && score >= 0.4) {
          bestScore = score;
          matchedPo = candidate;
        }
      }
    }
    // Single-line PO fallback when both have exactly 1 line
    if (!matchedPo && input.poItems.length === 1 && input.invoiceLines.length === 1) {
      matchedPo = input.poItems[0];
    }

    if (!matchedPo) {
      extraItemCount++;
      totalVariancePaise += li.totalPaise;
      lineResults.push({
        index: i,
        poItemId: null,
        description: li.description,
        orderedQty: null,
        acceptedQty: null,
        invoicedQty: li.quantity,
        poUnitPricePaise: null,
        invoicedUnitPricePaise: li.unitPricePaise,
        matchedQty: null,
        matchedUnitPricePaise: null,
        variancePaise: li.totalPaise,
        priceDiffPct: null,
        matchFlag: 'extra_item',
      });
      continue;
    }

    const acceptedQty = hasGrn
      ? (acceptedByPoItem.get(matchedPo.id) ?? 0)
      : matchedPo.receivedQuantity;
    const referenceQty = hasGrn ? acceptedQty : matchedPo.quantity;

    const qtyMismatch = hasGrn ? li.quantity > acceptedQty : false;
    // Also detect over-billing compared to ordered quantity even if GRN missing
    const overOrdered = li.quantity > matchedPo.quantity;
    const isQtyMismatch = qtyMismatch || overOrdered;

    const priceDiffPaise = li.unitPricePaise - matchedPo.unitPricePaise;
    const priceDiffPct =
      matchedPo.unitPricePaise > 0
        ? Number(((priceDiffPaise / matchedPo.unitPricePaise) * 100).toFixed(2))
        : null;
    const isPriceMismatch = Math.abs(priceDiffPaise) > 100; // > ₹1 rounding tolerance

    if (isQtyMismatch) qtyMismatchCount++;
    if (isPriceMismatch) priceMismatchCount++;

    const expectedLineValue = referenceQty * matchedPo.unitPricePaise;
    const variancePaise = li.totalPaise - expectedLineValue;
    totalVariancePaise += hasGrn
      ? variancePaise
      : li.totalPaise - matchedPo.quantity * matchedPo.unitPricePaise;

    let matchFlag: LineMatchResult['matchFlag'] = 'ok';
    if (isPriceMismatch) {
      matchFlag = 'price_mismatch';
    } else if (isQtyMismatch) {
      matchFlag = 'qty_mismatch';
    }

    lineResults.push({
      index: i,
      poItemId: matchedPo.id,
      description: li.description,
      orderedQty: matchedPo.quantity,
      acceptedQty: hasGrn ? acceptedQty : null,
      invoicedQty: li.quantity,
      poUnitPricePaise: matchedPo.unitPricePaise,
      invoicedUnitPricePaise: li.unitPricePaise,
      matchedQty: hasGrn ? acceptedQty : matchedPo.quantity,
      matchedUnitPricePaise: matchedPo.unitPricePaise,
      variancePaise,
      priceDiffPct,
      matchFlag,
    });
  }

  // Header-level fallback if no line items were parsed
  if (input.invoiceLines.length === 0) {
    const referenceSubtotal = hasGrn ? acceptedValuePaise : poSubtotalPaise;
    const subtotalDiff = input.invoiceSubtotalPaise - referenceSubtotal;
    if (hasGrn && input.invoiceSubtotalPaise > acceptedValuePaise + 100) {
      qtyMismatchCount++;
      totalVariancePaise = subtotalDiff;
    } else if (Math.abs(subtotalDiff) > 100) {
      priceMismatchCount++;
      totalVariancePaise = subtotalDiff;
    }
  }

  let matchStatus: MatchStatus = 'exact_match';
  const hasPriceIssue = priceMismatchCount > 0;
  const hasQtyIssue = qtyMismatchCount > 0 || extraItemCount > 0;

  if (!hasGrn) {
    if (hasPriceIssue || hasQtyIssue) {
      matchStatus = 'multi_mismatch';
    } else {
      matchStatus = 'missing_grn';
    }
  } else if (hasPriceIssue && hasQtyIssue) {
    matchStatus = 'multi_mismatch';
  } else if (hasPriceIssue) {
    matchStatus = 'price_mismatch';
  } else if (hasQtyIssue) {
    matchStatus = 'qty_mismatch';
  } else if (Math.abs(totalVariancePaise) > 100) {
    matchStatus = 'price_mismatch';
  }

  const parts: string[] = [];
  if (matchStatus === 'exact_match') {
    parts.push('PO, GRN accepted quantities, and Invoice prices match cleanly.');
  } else {
    if (!hasGrn) parts.push('Missing Goods Receipt (GRN) for this PO');
    if (qtyMismatchCount > 0) parts.push(`${qtyMismatchCount} line(s) with quantity mismatch`);
    if (priceMismatchCount > 0) parts.push(`${priceMismatchCount} line(s) with price variance`);
    if (extraItemCount > 0) parts.push(`${extraItemCount} unmatched extra line(s)`);
  }

  return {
    matchStatus,
    hasPo,
    hasGrn,
    poSubtotalPaise,
    acceptedValuePaise,
    invoicedSubtotalPaise: input.invoiceSubtotalPaise,
    totalVariancePaise,
    qtyMismatchCount,
    priceMismatchCount,
    extraItemCount,
    lineResults,
    summaryText: parts.join(' · '),
  };
}

// ============================================================
// Deterministic Fraud Detector
// ============================================================

export interface ExistingInvoiceRef {
  id: string;
  invoiceNumber: string;
  vendorId: string;
  poId: string | null;
  totalPaise: number;
  invoiceDate: string;
  status: string;
}

export interface DetectedFraudAlert {
  alertType: FraudAlertType;
  severity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  description: string;
  evidence: Record<string, unknown>;
}

export interface FraudDetectionResult {
  fraudScore: number;
  flags: string[];
  alerts: DetectedFraudAlert[];
  duplicateOfInvoiceId: string | null;
  bankDetailsChangedFlag: boolean;
  priceAnomalyFlag: boolean;
}

function normalizeAcct(val: string | null | undefined): string {
  return (val ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function isWithinDays(dateA: string, dateB: string, days: number): boolean {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return true;
  return Math.abs(a - b) <= days * 86_400_000;
}

export function detectInvoiceFraud(input: {
  invoiceId?: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  poId: string | null;
  invoiceDate: string;
  totalPaise: number;
  subtotalPaise: number;
  extractedBankAccount?: string | null;
  extractedBankIfsc?: string | null;
  vendorBankAccount?: string | null;
  vendorBankIfsc?: string | null;
  vendorBankVerified?: boolean;
  vendorBankChangedAt?: string | null;
  existingInvoices: ExistingInvoiceRef[];
  matchResult: ThreeWayMatchResult;
  historicalAvgUnitPrices?: Record<string, number>; // normalized item name -> paise
}): FraudDetectionResult {
  const flags: string[] = [];
  const alerts: DetectedFraudAlert[] = [];
  let score = 0;
  let duplicateOfInvoiceId: string | null = null;
  let bankDetailsChangedFlag = false;
  let priceAnomalyFlag = false;

  const normInvNum = input.invoiceNumber.trim().toUpperCase().replace(/[-_\s]+/g, '');

  // 1. Duplicate Invoice Detector
  for (const existing of input.existingInvoices) {
    if (existing.id === input.invoiceId) continue;
    if (existing.status === 'rejected') continue;
    if (existing.vendorId !== input.vendorId) continue;

    const existingNorm = existing.invoiceNumber.trim().toUpperCase().replace(/[-_\s]+/g, '');
    const sameNumber = normInvNum.length > 0 && normInvNum === existingNorm;
    const sameNumberPrefixDup =
      normInvNum.length > 4 &&
      existingNorm.length > 4 &&
      (normInvNum.startsWith(existingNorm) || existingNorm.startsWith(normInvNum)) &&
      existing.totalPaise === input.totalPaise;
    const samePoAndTotal =
      Boolean(input.poId) &&
      existing.poId === input.poId &&
      existing.totalPaise === input.totalPaise &&
      isWithinDays(input.invoiceDate, existing.invoiceDate, 45);
    const sameVendorTotalRecent =
      existing.totalPaise === input.totalPaise &&
      input.totalPaise > 0 &&
      isWithinDays(input.invoiceDate, existing.invoiceDate, 30);

    if (sameNumber || sameNumberPrefixDup || samePoAndTotal || sameVendorTotalRecent) {
      duplicateOfInvoiceId = existing.id;
      const reason = sameNumber
        ? `exact invoice number (${existing.invoiceNumber})`
        : samePoAndTotal
          ? `same vendor, PO, and exact total (matches ${existing.invoiceNumber})`
          : sameNumberPrefixDup
            ? `similar invoice number and identical amount (matches ${existing.invoiceNumber})`
            : `identical vendor total within 30 days (matches ${existing.invoiceNumber})`;

      flags.push('duplicate_invoice');
      alerts.push({
        alertType: 'duplicate_invoice',
        severity: 'critical',
        title: 'Duplicate Invoice Detected',
        description: `${input.invoiceNumber} appears to duplicate ${existing.invoiceNumber} (${reason}).`,
        evidence: {
          originalInvoiceId: existing.id,
          originalInvoiceNumber: existing.invoiceNumber,
          amountPaise: input.totalPaise,
          reason,
        },
      });
      score += 65;
      break;
    }
  }

  // 2. Vendor Bank Account Change / Mismatch Detector
  const extAcct = normalizeAcct(input.extractedBankAccount);
  const regAcct = normalizeAcct(input.vendorBankAccount);
  const extIfsc = normalizeAcct(input.extractedBankIfsc);
  const regIfsc = normalizeAcct(input.vendorBankIfsc);

  const acctMismatch = Boolean(extAcct && regAcct && extAcct !== regAcct);
  const ifscMismatch = Boolean(extIfsc && regIfsc && extIfsc !== regIfsc);
  const recentUnverifiedChange =
    input.vendorBankVerified === false &&
    Boolean(input.vendorBankChangedAt) &&
    isWithinDays(input.invoiceDate, input.vendorBankChangedAt!.slice(0, 10), 30);

  if (acctMismatch || ifscMismatch || recentUnverifiedChange) {
    bankDetailsChangedFlag = true;
    flags.push('bank_details_changed');
    const detailParts: string[] = [];
    if (acctMismatch) {
      detailParts.push(
        `account ending ${extAcct.slice(-4)} differs from registered ${regAcct.slice(-4)}`,
      );
    }
    if (ifscMismatch) {
      detailParts.push(`IFSC ${extIfsc} differs from registered ${regIfsc}`);
    }
    if (recentUnverifiedChange && detailParts.length === 0) {
      detailParts.push(`vendor bank account was changed recently and is still unverified`);
    }
    alerts.push({
      alertType: 'bank_change',
      severity: acctMismatch || ifscMismatch ? 'high' : 'medium',
      title: 'Vendor Bank Details Mismatch',
      description: `${input.vendorName}: ${detailParts.join('; ')}. Hold payout until verified out-of-band.`,
      evidence: {
        vendorId: input.vendorId,
        registeredLast4: regAcct ? regAcct.slice(-4) : null,
        invoiceLast4: extAcct ? extAcct.slice(-4) : null,
        registeredIfsc: regIfsc || null,
        invoiceIfsc: extIfsc || null,
        recentUnverifiedChange,
      },
    });
    score += acctMismatch || ifscMismatch ? 45 : 25;
  }

  // 3. Price Anomaly Detector (>15% above PO or historical unit price)
  const anomalies: { description: string; expectedPaise: number; invoicedPaise: number; diffPct: number; basis: string }[] = [];
  for (const line of input.matchResult.lineResults) {
    if (line.poUnitPricePaise && line.poUnitPricePaise > 0) {
      const pct = ((line.invoicedUnitPricePaise - line.poUnitPricePaise) / line.poUnitPricePaise) * 100;
      if (pct > 15) {
        anomalies.push({
          description: line.description,
          expectedPaise: line.poUnitPricePaise,
          invoicedPaise: line.invoicedUnitPricePaise,
          diffPct: Number(pct.toFixed(1)),
          basis: 'PO unit price',
        });
        continue;
      }
    }
    if (input.historicalAvgUnitPrices) {
      const key = normalizeTokenText(line.description);
      const histPrice = input.historicalAvgUnitPrices[key];
      if (histPrice && histPrice > 0) {
        const pct = ((line.invoicedUnitPricePaise - histPrice) / histPrice) * 100;
        if (pct > 15) {
          anomalies.push({
            description: line.description,
            expectedPaise: histPrice,
            invoicedPaise: line.invoicedUnitPricePaise,
            diffPct: Number(pct.toFixed(1)),
            basis: 'historical average',
          });
        }
      }
    }
  }

  // Subtotal-level anomaly when no line-level anomaly caught but subtotal >15% above PO
  if (
    anomalies.length === 0 &&
    input.matchResult.hasPo &&
    input.matchResult.poSubtotalPaise > 0
  ) {
    const pct =
      ((input.subtotalPaise - input.matchResult.poSubtotalPaise) /
        input.matchResult.poSubtotalPaise) *
      100;
    if (pct > 15) {
      anomalies.push({
        description: 'Invoice subtotal vs PO subtotal',
        expectedPaise: input.matchResult.poSubtotalPaise,
        invoicedPaise: input.subtotalPaise,
        diffPct: Number(pct.toFixed(1)),
        basis: 'PO subtotal',
      });
    }
  }

  if (anomalies.length > 0) {
    priceAnomalyFlag = true;
    const maxPct = Math.max(...anomalies.map((a) => a.diffPct));
    flags.push('price_anomaly');
    alerts.push({
      alertType: 'price_anomaly',
      severity: maxPct >= 25 ? 'high' : 'medium',
      title: 'Price Anomaly Detected (>15%)',
      description: `${anomalies[0]!.description} billed +${maxPct}% above ${anomalies[0]!.basis}.`,
      evidence: { anomalies, maxDiffPct: maxPct },
    });
    score += maxPct >= 25 ? 35 : 25;
  }

  // 4. Round-Sum Check (>= ₹50,000 and exact multiple of ₹10,000)
  if (input.totalPaise >= 5_000_000 && input.totalPaise % 1_000_000 === 0) {
    flags.push('round_sum');
    alerts.push({
      alertType: 'round_sum',
      severity: 'low',
      title: 'Round-Sum Invoice Amount',
      description: `Invoice total is an exact multiple of ₹10,000 (₹${(input.totalPaise / 100).toLocaleString('en-IN')}). Verify itemized backup.`,
      evidence: { totalPaise: input.totalPaise },
    });
    score += 10;
  }

  // 5. Weekend Invoice Date Check
  const parsedDate = new Date(`${input.invoiceDate}T00:00:00Z`);
  if (!Number.isNaN(parsedDate.getTime())) {
    const day = parsedDate.getUTCDay();
    if (day === 0 || day === 6) {
      const dayName = day === 0 ? 'Sunday' : 'Saturday';
      flags.push('weekend_invoice');
      alerts.push({
        alertType: 'weekend_invoice',
        severity: 'low',
        title: 'Weekend Invoice Date',
        description: `Invoice date ${input.invoiceDate} falls on a ${dayName}. Confirm invoice authenticity.`,
        evidence: { invoiceDate: input.invoiceDate, dayName },
      });
      score += 10;
    }
  }

  // Add match-level flags (without creating duplicate fraud alerts for pure qty mismatches)
  if (input.matchResult.qtyMismatchCount > 0 && !flags.includes('qty_mismatch')) {
    flags.push('qty_mismatch');
    score += 15;
  }
  if (input.matchResult.priceMismatchCount > 0 && !flags.includes('price_anomaly') && !flags.includes('price_mismatch')) {
    flags.push('price_mismatch');
    score += 15;
  }

  return {
    fraudScore: Math.min(100, score),
    flags,
    alerts,
    duplicateOfInvoiceId,
    bankDetailsChangedFlag,
    priceAnomalyFlag,
  };
}

// Helper to convert AI extracted line items to integer paise
export function normalizeExtractedLineItems(extraction: AiInvoiceExtraction): {
  description: string;
  quantity: number;
  unitPricePaise: number;
  taxRateBps: number;
  totalPaise: number;
  confidence: number;
}[] {
  return extraction.lineItems.map((li) => {
    const unitPricePaise = rupeesToPaise(li.unitPriceRupees);
    const totalPaise = li.totalRupees > 0 ? rupeesToPaise(li.totalRupees) : Math.round(li.quantity * unitPricePaise);
    const taxRateBps = Math.round((li.taxRatePct ?? 18) * 100);
    return {
      description: li.description,
      quantity: Math.max(1, Math.round(li.quantity)),
      unitPricePaise,
      taxRateBps,
      totalPaise,
      confidence: li.confidence ?? 0.8,
    };
  });
}

export function deriveInvoiceTotalsPaise(
  extraction: AiInvoiceExtraction,
  lineItems: { totalPaise: number; taxRateBps: number }[],
): { subtotalPaise: number; taxPaise: number; totalPaise: number } {
  const linesSubtotal = lineItems.reduce((s, li) => s + li.totalPaise, 0);
  const subtotalPaise =
    extraction.subtotalRupees !== null ? rupeesToPaise(extraction.subtotalRupees) : linesSubtotal;
  const taxPaise =
    extraction.taxRupees !== null
      ? rupeesToPaise(extraction.taxRupees)
      : lineItems.reduce((s, li) => s + calculateTaxPaise(li.totalPaise, li.taxRateBps), 0);
  const totalPaise =
    extraction.totalRupees !== null ? rupeesToPaise(extraction.totalRupees) : subtotalPaise + taxPaise;
  return { subtotalPaise, taxPaise, totalPaise };
}
