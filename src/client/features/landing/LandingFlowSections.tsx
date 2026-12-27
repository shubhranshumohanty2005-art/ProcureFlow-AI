import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  BadgePercent,
  Bell,
  Bot,
  Boxes,
  Building2,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  CopyX,
  EyeOff,
  FileSearch,
  FileSignature,
  FileText,
  Gauge,
  Leaf,
  MessageSquareText,
  Mic,
  PackageCheck,
  Receipt,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShoppingBag,
  Sliders,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const PROBLEMS = [
  {
    icon: CopyX,
    title: 'Duplicate invoices slip through',
    description:
      'Resubmitted PDFs, slightly altered invoice numbers, and manual spreadsheets make double payments easy to miss.',
  },
  {
    icon: Gauge,
    title: 'Approvals stall in email threads',
    description:
      'Purchase requests sit forgotten in inboxes while teams wait days for sign-off with no clear escalation path.',
  },
  {
    icon: AlertTriangle,
    title: 'Silent price & quantity overpayments',
    description:
      'When billed totals drift above the purchase order or goods receipt, finance catches variances far too late.',
  },
  {
    icon: EyeOff,
    title: 'No unified spend visibility',
    description:
      'Department budgets, open commitments, vendor risks, and upcoming payables live across disconnected tools.',
  },
];

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Employee Request',
    role: 'Employee',
    icon: FileText,
    detail: 'Raise a request by form, voice dictation, or pasted text with duplicate warnings.',
  },
  {
    step: '02',
    title: 'Smart Approval',
    role: 'Manager',
    icon: CheckSquare,
    detail: 'Amount & category rules route sign-off via web, one-click email, or Telegram.',
  },
  {
    step: '03',
    title: 'Vendor Quotes & PO',
    role: 'Procurement',
    icon: Scale,
    detail: 'Compare quotes side by side, draft negotiations, and issue purchase orders.',
  },
  {
    step: '04',
    title: 'Warehouse Delivery',
    role: 'Warehouse',
    icon: PackageCheck,
    detail: 'Log goods receipts (GRN), record damaged or partial items, and track stock.',
  },
  {
    step: '05',
    title: 'AI Invoice Match',
    role: 'Finance',
    icon: FileSearch,
    detail: 'AI extracts invoice fields; deterministic rules run 3-way PO/GRN matching.',
  },
  {
    step: '06',
    title: 'Ready to Pay',
    role: 'Finance',
    icon: Wallet,
    detail: 'Approved invoices move to the cash-flow calendar with early-pay discounts.',
  },
];

const FEATURE_PILLARS = [
  {
    tag: 'Risk & Governance',
    accent: 'from-rose-500/10 to-amber-500/5 border-rose-200/70 dark:border-rose-900/50',
    tagVariant: 'danger' as const,
    span: 'lg:col-span-2',
    items: [
      { icon: ShieldAlert, title: 'Fraud & anomaly alerts', desc: 'Duplicate invoices, split orders, round-sum flags, and price anomalies.' },
      { icon: Building2, title: 'Vendor risk scorecards', desc: 'Quality, delivery, price, on-time rates, and bank-change verification.' },
      { icon: FileSignature, title: 'Contract tracker', desc: 'Extract renewal dates, notice windows, and automated 30-day alerts.' },
      { icon: RotateCcw, title: 'Returns & disputes', desc: 'Track vendor follow-ups, shortages, and credit notes through closure.' },
    ],
  },
  {
    tag: 'Finance & Planning',
    accent: 'from-indigo-500/10 to-blue-500/5 border-indigo-200/70 dark:border-indigo-900/50',
    tagVariant: 'brand' as const,
    span: 'lg:col-span-2',
    items: [
      { icon: MessageSquareText, title: 'Spend chat with charts', desc: 'Ask plain-English spend questions mapped to vetted query keys.' },
      { icon: TrendingUp, title: 'Budget forecasting', desc: 'Department utilization, committed spend, and variance projections.' },
      { icon: Sliders, title: 'What-if simulator', desc: 'Model vendor switches and bulk discounts before committing budget.' },
      { icon: BadgePercent, title: 'Early-pay optimizer', desc: 'Rank 2/10 Net 30 offers by implied APR and schedule payouts.' },
    ],
  },
  {
    tag: 'Operations',
    accent: 'from-emerald-500/10 to-teal-500/5 border-emerald-200/70 dark:border-emerald-900/50',
    tagVariant: 'success' as const,
    span: 'lg:col-span-2',
    items: [
      { icon: ShoppingBag, title: 'Purchase orders & splits', desc: 'Issue POs from selected quotes and spot potential split orders.' },
      { icon: Boxes, title: 'Inventory reorder alerts', desc: 'Monitor reorder points and generate draft purchase requests.' },
      { icon: CalendarDays, title: 'Cash flow calendar', desc: 'Upcoming payables, early-pay cutoffs, and settled payouts.' },
      { icon: Leaf, title: 'Carbon estimates', desc: 'Spend-based CO2e estimates with editable category emission factors.' },
    ],
  },
  {
    tag: 'Channels & Intake',
    accent: 'from-violet-500/10 to-indigo-500/5 border-violet-200/70 dark:border-violet-900/50',
    tagVariant: 'brand' as const,
    span: 'lg:col-span-2',
    items: [
      { icon: Mic, title: 'Voice & text requests', desc: 'Dictate or paste requests into an editable confirmation form.' },
      { icon: Bot, title: 'Telegram bot approvals', desc: 'Link with /start, list /pending, and approve with inline buttons.' },
      { icon: Bell, title: 'In-app notifications', desc: 'Severity-tagged alerts for approvals, contracts, stock, and disputes.' },
      { icon: Receipt, title: 'Vendor portal', desc: 'Vendor-scoped workspace for quotes, PO acks, and invoices.' },
    ],
  },
];

const ILLUSTRATIVE_EXTRACTED_FIELDS = [
  { field: 'Invoice Number', value: 'INV-YYYY-XXXX', statusLabel: 'High conf.', flagged: false },
  { field: 'Vendor Name', value: 'Supplier Legal Name', statusLabel: 'Verified', flagged: false },
  { field: 'PO Reference', value: 'PO-YYYY-XXXX', statusLabel: 'Linked', flagged: false },
  { field: 'GSTIN', value: 'XXAAAAA0000A1Z5', statusLabel: 'Format OK', flagged: false },
  { field: 'Bank Account', value: 'Differs from vendor record', statusLabel: 'Review', flagged: true },
];

export default function LandingFlowSections() {
  return (
    <>
      {/* 3. Problem Section */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.4 }}
          className="max-w-2xl"
        >
          <Badge variant="outline">The problem</Badge>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Spreadsheets and email threads don’t catch costly mistakes
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
            Growing teams lose hours chasing approvals and reconciling invoices by hand—after money
            has already left the account.
          </p>
        </motion.div>

        <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PROBLEMS.map((problem, idx) => {
            const Icon = problem.icon;
            return (
              <motion.div
                key={problem.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.35, delay: idx * 0.05 }}
                className="rounded-2xl border border-border bg-surface p-6 transition-shadow hover:shadow-md"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-sm font-semibold text-foreground">{problem.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-muted">{problem.description}</p>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* 4. How it works (6-step animated flow) */}
      <section
        id="how-it-works"
        className="border-y border-border bg-surface-muted/40 py-20"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4 }}
            className="mx-auto max-w-2xl text-center"
          >
            <Badge variant="brand">How it works</Badge>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              From request to ready for payment in six clear steps
            </h2>
            <p className="mt-3 text-sm text-muted sm:text-base">
              Every state transition is validated on the server and recorded in an immutable audit
              trail.
            </p>
          </motion.div>

          <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {WORKFLOW_STEPS.map((item, idx) => {
              const Icon = item.icon;
              return (
                <motion.div
                  key={item.step}
                  initial={{ opacity: 0, y: 18 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.35, delay: idx * 0.06 }}
                  className="group relative rounded-2xl border border-border bg-surface p-6 transition-all hover:border-[#4F46E5]/50 hover:shadow-md"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-indigo-300">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px]">
                        {item.role}
                      </Badge>
                      <span className="font-mono text-xs font-semibold text-muted">
                        {item.step}
                      </span>
                    </div>
                  </div>
                  <h3 className="mt-4 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    {item.title}
                    {idx < WORKFLOW_STEPS.length - 1 && (
                      <ArrowRight className="h-3.5 w-3.5 text-muted opacity-0 transition-opacity group-hover:opacity-100" />
                    )}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{item.detail}</p>
                </motion.div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. Features Bento Grid */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.4 }}
          className="max-w-2xl"
        >
          <Badge variant="brand">Platform features</Badge>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Built for risk, finance, operations, and channels
          </h2>
          <p className="mt-3 text-sm text-muted sm:text-base">
            One multi-tenant workspace covering purchase requests through 3-way matching, cash-flow
            planning, and vendor collaboration—with monetary values stored as integer paise (INR).
          </p>
        </motion.div>

        <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-4">
          {FEATURE_PILLARS.map((pillar, pIdx) => (
            <motion.div
              key={pillar.tag}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.15 }}
              transition={{ duration: 0.4, delay: pIdx * 0.05 }}
              className={`rounded-2xl border bg-gradient-to-br p-6 ${pillar.accent} ${pillar.span}`}
            >
              <Badge variant={pillar.tagVariant}>{pillar.tag}</Badge>
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {pillar.items.map((feat) => {
                  const Icon = feat.icon;
                  return (
                    <div
                      key={feat.title}
                      className="rounded-xl border border-border/80 bg-surface/90 p-4 backdrop-blur-xs"
                    >
                      <Icon className="h-4 w-4 text-[#4F46E5] dark:text-indigo-400" />
                      <h3 className="mt-2.5 text-sm font-semibold text-foreground">{feat.title}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-muted">{feat.desc}</p>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      {/* 6. AI in Action — Sample Invoice Extraction & Flagged Mismatch */}
      <section className="border-t border-border bg-surface-muted/40 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.4 }}
              className="lg:col-span-5 space-y-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="brand">
                  <Sparkles className="h-3 w-3" />
                  AI in action
                </Badge>
                <Badge variant="outline">Illustrative example</Badge>
              </div>
              <h2 className="text-3xl font-semibold tracking-tight text-foreground">
                AI reads the invoice. Deterministic math catches the mismatch.
              </h2>
              <p className="text-sm leading-relaxed text-muted">
                Cloudflare Workers AI extracts structured fields validated by Zod schemas with
                per-field confidence scores. Every arithmetic check, 3-way match comparison, and
                bank-change alert runs in deterministic TypeScript—never guessed by an LLM.
              </p>
              <ul className="space-y-2.5 pt-2 text-xs text-foreground">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  Untrusted document text is wrapped inside{' '}
                  <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px]">
                    &lt;document_data&gt;
                  </code>{' '}
                  tags to mitigate prompt injection.
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  Automatic deterministic parser fallback keeps workflows running even if AI quota
                  is exhausted.
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  Flagged invoices require explicit human review before approval to pay.
                </li>
              </ul>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45 }}
              className="lg:col-span-7"
            >
              <div className="rounded-2xl border border-border bg-surface shadow-lg overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-muted/60 px-5 py-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <Receipt className="h-4 w-4 text-[#4F46E5]" />
                    <span>Example Invoice Review · 3-Way Match</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      Illustrative example
                    </Badge>
                    <Badge variant="danger">Flagged · Mismatch</Badge>
                  </div>
                </div>

                <div className="grid grid-cols-1 divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
                  {/* Extracted fields */}
                  <div className="p-5 space-y-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Extracted fields (Zod-validated)
                    </p>
                    <div className="space-y-2">
                      {ILLUSTRATIVE_EXTRACTED_FIELDS.map((row) => (
                        <div
                          key={row.field}
                          className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                            row.flagged
                              ? 'border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/30'
                              : 'border-border bg-surface-muted/30'
                          }`}
                        >
                          <div>
                            <p className="text-[10px] text-muted">{row.field}</p>
                            <p className="font-medium text-foreground">{row.value}</p>
                          </div>
                          <Badge variant={row.flagged ? 'danger' : 'success'}>
                            {row.statusLabel}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 3-way match summary */}
                  <div className="p-5 space-y-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      3-way match check (PO vs GRN vs Invoice)
                    </p>
                    <div className="rounded-xl border border-border bg-surface-muted/30 p-3.5 text-xs space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Line Item</span>
                        <span className="font-medium text-foreground">Example Hardware Item</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-lg bg-surface p-2 border border-border">
                          <p className="text-[10px] text-muted">PO Qty</p>
                          <p className="font-semibold text-[11px]">Ordered</p>
                        </div>
                        <div className="rounded-lg bg-surface p-2 border border-border">
                          <p className="text-[10px] text-muted">GRN Qty</p>
                          <p className="font-semibold text-[11px] text-emerald-600 dark:text-emerald-400">
                            Accepted
                          </p>
                        </div>
                        <div className="rounded-lg bg-rose-50 p-2 border border-rose-200 dark:bg-rose-950/40 dark:border-rose-900/60">
                          <p className="text-[10px] text-rose-700 dark:text-rose-300">Invoice</p>
                          <p className="font-semibold text-[11px] text-rose-700 dark:text-rose-300">
                            Billed
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between border-t border-border pt-2">
                        <span className="text-muted">PO Total (incl. GST)</span>
                        <span className="font-medium text-muted">From issued PO</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Invoice Total</span>
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          Extracted total
                        </span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-amber-50 px-2.5 py-1.5 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                        <span className="font-medium">Variance Check</span>
                        <span className="font-semibold">Flagged if &gt; tolerance</span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Automated checks requiring finance review
                      </p>
                      <p className="text-[11px] opacity-90">
                        • Quantity mismatch when billed units exceed warehouse accepted quantity.
                      </p>
                      <p className="text-[11px] opacity-90">
                        • Bank account differs from verified vendor master record.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>
    </>
  );
}
