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
  KpiCard,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const PIE_COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#0EA5E9', '#8B5CF6', '#F43F5E', '#64748B'];

function formatRupeeAxis(val: number): string {
  if (val >= 1_00_00_000) return `₹${(val / 1_00_00_000).toFixed(1)}Cr`;
  if (val >= 1_00_000) return `₹${(val / 1_00_000).toFixed(1)}L`;
  if (val >= 1_000) return `₹${Math.round(val / 1_000)}K`;
  return `₹${val}`;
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spending Dashboard"
        description="Real-time spend telemetry, department budgets, and risk signals — all computed in integer paise."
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

      {/* 6 Crisp KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="Total Spend (QTD)"
          value={formatINRCompact(data.totalSpendPaise)}
          delta={data.spendDeltaPct}
          sublabel="vs prior month pace"
          icon={<IndianRupee className="h-4 w-4" />}
          tone="brand"
        />
        <KpiCard
          label="Budget Utilization"
          value={`${data.budgetUtilizationPct}%`}
          sublabel="Spent + committed"
          icon={<Percent className="h-4 w-4" />}
          tone={data.budgetUtilizationPct >= 85 ? 'warning' : 'success'}
        />
        <KpiCard
          label="Ready to Pay"
          value={formatINRCompact(data.readyToPayPaise)}
          sublabel="Approved & scheduled"
          icon={<TrendingUp className="h-4 w-4" />}
          tone="success"
        />
        <KpiCard
          label="Pending Approvals"
          value={String(data.pendingApprovalCount)}
          sublabel={`${data.openPrCount} open PRs total`}
          icon={<CheckSquare className="h-4 w-4" />}
          tone={data.pendingApprovalCount > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Open POs"
          value={String(data.openPoCount)}
          sublabel="Active orders"
          icon={<ShoppingCart className="h-4 w-4" />}
        />
        <KpiCard
          label="Flagged & Fraud"
          value={String(data.flaggedInvoiceCount)}
          sublabel={`${data.fraudAlertsOpen} open fraud alerts`}
          icon={<ShieldAlert className="h-4 w-4" />}
          tone={data.fraudAlertsOpen > 0 || data.flaggedInvoiceCount > 0 ? 'danger' : 'success'}
        />
      </div>

      {/* Empty Org Onboarding Banner */}
      {isEmptyOrg && (
        <Card className="border-dashed border-indigo-200 dark:border-indigo-900/60">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Your dashboard is ready for real data</h2>
              <p className="mt-0.5 text-xs text-muted">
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

      {/* Primary Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Monthly Spend vs Budget</CardTitle>
              <CardDescription>6-month spend velocity compared to allocated monthly budget</CardDescription>
            </div>
            <Badge variant="outline" className="tabular-nums">INR</Badge>
          </CardHeader>
          <CardContent className="h-[290px] pt-2">
            {!hasMonthlyActivity ? (
              <EmptyState title="No monthly data yet" description="Spend trend will appear once invoices or budgets are recorded." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={monthlyChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="pfSpendGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={formatRupeeAxis} tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={64} />
                  <Tooltip
                    formatter={(value: number, name: string) => [
                      formatINR(value * 100, { decimals: false }),
                      name === 'spend' ? 'Actual Spend' : 'Monthly Budget',
                    ]}
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="budget"
                    stroke="#94a3b8"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    fill="transparent"
                    name="budget"
                  />
                  <Area
                    type="monotone"
                    dataKey="spend"
                    stroke="#4F46E5"
                    strokeWidth={2.5}
                    fill="url(#pfSpendGrad)"
                    name="spend"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Spend by Category</CardTitle>
            <CardDescription>Approved, scheduled, and settled invoices</CardDescription>
          </CardHeader>
          <CardContent>
            {categoryChartData.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted">No categorized invoice spend yet.</div>
            ) : (
              <div className="space-y-4">
                <div className="h-[175px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryChartData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={78}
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
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2">
                  {categoryChartData.slice(0, 5).map((cat, idx) => {
                    const pct = totalCategoryPaise > 0 ? Math.round((cat.paise / totalCategoryPaise) * 100) : 0;
                    return (
                      <div key={cat.name} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                          />
                          <span className="truncate text-foreground">{cat.name}</span>
                        </div>
                        <div className="flex items-center gap-2 tabular-nums shrink-0">
                          <span className="text-muted">{pct}%</span>
                          <span className="font-medium text-foreground">{formatINRCompact(cat.paise)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Department Budget & Activity Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Department Budget vs Spend</CardTitle>
              <CardDescription>Quarterly allocated budget compared with current spend</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/forecasting">
                Forecast <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="h-[260px] pt-2">
            {deptChartData.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted">No department budgets configured yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={deptChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
                  <XAxis dataKey="department" tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={formatRupeeAxis} tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={64} />
                  <Tooltip
                    formatter={(value: number, name: string) => [
                      formatINR(value * 100, { decimals: false }),
                      name === 'allocated' ? 'Allocated' : 'Spent',
                    ]}
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="allocated" fill="#cbd5e1" radius={[6, 6, 0, 0]} maxBarSize={36} name="allocated" />
                  <Bar dataKey="spent" fill="#4F46E5" radius={[6, 6, 0, 0]} maxBarSize={36} name="spent" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Recent Activity</CardTitle>
              <CardDescription>Immutable audit trail events</CardDescription>
            </div>
            <Activity className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent className="space-y-3">
            {data.recentActivity.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">No recent audit activity.</p>
            ) : (
              data.recentActivity.slice(0, 6).map((act) => (
                <div key={act.id} className="flex items-start gap-2.5 border-b border-border/60 pb-2.5 last:border-0 last:pb-0">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-muted">
                    {act.action.includes('fraud') ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
                    ) : act.action.includes('grn') ? (
                      <FileWarning className="h-3.5 w-3.5 text-amber-500" />
                    ) : (
                      <CheckSquare className="h-3.5 w-3.5 text-indigo-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs leading-snug text-foreground">{act.summary}</p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {act.actorName} · {formatRelativeTime(act.createdAt)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Actions Strip */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-xs font-medium text-muted">Quick Finance Workflows</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild><Link to="/early-pay">Early Pay Optimizer</Link></Button>
            <Button variant="outline" size="sm" asChild><Link to="/simulator">What-If Simulator</Link></Button>
            <Button variant="outline" size="sm" asChild><Link to="/cash-flow">Cash Flow Calendar</Link></Button>
            <Button variant="outline" size="sm" asChild><Link to="/carbon">Carbon Estimate</Link></Button>
            <Button variant="outline" size="sm" asChild><Link to="/fraud">Review Fraud Alerts</Link></Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
