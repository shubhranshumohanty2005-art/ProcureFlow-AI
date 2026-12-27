import { useState, useMemo, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  FileText,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_CATEGORIES } from '@shared/constants.ts';
import { formatINR, formatINRCompact, rupeesToPaise } from '@shared/money.ts';
import { api } from '@/lib/api';
import { cn, formatDateIN } from '@/lib/utils';
import { useAuth } from '@/app/AuthProvider';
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

interface ContractRow {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  title: string;
  contractNumber: string;
  category: string;
  status: string;
  startDate: string;
  endDate: string;
  renewalDate: string | null;
  noticePeriodDays: number;
  valuePaise: number;
  autoRenew: boolean;
  aiConfidence: number | null;
  daysUntilExpiry: number;
  isExpiringSoon: boolean;
  isExpired: boolean;
}

interface VendorLite {
  id: string;
  name: string;
  code: string;
  category: string;
}

interface ExtractedPreview {
  title: string | null;
  contractNumber: string | null;
  startDate: string | null;
  endDate: string | null;
  renewalDate: string | null;
  noticePeriodDays: number | null;
  autoRenew: boolean | null;
  valueRupees: number | null;
  keyTerms: string[];
  confidence: number;
}

const RENEWABLE_STATUSES = new Set(['active', 'expiring', 'expired']);

export function ContractsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canManage = ['admin', 'finance', 'manager'].includes(role);

  const [filter, setFilter] = useState<'all' | 'expiring' | 'active' | 'renewed' | 'expired'>('all');
  const [search, setSearch] = useState('');
  const [showExtractModal, setShowExtractModal] = useState(false);
  const [renewTarget, setRenewTarget] = useState<ContractRow | null>(null);
  const [renewMonths, setRenewMonths] = useState('12');
  const [renewValueRupees, setRenewValueRupees] = useState('');

  // Extractor modal state
  const [rawText, setRawText] = useState('');
  const [preview, setPreview] = useState<ExtractedPreview | null>(null);
  const [usedAi, setUsedAi] = useState(false);
  const [form, setForm] = useState({
    vendorId: '',
    title: '',
    contractNumber: '',
    category: 'Cloud & SaaS',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 365 * 86400 * 1000).toISOString().slice(0, 10),
    noticePeriodDays: '30',
    valueRupees: '',
    autoRenew: false,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowExtractModal(false);
        setRenewTarget(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const contractsQuery = useQuery({
    queryKey: ['sourcing', 'contracts', filter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (filter === 'expiring') qs.set('expiringSoon', 'true');
      else if (filter !== 'all') qs.set('status', filter);
      if (search.trim()) qs.set('search', search.trim());
      return api.get<ContractRow[]>(`/sourcing/contracts?${qs.toString()}`);
    },
  });

  const allContractsQuery = useQuery({
    queryKey: ['sourcing', 'contracts', 'all-summary'],
    queryFn: () => api.get<ContractRow[]>('/sourcing/contracts'),
  });

  const vendorsQuery = useQuery({
    queryKey: ['sourcing', 'vendors', 'lite'],
    queryFn: () => api.get<VendorLite[]>('/sourcing/vendors'),
    enabled: canManage,
  });

  const extractMutation = useMutation({
    mutationFn: () =>
      api.post<{ extracted: ExtractedPreview; usedAi: boolean; model: string }>(
        '/sourcing/contracts/extract',
        { rawText },
      ),
    onSuccess: (res) => {
      setPreview(res.extracted);
      setUsedAi(res.usedAi);
      setForm((prev) => ({
        ...prev,
        vendorId: prev.vendorId || vendorsQuery.data?.[0]?.id || '',
        title: res.extracted.title ?? prev.title,
        contractNumber: res.extracted.contractNumber ?? prev.contractNumber,
        startDate: res.extracted.startDate ?? prev.startDate,
        endDate: res.extracted.endDate ?? prev.endDate,
        noticePeriodDays: String(res.extracted.noticePeriodDays ?? 30),
        valueRupees:
          res.extracted.valueRupees !== null ? String(res.extracted.valueRupees) : prev.valueRupees,
        autoRenew: Boolean(res.extracted.autoRenew),
      }));
      toast.success(
        res.usedAi
          ? 'Contract details extracted with AI — review before saving'
          : 'Extracted via deterministic parser — review before saving',
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createContractMutation = useMutation({
    mutationFn: () => {
      if (form.endDate < form.startDate) {
        throw new Error('End date must be on or after the start date');
      }
      const parsedNotice = form.noticePeriodDays.trim() === '' ? 30 : Number(form.noticePeriodDays);
      return api.post('/sourcing/contracts', {
        vendorId: form.vendorId,
        title: form.title,
        contractNumber: form.contractNumber,
        category: form.category,
        startDate: form.startDate,
        endDate: form.endDate,
        renewalDate: form.endDate,
        noticePeriodDays: Number.isFinite(parsedNotice) ? parsedNotice : 30,
        valuePaise: rupeesToPaise(Number(form.valueRupees) || 0),
        autoRenew: form.autoRenew,
        rawText: rawText.trim().length >= 10 ? rawText.trim() : undefined,
      });
    },
    onSuccess: () => {
      toast.success('Contract saved to tracker');
      setShowExtractModal(false);
      setRawText('');
      setPreview(null);
      setUsedAi(false);
      void qc.invalidateQueries({ queryKey: ['sourcing', 'contracts'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const renewMutation = useMutation({
    mutationFn: () => {
      if (!renewTarget) throw new Error('No contract selected');
      return api.post(`/sourcing/contracts/${renewTarget.id}/renew`, {
        durationMonths: Number(renewMonths) || 12,
        newValuePaise: renewValueRupees ? rupeesToPaise(Number(renewValueRupees)) : undefined,
      });
    },
    onSuccess: () => {
      toast.success(`Renewed ${renewTarget?.contractNumber}`);
      setRenewTarget(null);
      void qc.invalidateQueries({ queryKey: ['sourcing', 'contracts'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const kpis = useMemo(() => {
    const list = allContractsQuery.data ?? [];
    const totalVal = list
      .filter((c) => c.status !== 'terminated')
      .reduce((s, c) => s + c.valuePaise, 0);
    const expiringSoon = list.filter((c) => c.isExpiringSoon).length;
    const autoRenew = list.filter((c) => c.autoRenew).length;
    const expired = list.filter((c) => c.isExpired).length;
    return { total: list.length, totalVal, expiringSoon, autoRenew, expired };
  }, [allContractsQuery.data]);

  const openExtractorModal = () => {
    setForm({
      vendorId: vendorsQuery.data?.[0]?.id ?? '',
      title: '',
      contractNumber: '',
      category: 'Cloud & SaaS',
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 365 * 86400 * 1000).toISOString().slice(0, 10),
      noticePeriodDays: '30',
      valueRupees: '',
      autoRenew: false,
    });
    setRawText('');
    setPreview(null);
    setUsedAi(false);
    setShowExtractModal(true);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contract Tracker"
        description="Track supplier MSAs, monitor 30-day renewal countdowns, and extract key dates & values with AI."
        actions={
          canManage ? (
            <Button onClick={openExtractorModal}>
              <Sparkles className="h-4 w-4" />
              Extract / Add Contract
            </Button>
          ) : undefined
        }
      />

      {/* KPIs */}
      <DraggableKpiGrid
        storageKey="pf_kpi_contracts"
        items={[
          {
            id: 'ct_value',
            label: 'Active Contract Value',
            value: formatINRCompact(kpis.totalVal),
            sublabel: `${kpis.total} tracked agreements`,
            icon: <FileText className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'ct_expiring',
            label: 'Expiring ≤ 30 Days',
            value: String(kpis.expiringSoon),
            sublabel: 'Renewal action recommended',
            icon: <CalendarClock className="h-4 w-4" />,
            tone: kpis.expiringSoon > 0 ? 'warning' : 'success',
          },
          {
            id: 'ct_autorenew',
            label: 'Auto-Renew Enabled',
            value: String(kpis.autoRenew),
            sublabel: 'Verify notice periods early',
            icon: <RefreshCw className="h-4 w-4" />,
            tone: 'default',
          },
          {
            id: 'ct_expired',
            label: 'Expired',
            value: String(kpis.expired),
            sublabel: 'Requires renewal or close',
            icon: <AlertTriangle className="h-4 w-4" />,
            tone: kpis.expired > 0 ? 'danger' : 'default',
          },
        ]}
      />

      {/* Filter Bar */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All'],
                ['expiring', 'Expiring ≤30d'],
                ['active', 'Active'],
                ['renewed', 'Renewed'],
                ['expired', 'Expired'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                  filter === key
                    ? 'bg-[#4F46E5] text-white'
                    : 'bg-surface-muted text-muted hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, number, vendor..."
              className="pl-8"
            />
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      {contractsQuery.isLoading ? (
        <LoadingState rows={5} />
      ) : contractsQuery.isError ? (
        <ErrorState
          message={(contractsQuery.error as Error).message}
          onRetry={() => contractsQuery.refetch()}
        />
      ) : !contractsQuery.data || contractsQuery.data.length === 0 ? (
        <EmptyState
          title="No contracts match these filters"
          description="Paste a contract snippet into the AI Extractor to track renewal dates and values automatically."
          action={
            canManage ? (
              <Button size="sm" onClick={openExtractorModal}>
                <Sparkles className="h-4 w-4" /> Extract / Add Contract
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <th className="px-4 py-3">Contract</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3">Term</th>
                  <th className="px-4 py-3">Expiry Countdown</th>
                  <th className="px-4 py-3">Auto-Renew</th>
                  <th className="px-4 py-3 text-right">Value</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {contractsQuery.data.map((cnt) => (
                  <tr key={cnt.id} className="transition-colors hover:bg-surface-muted/30">
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{cnt.title}</div>
                      <div className="flex items-center gap-2 text-xs tabular-nums text-muted">
                        <span>{cnt.contractNumber}</span>
                        <span>·</span>
                        <span>{cnt.category}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-foreground">
                      {cnt.vendorName}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-muted">
                      {formatDateIN(cnt.startDate)} → {formatDateIN(cnt.endDate)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          cnt.isExpired
                            ? 'danger'
                            : cnt.isExpiringSoon
                              ? 'warning'
                              : cnt.daysUntilExpiry <= 60
                                ? 'brand'
                                : 'success'
                        }
                      >
                        {cnt.isExpired
                          ? `Expired ${Math.abs(cnt.daysUntilExpiry)}d ago`
                          : `${cnt.daysUntilExpiry}d left`}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {cnt.autoRenew ? (
                        <span className="font-medium text-emerald-600 dark:text-emerald-400">
                          Yes ({cnt.noticePeriodDays}d notice)
                        </span>
                      ) : (
                        <span>Manual ({cnt.noticePeriodDays}d)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-foreground">
                      {formatINR(cnt.valuePaise, { decimals: false })}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canManage && RENEWABLE_STATUSES.has(cnt.status) ? (
                        <Button
                          size="sm"
                          variant={cnt.isExpiringSoon || cnt.isExpired ? 'default' : 'outline'}
                          onClick={() => {
                            setRenewTarget(cnt);
                            setRenewMonths('12');
                            setRenewValueRupees(String(Math.round(cnt.valuePaise / 100)));
                          }}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Renew
                        </Button>
                      ) : (
                        <Badge status={cnt.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* AI Contract Text Extractor Modal */}
      {showExtractModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <Sparkles className="h-4 w-4 text-[#4F46E5]" />
                  AI Contract Text Extractor
                </h2>
                <p className="text-xs text-muted">
                  Paste contract text to auto-extract dates, contract number, and value — review &amp; save.
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setShowExtractModal(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <form
              className="space-y-4 p-6"
              onSubmit={(e) => {
                e.preventDefault();
                createContractMutation.mutate();
              }}
            >
              {/* Step 1: Paste text */}
              <div className="space-y-2">
                <Label>Paste Contract Text (optional)</Label>
                <Textarea
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Paste real contract text here (effective/expiry dates, contract number, annual value, notice period)..."
                  className="min-h-[110px]"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted">
                    {preview
                      ? `${usedAi ? 'Extracted via Workers AI' : 'Extracted via regex fallback'} · Confidence ${Math.round(preview.confidence * 100)}%`
                      : 'Uses Workers AI with deterministic regex fallback'}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={rawText.trim().length < 10 || extractMutation.isPending}
                    onClick={() => extractMutation.mutate()}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#4F46E5]" />
                    {extractMutation.isPending ? 'Extracting...' : 'Extract with AI'}
                  </Button>
                </div>
              </div>

              {preview && preview.keyTerms.length > 0 && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/30">
                  <p className="font-semibold text-indigo-900 dark:text-indigo-200">
                    Detected Key Terms
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {preview.keyTerms.map((term, i) => (
                      <Badge key={i} variant="brand">
                        {term}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Step 2: Review & Edit extracted metadata */}
              <div className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Vendor *</Label>
                  <select
                    required
                    value={form.vendorId}
                    onChange={(e) => setForm({ ...form, vendorId: e.target.value })}
                    className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    <option value="">Select vendor...</option>
                    {(vendorsQuery.data ?? []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Category *</Label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {DEFAULT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <Label>Contract Title *</Label>
                  <Input
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="Enter contract title"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Contract Number *</Label>
                  <Input
                    required
                    value={form.contractNumber}
                    onChange={(e) => setForm({ ...form, contractNumber: e.target.value })}
                    placeholder="Enter contract number"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Contract Value (₹) *</Label>
                  <Input
                    required
                    type="number"
                    min={0}
                    value={form.valueRupees}
                    onChange={(e) => setForm({ ...form, valueRupees: e.target.value })}
                    placeholder="Enter value in INR"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Start Date *</Label>
                  <Input
                    required
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>End Date *</Label>
                  <Input
                    required
                    type="date"
                    value={form.endDate}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Notice Period (Days)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={365}
                    value={form.noticePeriodDays}
                    onChange={(e) => setForm({ ...form, noticePeriodDays: e.target.value })}
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                    <input
                      type="checkbox"
                      checked={form.autoRenew}
                      onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })}
                      className="h-4 w-4 rounded border-border accent-[#4F46E5]"
                    />
                    Auto-renew enabled
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button type="button" variant="outline" onClick={() => setShowExtractModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createContractMutation.isPending}>
                  {createContractMutation.isPending ? 'Saving...' : 'Save Contract'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Renew Contract Modal */}
      {renewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-foreground">Renew Contract</h2>
                <p className="text-xs text-muted">
                  {renewTarget.contractNumber} · {renewTarget.vendorName}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setRenewTarget(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <form
              className="space-y-4 p-6"
              onSubmit={(e) => {
                e.preventDefault();
                renewMutation.mutate();
              }}
            >
              <div className="rounded-lg bg-surface-muted/60 p-3 text-xs text-muted">
                Current end date:{' '}
                <strong className="tabular-nums text-foreground">
                  {formatDateIN(renewTarget.endDate)}
                </strong>
              </div>
              <div className="space-y-1">
                <Label>Extension Duration (Months)</Label>
                <Input
                  required
                  type="number"
                  min={1}
                  max={60}
                  value={renewMonths}
                  onChange={(e) => setRenewMonths(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Renewed Contract Value (₹)</Label>
                <Input
                  type="number"
                  min={0}
                  value={renewValueRupees}
                  onChange={(e) => setRenewValueRupees(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setRenewTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={renewMutation.isPending}>
                  {renewMutation.isPending ? 'Renewing...' : 'Confirm Renewal'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
