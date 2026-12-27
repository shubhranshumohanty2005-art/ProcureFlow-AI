import { type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  FileWarning,
  IndianRupee,
  MessageSquareText,
  Percent,
  Plus,
  ShieldAlert,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardSummary } from '@shared/types.ts';
import { formatINR, formatINRCompact, paiseToRupees } from '@shared/money.ts';
import { api } from '@/lib/api';
import { formatRelativeTime } from '@/lib/utils';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DraggableWidgetGrid,
  type WidgetItem,
} from '@/components/ui/draggable-widget-grid';

const PIE_COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#0EA5E9', '#8B5CF6', '#F43F5E', '#64748B'];

function formatRupeeAxis(val: number): string {
  if (val >= 1_00_00_000) return `₹${(val / 1_00_00_000).toFixed(1)}Cr`;
  if (val >= 1_00_000) return `₹${(val / 1_00_000).toFixed(1)}L`;
  if (val >= 1_000) return `₹${Math.round(val / 1_000)}K`;
  return `₹${val}`;
}

type DashboardWidgetKind =
  | 'spend_qtd'
  | 'budget_util'
  | 'ready_to_pay'
  | 'pending_approvals'
  | 'monthly_chart'
  | 'open_pos'
  | 'risk_status'
  | 'category_chart'
  | 'dept_chart'
  | 'recent_activity'
  | 'quick_actions';

interface DashboardWidget extends WidgetItem {
  kind: DashboardWidgetKind;
}

const DASHBOARD_WIDGETS: DashboardWidget[] = [
  { id: 'spend_qtd', kind: 'spend_qtd', size: 'sm', label: 'Total Spend (QTD)' },
  { id: 'budget_util', kind: 'budget_util', size: 'sm', label: 'Budget Utilization' },
  { id: 'ready_to_pay', kind: 'ready_to_pay', size: 'sm', label: 'Ready to Pay' },
  { id: 'pending_approvals', kind: 'pending_approvals', size: 'sm', label: 'Pending Approvals' },
  { id: 'monthly_chart', kind: 'monthly_chart', size: 'wide', label: 'Monthly Spend vs Budget' },
  { id: 'open_pos', kind: 'open_pos', size: 'sm', label: 'Open POs' },
  { id: 'risk_status', kind: 'risk_status', size: 'sm', label: 'Flagged & Fraud' },
  { id: 'category_chart', kind: 'category_chart', size: 'wide', label: 'Spend by Category' },
  { id: 'dept_chart', kind: 'dept_chart', size: 'wide', label: 'Department Budget vs Spend' },
  { id: 'recent_activity', kind: 'recent_activity', size: 'wide', label: 'Recent Activity' },
  { id: 'quick_actions', kind: 'quick_actions', size: 'wide', label: 'Quick Finance Workflows' },
];

function WidgetShell({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="@container flex h-full flex-col gap-3 p-4 sm:p-5">
      <header className="flex items-center justify-between gap-2 leading-none">
        <h3 className="truncate text-[11px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
          {title}
        </h3>
        {meta && <span className="shrink-0 text-xs text-muted-foreground">{meta}</span>}
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

function StatusDot({ tone }: { tone: 'ok' | 'warn' | 'err' }) {
  const color =
    tone === 'err' ? 'bg-rose-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <span aria-hidden="true" className="relative inline-flex size-2 shrink-0">
      <span
        className={`absolute inset-0 animate-ping rounded-full opacity-50 motion-reduce:hidden ${color}`}
      />
      <span className={`relative size-2 rounded-full ${color}`} />
    </span>
  );
}

export function DashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'dashboard'],
    queryFn: () => api.get<DashboardSummary>('/finance/dashboard'),
  });

  if (isLoading) {
    return (
      <div>
        <PageHeader
          title="Spending Dashboard"
          description="Live procurement spend, budget utilization, and operational risk feed."
        />
        <LoadingState rows={6} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Spending Dashboard" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load dashboard metrics'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const monthlyChartData = data.monthlySpend.map((m) => ({
    month: m.month,
    spend: Math.round(paiseToRupees(m.spendPaise)),
    budget: Math.round(paiseToRupees(m.budgetPaise)),
    spendPaise: m.spendPaise,
    budgetPaise: m.budgetPaise,
  }));

  const deptChartData = data.spendByDepartment.map((d) => ({
    department: d.department,
    spent: Math.round(paiseToRupees(d.spendPaise)),
    allocated: Math.round(paiseToRupees(d.allocatedPaise)),
  }));

  const categoryChartData = data.spendByCategory.map((c) => ({
    name: c.category,
    value: Math.round(paiseToRupees(c.spendPaise)),
    paise: c.spendPaise,
  }));

  const totalCategoryPaise = data.spendByCategory.reduce((s, c) => s + c.spendPaise, 0);
  const hasMonthlyActivity = monthlyChartData.some((m) => m.spend > 0 || m.budget > 0);
  const isEmptyOrg =
    data.totalSpendPaise === 0 &&
    data.openPrCount === 0 &&
    data.openPoCount === 0 &&
    data.readyToPayPaise === 0 &&
    data.flaggedInvoiceCount === 0 &&
    deptChartData.length === 0 &&
    categoryChartData.length === 0;

  const renderWidget = (widget: DashboardWidget): ReactNode => {
    switch (widget.kind) {
      case 'spend_qtd':
        return (
          <WidgetShell
            title="Total Spend (QTD)"
            meta={<IndianRupee className="h-3.5 w-3.5 text-muted-foreground" />}
          >
            <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground @[240px]:text-[32px]">
              {formatINRCompact(data.totalSpendPaise)}
            </p>
            <div className="mt-auto flex items-center gap-2 pt-3 text-xs text-muted-foreground">
              <span
                className={`inline-flex items-center gap-0.5 font-medium tabular-nums ${
                  data.spendDeltaPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {data.spendDeltaPct >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5" />
                )}
                {data.spendDeltaPct > 0 ? `+${data.spendDeltaPct}%` : `${data.spendDeltaPct}%`}
              </span>
              <span>vs prior month pace</span>
            </div>
          </WidgetShell>
        );

      case 'budget_util': {
        const pct = Math.min(100, Math.max(0, data.budgetUtilizationPct));
        return (
          <WidgetShell
            title="Budget Utilization"
            meta={<Percent className="h-3.5 w-3.5 text-muted-foreground" />}
          >
            <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground @[240px]:text-[32px]">
              {data.budgetUtilizationPct}%
            </p>
            <div className="mt-auto space-y-2 pt-3">
              <div className="h-2 w-full overflow-hidden rounded-full bg-foreground/[0.08]">
                <div
                  className={`h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none ${
                    pct >= 85 ? 'bg-amber-500' : 'bg-[#4F46E5]'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">Spent + committed</p>
            </div>
          </WidgetShell>
        );
      }

      case 'ready_to_pay':
        return (
          <WidgetShell
            title="Ready to Pay"
            meta={<TrendingUp className="h-3.5 w-3.5 text-emerald-500" />}
          >
            <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground @[240px]:text-[32px]">
              {formatINRCompact(data.readyToPayPaise)}
            </p>
            <div className="mt-auto flex items-center gap-2 pt-3 text-xs text-muted-foreground">
              <StatusDot tone="ok" />
              <span>Approved &amp; scheduled</span>
            </div>
          </WidgetShell>
        );

      case 'pending_approvals':
        return (
          <WidgetShell
            title="Pending Approvals"
            meta={<CheckSquare className="h-3.5 w-3.5 text-muted-foreground" />}
          >
            <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground @[240px]:text-[32px]">
              {String(data.pendingApprovalCount)}
            </p>
            <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-muted-foreground">
              <span className="truncate">{data.openPrCount} open PRs total</span>
              <Link
                to="/approvals"
                className="font-medium text-[#4F46E5] hover:underline dark:text-indigo-400"
              >
                Review
              </Link>
            </div>
          </WidgetShell>
        );

      case 'open_pos':
        return (
          <WidgetShell
            title="Open POs"
            meta={<ShoppingCart className="h-3.5 w-3.5 text-muted-foreground" />}
          >
            <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground @[240px]:text-[32px]">
              {String(data.openPoCount)}
            </p>
            <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-muted-foreground">
              <span>Active orders</span>
              <Link
                to="/purchase-orders"
                className="font-medium text-[#4F46E5] hover:underline dark:text-indigo-400"
              >
                View
              </Link>
            </div>
          </WidgetShell>
        );

      case 'risk_status': {
        const hasRisk = data.fraudAlertsOpen > 0 || data.flaggedInvoiceCount > 0;
        return (
          <WidgetShell
            title="Flagged & Fraud"
            meta={<ShieldAlert className={`h-3.5 w-3.5 ${hasRisk ? 'text-rose-500' : 'text-emerald-500'}`} />}
          >
            <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground @[240px]:text-[32px]">
              {String(data.flaggedInvoiceCount)}
            </p>
            <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs">
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                <StatusDot tone={hasRisk ? 'err' : 'ok'} />
                <span className="truncate">
                  {hasRisk ? `${data.fraudAlertsOpen} open alerts` : 'All clear'}
                </span>
              </span>
              <Link
                to="/fraud"
                className="shrink-0 font-medium text-[#4F46E5] hover:underline dark:text-indigo-400"
              >
                Open
              </Link>
            </div>
          </WidgetShell>
        );
      }

      case 'monthly_chart':
        return (
          <WidgetShell
            title="Monthly Spend vs Budget"
            meta={<Badge variant="outline" className="tabular-nums">INR</Badge>}
          >
            {!hasMonthlyActivity ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                Spend trend appears once invoices or budgets are recorded.
              </div>
            ) : (
              <div className="min-h-[140px] flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={monthlyChartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="pfSpendGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.45} />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={formatRupeeAxis} tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={56} />
                    <Tooltip
                      formatter={(value: number, name: string) => [
                        formatINR(value * 100, { decimals: false }),
                        name === 'spend' ? 'Actual Spend' : 'Monthly Budget',
                      ]}
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        border: '1px solid var(--border)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                    <Area type="monotone" dataKey="budget" stroke="#94a3b8" strokeWidth={1.75} strokeDasharray="5 5" fill="transparent" name="budget" />
                    <Area type="monotone" dataKey="spend" stroke="#4F46E5" strokeWidth={2.25} fill="url(#pfSpendGrad)" name="spend" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </WidgetShell>
        );

      case 'category_chart':
        return (
          <WidgetShell title="Spend by Category" meta="Approved & settled">
            {categoryChartData.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                No categorized invoice spend yet.
              </div>
            ) : (
              <div className="grid flex-1 grid-cols-1 items-center gap-3 @[380px]:grid-cols-[135px_minmax(0,1fr)]">
                <div className="h-[135px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryChartData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={38}
                        outerRadius={60}
                        paddingAngle={2}
                      >
                        {categoryChartData.map((entry, idx) => (
                          <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value: number) => formatINR(value * 100, { decimals: false })}
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          border: '1px solid var(--border)',
                          borderRadius: '12px',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <dl className="space-y-1.5 text-xs">
                  {categoryChartData.slice(0, 4).map((cat, idx) => {
                    const pct = totalCategoryPaise > 0 ? Math.round((cat.paise / totalCategoryPaise) * 100) : 0;
                    return (
                      <div key={cat.name} className="flex items-center gap-2">
                        <dt className="flex min-w-0 items-center gap-1.5 truncate text-card-foreground">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                          />
                          <span className="truncate">{cat.name}</span>
                        </dt>
                        <dd className="ml-auto shrink-0 tabular-nums text-muted-foreground">
                          {pct}% · {formatINRCompact(cat.paise)}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            )}
          </WidgetShell>
        );

      case 'dept_chart':
        return (
          <WidgetShell
            title="Department Budget vs Spend"
            meta={
              <Link to="/forecasting" className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline dark:text-indigo-400">
                Forecast <ArrowRight className="h-3 w-3" />
              </Link>
            }
          >
            {deptChartData.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                No department budgets configured yet.
              </div>
            ) : (
              <div className="min-h-[140px] flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={deptChartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.45} />
                    <XAxis dataKey="department" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={formatRupeeAxis} tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={56} />
                    <Tooltip
                      formatter={(value: number, name: string) => [
                        formatINR(value * 100, { decimals: false }),
                        name === 'allocated' ? 'Allocated' : 'Spent',
                      ]}
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        border: '1px solid var(--border)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="allocated" fill="#cbd5e1" radius={[5, 5, 0, 0]} maxBarSize={28} name="allocated" />
                    <Bar dataKey="spent" fill="#4F46E5" radius={[5, 5, 0, 0]} maxBarSize={28} name="spent" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </WidgetShell>
        );

      case 'recent_activity':
        return (
          <WidgetShell
            title="Recent Activity"
            meta={<Activity className="h-3.5 w-3.5 text-muted-foreground" />}
          >
            {data.recentActivity.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                No recent audit activity.
              </div>
            ) : (
              <div className="space-y-2 overflow-y-auto pr-1">
                {data.recentActivity.slice(0, 4).map((act) => (
                  <div key={act.id} className="flex items-start gap-2 text-xs">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-muted/80 text-muted-foreground">
                      {act.action.includes('fraud') ? (
                        <AlertTriangle className="h-3 w-3 text-rose-500" />
                      ) : act.action.includes('grn') ? (
                        <FileWarning className="h-3 w-3 text-amber-500" />
                      ) : (
                        <CheckSquare className="h-3 w-3 text-indigo-500" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-card-foreground">{act.summary}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {act.actorName} · {formatRelativeTime(act.createdAt)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </WidgetShell>
        );

      case 'quick_actions':
        return (
          <WidgetShell title="Quick Finance Workflows">
            <div className="my-auto flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" asChild><Link to="/early-pay">Early Pay</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/simulator">Simulator</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/cash-flow">Cash Flow</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/carbon">Carbon</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/fraud">Fraud Alerts</Link></Button>
            </div>
          </WidgetShell>
        );
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Spending Dashboard"
        description="Real-time spend telemetry, department budgets, and risk signals — drag any widget to customize."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/spend-chat">
                <MessageSquareText className="h-3.5 w-3.5" />
                Ask Spend Chat
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link to="/requests">
                <Plus className="h-3.5 w-3.5" />
                New Request
              </Link>
            </Button>
          </>
        }
      />

      {isEmptyOrg && (
        <Card className="border-dashed border-indigo-200 dark:border-indigo-900/60">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Your dashboard is ready for real data</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                No spend, purchase requests, budgets, or invoices have been recorded for this organization yet.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link to="/budgets">Set Budgets</Link>
              </Button>
              <Button size="sm" asChild>
                <Link to="/requests">
                  <Plus className="h-3.5 w-3.5" />
                  Create First Request
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        <span className="[@media(pointer:coarse)]:hidden">
          Drag and rearrange widgets to customize your dashboard layout (Alt + Arrow keys supported).
        </span>
        <span className="hidden [@media(pointer:coarse)]:inline">
          Press and hold a widget, then drag to rearrange your dashboard layout.
        </span>
      </p>

      <DraggableWidgetGrid
        items={DASHBOARD_WIDGETS}
        storageKey="pf_widget_order_dashboard"
        cellSize={265}
        rowAspect={0.78}
        renderItem={(item) => renderWidget(item as DashboardWidget)}
      />

      {isEmptyOrg && (
        <EmptyState
          title="Start building live metrics"
          description="Record budgets, purchase requests, purchase orders, and invoices to populate these widgets."
        />
      )}
    </div>
  );
}
