import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckSquare,
  Download,
  FileWarning,
  MessageSquareText,
  Plus,
  ShoppingCart,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardSummary } from '@shared/types.ts';
import { formatINR, formatINRCompact, paiseToRupees } from '@shared/money.ts';
import { api } from '@/lib/api';
import { formatRelativeTime } from '@/lib/utils';
import { ErrorState, LoadingState } from '@/components/shared/DataStates';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DraggableWidgetGrid,
  type WidgetItem,
} from '@/components/ui/draggable-widget-grid';
import {
  CorbelActivityHeat,
  CorbelCount,
  CorbelDelta,
  CorbelDonut,
  CorbelEqualiser,
  CorbelGauge,
  CorbelInfoDot,
  CorbelLensBarChart,
  CorbelMiniBars,
  CorbelMiniRing,
  CorbelRiseTitle,
  CorbelSectionHeader,
  CorbelSegmented,
  CorbelSpark,
  CorbelStatusDot,
} from '@/components/corbel/CorbelPrimitives';

function formatRupeeAxis(val: number): string {
  if (val >= 1_00_00_000) return `₹${(val / 1_00_00_000).toFixed(1)}Cr`;
  if (val >= 1_00_000) return `₹${(val / 1_00_000).toFixed(1)}L`;
  if (val >= 1_000) return `₹${Math.round(val / 1_000)}K`;
  return `₹${Math.round(val)}`;
}

type DashboardScope = 'all' | 'spend' | 'budget';

type DashboardWidgetKind =
  | 'spend_qtd'
  | 'ready_to_pay'
  | 'budget_util'
  | 'pending_approvals'
  | 'health_gauge'
  | 'monthly_chart'
  | 'activity_heat'
  | 'category_chart'
  | 'dept_chart'
  | 'open_pos'
  | 'risk_status'
  | 'recent_activity'
  | 'quick_actions';

interface DashboardWidget extends WidgetItem {
  kind: DashboardWidgetKind;
}

const DASHBOARD_WIDGETS: DashboardWidget[] = [
  { id: 'spend_qtd', kind: 'spend_qtd', size: 'sm', label: 'Total Spend (QTD)' },
  { id: 'ready_to_pay', kind: 'ready_to_pay', size: 'sm', label: 'Ready to Pay' },
  { id: 'budget_util', kind: 'budget_util', size: 'sm', label: 'Budget Utilization' },
  { id: 'pending_approvals', kind: 'pending_approvals', size: 'sm', label: 'Pending Approvals' },
  { id: 'health_gauge', kind: 'health_gauge', size: 'wide', label: 'Procurement Health Score' },
  { id: 'monthly_chart', kind: 'monthly_chart', size: 'wide', label: 'Monthly Spend vs Budget' },
  { id: 'activity_heat', kind: 'activity_heat', size: 'wide', label: 'Activity by Time' },
  { id: 'category_chart', kind: 'category_chart', size: 'wide', label: 'Spend by Category' },
  { id: 'dept_chart', kind: 'dept_chart', size: 'wide', label: 'Department Budget vs Spend' },
  { id: 'open_pos', kind: 'open_pos', size: 'sm', label: 'Open POs' },
  { id: 'risk_status', kind: 'risk_status', size: 'sm', label: 'Flagged & Fraud' },
  { id: 'recent_activity', kind: 'recent_activity', size: 'wide', label: 'Recent Activity' },
  { id: 'quick_actions', kind: 'quick_actions', size: 'wide', label: 'Quick Finance Workflows' },
];

function computeHealthScore(data: DashboardSummary): {
  score: number;
  headline: string;
  note: string;
} {
  let penalty = 0;
  if (data.budgetUtilizationPct > 100) {
    penalty += Math.min(35, (data.budgetUtilizationPct - 100) * 1.5 + 15);
  } else if (data.budgetUtilizationPct > 90) {
    penalty += 10;
  }
  penalty += Math.min(30, data.fraudAlertsOpen * 8);
  penalty += Math.min(20, data.flaggedInvoiceCount * 5);
  penalty += Math.min(15, Math.max(0, data.pendingApprovalCount - 3) * 2);

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  if (data.totalSpendPaise === 0 && data.openPrCount === 0 && data.fraudAlertsOpen === 0) {
    return {
      score: 100,
      headline: 'Clean baseline ready',
      note: 'No budget overruns, flagged invoices, or open fraud alerts recorded yet.',
    };
  }
  if (score >= 85) {
    return {
      score,
      headline: 'Controls on track',
      note: 'Spend discipline is healthy with minimal open risk alerts.',
    };
  }
  if (score >= 65) {
    return {
      score,
      headline: 'Needs light review',
      note: 'Monitor pending approvals, flagged invoices, or near-limit budgets.',
    };
  }
  return {
    score,
    headline: 'Action required',
    note: 'Open fraud alerts, flagged invoices, or budget overruns are pulling the score down.',
  };
}

function TileShell({
  tone,
  label,
  tip,
  valueNode,
  footerLeft,
  visual,
  linkTo,
  linkLabel,
}: {
  tone: 'sky' | 'mint' | 'lemon' | 'coral';
  label: string;
  tip: string;
  valueNode: ReactNode;
  footerLeft: ReactNode;
  visual: ReactNode;
  linkTo: string;
  linkLabel: string;
}) {
  return (
    <article
      className={`cb-tile-fill cb-tile cb-${tone} flex h-full flex-col justify-between gap-2.5 p-4 sm:p-5`}
    >
      <h3 className="cb-muted flex items-center gap-1.5 text-[12px] font-semibold">
        <span className="truncate">{label}</span>
        <CorbelInfoDot text={tip} />
      </h3>
      <div className="flex items-end justify-between gap-3">
        <div className="grid min-w-0 gap-1.5">
          <p className="whitespace-nowrap text-[24px] font-semibold leading-[1.08] tracking-[-0.025em] tabular-nums @[240px]:text-[28px]">
            {valueNode}
          </p>
          <div className="cb-faint flex flex-wrap items-center gap-1.5 text-xs">{footerLeft}</div>
        </div>
        <div className="hidden shrink-0 items-end @[200px]:flex">{visual}</div>
      </div>
      <Link
        to={linkTo}
        className="cb-muted inline-flex w-full items-center gap-1 border-t border-dashed border-[var(--cb-line-2)] pt-2 text-[12px] font-semibold underline decoration-[var(--cb-line-2)] underline-offset-[3px] hover:decoration-current"
      >
        {linkLabel}
        <ArrowRight className="h-3 w-3" />
      </Link>
    </article>
  );
}

function PaneShell({
  title,
  tooltip,
  meta,
  children,
}: {
  title: string;
  tooltip?: string;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="@container flex h-full flex-col gap-3 p-4 sm:p-5">
      <CorbelSectionHeader title={title} tooltip={tooltip} meta={meta} />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

export function DashboardPage() {
  const [scope, setScope] = useState<DashboardScope>('all');
  const [exported, setExported] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'dashboard'],
    queryFn: () => api.get<DashboardSummary>('/finance/dashboard'),
  });

  const lensData = useMemo(() => {
    if (!data) return [];
    return data.monthlySpend.map((m) => ({
      label: m.month,
      value: Math.round(paiseToRupees(scope === 'budget' ? m.budgetPaise : m.spendPaise)),
      secondary: Math.round(paiseToRupees(scope === 'budget' ? m.spendPaise : m.budgetPaise)),
    }));
  }, [data, scope]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <CorbelRiseTitle text="Spending Dashboard" />
        <LoadingState rows={6} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <CorbelRiseTitle text="Spending Dashboard" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load dashboard metrics'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const health = computeHealthScore(data);

  const last3Spend = data.monthlySpend.slice(-3).map((m) => Math.max(0, paiseToRupees(m.spendPaise)));
  const spendTrendValues = data.monthlySpend.map((m) => Math.max(0, paiseToRupees(m.spendPaise)));
  const equaliserValues = data.monthlySpend.slice(-8).map((m) => Math.max(1, paiseToRupees(m.spendPaise)));

  const deptChartData = data.spendByDepartment.map((d) => ({
    department: d.department,
    spent: Math.round(paiseToRupees(d.spendPaise)),
    allocated: Math.round(paiseToRupees(d.allocatedPaise)),
  }));

  const categoryDonutParts = data.spendByCategory.map((c) => ({
    label: c.category,
    value: Math.max(0, c.spendPaise),
    formatted: formatINRCompact(c.spendPaise),
  }));

  const hasMonthlyActivity = data.monthlySpend.some((m) => m.spendPaise > 0 || m.budgetPaise > 0);
  const isEmptyOrg =
    data.totalSpendPaise === 0 &&
    data.openPrCount === 0 &&
    data.openPoCount === 0 &&
    data.readyToPayPaise === 0 &&
    data.flaggedInvoiceCount === 0 &&
    deptChartData.length === 0 &&
    categoryDonutParts.length === 0;

  const handleExportCsv = () => {
    const rows: (string | number)[][] = [
      ['Metric', 'Value'],
      ['Total Spend QTD (INR)', paiseToRupees(data.totalSpendPaise)],
      ['Spend Delta (%)', data.spendDeltaPct],
      ['Budget Utilization (%)', data.budgetUtilizationPct],
      ['Ready to Pay (INR)', paiseToRupees(data.readyToPayPaise)],
      ['Pending Approvals', data.pendingApprovalCount],
      ['Open PRs', data.openPrCount],
      ['Open POs', data.openPoCount],
      ['Flagged Invoices', data.flaggedInvoiceCount],
      ['Open Fraud Alerts', data.fraudAlertsOpen],
      ['Health Score', health.score],
      [],
      ['Month', 'Actual Spend (INR)', 'Monthly Budget (INR)'],
      ...data.monthlySpend.map((m) => [
        m.month,
        paiseToRupees(m.spendPaise),
        paiseToRupees(m.budgetPaise),
      ]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((cell) => {
            const s = String(cell);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(','),
      )
      .join('\n');
    try {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `procureflow-dashboard-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Ignore blocked downloads in restricted environments
    }
    setExported(true);
    toast.success('Exported dashboard CSV');
    window.setTimeout(() => setExported(false), 1800);
  };

  const renderWidget = (widget: DashboardWidget): ReactNode => {
    switch (widget.kind) {
      case 'spend_qtd':
        return (
          <TileShell
            tone="sky"
            label="Total Spend (QTD)"
            tip="Approved and settled procurement spend recorded this quarter."
            valueNode={
              <CorbelCount
                value={data.totalSpendPaise}
                format={(n) => formatINRCompact(Math.round(n))}
              />
            }
            footerLeft={
              <>
                <CorbelDelta value={data.spendDeltaPct} />
                <span>vs prior month</span>
              </>
            }
            visual={
              <CorbelMiniBars values={last3Spend.length > 0 ? last3Spend : [0, 0, 0]} />
            }
            linkTo="/invoices"
            linkLabel="See invoices"
          />
        );

      case 'ready_to_pay':
        return (
          <TileShell
            tone="mint"
            label="Ready to Pay"
            tip="Invoices approved through 3-way match and scheduled for payout."
            valueNode={
              <CorbelCount
                value={data.readyToPayPaise}
                format={(n) => formatINRCompact(Math.round(n))}
              />
            }
            footerLeft={<CorbelStatusDot tone="ok" label="Approved & scheduled" />}
            visual={
              <CorbelSpark
                values={spendTrendValues.length >= 2 ? spendTrendValues.slice(-8) : [0, 0]}
              />
            }
            linkTo="/early-pay"
            linkLabel="Review payouts"
          />
        );

      case 'budget_util':
        return (
          <TileShell
            tone="lemon"
            label="Budget Utilization"
            tip="Percentage of allocated budgets spent or committed via open POs."
            valueNode={
              <CorbelCount
                value={data.budgetUtilizationPct}
                format={(n) => `${Math.round(n)}%`}
              />
            }
            footerLeft={<span>Spent + committed</span>}
            visual={<CorbelMiniRing pct={data.budgetUtilizationPct} />}
            linkTo="/budgets"
            linkLabel="Manage budgets"
          />
        );

      case 'pending_approvals':
        return (
          <TileShell
            tone="coral"
            label="Pending Approvals"
            tip="Purchase requests currently waiting on manager or finance review."
            valueNode={
              <CorbelCount
                value={data.pendingApprovalCount}
                format={(n) => String(Math.round(n))}
              />
            }
            footerLeft={<span>{data.openPrCount} open PRs total</span>}
            visual={
              <CorbelEqualiser
                values={equaliserValues.length > 0 ? equaliserValues : [1, 1, 1, 1, 1]}
              />
            }
            linkTo="/approvals"
            linkLabel="Review queue"
          />
        );

      case 'health_gauge':
        return (
          <section className="cb-tile-fill cb-ocean flex h-full flex-col justify-between p-4 sm:p-5">
            <CorbelSectionHeader
              title="Procurement Health"
              tooltip="Calculated transparently from budget utilization, open fraud alerts, flagged invoices, and pending approval backlog."
            />
            <div className="my-auto grid grid-cols-1 items-center gap-3 @[420px]:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
              <CorbelGauge score={health.score} label="Procurement health score" />
              <div className="grid gap-1.5 text-center @[420px]:text-left">
                <h4 className="text-sm font-semibold">{health.headline}</h4>
                <p className="cb-muted text-xs leading-relaxed">{health.note}</p>
                <Link
                  to="/fraud"
                  className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs font-semibold underline decoration-[var(--cb-line-2)] underline-offset-[3px] hover:decoration-current @[420px]:justify-start"
                >
                  Inspect risk signals <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </section>
        );

      case 'monthly_chart':
        return (
          <PaneShell
            title={scope === 'budget' ? 'Monthly Budget vs Spend' : 'Monthly Spend vs Budget'}
            tooltip="Hatched bars show monthly totals; hover or use arrow keys to glide the highlight lens."
            meta={<Badge variant="outline" className="tabular-nums">INR</Badge>}
          >
            {!hasMonthlyActivity ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                Spend trend appears once invoices or budgets are recorded.
              </div>
            ) : (
              <CorbelLensBarChart
                data={lensData}
                primaryLabel={scope === 'budget' ? 'Budget' : 'Spend'}
                secondaryLabel={scope === 'budget' ? 'Spend' : 'Budget'}
                formatValue={(v) => formatINR(v * 100, { decimals: false })}
                formatAxis={formatRupeeAxis}
              />
            )}
          </PaneShell>
        );

      case 'activity_heat':
        return (
          <PaneShell
            title="Activity by Time"
            tooltip="Distribution of recent audit events by weekday and time of day."
          >
            <CorbelActivityHeat timestamps={data.recentActivity.map((a) => a.createdAt)} />
          </PaneShell>
        );

      case 'category_chart':
        return (
          <PaneShell
            title="Spend by Category"
            tooltip="Approved and settled invoice spend grouped by category."
            meta="Top 5"
          >
            {categoryDonutParts.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                No categorized invoice spend yet.
              </div>
            ) : (
              <CorbelDonut parts={categoryDonutParts} ariaLabel="Spend by category breakdown" />
            )}
          </PaneShell>
        );

      case 'dept_chart':
        return (
          <PaneShell
            title="Department Budget vs Spend"
            meta={
              <Link
                to="/forecasting"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--cb-primary-ink)] hover:underline"
              >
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
                    <YAxis tickFormatter={formatRupeeAxis} tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={54} />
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
                    <Bar dataKey="allocated" fill="var(--cb-c2)" radius={[6, 6, 0, 0]} maxBarSize={28} name="allocated" />
                    <Bar dataKey="spent" fill="var(--cb-c1)" radius={[6, 6, 0, 0]} maxBarSize={28} name="spent" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </PaneShell>
        );

      case 'open_pos':
        return (
          <PaneShell
            title="Open POs"
            meta={<ShoppingCart className="h-3.5 w-3.5 text-muted-foreground" />}
          >
            <p className="text-[28px] font-semibold leading-none tracking-tight tabular-nums @[240px]:text-[32px]">
              <CorbelCount value={data.openPoCount} format={(n) => String(Math.round(n))} />
            </p>
            <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs cb-faint">
              <span>Active purchase orders</span>
              <Link
                to="/purchase-orders"
                className="font-semibold text-[var(--cb-primary-ink)] hover:underline"
              >
                View
              </Link>
            </div>
          </PaneShell>
        );

      case 'risk_status': {
        const hasRisk = data.fraudAlertsOpen > 0 || data.flaggedInvoiceCount > 0;
        return (
          <PaneShell title="Flagged & Fraud">
            <p className="text-[28px] font-semibold leading-none tracking-tight tabular-nums @[240px]:text-[32px]">
              <CorbelCount value={data.flaggedInvoiceCount} format={(n) => String(Math.round(n))} />
            </p>
            <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs">
              <CorbelStatusDot
                tone={hasRisk ? 'err' : 'ok'}
                label={hasRisk ? `${data.fraudAlertsOpen} open alerts` : 'All clear'}
                pulse={hasRisk}
              />
              <Link
                to="/fraud"
                className="shrink-0 font-semibold text-[var(--cb-primary-ink)] hover:underline"
              >
                Open
              </Link>
            </div>
          </PaneShell>
        );
      }

      case 'recent_activity':
        return (
          <PaneShell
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
                  <div key={act.id} className="flex items-start gap-2.5 text-xs">
                    <div className="cb-well mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full">
                      {act.action.includes('fraud') ? (
                        <AlertTriangle className="h-3 w-3 text-rose-500" />
                      ) : act.action.includes('grn') ? (
                        <FileWarning className="h-3 w-3 text-amber-500" />
                      ) : (
                        <CheckSquare className="h-3 w-3 text-[var(--cb-primary)]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{act.summary}</p>
                      <p className="cb-faint text-[11px]">
                        {act.actorName} · {formatRelativeTime(act.createdAt)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PaneShell>
        );

      case 'quick_actions':
        return (
          <PaneShell title="Quick Finance Workflows">
            <div className="my-auto flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" asChild><Link to="/early-pay">Early Pay</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/simulator">Simulator</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/cash-flow">Cash Flow</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/carbon">Carbon</Link></Button>
              <Button variant="outline" size="sm" asChild><Link to="/fraud">Fraud Alerts</Link></Button>
            </div>
          </PaneShell>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Corbel-style header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CorbelRiseTitle text="Spending Dashboard" />
          <p className="text-xs text-muted-foreground">
            Live procurement spend, budget discipline, and risk telemetry — drag any card to customize.
          </p>
        </div>
        <div className="inline-flex h-8 items-center gap-2 rounded-full bg-[var(--cb-mint)] px-3 text-xs font-semibold text-[#14202a] dark:bg-[var(--cb-glass-2)] dark:text-[var(--cb-text)]">
          <span className="cb-ping relative h-2 w-2 rounded-full bg-current" aria-hidden="true" />
          <span className="tabular-nums">{data.openPrCount}</span>
          <span className="font-medium">open PRs</span>
        </div>
      </div>

      {/* Corbel-style segmented control + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <CorbelSegmented<DashboardScope>
          tabs
          label="Chart focus"
          items={[
            { id: 'all', label: 'Overview' },
            { id: 'spend', label: 'Actual Spend' },
            { id: 'budget', label: 'Budget Plan' },
          ]}
          value={scope}
          onChange={setScope}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExportCsv}>
            {exported ? <Check className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
            Export CSV
          </Button>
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
        </div>
      </div>

      {isEmptyOrg && (
        <Card className="border-dashed">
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
    </div>
  );
}
