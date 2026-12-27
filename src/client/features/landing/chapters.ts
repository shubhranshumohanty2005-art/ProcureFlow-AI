import {
  BadgePercent,
  Boxes,
  Building2,
  CheckSquare,
  FileSearch,
  FileSignature,
  FileText,
  History,
  Leaf,
  Lock,
  MessageSquareText,
  Mic,
  PackageCheck,
  Receipt,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  TrendingUp,
  Wallet,
} from 'lucide-react';

export interface StoryChapter {
  index: number;
  id: string;
  num: string;
  label: string;
  artifact: string;
  eyebrow: string;
  heading: string;
  headingAccent: string;
  summary: string;
  detail: string;
  role: string;
  align: 'left' | 'right';
}

export const STORY_CHAPTERS: readonly StoryChapter[] = [
  {
    index: 0,
    id: 'chapter-request',
    num: '01',
    label: 'Request',
    artifact: 'Purchase Request Form',
    eyebrow: 'Capture intent clearly',
    heading: 'Every purchase begins as one',
    headingAccent: 'structured request.',
    summary:
      'Raise a purchase request by form, browser voice dictation, or pasted text into an editable confirmation screen—never auto-submitted.',
    detail:
      'Duplicate request detection checks active requests and spare inventory before approvals even start.',
    role: 'Employee',
    align: 'left',
  },
  {
    index: 1,
    id: 'chapter-approve',
    num: '02',
    label: 'Approve',
    artifact: 'Approval Stamp',
    eyebrow: 'Accountable sign-off',
    heading: 'Routed by rule, sealed with',
    headingAccent: 'real oversight.',
    summary:
      'Amount and category rules route multi-step approvals across your team with budget context right in view.',
    detail:
      'Strict anti-self-approval checks run on the server and every decision writes to an append-only audit trail.',
    role: 'Manager',
    align: 'right',
  },
  {
    index: 2,
    id: 'chapter-quote',
    num: '03',
    label: 'Quote',
    artifact: 'Supplier Quote Comparison',
    eyebrow: 'Transparent sourcing',
    heading: 'Compare supplier quotes',
    headingAccent: 'side by side.',
    summary:
      'Suppliers submit structured quotes through the scoped vendor portal, ranked deterministically by price, quality, and delivery.',
    detail:
      'Price anomaly checks highlight quotes that drift above PO or historical baselines, while negotiation drafts await human review.',
    role: 'Procurement',
    align: 'left',
  },
  {
    index: 3,
    id: 'chapter-order',
    num: '04',
    label: 'Order',
    artifact: 'Purchase Order',
    eyebrow: 'Formal commitment',
    heading: 'Issue a clean order with',
    headingAccent: 'zero guesswork.',
    summary:
      'Convert the selected quote into an issued purchase order with line items, GST calculated in integer paise, and delivery dates.',
    detail:
      'Suppliers acknowledge orders directly in the vendor portal, while split-order detection watches for threshold-splitting patterns.',
    role: 'Procurement & Vendor',
    align: 'right',
  },
  {
    index: 4,
    id: 'chapter-receive',
    num: '05',
    label: 'Receive',
    artifact: 'Warehouse Parcel & GRN',
    eyebrow: 'Physical verification',
    heading: 'Count what actually arrives',
    headingAccent: 'at the dock.',
    summary:
      'Warehouse teams log goods receipts against open purchase orders, recording accepted, partial, or damaged units accurately.',
    detail:
      'Inventory levels update against reorder points so low-stock sweeps can prepare draft purchase requests early.',
    role: 'Warehouse',
    align: 'left',
  },
  {
    index: 5,
    id: 'chapter-match',
    num: '06',
    label: 'Match',
    artifact: 'Three-Way Invoice Match',
    eyebrow: 'Exact reconciliation',
    heading: 'Align order, receipt, and',
    headingAccent: 'invoice in one pass.',
    summary:
      'Cloudflare Workers AI extracts structured fields from uploaded text and PDF invoices with Zod validation and a deterministic fallback.',
    detail:
      'Three-way matching compares PO, GRN, and Invoice quantities and totals strictly in deterministic integer-paise arithmetic.',
    role: 'Finance',
    align: 'right',
  },
  {
    index: 6,
    id: 'chapter-protect',
    num: '07',
    label: 'Protect',
    artifact: 'Anomaly & Fraud Shield',
    eyebrow: 'Deterministic guardrails',
    heading: 'Catch risk before cash',
    headingAccent: 'leaves the account.',
    summary:
      'Flagged checks surface duplicate invoices, split orders, round-sum entries, weekend billing, price anomalies, and changed bank accounts.',
    detail:
      'Returns and disputes stay tracked through credit-note closure, and every flagged invoice requires explicit human review.',
    role: 'Finance & Admin',
    align: 'left',
  },
  {
    index: 7,
    id: 'chapter-pay',
    num: '08',
    label: 'Pay',
    artifact: 'Payment Settlement Voucher',
    eyebrow: 'Ready to pay with clarity',
    heading: 'Schedule payouts with',
    headingAccent: 'full confidence.',
    summary:
      'Approved invoices flow onto a 90-day cash-flow calendar with an early-payment discount optimizer ranked by implied APR.',
    detail:
      'Track department forecasts, what-if scenarios, parameterized spend chat, and spend-based carbon proxies from the same ledger.',
    role: 'Finance',
    align: 'right',
  },
];

export const CHAPTER_ICONS = [
  FileText,
  CheckSquare,
  Scale,
  ShoppingBag,
  PackageCheck,
  FileSearch,
  ShieldAlert,
  Wallet,
] as const;

export const FEATURE_GROUPS = [
  {
    tag: 'Intake & Approvals',
    items: [
      {
        icon: Mic,
        title: 'Voice & text requests',
        desc: 'Dictate or paste requests into an editable confirmation form with deterministic fallback.',
      },
      {
        icon: CheckSquare,
        title: 'Multi-step approvals',
        desc: 'Rule-based routing, budget checks, bottleneck analytics, and server-side anti-self-approval.',
      },
      {
        icon: FileText,
        title: 'Duplicate PR warnings',
        desc: 'Surfaces overlapping active requests and spare inventory before approvals begin.',
      },
    ],
  },
  {
    tag: 'Sourcing & Fulfillment',
    items: [
      {
        icon: Scale,
        title: 'Quotes & recommendations',
        desc: 'Weighted side-by-side scoring across price, vendor quality, and delivery time.',
      },
      {
        icon: Building2,
        title: 'Vendor portal & scorecards',
        desc: 'Vendor-scoped workspace for quotes and PO acknowledgements plus risk scoring.',
      },
      {
        icon: Boxes,
        title: 'GRNs & reorder alerts',
        desc: 'Log partial or damaged deliveries and flag stock items crossing reorder points.',
      },
    ],
  },
  {
    tag: 'Controls & Reconciliation',
    items: [
      {
        icon: Receipt,
        title: 'Text & PDF invoice extraction',
        desc: 'Workers AI extraction with Zod validation, confidence scores, and deterministic math.',
      },
      {
        icon: ShieldAlert,
        title: 'Fraud & anomaly flags',
        desc: 'Duplicate invoices, split orders, round-sum checks, price drift, and bank-change alerts.',
      },
      {
        icon: RotateCcw,
        title: 'Returns & disputes',
        desc: 'Track vendor follow-ups, shortages, and credit notes through resolution.',
      },
    ],
  },
  {
    tag: 'Finance & Planning',
    items: [
      {
        icon: MessageSquareText,
        title: 'Parameterized spend chat',
        desc: 'Plain-English questions mapped only to vetted Drizzle query keys—never AI SQL.',
      },
      {
        icon: BadgePercent,
        title: 'Early-pay & cash calendar',
        desc: 'Implied APR ranking for discounts alongside a 90-day payables and payout calendar.',
      },
      {
        icon: Sliders,
        title: 'Forecasting, simulator & carbon',
        desc: 'Burn-rate projections, deterministic what-if modeling, and editable CO2e spend proxies.',
      },
    ],
  },
] as const;

export const GOVERNANCE_ITEMS = [
  {
    icon: Lock,
    title: 'Server-side RBAC (6 roles)',
    desc: 'Every API route validates membership and allowed roles on Cloudflare Workers.',
  },
  {
    icon: ShieldCheck,
    title: 'Tenant isolation by orgId',
    desc: 'Queries and vendor portal views are strictly scoped to the caller’s active organization.',
  },
  {
    icon: History,
    title: 'Append-only audit trail',
    desc: 'Approvals, bank updates, disputes, and status transitions record actor and timestamp.',
  },
  {
    icon: FileSignature,
    title: 'Contract expiry sweeps',
    desc: 'Scheduled checks monitor upcoming contract renewals and low-stock thresholds.',
  },
  {
    icon: TrendingUp,
    title: 'Integer-paise INR math',
    desc: 'Currency, GST, variances, and discounts are computed in integer paise without LLM guessing.',
  },
  {
    icon: Leaf,
    title: 'Human-reviewed AI',
    desc: 'AI only extracts, drafts, or classifies. Untrusted text stays XML-isolated until reviewed.',
  },
] as const;

export const LICENSE_NOTICES = [
  { name: 'three', license: 'MIT', path: 'src/client/features/landing/licenses/three-MIT.LICENSE' },
  {
    name: 'Instrument Serif',
    license: 'OFL-1.1',
    path: 'src/client/features/landing/licenses/instrument-serif-OFL-1.1.LICENSE',
  },
  {
    name: 'Inter',
    license: 'OFL-1.1',
    path: 'src/client/features/landing/licenses/inter-OFL-1.1.LICENSE',
  },
  {
    name: 'lucide-react',
    license: 'ISC',
    path: 'src/client/features/landing/licenses/lucide-react-ISC.LICENSE',
  },
] as const;
