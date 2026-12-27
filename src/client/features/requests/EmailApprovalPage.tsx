import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatINR } from '@shared/money.ts';
import { api, ApiClientError } from '@/lib/api';
import { formatDateIN } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label, Textarea } from '@/components/ui/input';

interface EmailApprovalPreview {
  organizationName: string;
  prId: string;
  prNumber: string;
  title: string;
  description: string | null;
  justification: string | null;
  category: string;
  priority: string;
  prStatus: string;
  amountPaise: number;
  amountFormatted: string;
  requesterName: string;
  requesterEmail: string | null;
  departmentName: string;
  approverName: string;
  approverRole: string;
  stepOrder: number;
  stepStatus: string;
  expiresAt: string;
  expired: boolean;
  alreadyUsed: boolean;
  usedAt: string | null;
  decision: string | null;
  isSelfApproval: boolean;
  duplicateWarning: {
    hasWarning: boolean;
    summary: string;
  } | null;
  items: {
    id: string;
    itemName: string;
    sku: string | null;
    quantity: number;
    unit: string;
    estimatedUnitPricePaise: number;
    estimatedTotalPaise: number;
  }[];
  submittedAt: string | null;
  neededByDate: string | null;
}

interface DecisionResponse {
  prNumber: string;
  stepStatus: 'approved' | 'rejected';
  prStatus: string;
  finalized: boolean;
  channel: string;
  decidedAt: string;
}

export function EmailApprovalPage() {
  const { token } = useParams<{ token: string }>();
  const [comment, setComment] = useState('');
  const [completed, setCompleted] = useState<DecisionResponse | null>(null);

  // READ-ONLY GET — never mutates state on link open / scanner prefetch
  const previewQuery = useQuery({
    queryKey: ['email-approval', token],
    queryFn: () => api.get<EmailApprovalPreview>(`/procurement/email-approvals/${token}`),
    enabled: Boolean(token),
    retry: false,
  });

  const decideMutation = useMutation({
    mutationFn: (decision: 'approved' | 'rejected') =>
      api.post<DecisionResponse>(`/procurement/email-approvals/${token}/decide`, {
        decision,
        comment: comment.trim() || undefined,
      }),
    onSuccess: (data) => {
      setCompleted(data);
      toast.success(
        data.stepStatus === 'approved'
          ? `${data.prNumber} approved via email link`
          : `${data.prNumber} rejected via email link`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Unable to submit decision');
      void previewQuery.refetch();
    },
  });

  const data = previewQuery.data;
  const blocked =
    !data || data.expired || data.alreadyUsed || data.isSelfApproval || Boolean(completed);

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:py-16">
      <div className="mx-auto max-w-2xl space-y-6">
        {/* Brand header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#4F46E5] text-white shadow-sm">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight text-foreground">ProcureFlow AI</p>
              <p className="text-[11px] text-muted">Secure Email Approval Confirmation</p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-medium text-muted">
            <Lock className="h-3 w-3 text-emerald-600" />
            Single-use token
          </span>
        </div>

        {previewQuery.isLoading ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-16 text-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
              <p className="mt-4 text-sm text-muted">Verifying approval link...</p>
            </CardContent>
          </Card>
        ) : previewQuery.isError || !data ? (
          <Card className="border-rose-200 dark:border-rose-900">
            <CardContent className="flex flex-col items-center justify-center py-14 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
                <XCircle className="h-6 w-6" />
              </div>
              <h1 className="text-lg font-semibold text-foreground">Approval Link Unavailable</h1>
              <p className="mt-1.5 max-w-md text-sm text-muted">
                {previewQuery.error instanceof ApiClientError
                  ? previewQuery.error.message
                  : 'This approval link is invalid, revoked, or no longer available.'}
              </p>
              <Button asChild variant="outline" className="mt-6">
                <Link to="/approvals">Open Approvals Queue</Link>
              </Button>
            </CardContent>
          </Card>
        ) : completed ? (
          <Card className="border-emerald-200 dark:border-emerald-900">
            <CardContent className="flex flex-col items-center justify-center py-14 text-center">
              <div
                className={
                  completed.stepStatus === 'approved'
                    ? 'mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                    : 'mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400'
                }
              >
                {completed.stepStatus === 'approved' ? (
                  <CheckCircle2 className="h-7 w-7" />
                ) : (
                  <XCircle className="h-7 w-7" />
                )}
              </div>
              <h1 className="text-xl font-semibold text-foreground">
                Decision Recorded: {completed.stepStatus === 'approved' ? 'Approved' : 'Rejected'}
              </h1>
              <p className="mt-2 max-w-md text-sm text-muted">
                <span className="font-mono font-semibold text-foreground">{completed.prNumber}</span>{' '}
                has been {completed.stepStatus}. This single-use link is now invalidated and your
                action was logged with channel <code className="font-mono">email</code>.
              </p>
              {!completed.finalized && completed.stepStatus === 'approved' && (
                <p className="mt-2 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  Forwarded automatically to the next approver in the chain.
                </p>
              )}
              <Button asChild variant="outline" className="mt-6">
                <Link to="/requests">Go to ProcureFlow AI</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            {/* Header banner */}
            <div className="border-b border-border bg-surface-muted/50 px-6 py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#4F46E5] dark:text-indigo-400">
                    {data.prNumber}
                  </span>
                  <Badge status={data.priority} />
                  <Badge variant="outline">{data.organizationName}</Badge>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-muted">
                  <Clock className="h-3.5 w-3.5" />
                  Expires {formatDateIN(data.expiresAt)}
                </span>
              </div>
              <h1 className="mt-2 text-xl font-semibold text-foreground">{data.title}</h1>
              <p className="mt-1 text-xs text-muted">
                Step {data.stepOrder} approval assigned to{' '}
                <span className="font-medium text-foreground">{data.approverName}</span> (
                {data.approverRole})
              </p>
            </div>

            <CardContent className="space-y-5 p-6">
              {/* Status Alerts */}
              {data.alreadyUsed && (
                <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-surface-muted p-4 text-xs text-foreground">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div>
                    <p className="font-semibold">This link has already been used</p>
                    <p className="mt-0.5 text-muted">
                      Status: <span className="capitalize">{data.decision ?? data.stepStatus}</span>
                      {data.usedAt ? ` on ${formatDateIN(data.usedAt)}` : ''}.
                    </p>
                  </div>
                </div>
              )}

              {!data.alreadyUsed && data.expired && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">This approval link has expired</p>
                    <p className="mt-0.5">
                      Please sign in to ProcureFlow AI to review and act on this request.
                    </p>
                  </div>
                </div>
              )}

              {data.isSelfApproval && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Self-approval is blocked</p>
                    <p className="mt-0.5">
                      You cannot approve or reject a request you submitted yourself.
                    </p>
                  </div>
                </div>
              )}

              {data.duplicateWarning?.hasWarning && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <p>{data.duplicateWarning.summary}</p>
                </div>
              )}

              {/* Summary Metrics */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
                  <p className="text-[11px] text-muted">Total Amount</p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-foreground">
                    {data.amountFormatted}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
                  <p className="text-[11px] text-muted">Requester</p>
                  <p className="mt-0.5 text-sm font-medium text-foreground truncate">
                    {data.requesterName}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
                  <p className="text-[11px] text-muted">Department</p>
                  <p className="mt-0.5 text-sm font-medium text-foreground truncate">
                    {data.departmentName}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
                  <p className="text-[11px] text-muted">Category</p>
                  <p className="mt-0.5 text-sm font-medium text-foreground truncate">
                    {data.category}
                  </p>
                </div>
              </div>

              {(data.justification || data.description) && (
                <div className="rounded-xl border border-border p-4 text-sm text-foreground space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Justification
                  </p>
                  {data.justification && <p>{data.justification}</p>}
                  {data.description && <p className="text-xs text-muted">{data.description}</p>}
                </div>
              )}

              {/* Line Items */}
              <div className="overflow-hidden rounded-xl border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-muted/60 text-muted">
                    <tr>
                      <th className="px-3.5 py-2.5">Item</th>
                      <th className="px-3.5 py-2.5 text-right">Qty</th>
                      <th className="px-3.5 py-2.5 text-right">Unit Price</th>
                      <th className="px-3.5 py-2.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.items.map((it) => (
                      <tr key={it.id}>
                        <td className="px-3.5 py-2.5">
                          <p className="font-medium text-foreground">{it.itemName}</p>
                          {it.sku && (
                            <p className="font-mono text-[11px] text-muted">{it.sku}</p>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right tabular-nums text-foreground">
                          {it.quantity} {it.unit}
                        </td>
                        <td className="px-3.5 py-2.5 text-right tabular-nums text-muted">
                          {formatINR(it.estimatedUnitPricePaise)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-foreground">
                          {formatINR(it.estimatedTotalPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Explicit Confirmation Controls */}
              {!blocked && (
                <div className="space-y-4 border-t border-border pt-5">
                  <div className="space-y-1.5">
                    <Label htmlFor="email-comment">Optional Decision Comment</Label>
                    <Textarea
                      id="email-comment"
                      placeholder="Add context for the requester and audit log..."
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <Button
                      variant="success"
                      size="lg"
                      className="flex-1"
                      disabled={decideMutation.isPending}
                      onClick={() => decideMutation.mutate('approved')}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {decideMutation.isPending ? 'Submitting...' : 'Confirm Approve'}
                    </Button>
                    <Button
                      variant="destructive"
                      size="lg"
                      className="flex-1"
                      disabled={decideMutation.isPending}
                      onClick={() => decideMutation.mutate('rejected')}
                    >
                      <XCircle className="h-4 w-4" />
                      {decideMutation.isPending ? 'Submitting...' : 'Confirm Reject'}
                    </Button>
                  </div>
                  <p className="text-center text-[11px] text-muted">
                    Opening this page never triggers an approval automatically. Your decision is
                    submitted only when you press one of the confirmation buttons above.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
