import { useState, useMemo, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquareText,
  Send,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatINR, rupeesToPaise } from '@shared/money.ts';
import { api } from '@/lib/api';
import { cn, formatDateIN, formatRelativeTime } from '@/lib/utils';
import { useAuth } from '@/app/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';

interface QuoteRow {
  id: string;
  prId: string;
  prNumber: string;
  prTitle: string;
  prCategory: string;
  prEstimatedTotalPaise: number;
  prStatus: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  vendorEmail: string;
  vendorQualityScore?: number;
  vendorOnTimeRatePct?: number;
  vendorRiskLevel?: string;
  quoteNumber: string;
  status: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  deliveryDays: number;
  paymentTermsDays: number;
  notes: string | null;
  priceAnomalyScore?: number;
  priceAnomalyReason?: string | null;
  isRecommended?: boolean;
  recommendationScore?: number;
  recommendationReason?: string | null;
  submittedAt: string;
  items: {
    id: string;
    itemName: string;
    quantity: number;
    unitPricePaise: number;
    totalPaise: number;
  }[];
}

interface NegotiationDraft {
  id: string;
  quoteId: string;
  vendorName: string;
  vendorEmail: string;
  quoteNumber: string;
  prTitle: string;
  prNumber: string;
  tone: 'collaborative' | 'firm' | 'urgent';
  targetPricePaise: number;
  currentPricePaise: number;
  subject: string;
  body: string;
  status: string;
  aiGenerated: boolean;
  sentAt: string | null;
  createdAt: string;
}

export function QuotesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canDecide = ['admin', 'finance', 'manager'].includes(role);

  const [tab, setTab] = useState<'comparison' | 'negotiations'>('comparison');
  const [drawerQuote, setDrawerQuote] = useState<QuoteRow | null>(null);
  const [tone, setTone] = useState<'collaborative' | 'firm' | 'urgent'>('collaborative');
  const [targetRupees, setTargetRupees] = useState('');
  const [buyerNotes, setBuyerNotes] = useState('');
  const [activeDraft, setActiveDraft] = useState<NegotiationDraft | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerQuote(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const quotesQuery = useQuery({
    queryKey: ['sourcing', 'quotes'],
    queryFn: () => api.get<QuoteRow[]>('/sourcing/quotes'),
  });

  const negotiationsQuery = useQuery({
    queryKey: ['sourcing', 'negotiations'],
    queryFn: () => api.get<NegotiationDraft[]>('/sourcing/negotiations'),
    enabled: canDecide,
  });

  const selectQuoteMutation = useMutation({
    mutationFn: (quoteId: string) =>
      api.post<{
        poNumber: string;
        splitOrderFlag: boolean;
        splitOrderDescription: string | null;
      }>(`/sourcing/quotes/${quoteId}/select`),
    onSuccess: (res) => {
      if (res.splitOrderFlag) {
        toast.warning(`Created ${res.poNumber} — Split-order alert flagged!`, {
          description: res.splitOrderDescription ?? undefined,
          duration: 7000,
        });
        void qc.invalidateQueries({ queryKey: ['operations', 'fraud-alerts'] });
      } else {
        toast.success(`Quote selected and Purchase Order ${res.poNumber} created!`);
      }
      void qc.invalidateQueries({ queryKey: ['sourcing', 'quotes'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['sourcing', 'portal'] });
      void qc.invalidateQueries({ queryKey: ['procurement', 'requests'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const generateDraftMutation = useMutation({
    mutationFn: () => {
      if (!drawerQuote) throw new Error('No quote selected');
      const targetNum = Number(targetRupees);
      if (!Number.isFinite(targetNum) || targetNum <= 0) {
        throw new Error('Enter a valid positive target subtotal');
      }
      return api.post<NegotiationDraft & { usedAi: boolean; warning?: string }>(
        '/sourcing/negotiations/draft',
        {
          quoteId: drawerQuote.id,
          targetPricePaise: rupeesToPaise(targetNum),
          tone,
          notes: buyerNotes || undefined,
        },
      );
    },
    onSuccess: (draft) => {
      setActiveDraft(draft);
      setEditSubject(draft.subject);
      setEditBody(draft.body);
      toast.success(
        draft.usedAi
          ? 'AI counter-offer drafted for human review'
          : 'Counter-offer drafted (deterministic template) for review',
        draft.warning ? { description: draft.warning } : undefined,
      );
      void qc.invalidateQueries({ queryKey: ['sourcing', 'negotiations'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const sendDraftMutation = useMutation({
    mutationFn: (vars: { id: string; subject: string; body: string }) => {
      if (vars.subject.trim().length < 3 || vars.body.trim().length < 10) {
        throw new Error('Email subject (min 3 chars) and body (min 10 chars) are required');
      }
      return api.post<{ recipient: string; provider: string }>(`/sourcing/negotiations/${vars.id}/send`, {
        subject: vars.subject.trim(),
        body: vars.body.trim(),
      });
    },
    onSuccess: (res) => {
      toast.success(`Counter-offer email sent to ${res.recipient} (${res.provider})`);
      setActiveDraft(null);
      setDrawerQuote(null);
      void qc.invalidateQueries({ queryKey: ['sourcing', 'negotiations'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const groupedByPr = useMemo(() => {
    const groups = new Map<
      string,
      {
        prId: string;
        prNumber: string;
        prTitle: string;
        prCategory: string;
        prEstimatedTotalPaise: number;
        quotes: QuoteRow[];
      }
    >();
    for (const q of quotesQuery.data ?? []) {
      const existing = groups.get(q.prId);
      if (existing) {
        existing.quotes.push(q);
      } else {
        groups.set(q.prId, {
          prId: q.prId,
          prNumber: q.prNumber,
          prTitle: q.prTitle,
          prCategory: q.prCategory,
          prEstimatedTotalPaise: q.prEstimatedTotalPaise,
          quotes: [q],
        });
      }
    }
    for (const g of groups.values()) {
      g.quotes.sort((a, b) => (b.recommendationScore ?? 0) - (a.recommendationScore ?? 0));
    }
    return Array.from(groups.values());
  }, [quotesQuery.data]);

  const kpis = useMemo(() => {
    const list = quotesQuery.data ?? [];
    const anomalies = list.filter((q) => (q.priceAnomalyScore ?? 0) >= 0.45).length;
    const recommended = list.filter((q) => q.isRecommended).length;
    const drafts = (negotiationsQuery.data ?? []).filter((d) => d.status === 'draft').length;
    return { total: list.length, groups: groupedByPr.length, anomalies, recommended, drafts };
  }, [quotesQuery.data, groupedByPr.length, negotiationsQuery.data]);

  const openNegotiationDrawer = (quote: QuoteRow) => {
    setDrawerQuote(quote);
    const suggestedTarget = Math.max(1, Math.round((quote.subtotalPaise * 0.88) / 100));
    setTargetRupees(String(suggestedTarget));
    setTone('collaborative');
    setBuyerNotes('');
    setActiveDraft(null);
    setEditSubject('');
    setEditBody('');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quotes & Smart Comparison"
        description="Deterministic vendor ranking (Price 45% · Quality 30% · Delivery 25%), price anomaly detection, and human-reviewed AI negotiation drafts."
        actions={
          canDecide ? (
            <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
              <button
                type="button"
                onClick={() => setTab('comparison')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  tab === 'comparison'
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-muted hover:text-foreground',
                )}
              >
                Quote Comparison ({kpis.groups})
              </button>
              <button
                type="button"
                onClick={() => setTab('negotiations')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  tab === 'negotiations'
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-muted hover:text-foreground',
                )}
              >
                Negotiation Drafts ({negotiationsQuery.data?.length ?? 0})
              </button>
            </div>
          ) : undefined
        }
      />

      {/* KPIs */}
      <DraggableKpiGrid
        storageKey="pf_kpi_quotes"
        items={[
          {
            id: 'qt_total',
            label: 'Submitted Quotes',
            value: String(kpis.total),
            sublabel: `Across ${kpis.groups} purchase requests`,
            icon: <TrendingUp className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'qt_rec',
            label: 'Recommended Picks',
            value: String(kpis.recommended),
            sublabel: 'Top-ranked by weighted score',
            icon: <Award className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'qt_anom',
            label: 'Price Anomaly Alerts',
            value: String(kpis.anomalies),
            sublabel: '>15% above historical avg',
            icon: <AlertTriangle className="h-4 w-4" />,
            tone: kpis.anomalies > 0 ? 'danger' : 'default',
          },
          {
            id: 'qt_drafts',
            label: 'Pending Counter-Offers',
            value: String(kpis.drafts),
            sublabel: 'Awaiting human send approval',
            icon: <MessageSquareText className="h-4 w-4" />,
            tone: kpis.drafts > 0 ? 'warning' : 'default',
          },
        ]}
      />

      {tab === 'comparison' ? (
        quotesQuery.isLoading ? (
          <LoadingState rows={4} />
        ) : quotesQuery.isError ? (
          <ErrorState
            message={(quotesQuery.error as Error).message}
            onRetry={() => quotesQuery.refetch()}
          />
        ) : groupedByPr.length === 0 ? (
          <EmptyState
            title="No vendor quotes yet"
            description="Submit quotes via the Vendor Portal to compare pricing, delivery speed, and anomaly alerts side by side."
          />
        ) : (
          <div className="space-y-6">
            {groupedByPr.map((group) => (
              <Card key={group.prId}>
                <CardHeader className="border-b border-border pb-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold tabular-nums text-[#4F46E5]">
                          {group.prNumber}
                        </span>
                        <Badge variant="outline">{group.prCategory}</Badge>
                      </div>
                      <CardTitle className="mt-1 text-base">{group.prTitle}</CardTitle>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-[11px] text-muted">PR Estimated Budget</p>
                      <p className="text-sm font-semibold tabular-nums text-foreground">
                        {formatINR(group.prEstimatedTotalPaise, { decimals: false })}
                      </p>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="p-5">
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                    {group.quotes.map((q) => {
                      const isAnomaly = (q.priceAnomalyScore ?? 0) >= 0.45;
                      return (
                        <div
                          key={q.id}
                          className={cn(
                            'flex flex-col justify-between rounded-xl border p-4 transition-shadow hover:shadow-sm',
                            q.isRecommended
                              ? 'border-emerald-300 bg-emerald-50/30 dark:border-emerald-800 dark:bg-emerald-950/15'
                              : isAnomaly
                                ? 'border-rose-300 bg-rose-50/30 dark:border-rose-900 dark:bg-rose-950/15'
                                : 'border-border bg-surface',
                          )}
                        >
                          <div className="space-y-3">
                            {/* Header Badges */}
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-foreground">{q.vendorName}</div>
                                <div className="text-xs tabular-nums text-muted">
                                  {q.quoteNumber} · {q.vendorCode}
                                </div>
                              </div>
                              <div className="flex flex-col items-end gap-1">
                                {q.isRecommended && (
                                  <Badge variant="success">
                                    <Award className="h-3 w-3" />
                                    Recommended
                                  </Badge>
                                )}
                                <Badge status={q.status === 'selected' ? 'approved' : q.status} />
                              </div>
                            </div>

                            {/* Price & Score */}
                            <div className="flex items-end justify-between rounded-lg bg-surface-muted/60 px-3 py-2.5">
                              <div>
                                <p className="text-[11px] text-muted">Total incl. GST</p>
                                <p className="text-xl font-semibold tabular-nums text-foreground">
                                  {formatINR(q.totalPaise, { decimals: false })}
                                </p>
                                <p className="text-[11px] tabular-nums text-muted">
                                  Sub {formatINR(q.subtotalPaise, { decimals: false })} + Tax{' '}
                                  {formatINR(q.taxPaise, { decimals: false })}
                                </p>
                              </div>
                              <div className="text-right">
                                <p className="text-[11px] text-muted">Match Score</p>
                                <p className="text-lg font-bold tabular-nums text-[#4F46E5]">
                                  {(q.recommendationScore ?? 0).toFixed(1)}
                                </p>
                              </div>
                            </div>

                            {/* Delivery & Quality */}
                            <div className="grid grid-cols-3 gap-2 text-center text-xs">
                              <div className="rounded-md border border-border px-2 py-1.5">
                                <Clock className="mx-auto mb-0.5 h-3.5 w-3.5 text-muted" />
                                <div className="font-semibold tabular-nums text-foreground">
                                  {q.deliveryDays}d
                                </div>
                                <div className="text-[10px] text-muted">Lead Time</div>
                              </div>
                              <div className="rounded-md border border-border px-2 py-1.5">
                                <div className="mt-1 font-semibold tabular-nums text-foreground">
                                  {q.vendorQualityScore ?? '—'}/100
                                </div>
                                <div className="text-[10px] text-muted">Quality</div>
                              </div>
                              <div className="rounded-md border border-border px-2 py-1.5">
                                <div className="mt-1 font-semibold tabular-nums text-foreground">
                                  {q.vendorOnTimeRatePct != null
                                    ? `${q.vendorOnTimeRatePct.toFixed(0)}%`
                                    : '—'}
                                </div>
                                <div className="text-[10px] text-muted">On-Time</div>
                              </div>
                            </div>

                            {/* Recommendation Reason */}
                            {q.recommendationReason && (
                              <p
                                className={cn(
                                  'rounded-lg px-3 py-2 text-xs leading-relaxed',
                                  q.isRecommended
                                    ? 'bg-emerald-100/70 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                                    : 'bg-surface-muted/70 text-muted',
                                )}
                              >
                                {q.recommendationReason}
                              </p>
                            )}

                            {/* Price Anomaly Alert */}
                            {isAnomaly && (
                              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <div>
                                  <span className="font-semibold">
                                    Price Anomaly (score {(q.priceAnomalyScore ?? 0).toFixed(2)})
                                  </span>
                                  {q.priceAnomalyReason && (
                                    <p className="mt-0.5 opacity-90">{q.priceAnomalyReason}</p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Actions */}
                          {canDecide && q.status === 'submitted' && (
                            <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
                              <Button
                                size="sm"
                                className="flex-1"
                                variant={q.isRecommended ? 'success' : 'default'}
                                disabled={selectQuoteMutation.isPending}
                                onClick={() => selectQuoteMutation.mutate(q.id)}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Select &amp; Create PO
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openNegotiationDrawer(q)}
                              >
                                <Sparkles className="h-3.5 w-3.5 text-[#4F46E5]" />
                                Draft Counter-Offer
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : negotiationsQuery.isLoading ? (
        <LoadingState rows={4} />
      ) : negotiationsQuery.isError ? (
        <ErrorState
          message={(negotiationsQuery.error as Error).message}
          onRetry={() => negotiationsQuery.refetch()}
        />
      ) : !negotiationsQuery.data || negotiationsQuery.data.length === 0 ? (
        <EmptyState
          title="No negotiation drafts yet"
          description="Click 'Draft Counter-Offer' on any vendor quote to generate an AI-assisted email for human review."
          icon={<Mail className="h-5 w-5" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {negotiationsQuery.data.map((d) => (
            <Card key={d.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#4F46E5]">{d.quoteNumber}</span>
                      <Badge variant="outline" className="capitalize">
                        {d.tone}
                      </Badge>
                      {d.aiGenerated && (
                        <Badge variant="brand">
                          <Sparkles className="h-3 w-3" /> AI Draft
                        </Badge>
                      )}
                    </div>
                    <CardTitle className="mt-1">{d.subject}</CardTitle>
                    <p className="text-xs text-muted">
                      To: {d.vendorName} ({d.vendorEmail}) · {formatRelativeTime(d.createdAt)}
                    </p>
                  </div>
                  <Badge status={d.status === 'sent' ? 'approved' : 'pending_approval'}>
                    {d.status}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-4 rounded-lg bg-surface-muted/60 px-3 py-2 text-xs tabular-nums">
                  <span className="text-muted">
                    Current: <strong className="text-foreground">{formatINR(d.currentPricePaise, { decimals: false })}</strong>
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Target: <strong>{formatINR(d.targetPricePaise, { decimals: false })}</strong>
                  </span>
                </div>
                <pre className="whitespace-pre-wrap rounded-lg border border-border bg-surface-muted/30 p-3 font-sans text-xs leading-relaxed text-foreground">
                  {d.body}
                </pre>
                {d.status === 'draft' && canDecide ? (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={sendDraftMutation.isPending}
                      onClick={() =>
                        sendDraftMutation.mutate({ id: d.id, subject: d.subject, body: d.body })
                      }
                    >
                      <Send className="h-3.5 w-3.5" />
                      Approve &amp; Send Email
                    </Button>
                  </div>
                ) : d.sentAt ? (
                  <p className="text-right text-[11px] text-muted">
                    Sent on {formatDateIN(d.sentAt)}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* AI Negotiation Assistant Drawer */}
      {drawerQuote && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
          <button
            type="button"
            aria-label="Close drawer"
            className="flex-1 cursor-default"
            onClick={() => setDrawerQuote(null)}
          />
          <div className="flex h-full w-full max-w-lg flex-col border-l border-border bg-surface shadow-2xl">
            <div className="flex items-start justify-between border-b border-border px-6 py-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <Sparkles className="h-4 w-4 text-[#4F46E5]" />
                  Negotiation Assistant
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  {drawerQuote.vendorName} · {drawerQuote.quoteNumber} (Human review required — never auto-sent)
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setDrawerQuote(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              <div className="rounded-lg border border-border bg-surface-muted/40 p-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Current Subtotal</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatINR(drawerQuote.subtotalPaise, { decimals: false })}
                  </span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span className="text-muted">Recipient</span>
                  <span className="text-foreground">{drawerQuote.vendorEmail}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Target Subtotal (₹)</Label>
                  <Input
                    type="number"
                    min={1}
                    value={targetRupees}
                    onChange={(e) => setTargetRupees(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Tone</Label>
                  <select
                    value={tone}
                    onChange={(e) =>
                      setTone(e.target.value as 'collaborative' | 'firm' | 'urgent')
                    }
                    className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    <option value="collaborative">Collaborative</option>
                    <option value="firm">Firm</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <Label>Extra Context (optional)</Label>
                <Textarea
                  value={buyerNotes}
                  onChange={(e) => setBuyerNotes(e.target.value)}
                  placeholder="e.g. Mention recurring Q4 order volume or faster 4-day delivery request..."
                  className="min-h-[64px]"
                />
              </div>

              <Button
                className="w-full"
                variant="secondary"
                disabled={generateDraftMutation.isPending}
                onClick={() => generateDraftMutation.mutate()}
              >
                <Sparkles className="h-4 w-4 text-[#4F46E5]" />
                {generateDraftMutation.isPending
                  ? 'Generating Draft...'
                  : activeDraft
                    ? 'Regenerate Draft'
                    : 'Generate Counter-Offer Draft'}
              </Button>

              {activeDraft && (
                <div className="space-y-3 border-t border-border pt-4">
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 py-2 text-[11px] text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
                    Review and edit the email below before sending. Nothing is emailed until you click <strong>Approve &amp; Send Email</strong>.
                  </div>
                  <div className="space-y-1">
                    <Label>Subject</Label>
                    <Input
                      value={editSubject}
                      onChange={(e) => setEditSubject(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Email Body</Label>
                    <Textarea
                      className="min-h-[200px] leading-relaxed"
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                    />
                  </div>
                  <Button
                    className="w-full"
                    disabled={sendDraftMutation.isPending}
                    onClick={() =>
                      sendDraftMutation.mutate({
                        id: activeDraft.id,
                        subject: editSubject,
                        body: editBody,
                      })
                    }
                  >
                    <Send className="h-4 w-4" />
                    {sendDraftMutation.isPending ? 'Sending...' : 'Approve & Send Email'}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
