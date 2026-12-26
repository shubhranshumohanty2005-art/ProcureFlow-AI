import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  Github,
  History,
  Lock,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type LandingRoleKey = 'employee' | 'manager' | 'finance' | 'warehouse' | 'vendor' | 'admin';

const ROLE_TABS: Array<{
  key: LandingRoleKey;
  label: string;
  icon: typeof User;
  headline: string;
  description: string;
  capabilities: string[];
}> = [
  {
    key: 'employee',
    label: 'Employee',
    icon: User,
    headline: 'Submit requests in seconds—by form, voice, or text',
    description:
      'Team members describe what they need, review extracted line items, and track approval status without chasing emails.',
    capabilities: [
      'Create purchase requests with duplicate warnings',
      'Use browser voice dictation or paste messages to pre-fill drafts',
      'Track pending, approved, ordered, and completed requests',
      'Receive in-app notifications on every status update',
    ],
  },
  {
    key: 'manager',
    label: 'Manager',
    icon: Users,
    headline: 'Approve faster with full budget context',
    description:
      'Review requests against department budgets and approve from the web queue, one-click email links, or Telegram inline buttons.',
    capabilities: [
      'Multi-step approval routing based on amount and category',
      'Strict anti-self-approval checks on every channel',
      'One-click email and Telegram approve/reject actions',
      'Visibility into team budget utilization and bottlenecks',
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    icon: Wallet,
    headline: 'Protect cash with 3-way matching and anomaly flags',
    description:
      'Review AI-extracted invoices side by side against POs and GRNs, resolve disputes, and optimize early-payment discounts.',
    capabilities: [
      'AI invoice extraction with Zod validation and confidence flags',
      'Deterministic 3-way matching (PO, GRN, Invoice) in integer paise',
      'Duplicate invoice, split order, price anomaly, and bank-change alerts',
      'Spend chat with charts, forecasting, early-pay APR, and cash flow calendar',
    ],
  },
  {
    key: 'warehouse',
    label: 'Warehouse',
    icon: Warehouse,
    headline: 'Log deliveries accurately and stay ahead of stockouts',
    description:
      'Confirm received and accepted quantities against open purchase orders so finance only pays for goods actually delivered.',
    capabilities: [
      'Record goods receipts (GRNs) including partial or damaged shipments',
      'Flag discrepancies directly linked to purchase orders',
      'Monitor inventory stock levels against reorder points',
      'Receive proactive low-stock reorder alerts via scheduled sweeps',
    ],
  },
  {
    key: 'vendor',
    label: 'Vendor',
    icon: Store,
    headline: 'Collaborate in a scoped self-service portal',
    description:
      'External suppliers see only their own quotes, purchase orders, acknowledgements, and invoices—never internal org data.',
    capabilities: [
      'Submit structured quotes against purchase requests',
      'Acknowledge issued purchase orders online',
      'Upload and track invoices scoped strictly to their vendor record',
      'Transparent status updates without exposing other vendors’ pricing',
    ],
  },
  {
    key: 'admin',
    label: 'Admin',
    icon: Building2,
    headline: 'Govern roles, rules, channels, and audit history',
    description:
      'Configure departments, budgets, approval rules, team invites, and automated maintenance sweeps from one place.',
    capabilities: [
      'Invite members and enforce server-side role-based access control',
      'Configure approval thresholds and auto-escalation timers',
      'Run and inspect scheduled sweeps for contracts, stock, and disputes',
      'Review immutable audit logs across every state transition',
    ],
  },
];

const SECURITY_ITEMS = [
  {
    icon: Lock,
    title: 'Server-side role-based access',
    description:
      'Every API handler validates membership and allowed roles (`admin`, `manager`, `finance`, `warehouse`, `employee`, `vendor`) on Cloudflare Workers middleware.',
  },
  {
    icon: ShieldCheck,
    title: 'Organization tenant isolation',
    description:
      'All database queries are scoped by `orgId` resolved from active memberships, keeping organizations and vendor portal users strictly separated.',
  },
  {
    icon: History,
    title: 'Immutable audit log',
    description:
      'Approvals, Telegram decisions, bank changes, disputes, and status transitions write structured audit entries with actor, timestamp, and state diff.',
  },
  {
    icon: FileCheck2,
    title: 'Human review of AI output',
    description:
      'AI only extracts, drafts, and classifies. Outputs are validated with Zod, untrusted text is XML-isolated, and money math & approvals remain deterministic and human-confirmed.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Does AI ever submit purchase requests or approve payments on its own?',
    a: 'No. Voice/text parsing only returns a pre-filled form for explicit human confirmation, invoice extraction flags uncertain or mismatched items for finance review, and approvals enforce anti-self-approval checks on the server.',
  },
  {
    q: 'What happens if Workers AI is unavailable or hits daily free-tier limits?',
    a: 'Every AI workflow includes a deterministic TypeScript fallback (for example, our regex voice/text PR parser). Users see a clear badge when the fallback is used so procurement keeps moving without interruption.',
  },
  {
    q: 'How are monetary amounts and taxes calculated?',
    a: 'All currency values are persisted as integer paise (1 INR = 100 paise) in Cloudflare D1. GST tax calculations, early-pay discounts, implied APR, and 3-way match variances use deterministic math rather than LLM output.',
  },
  {
    q: 'How does the Telegram bot stay secure?',
    a: 'Accounts link via short-lived, single-use `/start` codes. The public webhook verifies the `X-Telegram-Bot-Api-Secret-Token` header in constant time, scopes queries to the linked organization, and enforces anti-self-approval on inline Approve/Reject buttons.',
  },
  {
    q: 'How is Spend Chat kept safe from SQL injection?',
    a: 'The model never writes or executes SQL. It only selects from a fixed enum of pre-defined query keys validated by Zod, and parameterized Drizzle ORM queries run strictly scoped to the caller’s organization.',
  },
];

export default function LandingInteractiveSections({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  const [activeRole, setActiveRole] = useState<LandingRoleKey>('finance');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const selectedRole = ROLE_TABS.find((r) => r.key === activeRole) ?? ROLE_TABS[0]!;
  const SelectedRoleIcon = selectedRole.icon;

  return (
    <>
      {/* 7. Roles Section — Interactive Accessible Tabs */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <Badge variant="brand">Built for every role</Badge>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Six focused workspaces, one source of truth
          </h2>
          <p className="mt-3 text-sm text-muted sm:text-base">
            Server-enforced permissions tailor what each internal team member and external vendor
            can view and act on.
          </p>
        </div>

        <div className="mt-10">
          <div
            role="tablist"
            aria-label="Platform roles"
            className="flex flex-wrap justify-center gap-2"
          >
            {ROLE_TABS.map((role) => {
              const Icon = role.icon;
              const isSelected = role.key === activeRole;
              return (
                <button
                  key={role.key}
                  id={`role-tab-${role.key}`}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  aria-controls={`role-panel-${role.key}`}
                  onClick={() => setActiveRole(role.key)}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition-colors cursor-pointer',
                    isSelected
                      ? 'border-[#4F46E5] bg-[#4F46E5] text-white shadow-sm'
                      : 'border-border bg-surface text-muted hover:border-[#4F46E5]/40 hover:text-foreground',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {role.label}
                </button>
              );
            })}
          </div>

          <motion.div
            key={selectedRole.key}
            id={`role-panel-${selectedRole.key}`}
            role="tabpanel"
            aria-labelledby={`role-tab-${selectedRole.key}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="mx-auto mt-8 max-w-4xl rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8"
          >
            <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-center">
              <div className="md:col-span-6 space-y-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-indigo-300">
                  <SelectedRoleIcon className="h-5 w-5" />
                </div>
                <Badge variant="outline">{selectedRole.label} role</Badge>
                <h3 className="text-xl font-semibold tracking-tight text-foreground">
                  {selectedRole.headline}
                </h3>
                <p className="text-sm leading-relaxed text-muted">{selectedRole.description}</p>
              </div>
              <div className="md:col-span-6">
                <ul className="space-y-3 rounded-xl border border-border bg-surface-muted/40 p-5">
                  {selectedRole.capabilities.map((cap) => (
                    <li key={cap} className="flex items-start gap-2.5 text-xs text-foreground">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* 8. Security Section */}
      <section id="security" className="border-y border-border bg-surface-muted/40 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <Badge variant="success">
              <ShieldCheck className="h-3 w-3" />
              Security &amp; governance
            </Badge>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              Guardrails designed into every layer
            </h2>
            <p className="mt-3 text-sm text-muted sm:text-base">
              Built on Cloudflare Workers, D1, R2, and Firebase Auth with strict server-side
              enforcement and transparent controls.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {SECURITY_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-2xl border border-border bg-surface p-6"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-sm font-semibold text-foreground">{item.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{item.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 9. FAQ Accordion */}
      <section id="faq" className="mx-auto max-w-3xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="text-center">
          <Badge variant="outline">FAQ</Badge>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
            Frequently asked questions
          </h2>
        </div>

        <div className="mt-10 divide-y divide-border rounded-2xl border border-border bg-surface">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            const panelId = `faq-panel-${idx}`;
            const buttonId = `faq-trigger-${idx}`;
            return (
              <div key={item.q}>
                <h3>
                  <button
                    id={buttonId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left text-sm font-medium text-foreground transition-colors hover:bg-surface-muted/40 cursor-pointer"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 shrink-0 text-muted transition-transform',
                        isOpen && 'rotate-180 text-[#4F46E5]',
                      )}
                    />
                  </button>
                </h3>
                {isOpen && (
                  <div
                    id={panelId}
                    role="region"
                    aria-labelledby={buttonId}
                    className="px-6 pb-5 text-xs leading-relaxed text-muted"
                  >
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 10. Final Call to Action */}
      <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-3xl border border-indigo-500/20 bg-[#0b0f19] px-6 py-14 text-center text-white sm:px-12">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(79,70,229,0.45),transparent_55%),radial-gradient(circle_at_80%_80%,rgba(16,185,129,0.22),transparent_50%)]" />
          <div className="relative z-10 mx-auto max-w-2xl space-y-5">
            <Badge className="bg-white/10 text-indigo-200 border border-white/15">
              <Sparkles className="h-3 w-3" />
              Open source · Cloudflare free-tier architecture
            </Badge>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Bring clarity and control to every purchase
            </h2>
            <p className="text-sm text-slate-300">
              Start with your workspace today—complete with role-based approvals, 3-way matching,
              audit logging, and Telegram alerts.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button size="lg" asChild>
                <Link to={isAuthenticated ? '/dashboard' : '/login'}>
                  {isAuthenticated ? 'Open dashboard' : 'Get started free'}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="border-white/20 bg-white/5 text-white hover:bg-white/10"
                asChild
              >
                <a
                  href="https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI"
                  target="_blank"
                  rel="noreferrer"
                >
                  <Github className="h-4 w-4" />
                  View on GitHub
                </a>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* 11. Footer */}
      <footer className="border-t border-border bg-surface py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#4F46E5] text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold text-foreground">ProcureFlow AI</span>
            <span className="text-xs text-muted">· Open-source procure-to-pay</span>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-muted">
            <a
              href="https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI"
              target="_blank"
              rel="noreferrer"
              className="hover:text-foreground transition-colors"
            >
              GitHub
            </a>
            <a
              href="https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI#readme"
              target="_blank"
              rel="noreferrer"
              className="hover:text-foreground transition-colors"
            >
              Documentation
            </a>
            <Link
              to={isAuthenticated ? '/dashboard' : '/login'}
              className="hover:text-foreground transition-colors"
            >
              {isAuthenticated ? 'Open dashboard' : 'Sign in'}
            </Link>
          </div>
        </div>
      </footer>
    </>
  );
}
