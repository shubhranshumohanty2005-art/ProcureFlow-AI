export const ROLES = ['admin', 'employee', 'manager', 'finance', 'warehouse', 'vendor'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  employee: 'Employee',
  manager: 'Manager',
  finance: 'Finance',
  warehouse: 'Warehouse',
  vendor: 'Vendor',
};

export const ROLE_HIERARCHY: Record<Role, number> = {
  admin: 100,
  finance: 80,
  manager: 60,
  warehouse: 40,
  employee: 20,
  vendor: 10,
};

export const PR_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'cancelled',
  'rfq_sent',
  'ordered',
  'completed',
] as const;
export type PrStatus = (typeof PR_STATUSES)[number];

export const PO_STATUSES = [
  'draft',
  'issued',
  'acknowledged',
  'partially_received',
  'received',
  'invoiced',
  'closed',
  'cancelled',
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export const INVOICE_STATUSES = [
  'uploaded',
  'extracting',
  'needs_review',
  'matched',
  'flagged',
  'approved_to_pay',
  'scheduled',
  'paid',
  'disputed',
  'rejected',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const MATCH_STATUSES = [
  'pending',
  'exact_match',
  'qty_mismatch',
  'price_mismatch',
  'missing_grn',
  'missing_po',
  'multi_mismatch',
] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const DISPUTE_STATUSES = [
  'open',
  'vendor_notified',
  'in_review',
  'awaiting_credit',
  'credit_issued',
  'closed',
  'escalated',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const CONTRACT_STATUSES = [
  'draft',
  'active',
  'expiring',
  'renewed',
  'expired',
  'terminated',
] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const VENDOR_STATUSES = ['pending', 'active', 'suspended', 'archived'] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PR_SOURCES = ['web', 'voice', 'text', 'reorder_alert'] as const;
export type PrSource = (typeof PR_SOURCES)[number];

export const FRAUD_ALERT_TYPES = [
  'duplicate_invoice',
  'bank_change',
  'split_order',
  'price_anomaly',
  'round_sum',
  'weekend_invoice',
] as const;
export type FraudAlertType = (typeof FRAUD_ALERT_TYPES)[number];

export const DEFAULT_CATEGORIES = [
  'IT Hardware',
  'Cloud & SaaS',
  'Office Supplies',
  'Logistics',
  'Facilities',
  'Professional Services',
  'Manufacturing',
  'Marketing',
] as const;

export const DEFAULT_EMISSION_FACTORS_KG_PER_INR: Record<string, { factor: number; source: string }> = {
  'IT Hardware': { factor: 0.0085, source: 'Rough spend-based proxy (electronics mfg)' },
  'Cloud & SaaS': { factor: 0.0012, source: 'Rough spend-based proxy (data center energy)' },
  'Office Supplies': { factor: 0.0042, source: 'Rough spend-based proxy (paper & consumables)' },
  Logistics: { factor: 0.0145, source: 'Rough spend-based proxy (road freight avg)' },
  Facilities: { factor: 0.0068, source: 'Rough spend-based proxy (maintenance & utilities)' },
  'Professional Services': { factor: 0.0015, source: 'Rough spend-based proxy (office operations)' },
  Manufacturing: { factor: 0.018, source: 'Rough spend-based proxy (industrial goods)' },
  Marketing: { factor: 0.0021, source: 'Rough spend-based proxy (digital & print media)' },
};

export const AI_DEFAULTS = {
  PRIMARY_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  FAST_MODEL: '@cf/meta/llama-3.1-8b-instruct',
  VISION_MODEL: '@cf/meta/llama-3.2-11b-vision-instruct',
} as const;

export const OTP_POLICY = {
  CODE_LENGTH: 6,
  EXPIRY_SECONDS: 300,
  MAX_ATTEMPTS: 5,
  RESEND_COOLDOWN_SECONDS: 60,
  RATE_LIMIT_PER_EMAIL_PER_HOUR: 6,
  RATE_LIMIT_PER_IP_PER_HOUR: 20,
} as const;

export const EMAIL_APPROVAL_POLICY = {
  EXPIRY_HOURS: 48,
} as const;

export const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  pending_approval: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  approved_to_pay: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  matched: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  exact_match: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  paid: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  completed: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  closed: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  active: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  issued: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  acknowledged: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  scheduled: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  ordered: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  rfq_sent: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  partially_received: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  received: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  invoiced: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  uploaded: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  extracting: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  needs_review: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  flagged: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  cancelled: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  disputed: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  escalated: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  expiring: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  expired: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  renewed: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  low: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  medium: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  high: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
  critical: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  open: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  credit_issued: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
};
