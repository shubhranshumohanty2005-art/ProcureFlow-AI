import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Eye,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { formatDateIN, formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label, Textarea } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared/DataStates';

interface FraudAlertItem {
  id: string;
  alertType: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  entityType: string;
  entityId: string;
  entityLabel: string;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
  status: 'open' | 'investigating' | 'resolved' | 'false_positive';
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

interface FraudAlertsResponse {
  alerts: FraudAlertItem[];
  kpis: {
    totalOpen: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
    resolved: number;
  };
}

export function FraudAlertsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canResolve = role === 'admin' || role === 'finance';

  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [selected, setSelected] = useState<FraudAlertItem | null>(null);
  const [note, setNote] = useState('');

  const query = useQuery({
    queryKey: ['operations', 'fraud-alerts', statusFilter, severityFilter, typeFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (severityFilter !== 'all') qs.set('severity', severityFilter);
      if (typeFilter !== 'all') qs.set('alertType', typeFilter);
      return api.get<FraudAlertsResponse>(`/operations/fraud-alerts?${qs.toString()}`);
    },
  });

  const resolveMutation = useMutation({
    mutationFn: (vars: { id: string; status: 'investigating' | 'resolved' | 'false_positive'; note?: string }) =>
      api.post(`/operations/fraud-alerts/${vars.id}/resolve`, {
        status: vars.status,
        note: vars.note,
      }),
    onSuccess: (_, vars) => {
      toast.success(`Alert marked as ${vars.status.replace(/_/g, ' ')}`);
      setNote('');
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['operations', 'fraud-alerts'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoices'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to update alert');
    },
  });

  if (query.isLoading) return <LoadingState />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : 'Failed to load fraud alerts'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const { alerts, kpis } = query.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fraud & Risk Alerts"
        description="Deterministic monitoring for duplicate invoices, vendor bank changes, split POs, price anomalies, and round-sum billing."
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_fraud"
        maxColumns={5}
        cellSize={190}
        items={[
          {
            id: 'fr_critical',
            label: 'Critical Open',
            value: String(kpis.critical),
            icon: <AlertOctagon className="h-4 w-4 text-rose-600" />,
            tone: kpis.critical > 0 ? 'danger' : 'default',
          },
          {
            id: 'fr_high',
            label: 'High Open',
            value: String(kpis.high),
            icon: <AlertTriangle className="h-4 w-4 text-orange-600" />,
            tone: kpis.high > 0 ? 'warning' : 'default',
          },
          {
            id: 'fr_medium',
            label: 'Medium Open',
            value: String(kpis.medium),
            icon: <ShieldAlert className="h-4 w-4 text-amber-600" />,
            tone: 'warning',
          },
          {
            id: 'fr_low',
            label: 'Low Open',
            value: String(kpis.low),
            icon: <ShieldAlert className="h-4 w-4 text-muted" />,
          },
          {
            id: 'fr_resolved',
            label: 'Resolved',
            value: String(kpis.resolved),
            icon: <ShieldCheck className="h-4 w-4 text-emerald-600" />,
            tone: 'success',
          },
        ]}
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="flex items-center gap-2">
            <Label>Status</Label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="investigating">Investigating</option>
              <option value="resolved">Resolved</option>
              <option value="false_positive">False Positive</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <Label>Severity</Label>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <Label>Type</Label>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs"
            >
              <option value="all">All Types</option>
              <option value="duplicate_invoice">Duplicate Invoice</option>
              <option value="bank_change">Bank Change</option>
              <option value="price_anomaly">Price Anomaly</option>
              <option value="split_order">Split Order</option>
              <option value="round_sum">Round Sum</option>
              <option value="weekend_invoice">Weekend Invoice</option>
            </select>
          </div>
        </CardContent>
      </Card>

      {alerts.length === 0 ? (
        <EmptyState
          title="No fraud alerts found"
          description="Your invoices and purchase orders look clean for the selected filters."
          icon={<CheckCircle2 className="h-5 w-5 text-emerald-600" />}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-left text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Alert</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Detected</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {alerts.map((alert) => (
                  <tr key={alert.id} className="hover:bg-surface-muted/40 transition-colors">
                    <td className="px-4 py-3">
                      <Badge status={alert.severity} />
                    </td>
                    <td className="px-4 py-3 max-w-sm">
                      <div className="font-medium text-foreground">{alert.title}</div>
                      <div className="text-xs text-muted truncate">{alert.description}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline">{alert.alertType.replace(/_/g, ' ')}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-xs tabular-nums text-[#4F46E5]">
                        {alert.entityLabel}
                      </div>
                      <div className="text-[11px] text-muted capitalize">
                        {alert.entityType.replace(/_/g, ' ')}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={alert.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted tabular-nums">
                      {formatRelativeTime(alert.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNote('');
                          setSelected(alert);
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Evidence Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-border bg-surface shadow-2xl">
            <div className="flex items-start justify-between border-b border-border p-5">
              <div>
                <div className="flex items-center gap-2">
                  <Badge status={selected.severity} />
                  <Badge status={selected.status} />
                </div>
                <h2 className="mt-2 text-lg font-semibold text-foreground">{selected.title}</h2>
                <p className="text-xs text-muted mt-0.5">
                  {selected.entityType.replace(/_/g, ' ')} · {selected.entityLabel} · {formatDateIN(selected.createdAt)}
                  {selected.resolvedAt ? ` · Resolved ${formatDateIN(selected.resolvedAt)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNote('');
                  setSelected(null);
                }}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted mb-1.5">
                  Summary
                </h3>
                <p className="text-sm text-foreground leading-relaxed">{selected.description}</p>
              </div>

              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                  Detection Evidence
                </h3>
                <pre className="rounded-xl border border-border bg-slate-950 p-3.5 text-xs text-slate-200 overflow-x-auto font-mono">
                  {JSON.stringify(selected.evidence, null, 2)}
                </pre>
              </div>

              {canResolve && (
                <div className="space-y-2 border-t border-border pt-4">
                  <Label>Resolution Note (optional)</Label>
                  <Textarea
                    rows={3}
                    placeholder="Document verification call, invoice cancellation, or justification..."
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
              )}
            </div>

            {canResolve && (
              <div className="border-t border-border p-4 flex flex-wrap justify-end gap-2 bg-surface-muted/30">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={resolveMutation.isPending}
                  onClick={() =>
                    resolveMutation.mutate({ id: selected.id, status: 'investigating', note: note || undefined })
                  }
                >
                  Mark Investigating
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={resolveMutation.isPending}
                  onClick={() =>
                    resolveMutation.mutate({ id: selected.id, status: 'false_positive', note: note || undefined })
                  }
                >
                  False Positive
                </Button>
                <Button
                  size="sm"
                  variant="success"
                  disabled={resolveMutation.isPending}
                  onClick={() =>
                    resolveMutation.mutate({ id: selected.id, status: 'resolved', note: note || undefined })
                  }
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Resolve Alert
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
