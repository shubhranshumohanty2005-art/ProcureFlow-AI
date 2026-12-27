import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MessageSquarePlus,
  Plus,
  ReceiptText,
  Scale,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { DISPUTE_TRANSITIONS, canTransition } from '@shared/state-machines.ts';
import type { DisputeStatus } from '@shared/constants.ts';
import { formatINR } from '@shared/money.ts';
import { formatDateIN, formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared/DataStates';

interface DisputeFollowUp {
  id: string;
  actorId: string;
  actorName: string | null;
  note: string;
  channel: 'internal' | 'email' | 'telegram';
  createdAt: string;
}

interface DisputeCase {
  id: string;
  caseNumber: string;
  type: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  poId: string | null;
  poNumber: string | null;
  grnId: string | null;
  grnNumber: string | null;
  vendorId: string;
  vendorName: string;
  status: string;
  amountPaise: number;
  creditNoteNumber: string | null;
  creditIssuedPaise: number;
  reason: string;
  nextFollowUpAt: string | null;
  followUpCount: number;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  isOverdueFollowUp: boolean;
  createdAt: string;
  followUps: DisputeFollowUp[];
}

interface VendorOption {
  id: string;
  name: string;
}

export function DisputesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canCreate = ['admin', 'finance', 'manager', 'warehouse'].includes(role);
  const canResolve = ['admin', 'finance', 'manager'].includes(role);
  const canFollowUp = ['admin', 'finance', 'manager', 'warehouse', 'vendor'].includes(role);
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newVendorId, setNewVendorId] = useState('');
  const [newType, setNewType] = useState<'return' | 'dispute' | 'shortage' | 'damage' | 'overcharge'>('damage');
  const [newAmountRupees, setNewAmountRupees] = useState('');
  const [newReason, setNewReason] = useState('');
  const [newFollowUpDate, setNewFollowUpDate] = useState('');

  // Follow-up form
  const [fuNote, setFuNote] = useState('');
  const [fuChannel, setFuChannel] = useState<'internal' | 'email' | 'telegram'>('email');
  const [fuNextDate, setFuNextDate] = useState('');

  // Credit note / status update
  const [creditNoteNum, setCreditNoteNum] = useState('');
  const [creditRupees, setCreditRupees] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');

  useEffect(() => {
    setFuNote('');
    setFuNextDate('');
    setCreditNoteNum('');
    setCreditRupees('');
    setResolutionNotes('');
  }, [selectedId]);

  const disputesQuery = useQuery({
    queryKey: ['operations', 'disputes'],
    queryFn: () => api.get<DisputeCase[]>('/operations/disputes'),
  });

  const metaQuery = useQuery({
    queryKey: ['operations', 'invoices-meta'],
    queryFn: () => api.get<{ vendors: VendorOption[] }>('/operations/invoices/meta'),
    enabled: createOpen,
  });

  const selected = useMemo(
    () => (disputesQuery.data ?? []).find((d) => d.id === selectedId) ?? null,
    [disputesQuery.data, selectedId],
  );

  const filtered = useMemo(() => {
    const list = disputesQuery.data ?? [];
    return statusFilter === 'all' ? list : list.filter((d) => d.status === statusFilter);
  }, [disputesQuery.data, statusFilter]);

  const kpis = useMemo(() => {
    const all = disputesQuery.data ?? [];
    const active = all.filter((d) => !['credit_issued', 'closed'].includes(d.status));
    const overdue = all.filter((d) => d.isOverdueFollowUp).length;
    const totalClaimed = active.reduce((s, d) => s + d.amountPaise, 0);
    const totalRecovered = all.reduce((s, d) => s + d.creditIssuedPaise, 0);
    return { activeCount: active.length, overdue, totalClaimed, totalRecovered };
  }, [disputesQuery.data]);

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/operations/disputes', {
        vendorId: newVendorId,
        type: newType,
        amountPaise: Math.max(100, Math.round(Number(newAmountRupees || 0) * 100)),
        reason: newReason,
        nextFollowUpAt: newFollowUpDate || undefined,
      }),
    onSuccess: () => {
      toast.success('Dispute case created');
      setCreateOpen(false);
      setNewVendorId('');
      setNewAmountRupees('');
      setNewReason('');
      setNewFollowUpDate('');
      void qc.invalidateQueries({ queryKey: ['operations', 'disputes'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to create dispute');
    },
  });

  const followUpMutation = useMutation({
    mutationFn: () =>
      api.post(`/operations/disputes/${selectedId}/follow-up`, {
        note: fuNote,
        channel: fuChannel,
        nextFollowUpAt: fuNextDate || undefined,
      }),
    onSuccess: () => {
      toast.success('Follow-up logged');
      setFuNote('');
      setFuNextDate('');
      void qc.invalidateQueries({ queryKey: ['operations', 'disputes'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to add follow-up');
    },
  });

  const updateMutation = useMutation({
    mutationFn: (patch: { status?: string; creditNoteNumber?: string; creditIssuedPaise?: number; resolutionNotes?: string }) =>
      api.patch(`/operations/disputes/${selectedId}`, patch),
    onSuccess: () => {
      toast.success('Dispute case updated');
      setCreditNoteNum('');
      setCreditRupees('');
      setResolutionNotes('');
      void qc.invalidateQueries({ queryKey: ['operations', 'disputes'] });
      void qc.invalidateQueries({ queryKey: ['operations', 'invoice-detail'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to update case');
    },
  });

  if (disputesQuery.isLoading) return <LoadingState />;
  if (disputesQuery.isError) {
    return (
      <ErrorState
        message={disputesQuery.error instanceof Error ? disputesQuery.error.message : 'Failed to load disputes'}
        onRetry={() => void disputesQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Returns & Disputes"
        description="Track damaged goods, shortages, and overcharges with vendor follow-up timelines until credit note is issued."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New Dispute Case
            </Button>
          ) : (
            <Badge variant="outline">Read-only ({role})</Badge>
          )
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_disputes"
        items={[
          {
            id: 'dsp_open',
            label: 'Open Cases',
            value: String(kpis.activeCount),
            sublabel: 'Awaiting resolution',
            icon: <Scale className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'dsp_overdue',
            label: 'Overdue Follow-Ups',
            value: String(kpis.overdue),
            sublabel: 'Past scheduled check-in',
            icon: <AlertCircle className="h-4 w-4 text-rose-600" />,
            tone: kpis.overdue > 0 ? 'danger' : 'default',
          },
          {
            id: 'dsp_claimed',
            label: 'Active Claim Value',
            value: formatINR(kpis.totalClaimed, { decimals: false }),
            sublabel: 'Pending vendor credit',
            icon: <Clock className="h-4 w-4 text-amber-600" />,
            tone: 'warning',
          },
          {
            id: 'dsp_recovered',
            label: 'Credits Recovered',
            value: formatINR(kpis.totalRecovered, { decimals: false }),
            sublabel: 'Credit notes issued',
            icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
            tone: 'success',
          },
        ]}
      />

      <Card>
        <CardContent className="flex flex-wrap gap-1.5 p-4">
          {(['all', 'open', 'vendor_notified', 'in_review', 'awaiting_credit', 'credit_issued', 'escalated', 'closed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#4F46E5] text-white'
                  : 'bg-surface-muted text-muted hover:text-foreground'
              }`}
            >
              {st.replace(/_/g, ' ')}
            </button>
          ))}
        </CardContent>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          title="No disputes in this view"
          description="Open a return or dispute case to track vendor claims and credit notes."
          icon={<Scale className="h-5 w-5" />}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-left text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">Case #</th>
                  <th className="px-4 py-3">Vendor & Refs</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3 text-right">Claim / Credit</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Next Follow-Up</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((cs) => (
                  <tr key={cs.id} className="hover:bg-surface-muted/40 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-semibold tabular-nums text-foreground">{cs.caseNumber}</div>
                      <div className="text-[11px] text-muted">{cs.followUpCount} follow-up(s)</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{cs.vendorName}</div>
                      <div className="text-xs text-muted">
                        {[cs.poNumber, cs.grnNumber, cs.invoiceNumber].filter(Boolean).join(' · ') || 'No linked refs'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline">{cs.type}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <div className="font-semibold text-foreground">
                        {formatINR(cs.amountPaise, { decimals: false })}
                      </div>
                      {cs.creditNoteNumber && (
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          CN {cs.creditNoteNumber} ({formatINR(cs.creditIssuedPaise, { decimals: false })})
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={cs.status} />
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums">
                      {cs.nextFollowUpAt ? (
                        <div className="flex items-center gap-1.5">
                          <span className={cs.isOverdueFollowUp ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-muted'}>
                            {formatDateIN(cs.nextFollowUpAt)}
                          </span>
                          {cs.isOverdueFollowUp && <Badge variant="danger">Overdue</Badge>}
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelectedId(cs.id)}>
                        Timeline
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Timeline & Credit Note Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-border bg-surface shadow-2xl">
            <div className="flex items-start justify-between border-b border-border p-5">
              <div>
                <div className="flex items-center gap-2">
                  <Badge status={selected.status} />
                  <Badge variant="outline">{selected.type}</Badge>
                </div>
                <h2 className="mt-2 text-lg font-semibold tabular-nums text-foreground">
                  {selected.caseNumber}
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  {selected.vendorName} · Claim {formatINR(selected.amountPaise, { decimals: false })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              <div className="rounded-xl bg-surface-muted/50 p-3.5 text-xs">
                <div className="font-semibold text-foreground mb-1">Reason</div>
                <p className="text-muted leading-relaxed">{selected.reason}</p>
              </div>

              {/* Follow-up Timeline */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted mb-3">
                  Follow-Up Timeline ({selected.followUps.length})
                </h3>
                {selected.followUps.length === 0 ? (
                  <p className="text-xs text-muted">No follow-ups logged yet.</p>
                ) : (
                  <div className="space-y-3 border-l-2 border-border pl-4">
                    {selected.followUps.map((fu) => (
                      <div key={fu.id} className="relative">
                        <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-[#4F46E5]" />
                        <div className="flex items-center gap-2 text-[11px] text-muted">
                          <span className="font-semibold text-foreground">{fu.actorName ?? 'Team Member'}</span>
                          <Badge variant="outline" className="text-[10px] py-0">{fu.channel}</Badge>
                          <span>{formatRelativeTime(fu.createdAt)}</span>
                        </div>
                        <p className="mt-1 text-xs text-foreground">{fu.note}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add Follow-up Form */}
              {canFollowUp && (
                <div className="space-y-2.5 border-t border-border pt-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted flex items-center gap-1.5">
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    Add Follow-Up
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={fuChannel}
                      onChange={(e) => setFuChannel(e.target.value as typeof fuChannel)}
                      className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs"
                    >
                      <option value="email">Email</option>
                      <option value="internal">Internal Note</option>
                      <option value="telegram">Telegram</option>
                    </select>
                    <Input
                      type="date"
                      value={fuNextDate}
                      onChange={(e) => setFuNextDate(e.target.value)}
                      className="h-8 text-xs"
                      title="Next follow-up date"
                    />
                  </div>
                  <Textarea
                    rows={2}
                    placeholder="Log vendor reply or reminder sent..."
                    value={fuNote}
                    onChange={(e) => setFuNote(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={fuNote.trim().length < 2 || followUpMutation.isPending}
                    onClick={() => followUpMutation.mutate()}
                  >
                    Log Follow-Up
                  </Button>
                </div>
              )}

              {/* Record Credit Note & Status Transitions */}
              {canResolve && selected.status !== 'closed' && (() => {
                const currentStatus = selected.status as DisputeStatus;
                const canIssueCredit = canTransition(DISPUTE_TRANSITIONS, currentStatus, 'credit_issued');
                return (
                  <div className="space-y-2.5 border-t border-border pt-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted flex items-center gap-1.5">
                      <ReceiptText className="h-3.5 w-3.5" />
                      Status & Credit Note
                    </h3>
                    {canIssueCredit && (
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          placeholder="Enter credit note number"
                          value={creditNoteNum}
                          onChange={(e) => setCreditNoteNum(e.target.value)}
                          className="h-8 text-xs"
                        />
                        <Input
                          type="number"
                          placeholder="Amount (₹)"
                          value={creditRupees}
                          onChange={(e) => setCreditRupees(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                    )}
                    <Input
                      placeholder="Resolution notes..."
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      className="h-8 text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      {canTransition(DISPUTE_TRANSITIONS, currentStatus, 'vendor_notified') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ status: 'vendor_notified' })}
                        >
                          Mark Vendor Notified
                        </Button>
                      )}
                      {canTransition(DISPUTE_TRANSITIONS, currentStatus, 'in_review') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ status: 'in_review' })}
                        >
                          Move to In Review
                        </Button>
                      )}
                      {canTransition(DISPUTE_TRANSITIONS, currentStatus, 'awaiting_credit') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ status: 'awaiting_credit' })}
                        >
                          Awaiting Credit
                        </Button>
                      )}
                      {canTransition(DISPUTE_TRANSITIONS, currentStatus, 'escalated') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ status: 'escalated' })}
                        >
                          Escalate
                        </Button>
                      )}
                      {canIssueCredit && (
                        <Button
                          size="sm"
                          variant="success"
                          disabled={!creditNoteNum.trim() || updateMutation.isPending}
                          onClick={() =>
                            updateMutation.mutate({
                              status: 'credit_issued',
                              creditNoteNumber: creditNoteNum.trim(),
                              creditIssuedPaise: creditRupees
                                ? Math.round(Number(creditRupees) * 100)
                                : selected.amountPaise,
                              resolutionNotes: resolutionNotes.trim() || undefined,
                            })
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Issue Credit Note
                        </Button>
                      )}
                      {canTransition(DISPUTE_TRANSITIONS, currentStatus, 'closed') && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={updateMutation.isPending}
                          onClick={() =>
                            updateMutation.mutate({
                              status: 'closed',
                              resolutionNotes: resolutionNotes.trim() || undefined,
                            })
                          }
                        >
                          Close Case
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* New Dispute Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-foreground">New Return / Dispute Case</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>Vendor *</Label>
                <select
                  value={newVendorId}
                  onChange={(e) => setNewVendorId(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs"
                >
                  <option value="">Select vendor...</option>
                  {(metaQuery.data?.vendors ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Case Type</Label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as typeof newType)}
                    className="flex h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs"
                  >
                    <option value="damage">Damage</option>
                    <option value="shortage">Shortage</option>
                    <option value="overcharge">Overcharge</option>
                    <option value="return">Return</option>
                    <option value="dispute">Dispute</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Amount (₹) *</Label>
                  <Input
                    type="number"
                    min={1}
                    value={newAmountRupees}
                    onChange={(e) => setNewAmountRupees(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Next Follow-Up Date</Label>
                <Input
                  type="date"
                  value={newFollowUpDate}
                  onChange={(e) => setNewFollowUpDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Reason *</Label>
                <Textarea
                  rows={3}
                  placeholder="Describe the return, shortage, or billing discrepancy..."
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button
                disabled={!newVendorId || newReason.trim().length < 5 || !newAmountRupees || createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                Create Case
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
