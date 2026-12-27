import { useState, useMemo, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  Landmark,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  X,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { DEFAULT_CATEGORIES, RISK_LEVELS } from '@shared/constants.ts';
import { formatINR, formatINRCompact } from '@shared/money.ts';
import { api } from '@/lib/api';
import { cn, formatDateIN, formatRelativeTime } from '@/lib/utils';
import { useAuth } from '@/app/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';

interface VendorRow {
  id: string;
  code: string;
  name: string;
  contactName: string;
  email: string;
  phone: string | null;
  gstin: string | null;
  category: string;
  bankAccountHolder: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankName: string | null;
  bankVerified: boolean;
  bankChangedAt: string | null;
  paymentTermsDays: number;
  earlyPayDiscountPct: number;
  earlyPayDays: number;
  qualityScore?: number;
  deliveryScore?: number;
  priceScore?: number;
  riskScore?: number;
  riskLevel?: string;
  onTimeRatePct?: number;
  invoiceErrorRatePct?: number;
  avgLeadDays?: number;
  status: string;
}

interface BankChange {
  id: string;
  oldAccountMasked: string | null;
  newAccountMasked: string;
  newIfsc: string;
  flaggedFraud: boolean;
  status: string;
  verifiedAt: string | null;
  createdAt: string;
}

interface VendorDetail extends VendorRow {
  scorecard?: {
    qualityScore: number;
    deliveryScore: number;
    priceScore: number;
    onTimeRatePct: number;
    invoiceErrorRatePct: number;
    avgLeadDays: number;
    riskScore: number;
    riskLevel: string;
    breakdown: {
      lateDeliveryPoints: number;
      invoiceErrorPoints: number;
      bankChangePoints: number;
      priceChangePoints: number;
    };
    factors: string[];
  };
  bankChanges: BankChange[];
  contracts: {
    id: string;
    title: string;
    contractNumber: string;
    endDate: string;
    valuePaise: number;
    status: string;
    daysUntilExpiry: number;
    isExpiringSoon: boolean;
  }[];
  poCount: number;
  totalPoSpendPaise: number;
  openAlerts: {
    id: string;
    title: string;
    severity: string;
    description: string;
    createdAt: string;
  }[];
}

function ScoreMiniBar({ value, tone = 'brand' }: { value?: number; tone?: 'brand' | 'emerald' | 'amber' | 'rose' }) {
  if (value == null) return <span className="text-xs text-muted">—</span>;
  const color =
    tone === 'emerald'
      ? 'bg-emerald-500'
      : tone === 'amber'
        ? 'bg-amber-500'
        : tone === 'rose'
          ? 'bg-rose-500'
          : 'bg-[#4F46E5]';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-muted">
        <div className={cn('h-full rounded-full transition-all', color)} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      </div>
      <span className="text-xs font-medium tabular-nums text-foreground">{value}</span>
    </div>
  );
}

export function VendorsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canManage = ['admin', 'finance', 'manager'].includes(role);
  const canVerifyBank = ['admin', 'finance'].includes(role);

  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showBankModal, setShowBankModal] = useState(false);

  const [newVendor, setNewVendor] = useState({
    name: '',
    contactName: '',
    email: '',
    phone: '',
    gstin: '',
    category: 'IT Hardware',
    paymentTermsDays: '30',
    earlyPayDiscountPct: '0',
    earlyPayDays: '0',
    bankAccountHolder: '',
    bankAccountNumber: '',
    bankIfsc: '',
    bankName: '',
  });

  const [bankForm, setBankForm] = useState({
    bankAccountHolder: '',
    bankAccountNumber: '',
    bankIfsc: '',
    bankName: '',
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAddModal(false);
        setShowBankModal(false);
        setSelectedVendorId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const vendorsQuery = useQuery({
    queryKey: ['sourcing', 'vendors', riskFilter, categoryFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (riskFilter !== 'all') qs.set('riskLevel', riskFilter);
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      if (search.trim()) qs.set('search', search.trim());
      return api.get<VendorRow[]>(`/sourcing/vendors?${qs.toString()}`);
    },
  });

  const allVendorsQuery = useQuery({
    queryKey: ['sourcing', 'vendors', 'all-summary'],
    queryFn: () => api.get<VendorRow[]>('/sourcing/vendors'),
  });

  const detailQuery = useQuery({
    queryKey: ['sourcing', 'vendor', selectedVendorId],
    queryFn: () => api.get<VendorDetail>(`/sourcing/vendors/${selectedVendorId}`),
    enabled: Boolean(selectedVendorId),
  });

  const createVendorMutation = useMutation({
    mutationFn: () =>
      api.post<VendorRow>('/sourcing/vendors', {
        name: newVendor.name,
        contactName: newVendor.contactName,
        email: newVendor.email,
        phone: newVendor.phone || null,
        gstin: newVendor.gstin || null,
        category: newVendor.category,
        paymentTermsDays: Number(newVendor.paymentTermsDays) || 30,
        earlyPayDiscountPct: Number(newVendor.earlyPayDiscountPct) || 0,
        earlyPayDays: Number(newVendor.earlyPayDays) || 0,
        bankAccountHolder: newVendor.bankAccountHolder || null,
        bankAccountNumber: newVendor.bankAccountNumber || null,
        bankIfsc: newVendor.bankIfsc || null,
        bankName: newVendor.bankName || null,
      }),
    onSuccess: (created) => {
      toast.success(`Added vendor ${created.name} (${created.code})`);
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendors'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      setShowAddModal(false);
      setNewVendor({
        name: '',
        contactName: '',
        email: '',
        phone: '',
        gstin: '',
        category: 'IT Hardware',
        paymentTermsDays: '30',
        earlyPayDiscountPct: '0',
        earlyPayDays: '0',
        bankAccountHolder: '',
        bankAccountNumber: '',
        bankIfsc: '',
        bankName: '',
      });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const recalculateMutation = useMutation({
    mutationFn: (vendorId: string) =>
      api.post<{ riskScore: number; riskLevel: string }>(`/sourcing/vendors/${vendorId}/recalculate-risk`),
    onSuccess: (data) => {
      toast.success(`Risk score updated to ${data.riskScore} (${data.riskLevel})`);
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendors'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor', selectedVendorId] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const verifyBankMutation = useMutation({
    mutationFn: (vars: { vendorId: string; changeId: string; decision: 'verified' | 'rejected' }) =>
      api.post(`/sourcing/vendors/${vars.vendorId}/bank-changes/${vars.changeId}/verify`, {
        decision: vars.decision,
      }),
    onSuccess: (_data, vars) => {
      toast.success(
        vars.decision === 'verified'
          ? 'Bank account verified & fraud alert resolved'
          : 'Bank change rejected — vendor remains unverified',
      );
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendors'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor', selectedVendorId] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'fraud-alerts'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateBankMutation = useMutation({
    mutationFn: (vendorId: string) => api.post(`/sourcing/vendors/${vendorId}/bank-details`, bankForm),
    onSuccess: () => {
      toast.warning('Bank details updated — flagged for fraud verification');
      setShowBankModal(false);
      setBankForm({ bankAccountHolder: '', bankAccountNumber: '', bankIfsc: '', bankName: '' });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendors'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'vendor', selectedVendorId] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'fraud-alerts'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const kpis = useMemo(() => {
    const list = allVendorsQuery.data ?? [];
    const total = list.length;
    const active = list.filter((v) => v.status === 'active').length;
    const highRisk = list.filter((v) => v.riskLevel === 'high' || v.riskLevel === 'critical').length;
    const unverifiedBank = list.filter((v) => !v.bankVerified).length;
    const scoredVendors = list.filter((v) => v.qualityScore != null);
    const avgQuality = scoredVendors.length
      ? Math.round(scoredVendors.reduce((s, v) => s + (v.qualityScore ?? 0), 0) / scoredVendors.length)
      : 0;
    return { total, active, highRisk, unverifiedBank, avgQuality };
  }, [allVendorsQuery.data]);

  const chartData = useMemo(() => {
    const d = detailQuery.data;
    if (!d?.scorecard) return [];
    return [
      { metric: 'Quality', score: d.scorecard.qualityScore, fill: '#4F46E5' },
      { metric: 'Delivery', score: d.scorecard.deliveryScore, fill: '#10B981' },
      { metric: 'Price', score: d.scorecard.priceScore, fill: '#0EA5E9' },
      { metric: 'On-Time %', score: Math.round(d.scorecard.onTimeRatePct), fill: '#6366F1' },
      {
        metric: 'Risk',
        score: d.scorecard.riskScore,
        fill:
          d.scorecard.riskLevel === 'critical' || d.scorecard.riskLevel === 'high'
            ? '#F43F5E'
            : d.scorecard.riskLevel === 'medium'
              ? '#F59E0B'
              : '#10B981',
      },
    ];
  }, [detailQuery.data]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vendors & Risk Scorecards"
        description="Monitor supplier performance, deterministic risk scoring, and bank-change fraud verification."
        actions={
          canManage ? (
            <Button onClick={() => setShowAddModal(true)}>
              <Plus className="h-4 w-4" />
              Add Vendor
            </Button>
          ) : undefined
        }
      />

      {/* KPI Strip */}
      <DraggableKpiGrid
        storageKey="pf_kpi_vendors"
        items={[
          {
            id: 'vnd_active',
            label: 'Active Vendors',
            value: String(kpis.active),
            sublabel: `${kpis.total} total suppliers`,
            icon: <Building2 className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'vnd_quality',
            label: 'Avg Quality Score',
            value: `${kpis.avgQuality}/100`,
            sublabel: 'Weighted supplier reliability',
            icon: <ShieldCheck className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'vnd_risk',
            label: 'High / Critical Risk',
            value: String(kpis.highRisk),
            sublabel: 'Requires review before PO',
            icon: <AlertTriangle className="h-4 w-4" />,
            tone: kpis.highRisk > 0 ? 'danger' : 'default',
          },
          {
            id: 'vnd_bank',
            label: 'Unverified Bank Accounts',
            value: String(kpis.unverifiedBank),
            sublabel: 'Pending out-of-band check',
            icon: <Landmark className="h-4 w-4" />,
            tone: kpis.unverifiedBank > 0 ? 'warning' : 'success',
          },
        ]}
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', ...RISK_LEVELS] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setRiskFilter(lvl)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer',
                  riskFilter === lvl
                    ? 'bg-[#4F46E5] text-white'
                    : 'bg-surface-muted text-muted hover:text-foreground',
                )}
              >
                {lvl === 'all' ? 'All Risks' : `${lvl} Risk`}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-9 rounded-lg border border-border bg-surface px-3 text-xs text-foreground focus:border-[#4F46E5] focus:outline-none"
              aria-label="Filter by category"
            >
              <option value="all">All Categories</option>
              {DEFAULT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vendor, code, GSTIN..."
                className="pl-8"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Vendors Table */}
      {vendorsQuery.isLoading ? (
        <LoadingState rows={6} />
      ) : vendorsQuery.isError ? (
        <ErrorState message={(vendorsQuery.error as Error).message} onRetry={() => vendorsQuery.refetch()} />
      ) : !vendorsQuery.data || vendorsQuery.data.length === 0 ? (
        <EmptyState
          title="No vendors match these filters"
          description="Try clearing your search or risk filter, or add a new supplier to start sourcing."
          action={
            canManage ? (
              <Button size="sm" onClick={() => setShowAddModal(true)}>
                <Plus className="h-4 w-4" /> Add Vendor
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
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Quality</th>
                  <th className="px-4 py-3">Delivery</th>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-4 py-3">Risk Score</th>
                  <th className="px-4 py-3">Bank Status</th>
                  <th className="px-4 py-3 text-right">Terms</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {vendorsQuery.data.map((v) => (
                  <tr
                    key={v.id}
                    onClick={() => setSelectedVendorId(v.id)}
                    className="cursor-pointer transition-colors hover:bg-surface-muted/40"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div>
                          <div className="font-medium text-foreground">{v.name}</div>
                          <div className="text-xs text-muted">
                            <span className="tabular-nums">{v.code}</span> · {v.contactName}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline">{v.category}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <ScoreMiniBar value={v.qualityScore} tone={(v.qualityScore ?? 0) >= 85 ? 'emerald' : 'brand'} />
                    </td>
                    <td className="px-4 py-3">
                      <ScoreMiniBar value={v.deliveryScore} tone={(v.deliveryScore ?? 0) >= 85 ? 'emerald' : (v.deliveryScore ?? 0) >= 70 ? 'amber' : 'rose'} />
                    </td>
                    <td className="px-4 py-3">
                      <ScoreMiniBar value={v.priceScore} tone="brand" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold tabular-nums text-foreground">
                          {v.riskScore ?? '—'}
                        </span>
                        {v.riskLevel && <Badge status={v.riskLevel}>{v.riskLevel}</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {v.bankVerified ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Unverified
                        </span>
                      )}
                      {v.bankAccountNumber && (
                        <div className="text-[11px] tabular-nums text-muted">{v.bankAccountNumber}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-xs text-muted">
                      Net {v.paymentTermsDays}
                      {v.earlyPayDiscountPct > 0 && (
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          {v.earlyPayDiscountPct}/{v.earlyPayDays}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Vendor Detail Drawer */}
      {selectedVendorId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
          <button
            type="button"
            aria-label="Close drawer"
            className="flex-1 cursor-default"
            onClick={() => setSelectedVendorId(null)}
          />
          <div className="flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl">
            <div className="flex items-start justify-between border-b border-border px-6 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold text-foreground">
                    {detailQuery.data?.name ?? 'Loading vendor...'}
                  </h2>
                  {detailQuery.data && (
                    <Badge status={detailQuery.data.riskLevel}>{detailQuery.data.riskLevel} risk</Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted tabular-nums">
                  {detailQuery.data?.code} · {detailQuery.data?.category} · GSTIN{' '}
                  {detailQuery.data?.gstin ?? '—'}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setSelectedVendorId(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {detailQuery.isLoading ? (
                <LoadingState rows={4} />
              ) : detailQuery.isError ? (
                <ErrorState message={(detailQuery.error as Error).message} />
              ) : detailQuery.data ? (
                <>
                  {/* Quick metrics */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-lg border border-border bg-surface-muted/40 p-3">
                      <p className="text-[11px] text-muted">On-Time Rate</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                        {detailQuery.data.onTimeRatePct != null
                          ? `${detailQuery.data.onTimeRatePct.toFixed(1)}%`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-muted/40 p-3">
                      <p className="text-[11px] text-muted">Purchase Orders</p>
                      <p className="mt-1 flex items-center gap-1 text-lg font-semibold tabular-nums text-foreground">
                        <ShoppingBag className="h-4 w-4 text-muted" />
                        {detailQuery.data.poCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-muted/40 p-3">
                      <p className="text-[11px] text-muted">Total PO Spend</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                        {formatINRCompact(detailQuery.data.totalPoSpendPaise)}
                      </p>
                    </div>
                  </div>

                  {/* Scorecard Chart */}
                  {detailQuery.data.scorecard && (
                  <Card>
                    <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                      <CardTitle>Scorecard & Risk Breakdown</CardTitle>
                      {canManage && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={recalculateMutation.isPending}
                          onClick={() => recalculateMutation.mutate(detailQuery.data.id)}
                        >
                          <RefreshCw
                            className={cn('h-3.5 w-3.5', recalculateMutation.isPending && 'animate-spin')}
                          />
                          Recalculate Risk
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="h-48 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                            <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#64748b' }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--border)',
                                borderRadius: 8,
                                fontSize: 12,
                              }}
                            />
                            <Bar dataKey="score" radius={[6, 6, 0, 0]}>
                              {chartData.map((entry, idx) => (
                                <Cell key={idx} fill={entry.fill} />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                        <div className="rounded-md bg-surface-muted/60 px-2.5 py-2">
                          <span className="text-muted">Late Deliv.</span>
                          <div className="font-semibold tabular-nums text-foreground">
                            +{detailQuery.data.scorecard.breakdown.lateDeliveryPoints} pts
                          </div>
                        </div>
                        <div className="rounded-md bg-surface-muted/60 px-2.5 py-2">
                          <span className="text-muted">Inv. Errors</span>
                          <div className="font-semibold tabular-nums text-foreground">
                            +{detailQuery.data.scorecard.breakdown.invoiceErrorPoints} pts
                          </div>
                        </div>
                        <div className="rounded-md bg-surface-muted/60 px-2.5 py-2">
                          <span className="text-muted">Bank Flag</span>
                          <div className="font-semibold tabular-nums text-foreground">
                            +{detailQuery.data.scorecard.breakdown.bankChangePoints} pts
                          </div>
                        </div>
                        <div className="rounded-md bg-surface-muted/60 px-2.5 py-2">
                          <span className="text-muted">Price Vol.</span>
                          <div className="font-semibold tabular-nums text-foreground">
                            +{detailQuery.data.scorecard.breakdown.priceChangePoints} pts
                          </div>
                        </div>
                      </div>

                      <ul className="space-y-1 text-xs text-muted">
                        {detailQuery.data.scorecard.factors.map((f, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4F46E5]" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                  )}

                  {/* Bank Details & Verification History */}
                  <Card>
                    <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                      <CardTitle className="flex items-center gap-2">
                        <Landmark className="h-4 w-4 text-muted" />
                        Bank Account & Fraud Verification
                      </CardTitle>
                      {(canManage || role === 'vendor') && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setBankForm({
                              bankAccountHolder: detailQuery.data.bankAccountHolder ?? detailQuery.data.name,
                              bankAccountNumber: '',
                              bankIfsc: detailQuery.data.bankIfsc ?? '',
                              bankName: detailQuery.data.bankName ?? '',
                            });
                            setShowBankModal(true);
                          }}
                        >
                          Update Bank
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex items-center justify-between rounded-lg border border-border p-3 text-xs">
                        <div>
                          <div className="font-medium text-foreground">
                            {detailQuery.data.bankName ?? 'No bank configured'}
                          </div>
                          <div className="mt-0.5 tabular-nums text-muted">
                            A/C {detailQuery.data.bankAccountNumber ?? '—'} · IFSC{' '}
                            {detailQuery.data.bankIfsc ?? '—'}
                          </div>
                        </div>
                        <Badge variant={detailQuery.data.bankVerified ? 'success' : 'danger'}>
                          {detailQuery.data.bankVerified ? 'Verified' : 'Unverified'}
                        </Badge>
                      </div>

                      {detailQuery.data.bankChanges.length > 0 ? (
                        <div className="space-y-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                            Bank Change History
                          </p>
                          {detailQuery.data.bankChanges.map((bc) => (
                            <div
                              key={bc.id}
                              className={cn(
                                'rounded-lg border p-3 text-xs',
                                bc.status === 'pending'
                                  ? 'border-rose-200 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/20'
                                  : 'border-border',
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium tabular-nums text-foreground">
                                  {bc.oldAccountMasked ?? '—'} → {bc.newAccountMasked}
                                </span>
                                <Badge status={bc.status === 'verified' ? 'approved' : bc.status === 'rejected' ? 'rejected' : 'flagged'}>
                                  {bc.status}
                                </Badge>
                              </div>
                              <div className="mt-1 text-muted">
                                IFSC {bc.newIfsc} · {formatRelativeTime(bc.createdAt)}
                              </div>
                              {bc.status === 'pending' && canVerifyBank && (
                                <div className="mt-2.5 flex items-center gap-2">
                                  <Button
                                    size="sm"
                                    variant="success"
                                    disabled={verifyBankMutation.isPending}
                                    onClick={() =>
                                      verifyBankMutation.mutate({
                                        vendorId: detailQuery.data.id,
                                        changeId: bc.id,
                                        decision: 'verified',
                                      })
                                    }
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Verify Out-of-Band
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    disabled={verifyBankMutation.isPending}
                                    onClick={() =>
                                      verifyBankMutation.mutate({
                                        vendorId: detailQuery.data.id,
                                        changeId: bc.id,
                                        decision: 'rejected',
                                      })
                                    }
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    Reject
                                  </Button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted">No bank detail modifications recorded.</p>
                      )}
                    </CardContent>
                  </Card>

                  {/* Contracts */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-muted" />
                        Linked Contracts ({detailQuery.data.contracts.length})
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {detailQuery.data.contracts.length === 0 ? (
                        <p className="text-xs text-muted">No active contracts linked to this vendor.</p>
                      ) : (
                        detailQuery.data.contracts.map((cnt) => (
                          <div
                            key={cnt.id}
                            className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                          >
                            <div>
                              <div className="font-medium text-foreground">{cnt.title}</div>
                              <div className="mt-0.5 text-muted tabular-nums">
                                {cnt.contractNumber} · Ends {formatDateIN(cnt.endDate)}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="font-semibold tabular-nums text-foreground">
                                {formatINR(cnt.valuePaise, { decimals: false })}
                              </div>
                              <Badge status={cnt.isExpiringSoon ? 'expiring' : cnt.status}>
                                {cnt.isExpiringSoon ? `${cnt.daysUntilExpiry}d left` : cnt.status}
                              </Badge>
                            </div>
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Add Vendor Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="text-base font-semibold text-foreground">Add New Vendor</h2>
              <Button variant="ghost" size="icon-sm" onClick={() => setShowAddModal(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <form
              className="space-y-4 p-6"
              onSubmit={(e) => {
                e.preventDefault();
                createVendorMutation.mutate();
              }}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2 space-y-1">
                  <Label>Vendor Legal Name *</Label>
                  <Input
                    required
                    value={newVendor.name}
                    onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })}
                    placeholder="Enter vendor legal name"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Contact Name *</Label>
                  <Input
                    required
                    value={newVendor.contactName}
                    onChange={(e) => setNewVendor({ ...newVendor, contactName: e.target.value })}
                    placeholder="Primary contact name"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Email *</Label>
                  <Input
                    required
                    type="email"
                    value={newVendor.email}
                    onChange={(e) => setNewVendor({ ...newVendor, email: e.target.value })}
                    placeholder="billing@company.com"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Category *</Label>
                  <select
                    value={newVendor.category}
                    onChange={(e) => setNewVendor({ ...newVendor, category: e.target.value })}
                    className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {DEFAULT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>GSTIN</Label>
                  <Input
                    value={newVendor.gstin}
                    onChange={(e) => setNewVendor({ ...newVendor, gstin: e.target.value })}
                    placeholder="15-character GSTIN (optional)"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Payment Terms (Days)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={180}
                    value={newVendor.paymentTermsDays}
                    onChange={(e) => setNewVendor({ ...newVendor, paymentTermsDays: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Early Pay Discount (%)</Label>
                  <Input
                    type="number"
                    step="0.1"
                    min={0}
                    max={25}
                    value={newVendor.earlyPayDiscountPct}
                    onChange={(e) =>
                      setNewVendor({ ...newVendor, earlyPayDiscountPct: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label>Bank Name</Label>
                  <Input
                    value={newVendor.bankName}
                    onChange={(e) => setNewVendor({ ...newVendor, bankName: e.target.value })}
                    placeholder="Bank name"
                  />
                </div>
                <div className="space-y-1">
                  <Label>IFSC Code</Label>
                  <Input
                    value={newVendor.bankIfsc}
                    onChange={(e) => setNewVendor({ ...newVendor, bankIfsc: e.target.value })}
                    placeholder="11-character IFSC code"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <Label>Bank Account Number</Label>
                  <Input
                    value={newVendor.bankAccountNumber}
                    onChange={(e) =>
                      setNewVendor({ ...newVendor, bankAccountNumber: e.target.value })
                    }
                    placeholder="Account number"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button type="button" variant="outline" onClick={() => setShowAddModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createVendorMutation.isPending}>
                  {createVendorMutation.isPending ? 'Saving...' : 'Create Vendor'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Update Bank Details Modal */}
      {showBankModal && selectedVendorId && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="text-base font-semibold text-foreground">Update Vendor Bank Details</h2>
              <Button variant="ghost" size="icon-sm" onClick={() => setShowBankModal(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <form
              className="space-y-3 p-6"
              onSubmit={(e) => {
                e.preventDefault();
                updateBankMutation.mutate(selectedVendorId);
              }}
            >
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                Security Notice: Changing bank details automatically marks the account as unverified and raises a high-severity fraud alert until Finance verifies out-of-band.
              </div>
              <div className="space-y-1">
                <Label>Account Holder Name *</Label>
                <Input
                  required
                  value={bankForm.bankAccountHolder}
                  onChange={(e) => setBankForm({ ...bankForm, bankAccountHolder: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>New Account Number *</Label>
                <Input
                  required
                  minLength={6}
                  value={bankForm.bankAccountNumber}
                  onChange={(e) => setBankForm({ ...bankForm, bankAccountNumber: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>IFSC Code *</Label>
                  <Input
                    required
                    minLength={4}
                    value={bankForm.bankIfsc}
                    onChange={(e) => setBankForm({ ...bankForm, bankIfsc: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Bank Name *</Label>
                  <Input
                    required
                    value={bankForm.bankName}
                    onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <Button type="button" variant="outline" onClick={() => setShowBankModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={updateBankMutation.isPending}>
                  {updateBankMutation.isPending ? 'Updating...' : 'Save & Flag for Verification'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
