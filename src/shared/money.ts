/**
 * All monetary values in ProcureFlow AI are stored as INTEGER paise (1 INR = 100 paise).
 * Never perform currency storage or persistence with floating-point rupees.
 */

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function formatINR(paise: number, opts?: { decimals?: boolean }): string {
  const safe = Number.isFinite(paise) ? paise : 0;
  const rupees = safe / 100;
  if (opts?.decimals === false || (opts?.decimals === undefined && safe % 100 === 0)) {
    return inrWholeFormatter.format(rupees);
  }
  return inrFormatter.format(rupees);
}

/**
 * Compact Indian notation: ₹1.2Cr, ₹4.5L, ₹12.4K, ₹850
 */
export function formatINRCompact(paise: number): string {
  const safe = Number.isFinite(paise) ? paise : 0;
  const sign = safe < 0 ? '-' : '';
  const absRupees = Math.abs(safe) / 100;

  if (absRupees >= 1_00_00_000) {
    return `${sign}₹${(absRupees / 1_00_00_000).toFixed(2).replace(/\.00$/, '')}Cr`;
  }
  if (absRupees >= 1_00_000) {
    return `${sign}₹${(absRupees / 1_00_000).toFixed(2).replace(/\.00$/, '')}L`;
  }
  if (absRupees >= 1_000) {
    return `${sign}₹${(absRupees / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return `${sign}₹${Math.round(absRupees)}`;
}

/**
 * Compute tax in integer paise from basis points (1800 bps = 18% GST).
 */
export function calculateTaxPaise(subtotalPaise: number, taxRateBps: number): number {
  return Math.round((subtotalPaise * taxRateBps) / 10_000);
}

/**
 * Compute early payment discount in integer paise.
 */
export function calculateEarlyPayDiscountPaise(totalPaise: number, discountPct: number): number {
  return Math.round((totalPaise * discountPct) / 100);
}

/**
 * Annualized APR implied by an early payment discount (e.g. "2/10 Net 30").
 */
export function calculateImpliedApr(
  discountPct: number,
  netDays: number,
  earlyDays: number,
): number {
  const daysAccelerated = Math.max(netDays - earlyDays, 1);
  if (discountPct <= 0 || discountPct >= 100) return 0;
  const apr = (discountPct / (100 - discountPct)) * (365 / daysAccelerated) * 100;
  return Number(apr.toFixed(2));
}

export function percentageChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}
