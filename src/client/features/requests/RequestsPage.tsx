import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_CATEGORIES, PRIORITIES, PR_STATUSES } from '@shared/constants.ts';
import { formatINR, formatINRCompact, rupeesToPaise } from '@shared/money.ts';
import { useAuth } from '@/app/AuthProvider';
import { api, ApiClientError } from '@/lib/api';
import { cn, formatDateIN, formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';

interface Department {
  id: string;
  name: string;
  code: string;
}

interface DuplicateMatch {
  sourceType: 'active_pr' | 'open_po' | 'spare_inventory';
  entityId: string;
  reference: string;
  itemName: string;
  sku: string | null;
  departmentName: string | null;
  quantity: number;
  status: string;
  matchType: 'exact_sku' | 'exact_name' | 'similar_name';
  score: number;
  reason: string;
  amountPaise?: number;
  warehouseLocation?: string | null;
}

interface DuplicateWarning {
  hasWarning: boolean;
  matchCount: number;
  summary: string;
  matches: DuplicateMatch[];
}

interface PrRow {
  id: string;
  prNumber: string;
  requesterId: string;
  requesterName: string;
  departmentId: string;
  departmentName: string;
  departmentCode: string | null;
  category: string;
  title: string;
  priority: string;
  estimatedTotalPaise: number;
  neededByDate: string | null;
  status: string;
  source: string;
  currentApproverName: string | null;
  itemCount: number;
  hasDuplicateWarning: boolean;
  duplicateWarning: DuplicateWarning | null;
  createdAt: string;
}

interface PrDetail extends PrRow {
  description: string | null;
  justification: string | null;
  rejectionReason: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  items: {
    id: string;
    itemName: string;
    sku: string | null;
    description: string | null;
    category: string;
    quantity: number;
    unit: string;
    estimatedUnitPricePaise: number;
    estimatedTotalPaise: number;
  }[];
  approvalSteps: {
    id: string;
    stepOrder: number;
    approverId: string;
    approverName: string;
    approverRole: string;
    status: string;
    decisionAt: string | null;
    comment: string | null;
    channel: string;
    createdAt: string;
  }[];
  auditHistory: {
    id: string;
    action: string;
    actorName: string;
    actorRole: string;
    summary: string;
    createdAt: string;
  }[];
}

const formSchema = z.object({
  title: z.string().trim().min(3, 'Enter a concise title (min 3 chars)').max(200),
  departmentId: z.string().min(1, 'Select a department'),
  category: z.string().min(1, 'Select a category'),
  priority: z.enum(PRIORITIES),
  neededByDate: z.string().optional(),
  description: z.string().max(2000).optional(),
  justification: z.string().max(1000).optional(),
  items: z
    .array(
      z.object({
        itemName: z.string().trim().min(1, 'Item name required'),
        sku: z.string().max(64).optional(),
        category: z.string().min(1),
        quantity: z.number().int().positive('Must be >= 1'),
        unit: z.string().trim().min(1, 'Unit required'),
        estimatedUnitPriceRupees: z.number().nonnegative('Must be >= 0'),
      }),
    )
    .min(1, 'Add at least one line item'),
});

type CreatePrFormValues = z.infer<typeof formSchema>;

const selectClass =
  'flex h-9 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-foreground transition-colors focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20';

export function RequestsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedPrId, setSelectedPrId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const departmentsQuery = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get<Department[]>('/org/departments'),
  });

  const requestsQuery = useQuery({
    queryKey: ['procurement', 'requests', statusFilter, departmentFilter, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (departmentFilter !== 'all') params.set('departmentId', departmentFilter);
      if (search.trim()) params.set('search', search.trim());
      const qs = params.toString();
      return api.get<PrRow[]>(`/procurement/requests${qs ? `?${qs}` : ''}`);
    },
  });

  const allRequestsQuery = useQuery({
    queryKey: ['procurement', 'requests', 'all', 'all', ''],
    queryFn: () => api.get<PrRow[]>('/procurement/requests'),
  });

  const kpis = useMemo(() => {
    const rows = allRequestsQuery.data ?? [];
    const totalValuePaise = rows
      .filter((r) => r.status !== 'cancelled' && r.status !== 'rejected')
      .reduce((acc, r) => acc + r.estimatedTotalPaise, 0);
    const pendingCount = rows.filter((r) => r.status === 'pending_approval').length;
    const approvedCount = rows.filter((r) =>
      ['approved', 'rfq_sent', 'ordered', 'completed'].includes(r.status),
    ).length;
    const duplicateCount = rows.filter((r) => r.hasDuplicateWarning).length;
    return { total: rows.length, totalValuePaise, pendingCount, approvedCount, duplicateCount };
  }, [allRequestsQuery.data]);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['procurement', 'requests'] });
    void qc.invalidateQueries({ queryKey: ['procurement', 'approvals'] });
    void qc.invalidateQueries({ queryKey: ['procurement', 'budgets'] });
    void qc.invalidateQueries({ queryKey: ['procurement', 'bottlenecks'] });
  };

  const rows = requestsQuery.data ?? [];
  const departments = departmentsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase Requests"
        description="Create, submit, and track requests with live duplicate detection and multi-step approval routing."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Request
          </Button>
        }
      />

      {/* KPI Row */}
      <DraggableKpiGrid
        storageKey="pf_kpi_requests"
        items={[
          {
            id: 'pr_total',
            label: 'Total Requested Value',
            value: formatINRCompact(kpis.totalValuePaise),
            sublabel: `${kpis.total} total requests`,
            icon: <FileText className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'pr_pending',
            label: 'Pending Approval',
            value: String(kpis.pendingCount),
            sublabel: 'Awaiting approver action',
            icon: <Clock className="h-4 w-4" />,
            tone: kpis.pendingCount > 0 ? 'warning' : 'default',
          },
          {
            id: 'pr_approved',
            label: 'Approved & Active',
            value: String(kpis.approvedCount),
            sublabel: 'Ready for RFQ or PO',
            icon: <CheckCircle2 className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'pr_dup',
            label: 'Duplicate Warnings',
            value: String(kpis.duplicateCount),
            sublabel: 'Matched PRs, POs, or spare stock',
            icon: <AlertTriangle className="h-4 w-4" />,
            tone: kpis.duplicateCount > 0 ? 'danger' : 'default',
          },
        ]}
      />

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by PR number, title, requester, category..."
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className={cn(selectClass, 'w-auto min-w-[160px]')}
                aria-label="Filter by status"
              >
                <option value="all">All statuses</option>
                {PR_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className={cn(selectClass, 'w-auto min-w-[160px]')}
                aria-label="Filter by department"
              >
                <option value="all">All departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      {requestsQuery.isLoading ? (
        <LoadingState rows={6} />
      ) : requestsQuery.isError ? (
        <ErrorState
          message={
            requestsQuery.error instanceof Error
              ? requestsQuery.error.message
              : 'Failed to load purchase requests.'
          }
          onRetry={() => void requestsQuery.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No purchase requests found"
          description={
            search || statusFilter !== 'all' || departmentFilter !== 'all'
              ? 'Try adjusting your filters or search terms.'
              : 'Create your first purchase request to kick off the approval workflow.'
          }
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Create Request
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-muted/60 text-xs font-medium text-muted">
                  <th className="px-4 py-3">Request</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Requester</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((pr) => (
                  <tr
                    key={pr.id}
                    onClick={() => setSelectedPrId(pr.id)}
                    className="cursor-pointer transition-colors hover:bg-surface-muted/50"
                  >
                    <td className="px-4 py-3.5">
                      <div className="flex items-start gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[#4F46E5] dark:text-indigo-400">
                              {pr.prNumber}
                            </span>
                            {pr.hasDuplicateWarning && (
                              <span
                                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                                title={pr.duplicateWarning?.summary}
                              >
                                <AlertTriangle className="h-3 w-3" />
                                Duplicate?
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 font-medium text-foreground">{pr.title}</p>
                          <p className="text-xs text-muted">
                            {pr.category} · {pr.itemCount} item{pr.itemCount === 1 ? '' : 's'}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-foreground">{pr.departmentName}</td>
                    <td className="px-4 py-3.5 text-muted">{pr.requesterName}</td>
                    <td className="px-4 py-3.5">
                      <Badge status={pr.status} />
                      {pr.currentApproverName && pr.status === 'pending_approval' && (
                        <p className="mt-1 text-[11px] text-muted">
                          With {pr.currentApproverName}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge status={pr.priority} />
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-foreground">
                      {formatINR(pr.estimatedTotalPaise)}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-muted whitespace-nowrap">
                      {formatRelativeTime(pr.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {createOpen && (
        <CreatePrDrawer
          departments={departments}
          defaultDepartmentId={user?.activeOrg?.departmentId ?? departments[0]?.id ?? ''}
          onClose={() => setCreateOpen(false)}
          onCreated={(prId) => {
            setCreateOpen(false);
            setSelectedPrId(prId);
            invalidateAll();
          }}
        />
      )}

      {selectedPrId && (
        <PrDetailDrawer
          prId={selectedPrId}
          currentUserId={user?.id ?? ''}
          currentRole={user?.activeOrg?.role ?? 'employee'}
          onClose={() => setSelectedPrId(null)}
          onMutated={invalidateAll}
        />
      )}
    </div>
  );
}

function CreatePrDrawer({
  departments,
  defaultDepartmentId,
  onClose,
  onCreated,
}: {
  departments: Department[];
  defaultDepartmentId: string;
  onClose: () => void;
  onCreated: (prId: string) => void;
}) {
  const submitImmediatelyRef = useRef(true);
  const [dupResult, setDupResult] = useState<DuplicateWarning | null>(null);
  const [dupChecking, setDupChecking] = useState(false);

  const form = useForm<CreatePrFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      departmentId: defaultDepartmentId,
      category: DEFAULT_CATEGORIES[0],
      priority: 'medium',
      neededByDate: '',
      description: '',
      justification: '',
      items: [
        {
          itemName: '',
          sku: '',
          category: DEFAULT_CATEGORIES[0],
          quantity: 1,
          unit: 'units',
          estimatedUnitPriceRupees: 0,
        },
      ],
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  const watchedItems = form.watch('items');
  const watchedDept = form.watch('departmentId');
  const watchedCategory = form.watch('category');

  // Sync department default once departments finish loading
  useEffect(() => {
    if (!form.getValues('departmentId') && defaultDepartmentId) {
      form.setValue('departmentId', defaultDepartmentId, { shouldValidate: true });
    }
  }, [defaultDepartmentId, form]);

  const firstItemName = watchedItems[0]?.itemName ?? '';
  const firstItemSku = watchedItems[0]?.sku ?? '';

  // Live debounced duplicate detection
  useEffect(() => {
    const qName = firstItemName.trim();
    const qSku = firstItemSku.trim();
    if (qName.length < 3 && qSku.length < 2) {
      setDupResult(null);
      return;
    }

    const timer = setTimeout(() => {
      setDupChecking(true);
      const params = new URLSearchParams();
      if (qName) params.set('itemName', qName);
      if (qSku) params.set('sku', qSku);
      if (watchedCategory) params.set('category', watchedCategory);
      if (watchedDept) params.set('departmentId', watchedDept);
      api
        .get<DuplicateWarning>(`/procurement/requests/check-duplicates?${params.toString()}`)
        .then((res) => setDupResult(res))
        .catch(() => setDupResult(null))
        .finally(() => setDupChecking(false));
    }, 350);

    return () => clearTimeout(timer);
  }, [firstItemName, firstItemSku, watchedCategory, watchedDept]);

  const computedTotalPaise = watchedItems.reduce((sum, it) => {
    const qty = Number(it.quantity) || 0;
    const pricePaise = rupeesToPaise(Number(it.estimatedUnitPriceRupees) || 0);
    return sum + qty * pricePaise;
  }, 0);

  const createMutation = useMutation({
    mutationFn: async (values: CreatePrFormValues) => {
      const shouldSubmit = submitImmediatelyRef.current;
      return api.post<{ id: string; prNumber: string; status: string }>('/procurement/requests', {
        departmentId: values.departmentId,
        category: values.category,
        title: values.title,
        description: values.description || null,
        justification: values.justification || null,
        priority: values.priority,
        neededByDate: values.neededByDate || null,
        source: 'web',
        submitImmediately: shouldSubmit,
        items: values.items.map((it) => ({
          itemName: it.itemName,
          sku: it.sku || null,
          category: it.category || values.category,
          quantity: Number(it.quantity),
          unit: it.unit || 'units',
          estimatedUnitPricePaise: rupeesToPaise(Number(it.estimatedUnitPriceRupees)),
        })),
      });
    },
    onSuccess: (data) => {
      toast.success(
        data.status === 'pending_approval'
          ? `${data.prNumber} submitted for approval`
          : `${data.prNumber} saved as draft`,
      );
      onCreated(data.id);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to create purchase request');
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onSubmit = form.handleSubmit((values) => {
    createMutation.mutate(values);
  });

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-slate-950/50 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New Purchase Request"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-foreground">New Purchase Request</h2>
            <p className="text-xs text-muted">
              Totals are verified server-side in integer paise. Live duplicate checks run automatically.
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close drawer">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={onSubmit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* Live Duplicate Detector Banner */}
            {dupChecking && (
              <div className="rounded-lg border border-border bg-surface-muted/60 px-3.5 py-2.5 text-xs text-muted">
                Checking active requests, open POs, and spare inventory...
              </div>
            )}
            {dupResult?.hasWarning && (
              <div className="rounded-xl border border-amber-300/80 bg-amber-50/90 p-4 dark:border-amber-800 dark:bg-amber-950/40">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="flex-1">
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      {dupResult.summary}
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {dupResult.matches.slice(0, 4).map((m) => (
                        <li
                          key={`${m.sourceType}-${m.entityId}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/70 px-2.5 py-1.5 text-xs dark:bg-slate-900/50"
                        >
                          <span className="font-medium text-foreground">
                            {m.reference} · {m.itemName}
                          </span>
                          <span className="text-muted">{m.reason}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="pr-title">Request Title *</Label>
                <Input
                  id="pr-title"
                  placeholder="e.g. Q1 Laptops for Backend Engineering"
                  {...form.register('title')}
                />
                {form.formState.errors.title && (
                  <p className="text-xs text-rose-600">{form.formState.errors.title.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pr-dept">Department *</Label>
                <select id="pr-dept" className={selectClass} {...form.register('departmentId')}>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                {form.formState.errors.departmentId && (
                  <p className="text-xs text-rose-600">{form.formState.errors.departmentId.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pr-category">Category *</Label>
                <select id="pr-category" className={selectClass} {...form.register('category')}>
                  {DEFAULT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pr-priority">Priority</Label>
                <select id="pr-priority" className={selectClass} {...form.register('priority')}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p.charAt(0).toUpperCase() + p.slice(1)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pr-date">Needed By</Label>
                <Input id="pr-date" type="date" {...form.register('neededByDate')} />
              </div>
            </div>

            {/* Line Items */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-muted" />
                  <h3 className="text-sm font-semibold text-foreground">Line Items</h3>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    append({
                      itemName: '',
                      sku: '',
                      category: watchedCategory || DEFAULT_CATEGORIES[0],
                      quantity: 1,
                      unit: 'units',
                      estimatedUnitPriceRupees: 0,
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Item
                </Button>
              </div>

              <div className="space-y-3">
                {fields.map((field, idx) => {
                  const row = watchedItems[idx];
                  const linePaise =
                    (Number(row?.quantity) || 0) *
                    rupeesToPaise(Number(row?.estimatedUnitPriceRupees) || 0);
                  return (
                    <div
                      key={field.id}
                      className="rounded-xl border border-border bg-surface-muted/30 p-3.5"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <div className="sm:col-span-6 space-y-1">
                          <Label>Item Name *</Label>
                          <Input
                            placeholder="e.g. Dell UltraSharp 27 Monitor"
                            {...form.register(`items.${idx}.itemName`)}
                          />
                          {form.formState.errors.items?.[idx]?.itemName && (
                            <p className="text-xs text-rose-600">
                              {form.formState.errors.items[idx]?.itemName?.message}
                            </p>
                          )}
                        </div>
                        <div className="sm:col-span-3 space-y-1">
                          <Label>SKU (optional)</Label>
                          <Input
                            placeholder="DEL-U2723"
                            {...form.register(`items.${idx}.sku`)}
                          />
                        </div>
                        <div className="sm:col-span-3 space-y-1">
                          <Label>Unit</Label>
                          <Input placeholder="units" {...form.register(`items.${idx}.unit`)} />
                        </div>
                        <div className="sm:col-span-3 space-y-1">
                          <Label>Qty *</Label>
                          <Input
                            type="number"
                            min={1}
                            step={1}
                            {...form.register(`items.${idx}.quantity`, { valueAsNumber: true })}
                          />
                          {form.formState.errors.items?.[idx]?.quantity && (
                            <p className="text-xs text-rose-600">
                              {form.formState.errors.items[idx]?.quantity?.message}
                            </p>
                          )}
                        </div>
                        <div className="sm:col-span-5 space-y-1">
                          <Label>Est. Unit Price (INR) *</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            {...form.register(`items.${idx}.estimatedUnitPriceRupees`, { valueAsNumber: true })}
                          />
                          {form.formState.errors.items?.[idx]?.estimatedUnitPriceRupees && (
                            <p className="text-xs text-rose-600">
                              {form.formState.errors.items[idx]?.estimatedUnitPriceRupees?.message}
                            </p>
                          )}
                        </div>
                        <div className="sm:col-span-4 flex items-end justify-between gap-2 pb-1">
                          <div>
                            <p className="text-[11px] text-muted">Line total</p>
                            <p className="text-sm font-semibold tabular-nums text-foreground">
                              {formatINR(linePaise)}
                            </p>
                          </div>
                          {fields.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => remove(idx)}
                              aria-label="Remove item"
                            >
                              <Trash2 className="h-4 w-4 text-rose-500" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pr-justification">Business Justification</Label>
              <Textarea
                id="pr-justification"
                placeholder="Explain why this purchase is needed and its expected impact..."
                {...form.register('justification')}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pr-desc">Notes / Specifications</Label>
              <Textarea
                id="pr-desc"
                placeholder="Vendor preferences, technical specs, or delivery notes..."
                {...form.register('description')}
              />
            </div>
          </div>

          <div className="border-t border-border bg-surface-muted/40 px-6 py-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs text-muted">Estimated Total</p>
                <p className="text-xl font-bold tabular-nums text-foreground">
                  {formatINR(computedTotalPaise)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={createMutation.isPending}
                  onClick={onClose}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={createMutation.isPending}
                  onClick={() => {
                    submitImmediatelyRef.current = false;
                  }}
                >
                  Save Draft
                </Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending}
                  onClick={() => {
                    submitImmediatelyRef.current = true;
                  }}
                >
                  <Send className="h-4 w-4" />
                  {createMutation.isPending ? 'Submitting...' : 'Submit for Approval'}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function PrDetailDrawer({
  prId,
  currentUserId,
  currentRole,
  onClose,
  onMutated,
}: {
  prId: string;
  currentUserId: string;
  currentRole: string;
  onClose: () => void;
  onMutated: () => void;
}) {
  const [comment, setComment] = useState('');

  const detailQuery = useQuery({
    queryKey: ['procurement', 'request', prId],
    queryFn: () => api.get<PrDetail>(`/procurement/requests/${prId}`),
  });

  const submitMutation = useMutation({
    mutationFn: () => api.post(`/procurement/requests/${prId}/submit`),
    onSuccess: () => {
      toast.success('Request submitted for approval');
      void detailQuery.refetch();
      onMutated();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Submit failed'),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.post(`/procurement/requests/${prId}/cancel`),
    onSuccess: () => {
      toast.success('Request cancelled');
      void detailQuery.refetch();
      onMutated();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Cancel failed'),
  });

  const decisionMutation = useMutation({
    mutationFn: (decision: 'approved' | 'rejected') =>
      api.post(`/procurement/requests/${prId}/decision`, {
        decision,
        comment: comment.trim() || undefined,
      }),
    onSuccess: (_, decision) => {
      toast.success(`Request ${decision}`);
      setComment('');
      void detailQuery.refetch();
      onMutated();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Decision failed'),
  });

  const pr = detailQuery.data;
  const isSelf = pr ? pr.requesterId === currentUserId : false;
  const activePendingStep = pr?.approvalSteps.find((s) => s.status === 'pending');
  const canApproveRole =
    activePendingStep &&
    (currentRole === 'admin' ||
      activePendingStep.approverId === currentUserId ||
      activePendingStep.approverRole === currentRole);

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-slate-950/50 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Purchase Request Details"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            {pr ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#4F46E5] dark:text-indigo-400">
                    {pr.prNumber}
                  </span>
                  <Badge status={pr.status} />
                  <Badge status={pr.priority} />
                </div>
                <h2 className="mt-1 text-lg font-semibold text-foreground">{pr.title}</h2>
              </>
            ) : (
              <h2 className="text-lg font-semibold text-foreground">Request Details</h2>
            )}
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close drawer">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {detailQuery.isLoading ? (
            <LoadingState rows={4} />
          ) : detailQuery.isError || !pr ? (
            <ErrorState message="Unable to load request details." onRetry={() => void detailQuery.refetch()} />
          ) : (
            <>
              {/* Metadata grid */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-surface-muted/40 p-4 sm:grid-cols-4">
                <div>
                  <p className="text-[11px] text-muted">Total Amount</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums text-foreground">
                    {formatINR(pr.estimatedTotalPaise)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted">Department</p>
                  <p className="mt-0.5 text-sm font-medium text-foreground">{pr.departmentName}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted">Requester</p>
                  <p className="mt-0.5 text-sm font-medium text-foreground">{pr.requesterName}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted">Needed By</p>
                  <p className="mt-0.5 text-sm font-medium text-foreground">
                    {formatDateIN(pr.neededByDate)}
                  </p>
                </div>
              </div>

              {/* Duplicate Warning */}
              {pr.duplicateWarning?.hasWarning && (
                <div className="rounded-xl border border-amber-300/80 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="flex-1">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        {pr.duplicateWarning.summary}
                      </p>
                      <div className="mt-2 space-y-1.5">
                        {pr.duplicateWarning.matches.map((m) => (
                          <div
                            key={`${m.sourceType}-${m.entityId}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/75 px-2.5 py-1.5 text-xs dark:bg-slate-900/50"
                          >
                            <span className="font-medium text-foreground">
                              {m.reference} — {m.itemName}
                            </span>
                            <span className="text-muted">{m.reason}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Justification / Notes */}
              {(pr.justification || pr.description) && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Context & Justification
                  </h3>
                  <div className="space-y-2 rounded-xl border border-border p-4 text-sm text-foreground">
                    {pr.justification && <p>{pr.justification}</p>}
                    {pr.description && <p className="text-muted">{pr.description}</p>}
                  </div>
                </div>
              )}

              {/* Line Items */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Line Items ({pr.items.length})
                </h3>
                <div className="overflow-hidden rounded-xl border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-surface-muted/60 text-muted">
                      <tr>
                        <th className="px-3 py-2">Item</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Unit Price</th>
                        <th className="px-3 py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {pr.items.map((it) => (
                        <tr key={it.id}>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-foreground">{it.itemName}</p>
                            {it.sku && (
                              <p className="font-mono text-[11px] text-muted">{it.sku}</p>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                            {it.quantity} {it.unit}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-muted">
                            {formatINR(it.estimatedUnitPricePaise)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-foreground">
                            {formatINR(it.estimatedTotalPaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Approval Timeline */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Approval Timeline
                </h3>
                {pr.approvalSteps.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted">
                    No approval steps yet. Submit this request to route it via approval rules.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {pr.approvalSteps.map((step) => (
                      <div
                        key={step.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-border p-3.5"
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={cn(
                              'mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold',
                              step.status === 'approved'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                : step.status === 'rejected'
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                  : step.status === 'pending'
                                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                            )}
                          >
                            {step.stepOrder}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-foreground">
                                {step.approverName}
                              </span>
                              <Badge variant="outline">{step.approverRole}</Badge>
                              <Badge status={step.status} />
                            </div>
                            <p className="mt-0.5 text-[11px] text-muted">
                              Channel: {step.channel} ·{' '}
                              {step.decisionAt
                                ? `Decided ${formatRelativeTime(step.decisionAt)}`
                                : `Assigned ${formatRelativeTime(step.createdAt)}`}
                            </p>
                            {step.comment && (
                              <p className="mt-1.5 rounded-md bg-surface-muted px-2.5 py-1.5 text-xs text-foreground">
                                “{step.comment}”
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Inline Approval Decision Box */}
              {pr.status === 'pending_approval' && activePendingStep && (
                <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-3">
                  {isSelf ? (
                    <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      Self-approval is strictly blocked. Another authorized approver must decide.
                    </div>
                  ) : canApproveRole ? (
                    <>
                      <Label htmlFor="pr-decision-comment">Approval / Rejection Comment</Label>
                      <Textarea
                        id="pr-decision-comment"
                        placeholder="Optional note recorded in the immutable audit trail..."
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          variant="success"
                          size="sm"
                          disabled={decisionMutation.isPending}
                          onClick={() => decisionMutation.mutate('approved')}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Approve
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={decisionMutation.isPending}
                          onClick={() => decisionMutation.mutate('rejected')}
                        >
                          <XCircle className="h-4 w-4" />
                          Reject
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted">
                      Waiting for {activePendingStep.approverName} ({activePendingStep.approverRole}).
                    </p>
                  )}
                </div>
              )}

              {/* Audit History */}
              {pr.auditHistory.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Audit History
                  </h3>
                  <div className="space-y-2 rounded-xl border border-border p-4">
                    {pr.auditHistory.map((a) => (
                      <div key={a.id} className="flex items-start justify-between gap-3 text-xs">
                        <div>
                          <span className="font-medium text-foreground">{a.actorName}</span>{' '}
                          <span className="text-muted">({a.actorRole})</span>
                          <p className="text-muted">{a.summary}</p>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted">
                          {formatRelativeTime(a.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer actions */}
        {pr && (
          <div className="flex items-center justify-between border-t border-border bg-surface-muted/40 px-6 py-3.5">
            <div>
              {['draft', 'pending_approval', 'approved', 'rfq_sent'].includes(pr.status) &&
                (isSelf || ['admin', 'manager', 'finance'].includes(currentRole)) && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={cancelMutation.isPending}
                    onClick={() => cancelMutation.mutate()}
                  >
                    Cancel Request
                  </Button>
                )}
            </div>
            <div className="flex items-center gap-2">
              {pr.status === 'draft' &&
                (isSelf || ['admin', 'manager', 'finance'].includes(currentRole)) && (
                  <Button
                    size="sm"
                    disabled={submitMutation.isPending}
                    onClick={() => submitMutation.mutate()}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {submitMutation.isPending ? 'Submitting...' : 'Submit for Approval'}
                  </Button>
                )}
              <Button variant="ghost" size="sm" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
