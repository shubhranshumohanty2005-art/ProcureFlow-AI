import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Plus,
  Search,
  Truck,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { formatINR } from '@shared/money.ts';
import { formatDateIN } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared/DataStates';

interface GrnLine {
  id: string;
  poItemId: string;
  itemName: string | null;
  sku: string | null;
  unit: string | null;
  orderedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  condition: string;
  notes: string | null;
}

interface GrnRecord {
  id: string;
  grnNumber: string;
  poId: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  receivedBy: string;
  receivedByName: string | null;
  receivedDate: string;
  status: 'draft' | 'confirmed' | 'partial' | 'discrepancy';
  deliveryNoteNumber: string | null;
  notes: string | null;
  createdAt: string;
  items: GrnLine[];
}

interface EligiblePoItem {
  id: string;
  itemName: string;
  sku: string | null;
  quantity: number;
  receivedQuantity: number;
  pendingQty: number;
  unit: string;
  unitPricePaise: number;
}

interface EligiblePo {
  id: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  status: string;
  totalPaise: number;
  expectedDeliveryDate: string | null;
  items: EligiblePoItem[];
}

type LineDraft = {
  poItemId: string;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  condition: 'good' | 'damaged' | 'missing' | 'wrong_item';
  notes: string;
};

export function ReceiptsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canReceive = role === 'warehouse' || role === 'admin';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState('');
  const [receivedDate, setReceivedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [deliveryNoteNumber, setDeliveryNoteNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [lineDrafts, setLineDrafts] = useState<Record<string, LineDraft>>({});

  const receiptsQuery = useQuery({
    queryKey: ['operations', 'receipts'],
    queryFn: () => api.get<GrnRecord[]>('/operations/receipts'),
  });

  const eligiblePosQuery = useQuery({
    queryKey: ['operations', 'eligible-pos'],
    queryFn: () => api.get<EligiblePo[]>('/operations/receipts/eligible-pos'),
    enabled: modalOpen,
  });

  const selectedPo = useMemo(
    () => (eligiblePosQuery.data ?? []).find((p) => p.id === selectedPoId) ?? null,
    [eligiblePosQuery.data, selectedPoId],
  );

  const handleSelectPo = (poId: string) => {
    setSelectedPoId(poId);
    const po = (eligiblePosQuery.data ?? []).find((p) => p.id === poId);
    if (!po) {
      setLineDrafts({});
      return;
    }
    const drafts: Record<string, LineDraft> = {};
    for (const item of po.items) {
      const qty = item.pendingQty > 0 ? item.pendingQty : item.quantity;
      drafts[item.id] = {
        poItemId: item.id,
        receivedQty: qty,
        acceptedQty: qty,
        rejectedQty: 0,
        condition: 'good',
        notes: '',
      };
    }
    setLineDrafts(drafts);
  };

  const updateLine = (poItemId: string, patch: Partial<LineDraft>) => {
    setLineDrafts((prev) => {
      const current = prev[poItemId];
      if (!current) return prev;
      const next = { ...current, ...patch };
      if (patch.receivedQty !== undefined) {
        const clampedReceived = Math.max(0, patch.receivedQty);
        next.receivedQty = clampedReceived;
        next.rejectedQty = Math.min(next.rejectedQty, clampedReceived);
        next.acceptedQty = Math.max(0, clampedReceived - next.rejectedQty);
      } else if (patch.acceptedQty !== undefined) {
        const clampedAccepted = Math.min(next.receivedQty, Math.max(0, patch.acceptedQty));
        next.acceptedQty = clampedAccepted;
        next.rejectedQty = Math.max(0, next.receivedQty - clampedAccepted);
      } else if (patch.rejectedQty !== undefined) {
        const clampedRejected = Math.min(next.receivedQty, Math.max(0, patch.rejectedQty));
        next.rejectedQty = clampedRejected;
        next.acceptedQty = Math.max(0, next.receivedQty - clampedRejected);
      }
      return { ...prev, [poItemId]: next };
    });
  };

  const resetModal = () => {
    setSelectedPoId('');
    setDeliveryNoteNumber('');
    setNotes('');
    setLineDrafts({});
  };

  const createGrnMutation = useMutation({
    mutationFn: () => {
      const items = Object.values(lineDrafts).map((l) => ({
        poItemId: l.poItemId,
        receivedQty: Number(l.receivedQty),
        acceptedQty: Number(l.acceptedQty),
        rejectedQty: Number(l.rejectedQty),
        condition: l.condition,
        notes: l.notes.trim() || undefined,
      }));
      return api.post('/operations/receipts', {
        poId: selectedPoId,
        receivedDate,
        deliveryNoteNumber: deliveryNoteNumber.trim() || undefined,
        notes: notes.trim() || undefined,
        items,
      });
    },
    onSuccess: () => {
      toast.success('Goods receipt confirmed & inventory updated');
      setModalOpen(false);
      resetModal();
      void qc.invalidateQueries({ queryKey: ['operations', 'receipts'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'eligible-pos'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'inventory'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoices'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to confirm delivery');
    },
  });

  const receipts = useMemo(() => {
    const list = receiptsQuery.data ?? [];
    return list.filter((g) => {
      if (statusFilter !== 'all' && g.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          g.grnNumber.toLowerCase().includes(q) ||
          g.poNumber.toLowerCase().includes(q) ||
          g.vendorName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [receiptsQuery.data, statusFilter, search]);

  const kpis = useMemo(() => {
    const all = receiptsQuery.data ?? [];
    const confirmed = all.filter((g) => g.status === 'confirmed').length;
    const partial = all.filter((g) => g.status === 'partial').length;
    const discrepancy = all.filter((g) => g.status === 'discrepancy').length;
    const rejectedUnits = all.reduce(
      (sum, g) => sum + g.items.reduce((s, it) => s + it.rejectedQty, 0),
      0,
    );
    return { total: all.length, confirmed, partial, discrepancy, rejectedUnits };
  }, [receiptsQuery.data]);

  if (receiptsQuery.isLoading) return <LoadingState />;
  if (receiptsQuery.isError) {
    return (
      <ErrorState
        message={receiptsQuery.error instanceof Error ? receiptsQuery.error.message : 'Failed to load receipts'}
        onRetry={() => void receiptsQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Goods Receipts (GRN)"
        description="Log warehouse deliveries against issued Purchase Orders and auto-sync stock counts."
        actions={
          canReceive ? (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" />
              Confirm Delivery
            </Button>
          ) : (
            <Badge variant="outline">Read-only ({role})</Badge>
          )
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_receipts"
        items={[
          {
            id: 'grn_total',
            label: 'Total GRNs',
            value: String(kpis.total),
            sublabel: 'All recorded deliveries',
            icon: <ClipboardCheck className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'grn_clean',
            label: 'Confirmed Clean',
            value: String(kpis.confirmed),
            sublabel: '100% received in good condition',
            icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
            tone: 'success',
          },
          {
            id: 'grn_partial',
            label: 'Partial Deliveries',
            value: String(kpis.partial),
            sublabel: 'Awaiting remaining balance',
            icon: <Truck className="h-4 w-4 text-amber-600" />,
            tone: 'warning',
          },
          {
            id: 'grn_disc',
            label: 'Discrepancies',
            value: String(kpis.discrepancy),
            sublabel: `${kpis.rejectedUnits} rejected unit(s)`,
            icon: <AlertTriangle className="h-4 w-4 text-rose-600" />,
            tone: kpis.discrepancy > 0 ? 'danger' : 'default',
          },
        ]}
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <Input
              placeholder="Search GRN, PO number, or vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'confirmed', 'partial', 'discrepancy'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === s
                    ? 'bg-[#4F46E5] text-white'
                    : 'bg-surface-muted text-muted hover:text-foreground'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {receipts.length === 0 ? (
        <EmptyState
          title="No goods receipts found"
          description="Confirm a delivery against an issued or partially received PO to create your first GRN."
          icon={<PackageCheck className="h-5 w-5" />}
          action={
            canReceive ? (
              <Button size="sm" onClick={() => setModalOpen(true)}>
                <Plus className="h-4 w-4" />
                Confirm Delivery
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-left text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">GRN #</th>
                  <th className="px-4 py-3">PO #</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3">Items Summary</th>
                  <th className="px-4 py-3">Received Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Delivery Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {receipts.map((grn) => {
                  const totalAccepted = grn.items.reduce((s, i) => s + i.acceptedQty, 0);
                  const totalRejected = grn.items.reduce((s, i) => s + i.rejectedQty, 0);
                  const totalOrdered = grn.items.reduce((s, i) => s + i.orderedQty, 0);
                  return (
                    <tr key={grn.id} className="hover:bg-surface-muted/40 transition-colors">
                      <td className="px-4 py-3 font-medium tabular-nums text-foreground">
                        {grn.grnNumber}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#4F46E5] font-medium">
                        {grn.poNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{grn.vendorName}</div>
                        {grn.receivedByName && (
                          <div className="text-xs text-muted">By {grn.receivedByName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium tabular-nums text-foreground">
                            Accepted {totalAccepted} / {totalOrdered}
                            {totalRejected > 0 && (
                              <span className="ml-2 text-rose-600 dark:text-rose-400">
                                ({totalRejected} rejected)
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-muted truncate max-w-[260px]">
                            {grn.items.map((i) => i.itemName ?? i.poItemId).join(', ')}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted">
                        {formatDateIN(grn.receivedDate)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            grn.status === 'confirmed'
                              ? 'success'
                              : grn.status === 'partial'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {grn.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        <div>{grn.deliveryNoteNumber || '—'}</div>
                        {grn.notes && (
                          <div className="truncate max-w-[200px] mt-0.5">{grn.notes}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Confirm Delivery Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Confirm Delivery (GRN)</h2>
                <p className="text-xs text-muted">
                  Inspect quantities received against an issued or partially received PO.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  resetModal();
                }}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Purchase Order *</Label>
                  <select
                    value={selectedPoId}
                    onChange={(e) => handleSelectPo(e.target.value)}
                    className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus:border-[#4F46E5] focus:outline-none"
                  >
                    <option value="">
                      {eligiblePosQuery.isLoading ? 'Loading POs...' : 'Select PO...'}
                    </option>
                    {(eligiblePosQuery.data ?? []).map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.poNumber} — {po.vendorName} ({formatINR(po.totalPaise, { decimals: false })})
                      </option>
                    ))}
                  </select>
                  {!eligiblePosQuery.isLoading && (eligiblePosQuery.data ?? []).length === 0 && (
                    <p className="text-[11px] text-muted">
                      No issued, acknowledged, or partially received purchase orders are ready for receipt.
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label>Received Date *</Label>
                  <Input
                    type="date"
                    value={receivedDate}
                    onChange={(e) => setReceivedDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Delivery Note / Challan #</Label>
                <Input
                  placeholder="Enter delivery note or challan number"
                  value={deliveryNoteNumber}
                  onChange={(e) => setDeliveryNoteNumber(e.target.value)}
                />
              </div>

              {selectedPo && (
                <div className="space-y-2">
                  <Label>Line Items Inspection</Label>
                  <div className="space-y-2.5">
                    {selectedPo.items.map((item) => {
                      const draft = lineDrafts[item.id];
                      if (!draft) return null;
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-border bg-surface-muted/40 p-3.5 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-medium text-foreground">{item.itemName}</p>
                              <p className="text-xs text-muted tabular-nums">
                                Ordered: {item.quantity} {item.unit} · Already received: {item.receivedQuantity} · Pending: {item.pendingQty}
                              </p>
                            </div>
                            {item.sku && <Badge variant="outline">{item.sku}</Badge>}
                          </div>

                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                            <div className="space-y-1">
                              <Label>Received Qty</Label>
                              <Input
                                type="number"
                                min={0}
                                value={draft.receivedQty}
                                onChange={(e) =>
                                  updateLine(item.id, { receivedQty: Math.max(0, Number(e.target.value) || 0) })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Accepted Qty</Label>
                              <Input
                                type="number"
                                min={0}
                                max={draft.receivedQty}
                                value={draft.acceptedQty}
                                onChange={(e) =>
                                  updateLine(item.id, {
                                    acceptedQty: Math.min(draft.receivedQty, Math.max(0, Number(e.target.value) || 0)),
                                  })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Rejected Qty</Label>
                              <Input
                                type="number"
                                min={0}
                                max={draft.receivedQty}
                                value={draft.rejectedQty}
                                onChange={(e) =>
                                  updateLine(item.id, {
                                    rejectedQty: Math.min(draft.receivedQty, Math.max(0, Number(e.target.value) || 0)),
                                  })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Condition</Label>
                              <select
                                value={draft.condition}
                                onChange={(e) =>
                                  updateLine(item.id, {
                                    condition: e.target.value as LineDraft['condition'],
                                  })
                                }
                                className="flex h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:border-[#4F46E5] focus:outline-none"
                              >
                                <option value="good">Good</option>
                                <option value="damaged">Damaged</option>
                                <option value="missing">Missing</option>
                                <option value="wrong_item">Wrong Item</option>
                              </select>
                            </div>
                          </div>

                          {(draft.condition !== 'good' || draft.rejectedQty > 0) && (
                            <Input
                              placeholder="Describe damage or discrepancy..."
                              value={draft.notes}
                              onChange={(e) => updateLine(item.id, { notes: e.target.value })}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label>Warehouse Notes</Label>
                <Textarea
                  rows={2}
                  placeholder="Optional inspection remarks..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <Button
                  variant="outline"
                  onClick={() => {
                    setModalOpen(false);
                    resetModal();
                  }}
                >
                  Cancel
                </Button>
                <Button
                  disabled={!selectedPoId || createGrnMutation.isPending}
                  onClick={() => createGrnMutation.mutate()}
                >
                  {createGrnMutation.isPending ? 'Saving...' : 'Confirm & Update Stock'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
