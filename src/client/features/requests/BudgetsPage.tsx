import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  GitBranch,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_CATEGORIES, ROLES } from '@shared/constants.ts';
import { formatINR, formatINRCompact, paiseToRupees, rupeesToPaise } from '@shared/money.ts';
import { useAuth } from '@/app/AuthProvider';
import { api, ApiClientError } from '@/lib/api';
import { cn } from '@/lib/utils';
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

interface Department {
  id: string;
  name: string;
  code: string;
}

interface Member {
  userId: string;
  name: string;
  role: string;
}

interface BudgetRow {
  id: string;
  departmentId: string;
  departmentName: string;
  departmentCode: string | null;
  fiscalYear: string;
  period: 'annual' | 'quarterly' | 'monthly';
  periodKey: string;
  allocatedPaise: number;
  committedPaise: number;
  spentPaise: number;
  utilizedPaise: number;
  remainingPaise: number;
  utilizationPct: number;
  spentPct: number;
  committedPct: number;
  alertThresholdPct: number;
  isAlert: boolean;
  isOverBudget: boolean;
}

interface BudgetsResponse {
  budgets: BudgetRow[];
  summary: {
    totalAllocatedPaise: number;
    totalCommittedPaise: number;
    totalSpentPaise: number;
    totalRemainingPaise: number;
    overallUtilizationPct: number;
    alertCount: number;
  };
}

interface ApprovalRule {
  id: string;
  name: string;
  departmentId: string | null;
  departmentName: string;
  category: string | null;
  minAmountPaise: number;
  maxAmountPaise: number | null;
  approverRole: string;
  specificUserId: string | null;
  specificUserName: string | null;
  autoEscalateHours: number;
  priority: number;
  isActive: boolean;
}

const selectClass =
  'flex h-9 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-foreground transition-colors focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20';

export function BudgetsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canEditBudgets = role === 'admin' || role === 'finance';
  const isAdmin = role === 'admin';

  const [tab, setTab] = useState<'budgets' | 'rules'>('budgets');
  const [editingBudget, setEditingBudget] = useState<BudgetRow | null | 'new'>(null);
  const [creatingRule, setCreatingRule] = useState(false);

  const departmentsQuery = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get<Department[]>('/org/departments'),
  });

  const membersQuery = useQuery({
    queryKey: ['org', 'members'],
    queryFn: () => api.get<Member[]>('/org/members'),
    enabled: isAdmin,
  });

  const budgetsQuery = useQuery({
    queryKey: ['procurement', 'budgets'],
    queryFn: () => api.get<BudgetsResponse>('/procurement/budgets'),
  });

  const rulesQuery = useQuery({
    queryKey: ['procurement', 'rules'],
    queryFn: () => api.get<ApprovalRule[]>('/procurement/rules'),
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/procurement/rules/${id}`),
    onSuccess: () => {
      toast.success('Approval rule deleted');
      void qc.invalidateQueries({ queryKey: ['procurement', 'rules'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to delete rule');
    },
  });

  const departments = departmentsQuery.data ?? [];
  const budgetData = budgetsQuery.data;
  const rules = rulesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budgets & Approval Rules"
        description="Track department budget utilization, threshold alerts, and multi-tier approval routing."
        actions={
          tab === 'budgets' && canEditBudgets ? (
            <Button onClick={() => setEditingBudget('new')}>
              <Plus className="h-4 w-4" />
              Set Budget
            </Button>
          ) : tab === 'rules' && isAdmin ? (
            <Button onClick={() => setCreatingRule(true)}>
              <Plus className="h-4 w-4" />
              Add Rule Tier
            </Button>
          ) : undefined
        }
      />

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-border bg-surface-muted/60 p-1">
        <button
          type="button"
          onClick={() => setTab('budgets')}
          className={cn(
            'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-all cursor-pointer',
            tab === 'budgets'
              ? 'bg-surface text-foreground shadow-xs'
              : 'text-muted hover:text-foreground',
          )}
        >
          <Wallet className="h-3.5 w-3.5" />
          Department Budgets
        </button>
        <button
          type="button"
          onClick={() => setTab('rules')}
          className={cn(
            'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-all cursor-pointer',
            tab === 'rules'
              ? 'bg-surface text-foreground shadow-xs'
              : 'text-muted hover:text-foreground',
          )}
        >
          <GitBranch className="h-3.5 w-3.5" />
          Approval Rules
          <Badge variant="default" className="ml-1 px-1.5 py-0">
            {rules.length}
          </Badge>
        </button>
      </div>

      {tab === 'budgets' ? (
        budgetsQuery.isLoading ? (
          <LoadingState rows={4} />
        ) : budgetsQuery.isError ? (
          <ErrorState
            message={
              budgetsQuery.error instanceof Error
                ? budgetsQuery.error.message
                : 'You may not have permission to view department budgets.'
            }
            onRetry={() => void budgetsQuery.refetch()}
          />
        ) : (
          <div className="space-y-6">
            {budgetData && (
              <DraggableKpiGrid
                storageKey="pf_kpi_budgets"
                items={[
                  {
                    id: 'bdg_alloc',
                    label: 'Total Allocated',
                    value: formatINRCompact(budgetData.summary.totalAllocatedPaise),
                    sublabel: `${budgetData.budgets.length} budget periods`,
                    icon: <Wallet className="h-4 w-4" />,
                    tone: 'brand',
                  },
                  {
                    id: 'bdg_spent',
                    label: 'Spent + Committed',
                    value: formatINRCompact(
                      budgetData.summary.totalSpentPaise + budgetData.summary.totalCommittedPaise,
                    ),
                    sublabel: `${budgetData.summary.overallUtilizationPct}% overall utilization`,
                  },
                  {
                    id: 'bdg_avail',
                    label: 'Available Remaining',
                    value: formatINRCompact(budgetData.summary.totalRemainingPaise),
                    tone: budgetData.summary.totalRemainingPaise < 0 ? 'danger' : 'success',
                  },
                  {
                    id: 'bdg_alerts',
                    label: 'Threshold Alerts',
                    value: String(budgetData.summary.alertCount),
                    sublabel: 'At or above alert threshold',
                    icon: <AlertTriangle className="h-4 w-4" />,
                    tone: budgetData.summary.alertCount > 0 ? 'warning' : 'success',
                  },
                ]}
              />
            )}

            {!budgetData || budgetData.budgets.length === 0 ? (
              <EmptyState
                title="No department budgets configured"
                description="Set quarterly or annual budgets to track committed PR spend and trigger automatic threshold alerts."
                action={
                  canEditBudgets ? (
                    <Button onClick={() => setEditingBudget('new')}>
                      <Plus className="h-4 w-4" />
                      Create First Budget
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {budgetData.budgets.map((b) => {
                  const spentWidth = Math.min(100, Math.max(0, b.spentPct));
                  const committedWidth = Math.min(100 - spentWidth, Math.max(0, b.committedPct));
                  return (
                    <Card
                      key={b.id}
                      className={cn(
                        b.isOverBudget
                          ? 'border-rose-300/80 dark:border-rose-900'
                          : b.isAlert
                            ? 'border-amber-300/80 dark:border-amber-900'
                            : '',
                      )}
                    >
                      <CardHeader className="flex-row items-start justify-between space-y-0 pb-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <CardTitle className="text-base">{b.departmentName}</CardTitle>
                            <Badge variant="outline">{b.periodKey}</Badge>
                            {b.isOverBudget ? (
                              <Badge variant="danger">Over Budget</Badge>
                            ) : b.isAlert ? (
                              <Badge variant="warning">Threshold Alert</Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-muted capitalize">
                            {b.period} · {b.fiscalYear} · Alert at {b.alertThresholdPct}%
                          </p>
                        </div>
                        {canEditBudgets && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setEditingBudget(b)}
                            aria-label="Edit budget"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="flex items-baseline justify-between">
                          <div>
                            <span className="text-2xl font-bold tabular-nums text-foreground">
                              {b.utilizationPct}%
                            </span>
                            <span className="ml-1.5 text-xs text-muted">utilized</span>
                          </div>
                          <span className="text-xs font-medium tabular-nums text-muted">
                            {formatINR(b.utilizedPaise, { decimals: false })} /{' '}
                            {formatINR(b.allocatedPaise, { decimals: false })}
                          </span>
                        </div>

                        {/* Stacked utilization bar with threshold marker */}
                        <div className="relative h-3 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className={cn(
                              'absolute left-0 top-0 h-full transition-all',
                              b.isOverBudget ? 'bg-rose-500' : 'bg-[#4F46E5]',
                            )}
                            style={{ width: `${spentWidth}%` }}
                            title={`Spent: ${formatINR(b.spentPaise)}`}
                          />
                          <div
                            className="absolute top-0 h-full bg-amber-400/90 transition-all"
                            style={{ left: `${spentWidth}%`, width: `${committedWidth}%` }}
                            title={`Committed: ${formatINR(b.committedPaise)}`}
                          />
                          <div
                            className="absolute top-0 h-full w-0.5 bg-slate-900/60 dark:bg-white/70"
                            style={{ left: `${Math.min(100, b.alertThresholdPct)}%` }}
                            title={`Alert threshold: ${b.alertThresholdPct}%`}
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div className="rounded-lg bg-surface-muted/60 p-2.5">
                            <p className="flex items-center gap-1.5 text-muted">
                              <span className="h-2 w-2 rounded-full bg-[#4F46E5]" />
                              Spent
                            </p>
                            <p className="mt-1 font-semibold tabular-nums text-foreground">
                              {formatINRCompact(b.spentPaise)}
                            </p>
                          </div>
                          <div className="rounded-lg bg-surface-muted/60 p-2.5">
                            <p className="flex items-center gap-1.5 text-muted">
                              <span className="h-2 w-2 rounded-full bg-amber-400" />
                              Committed
                            </p>
                            <p className="mt-1 font-semibold tabular-nums text-foreground">
                              {formatINRCompact(b.committedPaise)}
                            </p>
                          </div>
                          <div className="rounded-lg bg-surface-muted/60 p-2.5">
                            <p className="text-muted">Remaining</p>
                            <p
                              className={cn(
                                'mt-1 font-semibold tabular-nums',
                                b.remainingPaise < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400',
                              )}
                            >
                              {formatINRCompact(b.remainingPaise)}
                            </p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : rulesQuery.isLoading ? (
        <LoadingState rows={4} />
      ) : rulesQuery.isError ? (
        <ErrorState
          message={
            rulesQuery.error instanceof Error
              ? rulesQuery.error.message
              : 'Failed to load approval rules.'
          }
          onRetry={() => void rulesQuery.refetch()}
        />
      ) : rules.length === 0 ? (
        <EmptyState
          title="No custom approval rules"
          description="Requests currently use default routing (Manager up to ₹50K, Manager + Finance above ₹50K)."
          action={
            isAdmin ? (
              <Button onClick={() => setCreatingRule(true)}>
                <Plus className="h-4 w-4" />
                Add First Rule
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-muted/60 text-xs font-medium text-muted">
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Rule Name</th>
                  <th className="px-4 py-3">Scope</th>
                  <th className="px-4 py-3">Amount Range (INR)</th>
                  <th className="px-4 py-3">Approver</th>
                  <th className="px-4 py-3">Escalate</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rules.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-muted/40">
                    <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums text-muted">
                      #{r.priority}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{r.name}</p>
                      <Badge variant={r.isActive ? 'success' : 'default'} className="mt-1">
                        {r.isActive ? 'Active' : 'Disabled'}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      <p className="text-foreground">{r.departmentName}</p>
                      <p>{r.category ?? 'All categories'}</p>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium tabular-nums text-foreground">
                      {formatINR(r.minAmountPaise, { decimals: false })} —{' '}
                      {r.maxAmountPaise !== null
                        ? formatINR(r.maxAmountPaise, { decimals: false })
                        : 'No limit'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="brand">
                        <ShieldCheck className="h-3 w-3" />
                        {r.approverRole}
                      </Badge>
                      {r.specificUserName && (
                        <p className="mt-1 text-[11px] text-muted">{r.specificUserName}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-muted">
                      {r.autoEscalateHours}h
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={deleteRuleMutation.isPending}
                          onClick={() => deleteRuleMutation.mutate(r.id)}
                          aria-label={`Delete rule ${r.name}`}
                        >
                          <Trash2 className="h-4 w-4 text-rose-500" />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {editingBudget && (
        <BudgetModal
          departments={departments}
          initial={editingBudget === 'new' ? null : editingBudget}
          onClose={() => setEditingBudget(null)}
          onSaved={() => {
            setEditingBudget(null);
            void qc.invalidateQueries({ queryKey: ['procurement', 'budgets'] });
          }}
        />
      )}

      {creatingRule && (
        <RuleModal
          departments={departments}
          members={membersQuery.data ?? []}
          onClose={() => setCreatingRule(false)}
          onSaved={() => {
            setCreatingRule(false);
            void qc.invalidateQueries({ queryKey: ['procurement', 'rules'] });
          }}
        />
      )}
    </div>
  );
}

function getCurrentFiscalDefaults(now: Date = new Date()) {
  const month = now.getUTCMonth(); // 0=Jan .. 11=Dec
  const year = now.getUTCFullYear();
  // Indian financial year runs April (month 3) through March (month 2)
  const fyEndYear = month >= 3 ? year + 1 : year;
  const fyShort = String(fyEndYear).slice(-2);
  const fyQuarter = Math.floor(((month + 9) % 12) / 3) + 1;
  return {
    fiscalYear: `FY${fyEndYear}`,
    periodKey: `FY${fyShort}-Q${fyQuarter}`,
  };
}

function BudgetModal({
  departments,
  initial,
  onClose,
  onSaved,
}: {
  departments: Department[];
  initial: BudgetRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const defaults = getCurrentFiscalDefaults();
  const [departmentId, setDepartmentId] = useState(
    initial?.departmentId ?? departments[0]?.id ?? '',
  );
  const [fiscalYear, setFiscalYear] = useState(initial?.fiscalYear ?? defaults.fiscalYear);
  const [period, setPeriod] = useState<'annual' | 'quarterly' | 'monthly'>(
    initial?.period ?? 'quarterly',
  );
  const [periodKey, setPeriodKey] = useState(initial?.periodKey ?? defaults.periodKey);
  const [allocatedRupees, setAllocatedRupees] = useState(
    initial ? String(paiseToRupees(initial.allocatedPaise)) : '',
  );
  const [alertThresholdPct, setAlertThresholdPct] = useState(
    initial ? String(initial.alertThresholdPct) : '80',
  );

  const saveMutation = useMutation({
    mutationFn: () =>
      api.post('/procurement/budgets', {
        departmentId,
        fiscalYear: fiscalYear.trim(),
        period,
        periodKey: periodKey.trim(),
        allocatedPaise: rupeesToPaise(Number(allocatedRupees)),
        alertThresholdPct: Number(alertThresholdPct),
      }),
    onSuccess: () => {
      toast.success(initial ? 'Budget updated' : 'Budget created');
      onSaved();
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to save budget');
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!departmentId) {
      toast.error('Please select a department');
      return;
    }
    const amt = Number(allocatedRupees);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Allocated amount must be greater than zero');
      return;
    }
    const thresh = Number(alertThresholdPct);
    if (!Number.isInteger(thresh) || thresh < 10 || thresh > 100) {
      toast.error('Alert threshold must be a whole number between 10 and 100');
      return;
    }
    saveMutation.mutate();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">
            {initial ? 'Edit Department Budget' : 'Set Department Budget'}
          </h2>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close modal">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form
          className="space-y-4"
          onSubmit={handleSubmit}
        >
          <div className="space-y-1.5">
            <Label>Department</Label>
            <select
              className={selectClass}
              value={departmentId}
              disabled={Boolean(initial)}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Fiscal Year</Label>
              <Input value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>Period Type</Label>
              <select
                className={selectClass}
                value={period}
                onChange={(e) =>
                  setPeriod(e.target.value as 'annual' | 'quarterly' | 'monthly')
                }
              >
                <option value="quarterly">Quarterly</option>
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Period Key</Label>
            <Input
              value={periodKey}
              disabled={Boolean(initial)}
              onChange={(e) => setPeriodKey(e.target.value)}
              placeholder={defaults.periodKey}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Allocated Amount (INR)</Label>
              <Input
                type="number"
                min={1}
                placeholder="e.g. 500000"
                value={allocatedRupees}
                onChange={(e) => setAllocatedRupees(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label>Alert Threshold (%)</Label>
              <Input
                type="number"
                min={10}
                max={100}
                value={alertThresholdPct}
                onChange={(e) => setAlertThresholdPct(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveMutation.isPending || departments.length === 0}>
              {saveMutation.isPending ? 'Saving...' : 'Save Budget'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RuleModal({
  departments,
  members,
  onClose,
  onSaved,
}: {
  departments: Department[];
  members: Member[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [category, setCategory] = useState('');
  const [minRupees, setMinRupees] = useState('0');
  const [maxRupees, setMaxRupees] = useState('');
  const [approverRole, setApproverRole] = useState<string>('manager');
  const [specificUserId, setSpecificUserId] = useState('');
  const [autoEscalateHours, setAutoEscalateHours] = useState('24');
  const [priority, setPriority] = useState('10');

  const saveMutation = useMutation({
    mutationFn: () =>
      api.post('/procurement/rules', {
        name,
        departmentId: departmentId || null,
        category: category || null,
        minAmountPaise: rupeesToPaise(Number(minRupees) || 0),
        maxAmountPaise: maxRupees.trim() ? rupeesToPaise(Number(maxRupees)) : null,
        approverRole,
        specificUserId: specificUserId || null,
        autoEscalateHours: Number(autoEscalateHours) || 24,
        priority: Number(priority) || 10,
        isActive: true,
      }),
    onSuccess: () => {
      toast.success('Approval rule created');
      onSaved();
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to create rule');
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">Add Approval Rule Tier</h2>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close modal">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (maxRupees.trim() && Number(maxRupees) < (Number(minRupees) || 0)) {
              toast.error('Max amount must be greater than or equal to min amount');
              return;
            }
            saveMutation.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label>Rule Name *</Label>
            <Input
              placeholder="e.g. Finance review above ₹50,000"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Department Scope</Label>
              <select
                className={selectClass}
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Category Scope</Label>
              <select
                className={selectClass}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">All Categories</option>
                {DEFAULT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Min Amount (INR)</Label>
              <Input
                type="number"
                min={0}
                value={minRupees}
                onChange={(e) => setMinRupees(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label>Max Amount (INR, optional)</Label>
              <Input
                type="number"
                min={1}
                placeholder="No limit"
                value={maxRupees}
                onChange={(e) => setMaxRupees(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Approver Role *</Label>
              <select
                className={selectClass}
                value={approverRole}
                onChange={(e) => setApproverRole(e.target.value)}
              >
                {ROLES.filter((r) => r !== 'vendor' && r !== 'employee').map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Specific Approver (optional)</Label>
              <select
                className={selectClass}
                value={specificUserId}
                onChange={(e) => setSpecificUserId(e.target.value)}
              >
                <option value="">Auto-assign by role</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name} ({m.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Auto-Escalate (Hours)</Label>
              <Input
                type="number"
                min={1}
                max={720}
                value={autoEscalateHours}
                onChange={(e) => setAutoEscalateHours(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Step Priority (1 = first)</Label>
              <Input
                type="number"
                min={1}
                max={100}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Creating...' : 'Create Rule'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
