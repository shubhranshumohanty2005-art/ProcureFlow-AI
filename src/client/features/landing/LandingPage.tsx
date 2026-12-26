import React, { Suspense, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MotionConfig, motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  Moon,
  ShieldAlert,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useAuth } from '@/app/AuthProvider';
import { useTheme } from '@/app/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const LandingFlowSections = React.lazy(() => import('./LandingFlowSections'));
const LandingInteractiveSections = React.lazy(() => import('./LandingInteractiveSections'));

const DEMO_ENABLED = import.meta.env.VITE_DEMO_MODE === 'true';

function upsertMetaTag(attr: 'name' | 'property', key: string, content: string) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function SectionFallback() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8" aria-busy="true">
      <div className="h-48 animate-pulse rounded-2xl border border-border bg-surface-muted/60" />
    </div>
  );
}

const PREVIEW_ROWS = [
  {
    id: 'PR-2026-0142',
    title: '5× Dell Latitude 5440',
    dept: 'Engineering',
    amount: '₹3,25,000',
    status: 'Approved',
    tone: 'success' as const,
  },
  {
    id: 'INV-2026-0418',
    title: 'TechCore Supplies Pvt. Ltd.',
    dept: '3-Way Match',
    amount: '₹3,98,250',
    status: 'Flagged',
    tone: 'danger' as const,
  },
  {
    id: 'PO-2026-0097',
    title: '15× Figma Organization Seats',
    dept: 'Product Design',
    amount: '₹1,80,000',
    status: 'Issued',
    tone: 'brand' as const,
  },
];

export function LandingPage() {
  const { isAuthenticated } = useAuth();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const title = 'ProcureFlow AI — Purchasing on autopilot, with control';
    const description =
      'Open-source procure-to-pay platform for purchase requests, multi-step approvals, quotes, POs, GRNs, AI invoice extraction, and deterministic 3-way matching.';
    document.title = title;
    upsertMetaTag('name', 'description', description);
    upsertMetaTag('property', 'og:title', title);
    upsertMetaTag('property', 'og:description', description);
    upsertMetaTag('property', 'og:type', 'website');
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', title);
    upsertMetaTag('name', 'twitter:description', description);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-background text-foreground">
        {/* 1. Sticky Navbar */}
        <header className="sticky top-0 z-40 border-b border-border/80 bg-surface/80 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <Link to="/" className="flex items-center gap-2.5 shrink-0">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4F46E5] text-white shadow-xs">
                <Sparkles className="h-4 w-4" />
              </div>
              <span className="text-base font-semibold tracking-tight text-foreground">
                ProcureFlow AI
              </span>
            </Link>

            <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-xs font-medium text-muted">
              <a href="#features" className="hover:text-foreground transition-colors">
                Features
              </a>
              <a href="#how-it-works" className="hover:text-foreground transition-colors">
                How it works
              </a>
              <a href="#security" className="hover:text-foreground transition-colors">
                Security
              </a>
              <a href="#faq" className="hover:text-foreground transition-colors">
                FAQ
              </a>
            </nav>

            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>

              {isAuthenticated ? (
                <Button size="sm" asChild>
                  <Link to="/dashboard">
                    Open dashboard
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              ) : (
                <>
                  <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex">
                    <Link to="/login">Sign in</Link>
                  </Button>
                  <Button size="sm" asChild>
                    <Link to="/login">Get started</Link>
                  </Button>
                </>
              )}
            </div>
          </div>
        </header>

        <main>
          {/* 2. Hero Section */}
          <section className="relative overflow-hidden border-b border-border">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,rgba(79,70,229,0.18),transparent_48%),radial-gradient(circle_at_85%_20%,rgba(16,185,129,0.12),transparent_42%)] dark:bg-[radial-gradient(circle_at_20%_15%,rgba(79,70,229,0.3),transparent_50%),radial-gradient(circle_at_85%_25%,rgba(16,185,129,0.16),transparent_45%)]"
            />

            <div className="relative mx-auto max-w-7xl px-4 pb-20 pt-14 sm:px-6 sm:pt-20 lg:px-8">
              <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
                <motion.div
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45 }}
                  className="lg:col-span-6 space-y-6"
                >
                  <Badge variant="brand" className="border border-indigo-200/80 dark:border-indigo-800">
                    <Sparkles className="h-3 w-3" />
                    Cloudflare Workers · D1 · R2 · Workers AI
                  </Badge>

                  <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl lg:text-[3.4rem] lg:leading-[1.08]">
                    Purchasing on autopilot, with control
                  </h1>

                  <p className="max-w-xl text-base leading-relaxed text-muted">
                    Manage purchase requests, multi-step approvals, vendor quotes, purchase orders,
                    goods receipts, and AI-assisted 3-way invoice matching in one workspace—with
                    deterministic math and full audit trails.
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Button size="lg" asChild>
                      <Link to={isAuthenticated ? '/dashboard' : '/login'}>
                        {isAuthenticated ? 'Open dashboard' : 'Get started free'}
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </Button>

                    {!isAuthenticated && DEMO_ENABLED && (
                      <Button size="lg" variant="outline" asChild>
                        <Link to="/login?demo=1">Try the demo</Link>
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Role-based access (6 roles)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Integer-paise INR storage
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Human-reviewed AI output
                    </span>
                  </div>
                </motion.div>

                {/* Animated Dashboard Preview built in code (labeled "Demo data") */}
                <motion.div
                  initial={{ opacity: 0, y: 24, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.5, delay: 0.1 }}
                  className="lg:col-span-6"
                >
                  <div className="rounded-2xl border border-border bg-surface shadow-2xl shadow-indigo-950/10 overflow-hidden">
                    {/* Mock window chrome */}
                    <div className="flex items-center justify-between border-b border-border bg-surface-muted/70 px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                        <span className="ml-2 text-[11px] font-medium text-muted">
                          ProcureFlow Workspace
                        </span>
                      </div>
                      <Badge variant="outline" className="text-[10px]">
                        Demo data
                      </Badge>
                    </div>

                    <div className="space-y-4 p-5">
                      {/* Mini KPI strip */}
                      <div className="grid grid-cols-3 gap-3">
                        <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
                          <p className="text-[10px] text-muted">Monthly Spend</p>
                          <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                            ₹18.4L
                          </p>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
                          <p className="text-[10px] text-muted">Pending Approvals</p>
                          <p className="mt-1 text-base font-semibold tabular-nums text-[#4F46E5] dark:text-indigo-400">
                            4
                          </p>
                        </div>
                        <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 dark:border-rose-900/50 dark:bg-rose-950/25">
                          <p className="text-[10px] text-rose-700 dark:text-rose-300">
                            Flagged Alerts
                          </p>
                          <p className="mt-1 flex items-center gap-1 text-base font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                            <ShieldAlert className="h-3.5 w-3.5" />1
                          </p>
                        </div>
                      </div>

                      {/* Animated bar preview */}
                      <div className="rounded-xl border border-border p-3.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-foreground">
                            Budget vs Spend by Department
                          </span>
                          <span className="text-muted">Demo data</span>
                        </div>
                        <div className="mt-3 flex h-24 items-end gap-3">
                          {[
                            { label: 'Eng', pct: 78 },
                            { label: 'Ops', pct: 62 },
                            { label: 'Mkt', pct: 48 },
                            { label: 'IT', pct: 86 },
                            { label: 'HR', pct: 35 },
                            { label: 'Fin', pct: 54 },
                          ].map((bar, i) => (
                            <div key={bar.label} className="flex flex-1 flex-col items-center gap-1.5">
                              <motion.div
                                initial={{ height: 0 }}
                                animate={{ height: `${bar.pct}%` }}
                                transition={{ duration: 0.55, delay: 0.15 + i * 0.06 }}
                                className="w-full rounded-t-md bg-gradient-to-t from-[#4F46E5] to-indigo-400"
                              />
                              <span className="text-[10px] text-muted">{bar.label}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Sample queue rows */}
                      <div className="space-y-2">
                        {PREVIEW_ROWS.map((row) => (
                          <div
                            key={row.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted/30 px-3 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium text-foreground">{row.title}</p>
                              <p className="text-[10px] text-muted">
                                {row.id} · {row.dept}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-semibold tabular-nums text-foreground">
                                {row.amount}
                              </span>
                              <Badge variant={row.tone}>{row.status}</Badge>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </motion.div>
              </div>
            </div>
          </section>

          {/* Lazy-loaded below-the-fold sections (3–11) */}
          <Suspense fallback={<SectionFallback />}>
            <LandingFlowSections />
          </Suspense>
          <Suspense fallback={<SectionFallback />}>
            <LandingInteractiveSections isAuthenticated={isAuthenticated} />
          </Suspense>
        </main>
      </div>
    </MotionConfig>
  );
}
