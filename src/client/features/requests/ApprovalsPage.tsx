import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatINR, formatINRCompact } from '@shared/money.ts';
import { api, ApiClientError } from '@/lib/api';
import { cn, formatDateIN, formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';

interface ApprovalQueueItem {
  stepId: string;
  stepOrder: number;
  approverId: string;
  approverName: string;
  approverRole: string;
  createdAt: string;
  ageHours: number;
  prId: string;
  prNumber: string;
  title: string;
  category: string;
  priority: string;
  estimatedTotalPaise: number;
  requesterId: string;
  requesterName: string;
  departmentId: string;
  departmentName: string;
  neededByDate: string | null;
  duplicateWarning: {
    hasWarning: boolean;
    matchCount: number;
    summary: string;
  } | null;
  isSelfRequest: boolean;
  canAct: boolean;
  blockedReason: string | null;
}

export function ApprovalsPage() {
  const qc = useQueryClient();
  const [comments, setComments] = useState<Record<string, string>>({});
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);

  const queueQuery = useQuery({
    queryKey: ['procurement', 'approvals', 'pending'],
    queryFn: () => api.get<ApprovalQueueItem[]>('/procurement/approvals/pending'),
  });

  const decisionMutation = useMutation({
    mutationFn: ({
      prId,
      decision,
      comment,
    }: {
      prId: string;
      decision: 'approved' | 'rejected';
      comment?: string;
    }) => api.post(`/procurement/requests/${prId}/decision`, { decision, comment }),
    onSuccess: (_, vars) => {
      toast.success(
        vars.decision === 'approved'
          ? 'Approved — budget & audit log updated'
          : 'Request rejected and requester notified',
      );
      setActiveCommentId(null);
      setComments((prev) => {
        const next = { ...prev };
        delete next[vars.prId];
        return next;
      });
      void qc.invalidateQueries({ queryKey: ['procurement'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Unable to record decision');
    },
  });

  const items = useMemo(() => queueQuery.data ?? [], [queueQuery.data]);

  const stats = useMemo(() => {
    const overdue = items.filter((i) => i.ageHours >= 24).length;
    const totalValuePaise = items.reduce((sum, i) => sum + i.estimatedTotalPaise, 0);
    const selfBlocked = items.filter((i) => i.isSelfRequest).length;
    return { count: items.length, overdue, totalValuePaise, selfBlocked };
  }, [items]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approvals Queue"
        description="Review pending purchase requests with strict anti-self-approval and duplicate checks."
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_approvals"
        items={[
          {
            id: 'apr_pending',
            label: 'Pending Approvals',
            value: String(stats.count),
            sublabel: 'Active steps in queue',
            icon: <ShieldCheck className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'apr_aging',
            label: 'Aging > 24 Hours',
            value: String(stats.overdue),
            sublabel: 'Needs attention to avoid delays',
            icon: <Clock className="h-4 w-4" />,
            tone: stats.overdue > 0 ? 'warning' : 'success',
          },
          {
            id: 'apr_value',
            label: 'Pending Value',
            value: formatINRCompact(stats.totalValuePaise),
            sublabel: 'Total INR awaiting approval',
            icon: <Wallet className="h-4 w-4" />,
          },
          {
            id: 'apr_self',
            label: 'Self-Approval Blocked',
            value: String(stats.selfBlocked),
            sublabel: 'Policy-enforced separation',
            icon: <ShieldAlert className="h-4 w-4" />,
            tone: stats.selfBlocked > 0 ? 'warning' : 'default',
          },
        ]}
      />

      {queueQuery.isLoading ? (
        <LoadingState rows={4} />
      ) : queueQuery.isError ? (
        <ErrorState
          message={
            queueQuery.error instanceof Error
              ? queueQuery.error.message
              : 'Failed to load approvals queue.'
          }
          onRetry={() => void queueQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="All caught up"
          description="There are no purchase requests waiting for your approval right now."
          icon={<CheckCircle2 className="h-6 w-6 text-emerald-500" />}
        />
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const commentExpanded = activeCommentId === item.prId;
            const commentValue = comments[item.prId] ?? '';
            const isOverdue = item.ageHours >= 24;

            return (
              <Card
                key={item.stepId}
                className={cn(
                  'transition-shadow hover:shadow-sm',
                  item.isSelfRequest && 'border-amber-200/80 dark:border-amber-900/60',
                )}
              >
                <CardContent className="p-5">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#4F46E5] dark:text-indigo-400">
                          {item.prNumber}
                        </span>
                        <Badge status={item.priority} />
                        <Badge variant="outline">
                          Step {item.stepOrder} · {item.approverRole}
                        </Badge>
                        {isOverdue && (
                          <Badge variant="warning">
                            <Clock className="h-3 w-3" />
                            {item.ageHours}h old
                          </Badge>
                        )}
                        {item.duplicateWarning?.hasWarning && (
                          <Badge variant="danger">
                            <AlertTriangle className="h-3 w-3" />
                            {item.duplicateWarning.matchCount} duplicate match
                            {item.duplicateWarning.matchCount === 1 ? '' : 'es'}
                          </Badge>
                        )}
                      </div>

                      <div>
                        <h3 className="text-base font-semibold text-foreground">{item.title}</h3>
                        <p className="mt-0.5 text-xs text-muted">
                          Requested by <span className="font-medium text-foreground">{item.requesterName}</span> ·{' '}
                          {item.departmentName} · {item.category} · Submitted {formatRelativeTime(item.createdAt)}
                          {item.neededByDate ? ` · Needed by ${formatDateIN(item.neededByDate)}` : ''}
                        </p>
                      </div>

                      {item.duplicateWarning?.hasWarning && (
                        <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                          {item.duplicateWarning.summary}
                        </p>
                      )}

                      {!item.canAct && item.blockedReason && (
                        <div className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          {item.blockedReason}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-start gap-3 lg:items-end shrink-0">
                      <div className="lg:text-right">
                        <p className="text-[11px] text-muted">Estimated Total</p>
                        <p className="text-xl font-bold tabular-nums text-foreground">
                          {formatINR(item.estimatedTotalPaise)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {item.canAct && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setActiveCommentId(commentExpanded ? null : item.prId)
                            }
                          >
                            {commentExpanded ? 'Hide note' : 'Add comment'}
                          </Button>
                        )}
                        <Button
                          variant="success"
                          size="sm"
                          disabled={!item.canAct || decisionMutation.isPending}
                          title={item.blockedReason ?? undefined}
                          onClick={() =>
                            decisionMutation.mutate({
                              prId: item.prId,
                              decision: 'approved',
                              comment: commentValue.trim() || undefined,
                            })
                          }
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Approve
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={!item.canAct || decisionMutation.isPending}
                          title={item.blockedReason ?? undefined}
                          onClick={() =>
                            decisionMutation.mutate({
                              prId: item.prId,
                              decision: 'rejected',
                              comment: commentValue.trim() || undefined,
                            })
                          }
                        >
                          <XCircle className="h-4 w-4" />
                          Reject
                        </Button>
                      </div>
                    </div>
                  </div>

                  {commentExpanded && item.canAct && (
                    <div className="mt-4 border-t border-border pt-3">
                      <Textarea
                        placeholder="Add an approval or rejection note (saved to audit log)..."
                        value={commentValue}
                        onChange={(e) =>
                          setComments((prev) => ({ ...prev, [item.prId]: e.target.value }))
                        }
                      />
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
