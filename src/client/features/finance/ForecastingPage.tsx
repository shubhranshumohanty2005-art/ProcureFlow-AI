import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  IndianRupee,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatINR, formatINRCompact, paiseToRupees } from '@shared/money.ts';
import { api } from '@/lib/api';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface DepartmentForecast {
  budgetId: string;
  departmentId: string;
  departmentName: string;
  departmentCode: string;
  periodKey: string;
  fiscalYear: string;
  allocatedPaise: number;
  committedPaise: number;
  spentPaise: number;
  totalCommittedAndSpentPaise: number;
  remainingPaise: number;
  utilizationPct: number;
  burnRatePerDayPaise: number;
  projectedEndOfQuarterPaise: number;
  variancePaise: number;
  daysElapsed: number;
  daysRemaining: number;
  alertThresholdPct: number;
  riskStatus: 'on_track' | 'watch' | 'over_budget';
}

interface ForecastingResponse {
  periodWindow: { daysElapsed: number; daysRemaining: number; totalDays: number };
  totals: {
    allocatedPaise: number;
    committedPaise: number;
    spentPaise: number;
    projectedEndOfQuarterPaise: number;
    variancePaise: number;
    overBudgetCount: number;
    watchCount: number;
  };
  departments: DepartmentForecast[];
}

function formatAxis(val: number): string {
  if (val >= 1_00_00_000) return `₹${(val / 1_00_00_000).toFixed(1)}Cr`;
  if (val >= 1_00_000) return `₹${(val / 1_00_000).toFixed(1)}L`;
  if (val >= 1_000) return `₹${Math.round(val / 1_000)}K`;
  return `₹${val}`;
}

export function ForecastingPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'forecasting'],
    queryFn: () => api.get<ForecastingResponse>('/finance/forecasting'),
  });

  if (isLoading) {
    return (
      <div>
        <PageHeader title="Budget Forecasting" description="End-of-quarter spend projection per department." />
        <LoadingState />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Budget Forecasting" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load forecasting data'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  if (!data.departments.length) {
    return (
      <div>
        <PageHeader title="Budget Forecasting" />
        <EmptyState
          title="No department budgets found"
          description="Create department budgets in the Budgets page to generate quarterly forecasts."
        />
      </div>
    );
  }

  const chartData = data.departments.map((d) => ({
    name: d.departmentName,
    spent: Math.round(paiseToRupees(d.spentPaise)),
    committed: Math.round(paiseToRupees(d.committedPaise)),
    projectedAdd: Math.round(
      paiseToRupees(Math.max(d.projectedEndOfQuarterPaise - d.totalCommittedAndSpentPaise, 0)),
    ),
    allocated: Math.round(paiseToRupees(d.allocatedPaise)),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget Forecasting"
        description={`Quarter day ${data.periodWindow.daysElapsed} of ${data.periodWindow.totalDays} (${data.periodWindow.daysRemaining} days remaining). Projected from actual daily burn rate + open commitments.`}
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_forecasting"
        items={[
          {
            id: 'fc_alloc',
            label: 'Total Allocated',
            value: formatINRCompact(data.totals.allocatedPaise),
            sublabel: `${data.departments.length} departments`,
            icon: <IndianRupee className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'fc_spent',
            label: 'Spent + Committed',
            value: formatINRCompact(data.totals.spentPaise + data.totals.committedPaise),
            sublabel: `${formatINRCompact(data.totals.committedPaise)} committed`,
            icon: <CalendarClock className="h-4 w-4" />,
          },
          {
            id: 'fc_proj',
            label: 'Projected EOQ Spend',
            value: formatINRCompact(data.totals.projectedEndOfQuarterPaise),
            sublabel:
              data.totals.variancePaise > 0
                ? `Overrun: +${formatINRCompact(data.totals.variancePaise)}`
                : `Under budget by ${formatINRCompact(Math.abs(data.totals.variancePaise))}`,
            icon: <TrendingUp className="h-4 w-4" />,
            tone: data.totals.variancePaise > 0 ? 'danger' : 'success',
          },
          {
            id: 'fc_risk',
            label: 'At-Risk Departments',
            value: `${data.totals.overBudgetCount} over / ${data.totals.watchCount} watch`,
            sublabel: 'Flagged against threshold',
            icon: <AlertTriangle className="h-4 w-4" />,
            tone:
              data.totals.overBudgetCount > 0
                ? 'danger'
                : data.totals.watchCount > 0
                  ? 'warning'
                  : 'success',
          },
        ]}
      />

      <Card>
        <CardHeader>
          <CardTitle>Allocated vs Spent, Committed & Projected End-of-Quarter</CardTitle>
          <CardDescription>Stacked bar shows spend progression; dashed line shows budget ceiling</CardDescription>
        </CardHeader>
        <CardContent className="h-[320px] pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
              <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
              <YAxis tickFormatter={formatAxis} tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={64} />
              <Tooltip
                formatter={(val: number, name: string) => {
                  const labels: Record<string, string> = {
                    spent: 'Spent',
                    committed: 'Committed',
                    projectedAdd: 'Projected Remaining',
                    allocated: 'Budget Ceiling',
                  };
                  return [formatINR(val * 100, { decimals: false }), labels[name] ?? name];
                }}
                contentStyle={{
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '10px',
                  fontSize: '12px',
                }}
              />
              <Bar dataKey="spent" stackId="a" fill="#4F46E5" maxBarSize={48} name="spent" />
              <Bar dataKey="committed" stackId="a" fill="#0EA5E9" maxBarSize={48} name="committed" />
              <Bar dataKey="projectedAdd" stackId="a" fill="#F59E0B" radius={[6, 6, 0, 0]} maxBarSize={48} name="projectedAdd" />
              <Line type="monotone" dataKey="allocated" stroke="#F43F5E" strokeWidth={2.5} strokeDasharray="5 4" dot={{ r: 4 }} name="allocated" />
            </ComposedChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Department Forecast Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.departments.map((dept) => {
          const isOver = dept.riskStatus === 'over_budget';
          const isWatch = dept.riskStatus === 'watch';
          const projectedPct =
            dept.allocatedPaise > 0
              ? Math.min(Math.round((dept.projectedEndOfQuarterPaise / dept.allocatedPaise) * 100), 150)
              : 0;
          const barWidth = Math.min(dept.utilizationPct, 100);

          return (
            <Card
              key={dept.budgetId}
              className={
                isOver
                  ? 'border-rose-200 dark:border-rose-900/60'
                  : isWatch
                    ? 'border-amber-200 dark:border-amber-900/60'
                    : ''
              }
            >
              <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
                <div>
                  <CardTitle className="text-base">{dept.departmentName}</CardTitle>
                  <CardDescription>{dept.departmentCode} · {dept.periodKey}</CardDescription>
                </div>
                {isOver ? (
                  <Badge variant="danger" className="gap-1">
                    <AlertTriangle className="h-3 w-3" />
                    Over Budget
                  </Badge>
                ) : isWatch ? (
                  <Badge variant="warning" className="gap-1">
                    <Eye className="h-3 w-3" />
                    Watch
                  </Badge>
                ) : (
                  <Badge variant="success" className="gap-1">
                    <CheckCircle2 className="h-3 w-3" />
                    On Track
                  </Badge>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs tabular-nums">
                    <span className="text-muted">Utilization: {dept.utilizationPct}%</span>
                    <span className="font-medium text-foreground">
                      Projected: {projectedPct}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isOver ? 'bg-rose-500' : isWatch ? 'bg-amber-500' : 'bg-[#4F46E5]'
                      }`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-muted">Allocated</p>
                    <p className="font-semibold tabular-nums text-foreground">{formatINRCompact(dept.allocatedPaise)}</p>
                  </div>
                  <div>
                    <p className="text-muted">Spent + Committed</p>
                    <p className="font-semibold tabular-nums text-foreground">{formatINRCompact(dept.totalCommittedAndSpentPaise)}</p>
                  </div>
                  <div>
                    <p className="text-muted">Daily Burn Rate</p>
                    <p className="font-semibold tabular-nums text-foreground">{formatINRCompact(dept.burnRatePerDayPaise)}/d</p>
                  </div>
                  <div>
                    <p className="text-muted">EOQ Variance</p>
                    <p
                      className={`font-semibold tabular-nums ${
                        dept.variancePaise > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {dept.variancePaise > 0
                        ? `+${formatINRCompact(dept.variancePaise)} overrun`
                        : `${formatINRCompact(Math.abs(dept.variancePaise))} buffer`}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
