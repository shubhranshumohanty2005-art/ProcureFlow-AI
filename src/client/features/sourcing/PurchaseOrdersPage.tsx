import { useState, useMemo, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Package,
  Search,
  Send,
  ShoppingBag,
  Split,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PO_STATUSES } from '@shared/constants.ts';
import { formatINR, formatINRCompact } from '@shared/money.ts';
import { api } from '@/lib/api';
import { formatDateIN } from '@/lib/utils';
import { useAuth } from '@/app/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { CorbelSegmented } from '@/components/corbel/CorbelPrimitives';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';

interface PoRow {
  id: string;
  poNumber: string;
  prId: string | null;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  departmentName: string;
  status: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  expectedDeliveryDate: string | null;
  paymentTermsDays: number;
  earlyPayDiscountPct: number;
  earlyPayDays: number;
  splitOrderFlag: boolean;
  splitOrderGroupId: string | null;
  itemCount: number;
  issuedAt: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

interface PoDetail extends PoRow {
  deliveryAddress: string | null;
  notes: string | null;
  vendor: {
    id: string;
    name: string;
    code: string;
    email: string;
    contactName: string;
    bankVerified: boolean;
  } | null;
  items: {
    id: string;
    itemName: string;
    quantity: number;
    receivedQuantity: number;
    unit: string;
    unitPricePaise: number;
    taxRateBps: number;
    totalPaise: number;
  }[];
  grns: {
    id: string;
    grnNumber: string;
    receivedDate: string;
    status: string;
    deliveryNoteNumber: string | null;
  }[];
  splitAlerts: {
    id: string;
    title: string;
    description: string;
    severity: string;
    status: string;
  }[];
}

export function PurchaseOrdersPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canIssue = ['admin', 'finance', 'manager'].includes(role);
  const canAcknowledge = ['admin', 'finance', 'manager', 'vendor'].includes(role);

  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedPoId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const posQuery = useQuery({
    queryKey: ['sourcing', 'purchase-orders', statusFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      return api.get<PoRow[]>(`/sourcing/purchase-orders?${qs.toString()}`);
    },
  });

  const allPosQuery = useQuery({
    queryKey: ['sourcing', 'purchase-orders', 'all-summary'],
    queryFn: () => api.get<PoRow[]>('/sourcing/purchase-orders'),
  });

  const detailQuery = useQuery({
    queryKey: ['sourcing', 'purchase-order', selectedPoId],
    queryFn: () => api.get<PoDetail>(`/sourcing/purchase-orders/${selectedPoId}`),
    enabled: Boolean(selectedPoId),
  });

  const issueMutation = useMutation({
    mutationFn: (poId: string) => api.post(`/sourcing/purchase-orders/${poId}/issue`),
    onSuccess: () => {
      toast.success('Purchase Order issued to vendor');
      void qc.invalidateQueries({ queryKey: ['sourcing', 'purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'purchase-order', selectedPoId] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendors'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const acknowledgeMutation = useMutation({
    mutationFn: (poId: string) => api.post(`/sourcing/purchase-orders/${poId}/acknowledge`),
    onSuccess: () => {
      toast.success('Purchase Order acknowledged');
      void qc.invalidateQueries({ queryKey: ['sourcing', 'purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'purchase-order', selectedPoId] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendors'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const kpis = useMemo(() => {
    const list = allPosQuery.data ?? [];
    const open = list.filter((p) => !['closed', 'cancelled'].includes(p.status)).length;
    const totalValue = list
      .filter((p) => p.status !== 'cancelled')
      .reduce((s, p) => s + p.totalPaise, 0);
    const awaitingAck = list.filter((p) => p.status === 'issued').length;
    const splitFlagged = list.filter((p) => p.splitOrderFlag).length;
    return { open, totalValue, awaitingAck, splitFlagged };
  }, [allPosQuery.data]);

  const statusCounts = useMemo(() => {
    const list = allPosQuery.data ?? [];
    const counts: Partial<Record<string, number>> = { all: list.length };
    for (const st of PO_STATUSES) {
      counts[st] = list.filter((p) => p.status === st).length;
    }
    return counts;
  }, [allPosQuery.data]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase Orders"
        description="Issue approved POs, track vendor acknowledgements, and review split-order threshold alerts."
      />

      {/* KPIs */}
      <DraggableKpiGrid
        storageKey="pf_kpi_purchase_orders"
        items={[
          {
            id: 'po_open',
            label: 'Open POs',
            value: String(kpis.open),
            sublabel: 'In progress or awaiting receipt',
            icon: <ShoppingBag className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'po_value',
            label: 'Committed PO Value',
            value: formatINRCompact(kpis.totalValue),
            sublabel: 'Excludes cancelled orders',
            icon: <Package className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'po_ack',
            label: 'Awaiting Ack.',
            value: String(kpis.awaitingAck),
            sublabel: 'Issued, pending vendor confirm',
            icon: <ClipboardCheck className="h-4 w-4" />,
            tone: kpis.awaitingAck > 0 ? 'warning' : 'default',
          },
          {
            id: 'po_split',
            label: 'Split-Order Warnings',
            value: String(kpis.splitFlagged),
            sublabel: 'POs crossing ₹2L within 7 days',
            icon: <Split className="h-4 w-4" />,
            tone: kpis.splitFlagged > 0 ? 'danger' : 'default',
          },
        ]}
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="overflow-x-auto pb-0.5">
            <CorbelSegmented<string>
              tabs
              small
              label="Purchase order status"
              value={statusFilter}
              onChange={setStatusFilter}
              counts={statusCounts}
              items={(['all', ...PO_STATUSES] as const).map((st) => ({
                id: st,
                label: st === 'all' ? 'All' : st.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()),
              }))}
            />
          </div>
          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO #, vendor, dept..."
              className="pl-8"
            />
          </div>
        </CardContent>
      </Card>

      {/* PO Table */}
      {posQuery.isLoading ? (
        <LoadingState rows={5} />
      ) : posQuery.isError ? (
        <ErrorState message={(posQuery.error as Error).message} onRetry={() => posQuery.refetch()} />
      ) : !posQuery.data || posQuery.data.length === 0 ? (
        <EmptyState
          title="No purchase orders found"
          description="Select a vendor quote on the Quotes page to automatically generate a purchase order."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <th className="px-4 py-3">PO Number</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Expected Delivery</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {posQuery.data.map((po) => (
                  <tr
                    key={po.id}
                    onClick={() => setSelectedPoId(po.id)}
                    className="cursor-pointer transition-colors hover:bg-surface-muted/40"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums text-foreground">
                          {po.poNumber}
                        </span>
                        {po.splitOrderFlag && (
                          <Badge variant="danger">
                            <AlertTriangle className="h-3 w-3" />
                            Split Order
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] text-muted">{po.itemCount} line item(s)</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{po.vendorName}</div>
                      <div className="text-xs tabular-nums text-muted">{po.vendorCode}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{po.departmentName}</td>
                    <td className="px-4 py-3">
                      <Badge status={po.status} />
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-muted">
                      {formatDateIN(po.expectedDeliveryDate)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-foreground">
                      {formatINR(po.totalPaise, { decimals: false })}
                    </td>
                    <td
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {po.status === 'draft' && canIssue ? (
                        <Button
                          size="sm"
                          disabled={issueMutation.isPending}
                          onClick={() => issueMutation.mutate(po.id)}
                        >
                          <Send className="h-3.5 w-3.5" />
                          Issue
                        </Button>
                      ) : po.status === 'issued' && canAcknowledge ? (
                        <Button
                          size="sm"
                          variant="success"
                          disabled={acknowledgeMutation.isPending}
                          onClick={() => acknowledgeMutation.mutate(po.id)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Acknowledge
                        </Button>
                      ) : (
                        <span className="text-xs text-muted">View</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* PO Detail Drawer */}
      {selectedPoId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
          <button
            type="button"
            aria-label="Close drawer"
            className="flex-1 cursor-default"
            onClick={() => setSelectedPoId(null)}
          />
          <div className="flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl">
            <div className="flex items-start justify-between border-b border-border px-6 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold tabular-nums text-foreground">
                    {detailQuery.data?.poNumber ?? 'Loading PO...'}
                  </h2>
                  {detailQuery.data && <Badge status={detailQuery.data.status} />}
                  {detailQuery.data?.splitOrderFlag && (
                    <Badge variant="danger">Split Order</Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {detailQuery.data?.vendor?.name} · Created{' '}
                  {detailQuery.data ? formatDateIN(detailQuery.data.createdAt) : ''}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setSelectedPoId(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {detailQuery.isLoading ? (
                <LoadingState rows={3} />
              ) : detailQuery.isError ? (
                <ErrorState message={(detailQuery.error as Error).message} />
              ) : detailQuery.data ? (
                <>
                  {/* Split Order Warning */}
                  {detailQuery.data.splitOrderFlag && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
                      <div className="flex items-center gap-2 font-semibold">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        Potential Split Order Detected
                      </div>
                      <p className="mt-1 opacity-90">
                        {detailQuery.data.splitAlerts?.[0]?.description ??
                          `Grouped with ${detailQuery.data.splitOrderGroupId ?? 'recent POs'} to the same vendor within 7 days crossing the ₹2,00,000 approval threshold.`}
                      </p>
                    </div>
                  )}

                  {/* Summary grid */}
                  <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted">Total Value</p>
                      <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                        {formatINR(detailQuery.data.totalPaise, { decimals: false })}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted">Expected Delivery</p>
                      <p className="mt-1 font-medium tabular-nums text-foreground">
                        {formatDateIN(detailQuery.data.expectedDeliveryDate)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted">Payment Terms</p>
                      <p className="mt-1 font-medium tabular-nums text-foreground">
                        Net {detailQuery.data.paymentTermsDays}
                        {detailQuery.data.earlyPayDiscountPct > 0
                          ? ` (${detailQuery.data.earlyPayDiscountPct}/${detailQuery.data.earlyPayDays})`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {/* Line Items */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle>Order Line Items</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {detailQuery.data.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                        >
                          <div>
                            <div className="font-medium text-foreground">{it.itemName}</div>
                            <div className="mt-0.5 tabular-nums text-muted">
                              Ordered: {it.quantity} {it.unit} · Received: {it.receivedQuantity} ·{' '}
                              {formatINR(it.unitPricePaise, { decimals: false })}/unit
                            </div>
                          </div>
                          <div className="font-semibold tabular-nums text-foreground">
                            {formatINR(it.totalPaise, { decimals: false })}
                          </div>
                        </div>
                      ))}
                      <div className="flex justify-between border-t border-border pt-2.5 text-xs tabular-nums">
                        <span className="text-muted">Subtotal + GST</span>
                        <span className="font-semibold text-foreground">
                          {formatINR(detailQuery.data.subtotalPaise, { decimals: false })} +{' '}
                          {formatINR(detailQuery.data.taxPaise, { decimals: false })} ={' '}
                          {formatINR(detailQuery.data.totalPaise, { decimals: false })}
                        </span>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Linked GRNs */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle>Goods Receipts (GRN)</CardTitle>
                    </CardHeader>
                    <CardContent>
                      {detailQuery.data.grns.length === 0 ? (
                        <p className="text-xs text-muted">No goods receipts recorded yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {detailQuery.data.grns.map((grn) => (
                            <div
                              key={grn.id}
                              className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                            >
                              <div>
                                <div className="font-semibold tabular-nums text-foreground">
                                  {grn.grnNumber}
                                </div>
                                <div className="text-muted">
                                  Received {formatDateIN(grn.receivedDate)}
                                  {grn.deliveryNoteNumber ? ` · DN ${grn.deliveryNoteNumber}` : ''}
                                </div>
                              </div>
                              <Badge status={grn.status === 'confirmed' ? 'approved' : 'flagged'}>
                                {grn.status}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* Actions */}
                  <div className="flex gap-2">
                    {detailQuery.data.status === 'draft' && canIssue && (
                      <Button
                        className="flex-1"
                        disabled={issueMutation.isPending}
                        onClick={() => issueMutation.mutate(detailQuery.data.id)}
                      >
                        <Send className="h-4 w-4" />
                        Issue PO to Vendor
                      </Button>
                    )}
                    {detailQuery.data.status === 'issued' && canAcknowledge && (
                      <Button
                        className="flex-1"
                        variant="success"
                        disabled={acknowledgeMutation.isPending}
                        onClick={() => acknowledgeMutation.mutate(detailQuery.data.id)}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Acknowledge Receipt of PO
                      </Button>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
