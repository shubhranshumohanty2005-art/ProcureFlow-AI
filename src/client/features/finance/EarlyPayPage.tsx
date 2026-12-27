import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BadgePercent,
  CheckCircle2,
  Clock,
  IndianRupee,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { formatINR, formatINRCompact } from '@shared/money.ts';
import { api } from '@/lib/api';
import { formatDateIN } from '@/lib/utils';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/input';

interface EarlyPayOpportunity {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  departmentName: string;
  status: string;
  totalPaise: number;
  discountPaise: number;
  discountPct: number;
  netPayablePaise: number;
  dueDate: string;
  cutoffDate: string;
  daysUntilCutoff: number;
  daysAccelerated: number;
  impliedApr: number;
  exceedsHurdle: boolean;
  recommendation: 'take_discount' | 'hold_cash' | 'expiring_soon' | 'expired';
  reason: string;
}

interface EarlyPayResponse {
  hurdleRatePct: number;
  opportunities: EarlyPayOpportunity[];
  excludedFlaggedCount: number;
  totalDiscountAvailablePaise: number;
  recommendedDiscountPaise: number;
  recommendedCount: number;
  avgImpliedApr: number;
}

export function EarlyPayPage() {
  const [hurdleRatePct, setHurdleRatePct] = useState(12);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'early-pay', hurdleRatePct],
    queryFn: () =>
      api.get<EarlyPayResponse>(`/finance/early-pay?hurdleRatePct=${hurdleRatePct}`),
  });

  if (isLoading && !data) {
    return (
      <div>
        <PageHeader title="Early Payment Optimizer" description="Capture 2/10 Net 30 discounts ranked by implied APR." />
        <LoadingState />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Early Payment Optimizer" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load early payment opportunities'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Early Payment Optimizer"
        description="Rank eligible vendor invoices by annualized implied APR vs your cost of capital."
      />

      {/* Hurdle Rate Control */}
      <Card className="border-indigo-200/70 dark:border-indigo-900/60">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Label className="text-sm font-semibold">Cost of Capital / Hurdle Rate</Label>
            <p className="text-xs text-muted mt-0.5">
              Invoices with implied APR ≥ {hurdleRatePct}% are recommended for early settlement.
            </p>
          </div>
          <div className="flex items-center gap-4 min-w-[260px]">
            <input
              type="range"
              min={4}
              max={45}
              step={1}
              value={hurdleRatePct}
              onChange={(e) => setHurdleRatePct(Number(e.target.value))}
              className="flex-1 accent-[#4F46E5]"
            />
            <span className="w-16 rounded-lg bg-indigo-50 px-2.5 py-1 text-center text-sm font-bold tabular-nums text-[#4F46E5] dark:bg-indigo-950/60 dark:text-indigo-300">
              {hurdleRatePct}%
            </span>
          </div>
        </CardContent>
      </Card>

      <DraggableKpiGrid
        storageKey="pf_kpi_early_pay"
        items={[
          {
            id: 'ep_savings',
            label: 'Recommended Savings',
            value: formatINRCompact(data.recommendedDiscountPaise),
            sublabel: `${data.recommendedCount} invoice(s) beat ${hurdleRatePct}% APR`,
            icon: <BadgePercent className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'ep_open',
            label: 'Total Open Discounts',
            value: formatINRCompact(data.totalDiscountAvailablePaise),
            sublabel: 'Unexpired eligible invoices',
            icon: <IndianRupee className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'ep_apr',
            label: 'Avg Implied APR',
            value: `${data.avgImpliedApr}%`,
            sublabel: 'Annualized return on cash',
            icon: <TrendingUp className="h-4 w-4" />,
          },
          {
            id: 'ep_excluded',
            label: 'Excluded Fraud/Flagged',
            value: String(data.excludedFlaggedCount),
            sublabel: 'Blocked from early payout',
            icon: <ShieldAlert className="h-4 w-4" />,
            tone: data.excludedFlaggedCount > 0 ? 'warning' : 'default',
          },
        ]}
      />

      {data.opportunities.length === 0 ? (
        <EmptyState
          title="No early-payment discounts available"
          description="Approved or scheduled invoices from vendors with early-pay terms will appear here automatically."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Ranked Early-Payment Opportunities</CardTitle>
            <CardDescription>
              Formula: APR = (Discount % / (100 − Discount %)) × (365 / Days Accelerated) × 100
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-y border-border bg-surface-muted/60 text-muted">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Invoice / Vendor</th>
                    <th className="px-4 py-3 text-right font-medium">Invoice Total</th>
                    <th className="px-4 py-3 text-right font-medium">Discount</th>
                    <th className="px-4 py-3 text-left font-medium">Cutoff Date</th>
                    <th className="px-4 py-3 text-right font-medium">Accelerated</th>
                    <th className="px-4 py-3 text-right font-medium">Implied APR</th>
                    <th className="px-4 py-3 text-left font-medium">Recommendation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.opportunities.map((op) => (
                    <tr key={op.invoiceId} className="hover:bg-surface-muted/30 transition-colors">
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-foreground">{op.invoiceNumber}</p>
                        <p className="text-[11px] text-muted">{op.vendorName} · {op.departmentName}</p>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-foreground">
                        {formatINR(op.totalPaise, { decimals: false })}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                          {formatINR(op.discountPaise, { decimals: false })}
                        </p>
                        <p className="text-[10px] text-muted">{op.discountPct}% off</p>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        <p className="text-foreground">{formatDateIN(op.cutoffDate)}</p>
                        <p className="text-[10px] text-muted">
                          {op.daysUntilCutoff >= 0
                            ? `${op.daysUntilCutoff}d left (Due ${formatDateIN(op.dueDate)})`
                            : 'Expired'}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-muted">
                        {op.daysAccelerated} days
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span
                          className={`text-sm font-bold ${
                            op.exceedsHurdle && op.recommendation !== 'expired'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-foreground'
                          }`}
                        >
                          {op.impliedApr}%
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        {op.recommendation === 'expiring_soon' ? (
                          <Badge variant="warning" className="gap-1">
                            <Clock className="h-3 w-3" />
                            Take Soon
                          </Badge>
                        ) : op.recommendation === 'take_discount' ? (
                          <Badge variant="success" className="gap-1">
                            <CheckCircle2 className="h-3 w-3" />
                            Take Discount
                          </Badge>
                        ) : op.recommendation === 'expired' ? (
                          <Badge variant="outline">Expired</Badge>
                        ) : (
                          <Badge variant="default">Hold Cash</Badge>
                        )}
                        <p className="mt-1 max-w-[200px] text-[10px] text-muted leading-snug">
                          {op.reason}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
