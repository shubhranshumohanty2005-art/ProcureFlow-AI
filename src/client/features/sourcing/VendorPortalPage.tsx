import { useState, useMemo, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ClipboardList,
  FileText,
  PackageCheck,
  Plus,
  Send,
  ShoppingBag,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { calculateTaxPaise, formatINR, formatINRCompact, rupeesToPaise } from '@shared/money.ts';
import { api } from '@/lib/api';
import { formatDateIN } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';
import {
  DraggableWidgetGrid,
  type WidgetItem,
} from '@/components/ui/draggable-widget-grid';

interface PortalOverview {
  vendor: {
    id: string;
    code: string;
    name: string;
    contactName: string;
    email: string;
    category: string;
    bankVerified: boolean;
    bankAccountNumber: string | null;
    paymentTermsDays: number;
  } | null;
  isPreview: boolean;
  availableVendors: { id: string; name: string; code: string }[];
  stats: {
    activePoCount: number;
    awaitingAcknowledgementCount: number;
    openPrCount: number;
    submittedQuotesCount: number;
    activeContractsCount: number;
    totalAwardedValuePaise: number;
  };
  purchaseOrders: {
    id: string;
    poNumber: string;
    status: string;
    totalPaise: number;
    expectedDeliveryDate: string | null;
    issuedAt: string | null;
    acknowledgedAt: string | null;
  }[];
  openPrs: {
    id: string;
    prNumber: string;
    title: string;
    category: string;
    estimatedTotalPaise?: number | null;
    neededByDate: string | null;
    status: string;
  }[];
  quotes: {
    id: string;
    quoteNumber: string;
    prId: string;
    prNumber: string;
    prTitle: string;
    status: string;
    totalPaise: number;
    deliveryDays: number;
    submittedAt: string;
  }[];
  contracts: {
    id: string;
    contractNumber: string;
    title: string;
    status: string;
    endDate: string;
    valuePaise: number;
    autoRenew: boolean;
    daysUntilExpiry: number;
    isExpiringSoon: boolean;
  }[];
}

interface QuoteItemDraft {
  itemName: string;
  quantity: string;
  unitPriceRupees: string;
  taxPct: string;
}

const VENDOR_PORTAL_KPI_ITEMS: WidgetItem[] = [
  { id: 'vp_active_po', size: 'sm', label: 'Active Purchase Orders' },
  { id: 'vp_open_rfq', size: 'sm', label: 'Open RFQs / PRs' },
  { id: 'vp_quotes', size: 'sm', label: 'Submitted Quotes' },
  { id: 'vp_awarded', size: 'sm', label: 'Total Awarded Value' },
];

export function VendorPortalPage() {
  const qc = useQueryClient();
  const [previewVendorId, setPreviewVendorId] = useState<string>('');
  const [quoteModalPr, setQuoteModalPr] = useState<PortalOverview['openPrs'][number] | null>(null);
  const [quoteForm, setQuoteForm] = useState({
    quoteNumber: '',
    deliveryDays: '7',
    paymentTermsDays: '30',
    validUntil: '',
    notes: '',
  });
  const [items, setItems] = useState<QuoteItemDraft[]>([
    { itemName: '', quantity: '1', unitPriceRupees: '', taxPct: '18' },
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuoteModalPr(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const portalQuery = useQuery({
    queryKey: ['sourcing', 'portal', previewVendorId],
    queryFn: () =>
      api.get<PortalOverview>(
        previewVendorId
          ? `/sourcing/portal/overview?vendorId=${encodeURIComponent(previewVendorId)}`
          : '/sourcing/portal/overview',
      ),
  });

  const acknowledgeMutation = useMutation({
    mutationFn: (poId: string) => api.post(`/sourcing/purchase-orders/${poId}/acknowledge`),
    onSuccess: () => {
      toast.success('Purchase order acknowledged');
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'purchase-orders'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitQuoteMutation = useMutation({
    mutationFn: () => {
      if (!quoteModalPr || !portalQuery.data?.vendor) {
        throw new Error('Missing PR or vendor');
      }
      return api.post('/sourcing/quotes', {
        prId: quoteModalPr.id,
        vendorId: portalQuery.data.vendor.id,
        quoteNumber: quoteForm.quoteNumber.trim(),
        deliveryDays: Number(quoteForm.deliveryDays) || 7,
        paymentTermsDays: Number(quoteForm.paymentTermsDays) || 30,
        validUntil: quoteForm.validUntil || null,
        notes: quoteForm.notes || null,
        items: items.map((it) => ({
          itemName: it.itemName.trim(),
          quantity: Math.max(1, Number(it.quantity) || 1),
          unitPricePaise: rupeesToPaise(Number(it.unitPriceRupees) || 0),
          taxRateBps: Math.round((Number(it.taxPct) || 0) * 100),
        })),
      });
    },
    onSuccess: () => {
      toast.success('Quote submitted successfully.');
      setQuoteModalPr(null);
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'quotes'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const totalsPreview = useMemo(() => {
    let sub = 0;
    let tax = 0;
    for (const it of items) {
      const qty = Math.max(0, Number(it.quantity) || 0);
      const unitPaise = rupeesToPaise(Number(it.unitPriceRupees) || 0);
      const lineSub = qty * unitPaise;
      const bps = Math.round((Number(it.taxPct) || 0) * 100);
      sub += lineSub;
      tax += calculateTaxPaise(lineSub, bps);
    }
    return { sub, tax, total: sub + tax };
  }, [items]);

  const openSubmitQuote = (pr: PortalOverview['openPrs'][number]) => {
    setQuoteForm({
      quoteNumber: '',
      deliveryDays: '7',
      paymentTermsDays: String(portalQuery.data?.vendor?.paymentTermsDays ?? 30),
      validUntil: '',
      notes: '',
    });
    setItems([
      {
        itemName: pr.title,
        quantity: '1',
        unitPriceRupees: '',
        taxPct: '18',
      },
    ]);
    setQuoteModalPr(pr);
  };

  if (portalQuery.isLoading) return <LoadingState rows={5} />;
  if (portalQuery.isError) {
    return <ErrorState message={(portalQuery.error as Error).message} onRetry={() => portalQuery.refetch()} />;
  }

  const data = portalQuery.data;
  if (!data?.vendor) {
    return (
      <div className="space-y-6">
        <PageHeader title="Vendor Portal" description="Self-service supplier workspace." />
        <EmptyState
          title="No vendor profile available"
          description="Add a vendor first or link your user account to a supplier profile."
          icon={<Store className="h-5 w-5" />}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vendor Portal"
        description={`Scoped workspace for ${data.vendor.name} (${data.vendor.code})`}
        badge={
          data.isPreview ? (
            <Badge variant="brand">Admin Preview</Badge>
          ) : (
            <Badge variant="success">Supplier View</Badge>
          )
        }
        actions={
          data.isPreview && data.availableVendors.length > 0 ? (
            <select
              value={previewVendorId || data.vendor.id}
              onChange={(e) => setPreviewVendorId(e.target.value)}
              className="h-9 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground"
              aria-label="Select vendor to preview"
            >
              {data.availableVendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.code})
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      {/* Draggable KPI Widget Grid */}
      <DraggableWidgetGrid
        storageKey="pf_widget_order_vendor_portal"
        cellSize={240}
        rowAspect={0.62}
        items={VENDOR_PORTAL_KPI_ITEMS}
        renderItem={(item: WidgetItem) => {
          const kpiMap = {
            vp_active_po: {
              title: 'Active Purchase Orders',
              value: String(data.stats.activePoCount),
              sub: `${data.stats.awaitingAcknowledgementCount} awaiting acknowledgement`,
              icon: <ShoppingBag className="h-3.5 w-3.5 text-muted-foreground" />,
            },
            vp_open_rfq: {
              title: 'Open RFQs / PRs',
              value: String(data.stats.openPrCount),
              sub: 'Available for quote submission',
              icon: <ClipboardList className="h-3.5 w-3.5 text-muted-foreground" />,
            },
            vp_quotes: {
              title: 'Submitted Quotes',
              value: String(data.stats.submittedQuotesCount),
              sub: 'Tracked in buyer comparison',
              icon: <Send className="h-3.5 w-3.5 text-muted-foreground" />,
            },
            vp_awarded: {
              title: 'Total Awarded Value',
              value: formatINRCompact(data.stats.totalAwardedValuePaise),
              sub: `${data.stats.activeContractsCount} active contracts`,
              icon: <FileText className="h-3.5 w-3.5 text-emerald-500" />,
            },
          } as const;
          const kpi = kpiMap[item.id as keyof typeof kpiMap];
          return (
            <section className="flex h-full flex-col gap-3 p-5">
              <header className="flex items-center justify-between gap-2">
                <h3 className="truncate text-[11px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                  {kpi.title}
                </h3>
                {kpi.icon}
              </header>
              <p className="text-[28px] font-normal leading-none tracking-tight tabular-nums text-card-foreground">
                {kpi.value}
              </p>
              <p className="mt-auto text-xs text-muted-foreground">{kpi.sub}</p>
            </section>
          );
        }}
      />

      {/* Purchase Orders */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <PackageCheck className="h-4 w-4 text-[#4F46E5]" />
            Purchase Orders
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.purchaseOrders.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">No purchase orders issued yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <th className="pb-2.5 pr-4">PO Number</th>
                    <th className="pb-2.5 pr-4">Status</th>
                    <th className="pb-2.5 pr-4">Expected Delivery</th>
                    <th className="pb-2.5 pr-4 text-right">Total</th>
                    <th className="pb-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.purchaseOrders.map((po) => (
                    <tr key={po.id}>
                      <td className="py-3 pr-4 font-medium tabular-nums text-foreground">
                        {po.poNumber}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge status={po.status} />
                      </td>
                      <td className="py-3 pr-4 text-xs tabular-nums text-muted">
                        {formatDateIN(po.expectedDeliveryDate)}
                      </td>
                      <td className="py-3 pr-4 text-right font-semibold tabular-nums text-foreground">
                        {formatINR(po.totalPaise, { decimals: false })}
                      </td>
                      <td className="py-3 text-right">
                        {po.status === 'issued' ? (
                          <Button
                            size="sm"
                            variant="success"
                            disabled={acknowledgeMutation.isPending}
                            onClick={() => acknowledgeMutation.mutate(po.id)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Acknowledge PO
                          </Button>
                        ) : po.acknowledgedAt ? (
                          <span className="text-xs text-muted">
                            Ack. {formatDateIN(po.acknowledgedAt)}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Open PRs for Quotes */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-[#4F46E5]" />
              Open Requests for Quotation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.openPrs.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted">
                No open purchase requests accepting quotes right now.
              </p>
            ) : (
              data.openPrs.map((pr) => (
                <div
                  key={pr.id}
                  className="flex flex-col gap-3 rounded-lg border border-border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold tabular-nums text-[#4F46E5]">
                        {pr.prNumber}
                      </span>
                      <Badge variant="outline">{pr.category}</Badge>
                    </div>
                    <p className="mt-1 text-sm font-medium text-foreground">{pr.title}</p>
                    <p className="mt-0.5 text-xs tabular-nums text-muted">
                      {pr.estimatedTotalPaise != null && (
                        <>Budget est. {formatINR(pr.estimatedTotalPaise, { decimals: false })} · </>
                      )}
                      Needed by {formatDateIN(pr.neededByDate)}
                    </p>
                  </div>
                  <Button size="sm" onClick={() => openSubmitQuote(pr)}>
                    <Send className="h-3.5 w-3.5" />
                    Submit Quote
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Contracts & Recent Quotes */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#4F46E5]" />
                Active Contracts
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {data.contracts.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted">No active contracts.</p>
              ) : (
                data.contracts.map((ct) => (
                  <div
                    key={ct.id}
                    className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-foreground">{ct.title}</div>
                      <div className="mt-0.5 tabular-nums text-muted">
                        {ct.contractNumber} · Ends {formatDateIN(ct.endDate)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular-nums text-foreground">
                        {formatINRCompact(ct.valuePaise)}
                      </div>
                      <Badge
                        variant={
                          ct.daysUntilExpiry < 0
                            ? 'danger'
                            : ct.isExpiringSoon
                              ? 'warning'
                              : 'success'
                        }
                      >
                        {ct.daysUntilExpiry < 0
                          ? 'Expired'
                          : `${ct.daysUntilExpiry}d remaining`}
                      </Badge>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Submitted Quotes</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {data.quotes.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted">No quotes submitted yet.</p>
              ) : (
                data.quotes.map((q) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-foreground">
                        {q.quoteNumber} <span className="text-muted">for {q.prNumber}</span>
                      </div>
                      <div className="mt-0.5 text-muted">
                        {q.deliveryDays}d delivery · {formatDateIN(q.submittedAt)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular-nums text-foreground">
                        {formatINR(q.totalPaise, { decimals: false })}
                      </div>
                      <Badge status={q.status === 'selected' ? 'approved' : q.status} />
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Submit Quote Modal */}
      {quoteModalPr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Submit Quote — {quoteModalPr.prNumber}
                </h2>
                <p className="text-xs text-muted">{quoteModalPr.title}</p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setQuoteModalPr(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <form
              className="space-y-4 p-6"
              onSubmit={(e) => {
                e.preventDefault();
                submitQuoteMutation.mutate();
              }}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label>Quote Number *</Label>
                  <Input
                    required
                    value={quoteForm.quoteNumber}
                    onChange={(e) => setQuoteForm({ ...quoteForm, quoteNumber: e.target.value })}
                    placeholder="Enter quote number"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Delivery (Days) *</Label>
                  <Input
                    required
                    type="number"
                    min={1}
                    max={365}
                    value={quoteForm.deliveryDays}
                    onChange={(e) => setQuoteForm({ ...quoteForm, deliveryDays: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Payment Terms (Days)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={180}
                    value={quoteForm.paymentTermsDays}
                    onChange={(e) =>
                      setQuoteForm({ ...quoteForm, paymentTermsDays: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Line Items</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setItems([
                        ...items,
                        { itemName: '', quantity: '1', unitPriceRupees: '', taxPct: '18' },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Row
                  </Button>
                </div>
                {items.map((it, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 items-end gap-2 rounded-lg border border-border p-2.5"
                  >
                    <div className="col-span-5 space-y-1">
                      <Label>Item</Label>
                      <Input
                        required
                        value={it.itemName}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...it, itemName: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-2 space-y-1">
                      <Label>Qty</Label>
                      <Input
                        required
                        type="number"
                        min={1}
                        value={it.quantity}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...it, quantity: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-3 space-y-1">
                      <Label>Unit ₹</Label>
                      <Input
                        required
                        type="number"
                        min={0}
                        step="0.01"
                        value={it.unitPriceRupees}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...it, unitPriceRupees: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-1 space-y-1">
                      <Label>GST%</Label>
                      <Input
                        type="number"
                        min={0}
                        max={50}
                        value={it.taxPct}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx] = { ...it, taxPct: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-1 flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={items.length === 1}
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <Label>Notes</Label>
                <Textarea
                  value={quoteForm.notes}
                  onChange={(e) => setQuoteForm({ ...quoteForm, notes: e.target.value })}
                  placeholder="Optional warranty, freight, or discount notes..."
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-muted/60 px-4 py-3 text-xs">
                <div className="space-x-4 tabular-nums">
                  <span className="text-muted">Subtotal: {formatINR(totalsPreview.sub)}</span>
                  <span className="text-muted">GST: {formatINR(totalsPreview.tax)}</span>
                </div>
                <div className="text-sm font-semibold tabular-nums text-foreground">
                  Total: {formatINR(totalsPreview.total)}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setQuoteModalPr(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitQuoteMutation.isPending}>
                  {submitQuoteMutation.isPending ? 'Submitting...' : 'Submit Quote'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
