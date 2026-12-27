import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertOctagon,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  Edit3,
  FileSearch,
  FileText,
  Save,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { api, apiFetch, ApiClientError, getActiveOrgId, getAuthToken } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { formatINR } from '@shared/money.ts';
import { formatDateIN } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared/DataStates';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';

interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  poId: string | null;
  poNumber: string | null;
  grnId: string | null;
  grnNumber: string | null;
  vendorId: string;
  vendorName: string;
  status: string;
  matchStatus: string;
  invoiceDate: string;
  dueDate: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  overallConfidence: number;
  fraudScore: number;
  fraudFlags: string[];
  openAlertCount: number;
  duplicateOfInvoiceId: string | null;
  priceAnomalyFlag: boolean;
  bankDetailsChangedFlag: boolean;
  paidAt: string | null;
  paymentRef: string | null;
}

interface InvoiceDetail {
  invoice: InvoiceSummary & {
    ocrText: string | null;
    fileName: string | null;
    extractedBankAccount: string | null;
    extractedBankIfsc: string | null;
    confidence: Record<string, number>;
    reviewedAt: string | null;
    fileMimeType?: string | null;
  };
  extractionSource?: {
    usedAi: boolean;
    model: string;
  } | null;
  lineItems: {
    id: string;
    poItemId: string | null;
    description: string;
    quantity: number;
    unitPricePaise: number;
    taxRateBps: number;
    totalPaise: number;
    matchedQty: number | null;
    matchedUnitPricePaise: number | null;
    variancePaise: number;
    matchFlag: string;
    confidence: number;
  }[];
  vendor: {
    id: string;
    name: string;
    code: string;
    gstin: string | null;
    bankAccountMasked: string;
    bankIfsc: string | null;
    bankName: string | null;
    bankVerified: boolean;
  } | null;
  po: {
    id: string;
    poNumber: string;
    subtotalPaise: number;
    totalPaise: number;
    status: string;
  } | null;
  grns: {
    id: string;
    grnNumber: string;
    status: string;
    receivedDate: string;
  }[];
  matchResult: {
    matchStatus: string;
    hasPo: boolean;
    hasGrn: boolean;
    poSubtotalPaise: number;
    acceptedValuePaise: number;
    invoicedSubtotalPaise: number;
    totalVariancePaise: number;
    summaryText: string;
    lineResults: {
      index: number;
      description: string;
      orderedQty: number | null;
      acceptedQty: number | null;
      invoicedQty: number;
      poUnitPricePaise: number | null;
      invoicedUnitPricePaise: number;
      variancePaise: number;
      priceDiffPct: number | null;
      matchFlag: string;
    }[];
  };
  fraudAlerts: {
    id: string;
    alertType: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    title: string;
    description: string;
    status: string;
    createdAt: string;
  }[];
  disputes: {
    id: string;
    caseNumber: string;
    status: string;
    amountPaise: number;
  }[];
}

interface InvoiceMeta {
  vendors: { id: string; name: string; gstin: string | null }[];
  purchaseOrders: { id: string; poNumber: string; vendorId: string; status: string; totalPaise: number }[];
}

function ConfidenceChip({ score, label }: { score: number | null | undefined; label?: string }) {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return (
      <span className="inline-flex items-center rounded-full border border-border bg-surface-muted px-2 py-0.5 text-[10px] font-medium text-muted">
        {label ? `${label} ` : ''}N/A
      </span>
    );
  }
  const pct = Math.round(score * 100);
  const cls =
    score >= 0.9
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900'
      : score >= 0.7
        ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900'
        : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${cls}`}>
      {label ? `${label} ` : ''}
      {pct}%
    </span>
  );
}

export function InvoicesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const isVendor = role === 'vendor';
  const canPay = role === 'finance' || role === 'admin';
  const canExtract = ['admin', 'finance', 'manager', 'vendor'].includes(role);
  const canReview = ['admin', 'finance', 'manager'].includes(role);
  const canOpenDispute = ['admin', 'finance', 'manager', 'warehouse'].includes(role);

  const [queueFilter, setQueueFilter] = useState<'all' | 'flagged' | 'matched' | 'needs_review' | 'approved_to_pay' | 'paid'>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Extract modal state
  const [extractOpen, setExtractOpen] = useState(false);
  const [rawText, setRawText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extractPoId, setExtractPoId] = useState('');
  const [extractVendorId, setExtractVendorId] = useState('');

  const resetExtractModal = () => {
    setRawText('');
    setSelectedFile(null);
    setExtractPoId('');
    setExtractVendorId('');
  };

  const handleFileChange = async (file: File | null) => {
    setSelectedFile(file);
    if (!file) return;
    if (file.type === 'text/plain' || file.type === 'text/csv' || /\.(txt|csv)$/i.test(file.name)) {
      const text = await file.text().catch(() => '');
      if (text.trim()) setRawText(text);
    }
  };

  const handleDownloadDocument = async (invoiceId: string, fallbackName: string) => {
    try {
      const headers = new Headers();
      const token = getAuthToken();
      const orgId = getActiveOrgId();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (orgId) headers.set('X-Org-Id', orgId);
      const res = await fetch(`/api/operations/invoices/${invoiceId}/document`, { headers });
      if (!res.ok) {
        toast.error(`Failed to download document (${res.status})`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to download document');
    }
  };

  // Inline review edit state
  const [editMode, setEditMode] = useState(false);
  const [editInvNum, setEditInvNum] = useState('');
  const [editInvDate, setEditInvDate] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editBankAcct, setEditBankAcct] = useState('');
  const [editBankIfsc, setEditBankIfsc] = useState('');

  // Action modals
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [paymentRef, setPaymentRef] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeType, setDisputeType] = useState<'overcharge' | 'shortage' | 'damage' | 'dispute' | 'return'>('overcharge');
  const [disputeAmountRupees, setDisputeAmountRupees] = useState('');
  const [disputeReason, setDisputeReason] = useState('');

  const listQuery = useQuery({
    queryKey: ['operations', 'invoices'],
    queryFn: () => api.get<InvoiceSummary[]>('/operations/invoices'),
  });

  const metaQuery = useQuery({
    queryKey: ['operations', 'invoices-meta'],
    queryFn: () => api.get<InvoiceMeta>('/operations/invoices/meta'),
    enabled: extractOpen && !isVendor,
  });

  const filteredList = useMemo(() => {
    const items = listQuery.data ?? [];
    return items.filter((inv) => {
      if (queueFilter === 'flagged' && inv.status !== 'flagged') return false;
      if (queueFilter !== 'all' && queueFilter !== 'flagged' && inv.status !== queueFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.vendorName.toLowerCase().includes(q) ||
          (inv.poNumber ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [listQuery.data, queueFilter, search]);

  useEffect(() => {
    if (!selectedId && filteredList.length > 0) {
      setSelectedId(filteredList[0]!.id);
    }
  }, [filteredList, selectedId]);

  const detailQuery = useQuery({
    queryKey: ['operations', 'invoice-detail', selectedId],
    queryFn: () => api.get<InvoiceDetail>(`/operations/invoices/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const detail = detailQuery.data;

  useEffect(() => {
    if (detail) {
      setEditInvNum(detail.invoice.invoiceNumber);
      setEditInvDate(detail.invoice.invoiceDate);
      setEditDueDate(detail.invoice.dueDate);
      setEditBankAcct(detail.invoice.extractedBankAccount ?? '');
      setEditBankIfsc(detail.invoice.extractedBankIfsc ?? '');
      setEditMode(false);
    }
  }, [detail]);

  const extractMutation = useMutation({
    mutationFn: () => {
      if (selectedFile) {
        const formData = new FormData();
        formData.append('file', selectedFile);
        if (rawText.trim()) formData.append('rawText', rawText);
        if (extractPoId) formData.append('poId', extractPoId);
        if (extractVendorId) formData.append('vendorId', extractVendorId);
        return apiFetch<{ id: string; invoiceNumber: string; usedAi: boolean; matchStatus: string; fraudAlertsCreated: number }>(
          '/operations/invoices/extract',
          { method: 'POST', body: formData },
        );
      }
      return api.post<{ id: string; invoiceNumber: string; usedAi: boolean; matchStatus: string; fraudAlertsCreated: number }>(
        '/operations/invoices/extract',
        {
          rawText,
          poId: extractPoId || null,
          vendorId: extractVendorId || null,
        },
      );
    },
    onSuccess: (res) => {
      toast.success(
        `Extracted ${res.invoiceNumber} (${res.usedAi ? 'Workers AI' : 'Deterministic fallback'}) · ${res.matchStatus.replace(/_/g, ' ')}`,
      );
      setExtractOpen(false);
      resetExtractModal();
      setSelectedId(res.id);
      void qc.invalidateQueries({ queryKey: ['operations', 'invoices'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail', res.id] });
      void qc.invalidateQueries({ queryKey: ['operations', 'fraud-alerts'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'dashboard'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Extraction failed');
    },
  });

  const reviewMutation = useMutation({
    mutationFn: () =>
      api.post(`/operations/invoices/${selectedId}/review`, {
        invoiceNumber: editInvNum,
        invoiceDate: editInvDate,
        dueDate: editDueDate,
        extractedBankAccount: editBankAcct || null,
        extractedBankIfsc: editBankIfsc || null,
      }),
    onSuccess: () => {
      toast.success('Invoice updated & 3-way match refreshed');
      setEditMode(false);
      void qc.invalidateQueries({ queryKey: ['operations', 'invoices'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail', selectedId] });
      void qc.invalidateQueries({ queryKey: ['operations', 'fraud-alerts'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Review update failed');
    },
  });

  const approveMutation = useMutation({
    mutationFn: (override?: string) =>
      api.post(`/operations/invoices/${selectedId}/approve-to-pay`, {
        ...(override ? { overrideReason: override } : {}),
      }),
    onSuccess: () => {
      toast.success('Invoice approved to pay');
      setOverrideOpen(false);
      setOverrideReason('');
      void qc.invalidateQueries({ queryKey: ['operations', 'invoices'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail', selectedId] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === 'DUPLICATE_INVOICE_BLOCKED') {
        setOverrideOpen(true);
        toast.error('Blocked by critical duplicate alert — provide override reason to proceed');
        return;
      }
      toast.error(err instanceof ApiClientError ? err.message : 'Approval failed');
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: () =>
      api.post(`/operations/invoices/${selectedId}/mark-paid`, {
        paymentRef: paymentRef.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Invoice marked paid & department budget updated');
      setPayOpen(false);
      setPaymentRef('');
      void qc.invalidateQueries({ queryKey: ['operations', 'invoices'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail', selectedId] });
      void qc.invalidateQueries({ queryKey: ['procurement', 'budgets'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'dashboard'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to mark paid');
    },
  });

  const openDisputeMutation = useMutation({
    mutationFn: () => {
      const amountPaise = Math.max(100, Math.round(Number(disputeAmountRupees || 0) * 100));
      return api.post('/operations/disputes', {
        type: disputeType,
        vendorId: detail!.invoice.vendorId,
        invoiceId: detail!.invoice.id,
        poId: detail!.invoice.poId,
        grnId: detail!.invoice.grnId,
        amountPaise,
        reason: disputeReason,
      });
    },
    onSuccess: () => {
      toast.success('Dispute case opened');
      setDisputeOpen(false);
      setDisputeAmountRupees('');
      setDisputeReason('');
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail', selectedId] });
      void qc.invalidateQueries({ queryKey: ['operations', 'disputes'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to open dispute');
    },
  });

  if (listQuery.isLoading) return <LoadingState />;
  if (listQuery.isError) {
    return (
      <ErrorState
        message={listQuery.error instanceof Error ? listQuery.error.message : 'Failed to load invoices'}
        onRetry={() => void listQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Invoice Review & 3-Way Match"
        description="Split-screen AI extraction with per-field confidence chips, PO/GRN/Invoice variance matching, and fraud gating."
        actions={
          canExtract ? (
            <Button onClick={() => setExtractOpen(true)}>
              <Sparkles className="h-4 w-4" />
              Extract Invoice (AI)
            </Button>
          ) : (
            <Badge variant="outline">Read-only ({role})</Badge>
          )
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_invoices"
        rowAspect={0.54}
        items={[
          {
            id: 'inv_q_total',
            label: 'Total Invoices',
            value: String((listQuery.data ?? []).length),
            sublabel: `${filteredList.length} shown with filter`,
            tone: 'brand',
          },
          {
            id: 'inv_q_flagged',
            label: 'Flagged',
            value: String((listQuery.data ?? []).filter((i) => i.status === 'flagged').length),
            sublabel: 'Needs human review',
            tone: (listQuery.data ?? []).some((i) => i.status === 'flagged') ? 'danger' : 'success',
          },
          {
            id: 'inv_q_matched',
            label: 'Matched',
            value: String((listQuery.data ?? []).filter((i) => i.status === 'matched').length),
            sublabel: 'Passed 3-way match',
            tone: 'success',
          },
          {
            id: 'inv_q_approved',
            label: 'Ready / Paid',
            value: String(
              (listQuery.data ?? []).filter((i) => i.status === 'approved_to_pay' || i.status === 'paid').length,
            ),
            sublabel: 'Cleared for payout',
          },
        ]}
      />

      {/* Split-screen workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
        {/* LEFT PANEL: Filterable Queue */}
        <Card className="xl:col-span-4 overflow-hidden">
          <CardHeader className="pb-3 space-y-2.5 border-b border-border">
            <div className="flex items-center justify-between">
              <CardTitle>Invoice Queue ({filteredList.length})</CardTitle>
              <Badge variant="danger">
                {(listQuery.data ?? []).filter((i) => i.status === 'flagged').length} flagged
              </Badge>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
              <Input
                placeholder="Search invoice, vendor, PO..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 pl-8 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['all', 'All'],
                  ['flagged', 'Flagged'],
                  ['needs_review', 'Review'],
                  ['matched', 'Matched'],
                  ['approved_to_pay', 'Approved'],
                  ['paid', 'Paid'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQueueFilter(key)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    queueFilter === key
                      ? 'bg-[#4F46E5] text-white'
                      : 'bg-surface-muted text-muted hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </CardHeader>
          <div className="max-h-[680px] overflow-y-auto divide-y divide-border">
            {filteredList.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted">
                No invoices match the selected filter.
              </div>
            ) : (
              filteredList.map((inv) => {
                const active = inv.id === selectedId;
                return (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => setSelectedId(inv.id)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-l-2 border-l-[#4F46E5]'
                        : 'hover:bg-surface-muted/50 border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground tabular-nums">
                          {inv.invoiceNumber}
                        </p>
                        <p className="truncate text-xs text-muted">{inv.vendorName}</p>
                      </div>
                      <span className="text-sm font-semibold tabular-nums text-foreground shrink-0">
                        {formatINR(inv.totalPaise, { decimals: false })}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge status={inv.status} />
                      <Badge status={inv.matchStatus} />
                      <ConfidenceChip score={inv.overallConfidence} />
                      {inv.openAlertCount > 0 && (
                        <Badge variant="danger">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          {inv.openAlertCount}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>

        {/* RIGHT PANEL: Split Review Workbench */}
        <div className="xl:col-span-8 space-y-4">
          {!selectedId ? (
            <EmptyState
              title="Select an invoice to review"
              description="Choose an invoice from the queue or extract a new invoice with AI."
              icon={<FileSearch className="h-5 w-5" />}
            />
          ) : detailQuery.isLoading ? (
            <LoadingState rows={4} />
          ) : detailQuery.isError || !detail ? (
            <ErrorState
              message="Failed to load invoice details"
              onRetry={() => void detailQuery.refetch()}
            />
          ) : (
            <>
              {/* Header & Actions */}
              <Card>
                <CardContent className="p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold tabular-nums text-foreground">
                        {detail.invoice.invoiceNumber}
                      </h2>
                      <Badge status={detail.invoice.status} />
                      <Badge status={detail.matchResult.matchStatus} />
                      <ConfidenceChip score={detail.invoice.overallConfidence} label="Conf" />
                      {detail.extractionSource && (
                        <Badge variant={detail.extractionSource.usedAi ? 'brand' : 'outline'}>
                          {detail.extractionSource.usedAi ? 'Workers AI' : 'Deterministic fallback'}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {detail.vendor?.name ?? 'Unknown Vendor'}
                      {detail.po ? ` · PO ${detail.po.poNumber}` : ' · No PO linked'}
                      {detail.grns.length > 0 ? ` · ${detail.grns.length} GRN(s)` : ' · No GRN'}
                      {detail.invoice.paymentRef ? ` · UTR ${detail.invoice.paymentRef}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void handleDownloadDocument(
                          detail.invoice.id,
                          detail.invoice.fileName || `${detail.invoice.invoiceNumber}.txt`,
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" />
                      Document
                    </Button>
                    {canReview && detail.invoice.status !== 'paid' && detail.invoice.status !== 'rejected' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditMode((v) => !v)}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {editMode ? 'Cancel Edit' : 'Review Fields'}
                      </Button>
                    )}
                    {canOpenDispute && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDisputeAmountRupees(
                            String(
                              Math.max(
                                1,
                                Math.round(Math.abs(detail.matchResult.totalVariancePaise || detail.invoice.totalPaise) / 100),
                              ),
                            ),
                          );
                          setDisputeOpen(true);
                        }}
                      >
                        <Scale className="h-3.5 w-3.5" />
                        Open Dispute
                      </Button>
                    )}
                    {canPay &&
                      ['matched', 'flagged', 'disputed'].includes(detail.invoice.status) && (
                        <Button
                          size="sm"
                          variant="success"
                          disabled={approveMutation.isPending}
                          onClick={() => approveMutation.mutate(undefined)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve to Pay
                        </Button>
                      )}
                    {canPay &&
                      ['approved_to_pay', 'scheduled'].includes(detail.invoice.status) && (
                        <Button
                          size="sm"
                          onClick={() => setPayOpen(true)}
                        >
                          <Banknote className="h-3.5 w-3.5" />
                          Mark Paid
                        </Button>
                      )}
                  </div>
                </CardContent>
              </Card>

              {/* Fraud Alert Banners */}
              {detail.fraudAlerts.length > 0 && (
                <div className="space-y-2">
                  {detail.fraudAlerts.map((alert) => {
                    const isCritical = alert.severity === 'critical' || alert.severity === 'high';
                    const resolved = alert.status === 'resolved' || alert.status === 'false_positive';
                    return (
                      <div
                        key={alert.id}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-xs ${
                          resolved
                            ? 'border-border bg-surface-muted/50 text-muted'
                            : isCritical
                              ? 'border-rose-300 bg-rose-50/80 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
                              : 'border-amber-300 bg-amber-50/80 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                        }`}
                      >
                        {isCritical ? (
                          <AlertOctagon className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                        )}
                        <div className="flex-1">
                          <div className="flex flex-wrap items-center gap-2 font-semibold">
                            <span>{alert.title}</span>
                            <Badge status={alert.severity} />
                            <Badge variant="outline">{alert.status.replace(/_/g, ' ')}</Badge>
                          </div>
                          <p className="mt-1 leading-relaxed">{alert.description}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Split Document Text vs Extracted Fields */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-muted" />
                      Document / OCR Text
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <pre className="max-h-[300px] overflow-auto rounded-lg border border-border bg-slate-950 p-3.5 text-[11px] leading-relaxed text-slate-200 font-mono whitespace-pre-wrap">
                      {detail.invoice.ocrText || 'No raw document text attached.'}
                    </pre>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle>Extracted Fields & Confidence</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {editMode ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label>Invoice Number</Label>
                            <Input value={editInvNum} onChange={(e) => setEditInvNum(e.target.value)} className="h-8 text-xs mt-1" />
                          </div>
                          <div>
                            <Label>Invoice Date</Label>
                            <Input type="date" value={editInvDate} onChange={(e) => setEditInvDate(e.target.value)} className="h-8 text-xs mt-1" />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label>Due Date</Label>
                            <Input type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} className="h-8 text-xs mt-1" />
                          </div>
                          <div>
                            <Label>IFSC Code</Label>
                            <Input value={editBankIfsc} onChange={(e) => setEditBankIfsc(e.target.value)} className="h-8 text-xs mt-1 font-mono" />
                          </div>
                        </div>
                        <div>
                          <Label>Bank Account Number</Label>
                          <Input value={editBankAcct} onChange={(e) => setEditBankAcct(e.target.value)} className="h-8 text-xs mt-1 font-mono" />
                        </div>
                        <Button
                          size="sm"
                          disabled={reviewMutation.isPending}
                          onClick={() => reviewMutation.mutate()}
                        >
                          <Save className="h-3.5 w-3.5" />
                          Save & Re-Run Match
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                          <span className="text-muted">Invoice #</span>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">{detail.invoice.invoiceNumber}</span>
                            <ConfidenceChip score={detail.invoice.confidence?.invoiceNumber} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                          <span className="text-muted">Vendor</span>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{detail.vendor?.name ?? '—'}</span>
                            <ConfidenceChip score={detail.invoice.confidence?.vendorName} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                          <span className="text-muted">Dates</span>
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums">
                              {formatDateIN(detail.invoice.invoiceDate)} → Due {formatDateIN(detail.invoice.dueDate)}
                            </span>
                            <ConfidenceChip score={detail.invoice.confidence?.dates} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                          <span className="text-muted">Totals (Sub + GST)</span>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">
                              {formatINR(detail.invoice.subtotalPaise, { decimals: false })} + {formatINR(detail.invoice.taxPaise, { decimals: false })} = {formatINR(detail.invoice.totalPaise, { decimals: false })}
                            </span>
                            <ConfidenceChip score={detail.invoice.confidence?.totals} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Bank Account</span>
                          <div className="flex items-center gap-2">
                            <span className={`font-mono ${detail.invoice.bankDetailsChangedFlag ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}`}>
                              {detail.invoice.extractedBankIfsc || detail.vendor?.bankIfsc || '—'} ·{' '}
                              {detail.invoice.extractedBankAccount
                                ? `••••${detail.invoice.extractedBankAccount.slice(-4)}`
                                : detail.vendor?.bankAccountMasked ?? '—'}
                            </span>
                            <ConfidenceChip score={detail.invoice.confidence?.bankDetails} />
                          </div>
                        </div>
                        {detail.vendor && (
                          <div className="rounded-lg bg-surface-muted/60 px-3 py-2 text-[11px] text-muted">
                            Registered vendor bank: <span className="font-mono text-foreground">{detail.vendor.bankIfsc ?? '—'}</span> ·{' '}
                            <span className="font-mono text-foreground">{detail.vendor.bankAccountMasked}</span>{' '}
                            {detail.vendor.bankVerified ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">(Verified)</span>
                            ) : (
                              <span className="text-rose-600 dark:text-rose-400 font-medium">(Unverified)</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* 3-Way Match Table */}
              <Card className="overflow-hidden">
                <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle>3-Way Match Summary (PO vs GRN vs Invoice)</CardTitle>
                    <p className="text-xs text-muted mt-0.5">{detail.matchResult.summaryText}</p>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="text-[11px] text-muted">Total Variance</div>
                    <div
                      className={`text-sm font-semibold ${
                        Math.abs(detail.matchResult.totalVariancePaise) > 100
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {detail.matchResult.totalVariancePaise > 0 ? '+' : ''}
                      {formatINR(detail.matchResult.totalVariancePaise, { decimals: false })}
                    </div>
                  </div>
                </CardHeader>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-y border-border bg-surface-muted/60 text-left font-medium text-muted">
                      <tr>
                        <th className="px-4 py-2.5">Line Item</th>
                        <th className="px-3 py-2.5 text-right">PO Qty</th>
                        <th className="px-3 py-2.5 text-right">GRN Acc.</th>
                        <th className="px-3 py-2.5 text-right">Inv Qty</th>
                        <th className="px-3 py-2.5 text-right">PO Unit ₹</th>
                        <th className="px-3 py-2.5 text-right">Inv Unit ₹</th>
                        <th className="px-3 py-2.5 text-right">Variance ₹</th>
                        <th className="px-4 py-2.5 text-right">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums">
                      {detail.matchResult.lineResults.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-6 text-center text-muted">
                            No line items parsed — matching against PO subtotal ({formatINR(detail.matchResult.poSubtotalPaise, { decimals: false })}).
                          </td>
                        </tr>
                      ) : (
                        detail.matchResult.lineResults.map((lr) => (
                          <tr key={lr.index} className={lr.matchFlag !== 'ok' ? 'bg-rose-50/40 dark:bg-rose-950/20' : ''}>
                            <td className="px-4 py-2.5 font-medium text-foreground">{lr.description}</td>
                            <td className="px-3 py-2.5 text-right text-muted">{lr.orderedQty ?? '—'}</td>
                            <td className="px-3 py-2.5 text-right text-muted">{lr.acceptedQty ?? '—'}</td>
                            <td className="px-3 py-2.5 text-right font-medium">{lr.invoicedQty}</td>
                            <td className="px-3 py-2.5 text-right text-muted">
                              {lr.poUnitPricePaise !== null ? formatINR(lr.poUnitPricePaise, { decimals: false }) : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-medium">
                              {formatINR(lr.invoicedUnitPricePaise, { decimals: false })}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-semibold ${
                                Math.abs(lr.variancePaise) > 100
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {lr.variancePaise > 0 ? '+' : ''}
                              {formatINR(lr.variancePaise, { decimals: false })}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <Badge
                                variant={
                                  lr.matchFlag === 'ok'
                                    ? 'success'
                                    : lr.matchFlag === 'qty_mismatch'
                                      ? 'warning'
                                      : 'danger'
                                }
                              >
                                {lr.matchFlag.replace(/_/g, ' ')}
                              </Badge>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>

              {detail.disputes.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle>Linked Disputes ({detail.disputes.length})</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {detail.disputes.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-semibold tabular-nums text-foreground">{d.caseNumber}</span>
                          <Badge status={d.status} />
                        </div>
                        <span className="font-semibold tabular-nums text-foreground">
                          {formatINR(d.amountPaise, { decimals: false })}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </div>
      </div>

      {/* Extract Invoice (AI) Modal */}
      {extractOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Extract Invoice with AI</h2>
                <p className="text-xs text-muted">
                  Upload a real invoice file or paste OCR/invoice text to run extraction, 3-way matching, and fraud checks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setExtractOpen(false);
                  resetExtractModal();
                }}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-3 space-y-1.5">
              <Label>Upload Invoice File (optional)</Label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-muted/60 px-3 py-1.5 text-xs font-medium text-foreground hover:border-[#4F46E5] transition-colors cursor-pointer">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{selectedFile ? 'Replace File' : 'Choose File (.txt, .csv, .pdf, image)'}</span>
                  <input
                    type="file"
                    accept=".txt,.csv,.pdf,.png,.jpg,.jpeg,.webp"
                    className="hidden"
                    onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
                  />
                </label>
                {selectedFile && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-foreground">
                    <span className="truncate max-w-[200px]">{selectedFile.name}</span>
                    <span className="text-muted">({Math.max(1, Math.round(selectedFile.size / 1024))} KB)</span>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      className="text-muted hover:text-foreground cursor-pointer"
                      aria-label="Remove file"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>
              {selectedFile && !/\.(txt|csv)$/i.test(selectedFile.name) && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Binary files (PDF/images) are stored securely; paste the OCR/invoice text below for extraction.
                </p>
              )}
            </div>

            {!isVendor && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 mb-3">
                <div className="space-y-1">
                  <Label>Link Purchase Order (optional)</Label>
                  <select
                    value={extractPoId}
                    onChange={(e) => setExtractPoId(e.target.value)}
                    className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-foreground"
                  >
                    <option value="">Auto-detect from text</option>
                    {(metaQuery.data?.purchaseOrders ?? []).map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.poNumber} ({formatINR(po.totalPaise, { decimals: false })})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Vendor Override (optional)</Label>
                  <select
                    value={extractVendorId}
                    onChange={(e) => setExtractVendorId(e.target.value)}
                    className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-foreground"
                  >
                    <option value="">Auto-detect from GSTIN / name</option>
                    {(metaQuery.data?.vendors ?? []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Invoice Text / OCR Content {selectedFile && /\.(txt|csv)$/i.test(selectedFile.name) ? '(auto-loaded)' : '*'}</Label>
              <Textarea
                rows={11}
                placeholder="Paste the invoice text or OCR output here (vendor name, GSTIN, invoice number, dates, PO reference, line items, and totals)..."
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setExtractOpen(false);
                  resetExtractModal();
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={
                  (!selectedFile && rawText.trim().length < 10) ||
                  (selectedFile !== null && !/\.(txt|csv)$/i.test(selectedFile.name) && rawText.trim().length < 10) ||
                  extractMutation.isPending
                }
                onClick={() => extractMutation.mutate()}
              >
                <Sparkles className="h-4 w-4" />
                {extractMutation.isPending ? 'Extracting...' : 'Extract & Run 3-Way Match'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Override Modal */}
      {overrideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-rose-300 bg-surface p-6 shadow-xl dark:border-rose-900">
            <h3 className="text-base font-semibold text-foreground flex items-center gap-2">
              <AlertOctagon className="h-4 w-4 text-rose-600" />
              Critical Duplicate Alert Override
            </h3>
            <p className="mt-1 text-xs text-muted">
              Provide an explicit audit reason to override the unresolved duplicate invoice block.
            </p>
            <Textarea
              className="mt-3"
              rows={3}
              placeholder="Enter audit justification for overriding this duplicate alert..."
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOverrideOpen(false)}>Cancel</Button>
              <Button
                variant="destructive"
                disabled={overrideReason.trim().length < 5 || approveMutation.isPending}
                onClick={() => approveMutation.mutate(overrideReason.trim())}
              >
                Override & Approve
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Mark Paid Modal */}
      {payOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-xl">
            <h3 className="text-base font-semibold text-foreground">Mark Invoice as Paid</h3>
            <p className="mt-1 text-xs text-muted">
              Records payment reference and updates department budget spent total.
            </p>
            <div className="mt-3 space-y-1">
              <Label>Payment Reference / UTR (optional)</Label>
              <Input
                placeholder="Auto-generated if blank"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPayOpen(false)}>Cancel</Button>
              <Button
                variant="success"
                disabled={markPaidMutation.isPending}
                onClick={() => markPaidMutation.mutate()}
              >
                Confirm Payment
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Open Dispute Modal */}
      {disputeOpen && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-xl">
            <h3 className="text-base font-semibold text-foreground">Open Dispute for {detail.invoice.invoiceNumber}</h3>
            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Dispute Type</Label>
                  <select
                    value={disputeType}
                    onChange={(e) => setDisputeType(e.target.value as typeof disputeType)}
                    className="flex h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs"
                  >
                    <option value="overcharge">Overcharge</option>
                    <option value="shortage">Shortage</option>
                    <option value="damage">Damage</option>
                    <option value="return">Return</option>
                    <option value="dispute">Dispute</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Claim Amount (₹)</Label>
                  <Input
                    type="number"
                    min={1}
                    value={disputeAmountRupees}
                    onChange={(e) => setDisputeAmountRupees(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Reason *</Label>
                <Textarea
                  rows={3}
                  placeholder="Describe overcharge, damage, or discrepancy..."
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDisputeOpen(false)}>Cancel</Button>
              <Button
                disabled={disputeReason.trim().length < 5 || openDisputeMutation.isPending}
                onClick={() => openDisputeMutation.mutate()}
              >
                Create Dispute Case
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
