import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, AlertCircle, CheckCircle2, Clock, Hourglass } from 'lucide-react';
import { formatINRCompact } from '@shared/money.ts';
import { api } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';

interface BottlenecksResponse {
  summary: {
    avgCycleTimeHours: number;
    medianCycleTimeHours: number;
    pendingCount: number;
    overdueCount: number;
    decidedCount: number;
    approvalRatePct: number;
  };
  agingBuckets: {
    bucket: string;
    count: number;
    valuePaise: number;
  }[];
  slowestApprovers: {
    approverId: string;
    name: string;
    role: string;
    decidedCount: number;
    pendingCount: number;
    avgCycleTimeHours: number;
    medianCycleTimeHours: number;
  }[];
  slowestDepartments: {
    departmentId: string;
    departmentName: string;
    prCount: number;
    decidedCount: number;
    pendingCount: number;
    valuePaise: number;
    avgCycleTimeHours: number;
    medianCycleTimeHours: number;
  }[];
}

export function BottlenecksPage() {
  const query = useQuery({
    queryKey: ['procurement', 'bottlenecks'],
    queryFn: () => api.get<BottlenecksResponse>('/procurement/analytics/bottlenecks'),
  });

  if (query.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Approval Bottlenecks"
          description="Monitor cycle times, aging buckets, and slowest approvers across your organization."
        />
        <LoadingState rows={5} />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Approval Bottlenecks" />
        <ErrorState
          message={
            query.error instanceof Error
              ? query.error.message
              : 'Unable to load approval analytics.'
          }
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }

  const { summary, agingBuckets, slowestApprovers, slowestDepartments } = query.data;
  const hasData = summary.decidedCount > 0 || summary.pendingCount > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval Bottlenecks"
        description="Identify slow approval stages, overdue queues, and departments with the longest turnaround times."
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_bottlenecks"
        maxColumns={5}
        cellSize={190}
        items={[
          {
            id: 'bn_avg',
            label: 'Avg Cycle Time',
            value: `${summary.avgCycleTimeHours}h`,
            sublabel: `Across ${summary.decidedCount} decisions`,
            icon: <Clock className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'bn_med',
            label: 'Median Cycle Time',
            value: `${summary.medianCycleTimeHours}h`,
            sublabel: 'p50 approval turnaround',
            icon: <Activity className="h-4 w-4" />,
          },
          {
            id: 'bn_pending',
            label: 'Pending Queue',
            value: String(summary.pendingCount),
            sublabel: 'Active waiting steps',
            icon: <Hourglass className="h-4 w-4" />,
          },
          {
            id: 'bn_overdue',
            label: 'Overdue (> 24h)',
            value: String(summary.overdueCount),
            sublabel: 'Needs escalation follow-up',
            icon: <AlertCircle className="h-4 w-4" />,
            tone: summary.overdueCount > 0 ? 'danger' : 'success',
          },
          {
            id: 'bn_rate',
            label: 'Approval Rate',
            value: `${summary.approvalRatePct}%`,
            sublabel: 'Approved vs total decided',
            icon: <CheckCircle2 className="h-4 w-4" />,
            tone: 'success',
          },
        ]}
      />

      {!hasData ? (
        <EmptyState
          title="No approval telemetry yet"
          description="Submit and approve purchase requests to populate cycle-time charts and aging buckets."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Pending Aging Buckets */}
            <Card>
              <CardHeader>
                <CardTitle>Pending Aging Buckets</CardTitle>
                <CardDescription>
                  Count of open approval steps grouped by waiting duration
                </CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={agingBuckets}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 12, fill: '#64748b' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                      }}
                      formatter={(value: number, _name: string, props: { payload?: { valuePaise?: number } }) => [
                        `${value} (${formatINRCompact(props.payload?.valuePaise ?? 0)})`,
                        'Pending Steps',
                      ]}
                    />
                    <Bar dataKey="count" fill="#4F46E5" radius={[6, 6, 0, 0]} maxBarSize={56} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* Department Turnaround Composed Chart */}
            <Card>
              <CardHeader>
                <CardTitle>Department Cycle Time vs Pending</CardTitle>
                <CardDescription>
                  Average approval hours (bars) alongside currently pending steps (line)
                </CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={slowestDepartments}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                    <XAxis dataKey="departmentName" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis yAxisId="left" tick={{ fontSize: 12, fill: '#64748b' }} />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: '#64748b' }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="avgCycleTimeHours"
                      name="Avg Hours"
                      fill="#10B981"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={44}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="pendingCount"
                      name="Pending Steps"
                      stroke="#F59E0B"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Slowest Approvers */}
            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle>Slowest Approvers</CardTitle>
                <CardDescription>Ranked by average decision turnaround time</CardDescription>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-y border-border bg-surface-muted/60 text-muted">
                      <th className="px-4 py-2.5">Approver</th>
                      <th className="px-4 py-2.5 text-right">Avg Hours</th>
                      <th className="px-4 py-2.5 text-right">Median</th>
                      <th className="px-4 py-2.5 text-right">Decided</th>
                      <th className="px-4 py-2.5 text-right">Pending</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {slowestApprovers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-xs text-muted">
                          No approver metrics yet.
                        </td>
                      </tr>
                    ) : (
                      slowestApprovers.map((a) => (
                      <tr key={a.approverId} className="hover:bg-surface-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground">{a.name}</p>
                          <Badge variant="outline" className="mt-0.5">
                            {a.role}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-foreground">
                          {a.avgCycleTimeHours}h
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted">
                          {a.medianCycleTimeHours}h
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted">
                          {a.decidedCount}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {a.pendingCount > 0 ? (
                            <Badge variant="warning">{a.pendingCount}</Badge>
                          ) : (
                            <span className="text-muted">0</span>
                          )}
                        </td>
                      </tr>
                    ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* Slowest Departments */}
            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle>Department Breakdown</CardTitle>
                <CardDescription>Turnaround speed and total PR value by department</CardDescription>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-y border-border bg-surface-muted/60 text-muted">
                      <th className="px-4 py-2.5">Department</th>
                      <th className="px-4 py-2.5 text-right">Avg Hours</th>
                      <th className="px-4 py-2.5 text-right">PRs</th>
                      <th className="px-4 py-2.5 text-right">Pending</th>
                      <th className="px-4 py-2.5 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {slowestDepartments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-xs text-muted">
                          No department metrics yet.
                        </td>
                      </tr>
                    ) : (
                      slowestDepartments.map((d) => (
                      <tr key={d.departmentId} className="hover:bg-surface-muted/40">
                        <td className="px-4 py-3 font-medium text-foreground">
                          {d.departmentName}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-foreground">
                          {d.avgCycleTimeHours}h
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted">
                          {d.prCount}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {d.pendingCount > 0 ? (
                            <Badge variant="warning">{d.pendingCount}</Badge>
                          ) : (
                            <span className="text-muted">0</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums text-foreground">
                          {formatINRCompact(d.valuePaise)}
                        </td>
                      </tr>
                    ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
