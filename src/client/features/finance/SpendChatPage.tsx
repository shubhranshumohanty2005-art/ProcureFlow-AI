import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import type { SpendChatChart } from '@shared/types.ts';
import { formatINR } from '@shared/money.ts';
import { api } from '@/lib/api';
import { ErrorState, PageHeader } from '@/components/shared/DataStates';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  queryKey: string | null;
  queryLabel: string | null;
  chart: SpendChatChart | null;
  createdAt: string;
}

const CHART_COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#0EA5E9', '#8B5CF6', '#F43F5E'];

const QUICK_PROMPTS = [
  'Show spend by department',
  'Which vendors did we spend the most with?',
  'Show budget vs actual utilization',
  'Monthly spend trend over 6 months',
  'Any flagged or duplicate invoices?',
  'What early payment discounts can we capture?',
  'Show pending approvals by department',
  'Estimated carbon emissions by category',
];

function formatAxisValue(val: number, isCurrency?: boolean): string {
  if (!isCurrency) return String(val);
  if (val >= 1_00_00_000) return `₹${(val / 1_00_00_000).toFixed(1)}Cr`;
  if (val >= 1_00_000) return `₹${(val / 1_00_000).toFixed(1)}L`;
  if (val >= 1_000) return `₹${Math.round(val / 1_000)}K`;
  return `₹${val}`;
}

function EmbeddedChart({ chart }: { chart: SpendChatChart }) {
  const hasNonZero = chart.data.some((pt) => pt.value !== 0 || (pt.secondary ?? 0) !== 0);
  if (!chart.data.length || !hasNonZero) return null;

  const formatTooltip = (val: number) =>
    chart.isCurrency ? formatINR(val * 100, { decimals: false }) : `${val} ${chart.valueLabel}`;

  return (
    <div className="mt-3 rounded-xl border border-border bg-surface p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">{chart.title}</p>
        <Badge variant="outline" className="text-[10px]">{chart.type.toUpperCase()}</Badge>
      </div>
      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          {chart.type === 'pie' ? (
            <PieChart>
              <Pie
                data={chart.data}
                dataKey="value"
                nameKey="label"
                cx="50%"
                cy="50%"
                innerRadius={45}
                outerRadius={78}
                paddingAngle={2}
              >
                {chart.data.map((pt, i) => (
                  <Cell key={pt.label} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                formatter={(v: number) => formatTooltip(v)}
                contentStyle={{
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  fontSize: '12px',
                }}
              />
            </PieChart>
          ) : chart.type === 'area' ? (
            <AreaChart data={chart.data} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
              <YAxis tickFormatter={(v) => formatAxisValue(v, chart.isCurrency)} tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={58} />
              <Tooltip
                formatter={(v: number, name: string) => [
                  formatTooltip(v),
                  name === 'secondary' ? 'Budget' : chart.valueLabel,
                ]}
                contentStyle={{
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  fontSize: '12px',
                }}
              />
              {chart.data.some((d) => d.secondary !== undefined) && (
                <Area type="monotone" dataKey="secondary" stroke="#94a3b8" strokeDasharray="4 4" fill="transparent" name="secondary" />
              )}
              <Area type="monotone" dataKey="value" stroke="#4F46E5" strokeWidth={2} fill="#4F46E5" fillOpacity={0.16} name="value" />
            </AreaChart>
          ) : chart.type === 'line' ? (
            <LineChart data={chart.data} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
              <YAxis tickFormatter={(v) => formatAxisValue(v, chart.isCurrency)} tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={58} />
              <Tooltip formatter={(v: number) => formatTooltip(v)} />
              <Line type="monotone" dataKey="value" stroke="#4F46E5" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          ) : (
            <BarChart data={chart.data} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
              <YAxis tickFormatter={(v) => formatAxisValue(v, chart.isCurrency)} tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={58} />
              <Tooltip
                formatter={(v: number, name: string) => [
                  name === 'secondary' && chart.title.includes('Allocated')
                    ? formatINR(v * 100, { decimals: false })
                    : name === 'secondary'
                      ? String(v)
                      : formatTooltip(v),
                  name === 'secondary'
                    ? chart.title.includes('Allocated')
                      ? 'Allocated'
                      : chart.title.includes('Early Payment')
                        ? 'Implied APR %'
                        : 'Risk Score'
                    : chart.valueLabel,
                ]}
                contentStyle={{
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  fontSize: '12px',
                }}
              />
              {chart.data.some((d) => d.secondary !== undefined) && chart.title.includes('Allocated') && (
                <Bar dataKey="secondary" fill="#cbd5e1" radius={[5, 5, 0, 0]} maxBarSize={32} name="secondary" />
              )}
              <Bar dataKey="value" fill="#4F46E5" radius={[5, 5, 0, 0]} maxBarSize={36} name="value" />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function SpendChatPage() {
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();

  const { data: messages = [], isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'spend-chat', 'history'],
    queryFn: () => api.get<ChatMessage[]>('/finance/spend-chat/history'),
  });

  const sendMutation = useMutation({
    mutationFn: (message: string) =>
      api.post<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
        '/finance/spend-chat',
        { message },
      ),
    onSuccess: (res) => {
      qc.setQueryData<ChatMessage[]>(['finance', 'spend-chat', 'history'], (prev = []) => [
        ...prev,
        res.userMessage,
        res.assistantMessage,
      ]);
      setInput('');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to answer question');
    },
  });

  const clearMutation = useMutation({
    mutationFn: () => api.delete<{ cleared: boolean }>('/finance/spend-chat/history'),
    onSuccess: () => {
      qc.setQueryData<ChatMessage[]>(['finance', 'spend-chat', 'history'], []);
      toast.success('Chat history cleared');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not clear history'),
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sendMutation.isPending]);

  const handleSubmit = (promptText?: string) => {
    const q = (promptText ?? input).trim();
    if (q.length < 2 || sendMutation.isPending) return;
    sendMutation.mutate(q);
  };

  if (error) {
    return (
      <div>
        <PageHeader title="Spend Chat" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load spend chat'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Spend Chat"
        description="Ask procurement questions in plain English and get verified answers with interactive charts."
        badge={
          <Badge variant="success" className="gap-1">
            <ShieldCheck className="h-3 w-3" />
            Parameterized Queries · No AI SQL
          </Badge>
        }
        actions={
          messages.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => clearMutation.mutate()}
              disabled={clearMutation.isPending}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear History
            </Button>
          ) : undefined
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_spend_chat"
        maxColumns={3}
        rowAspect={0.48}
        items={[
          {
            id: 'sc_msgs',
            label: 'Messages',
            value: String(messages.length),
            sublabel: 'Conversation history',
            tone: 'brand',
          },
          {
            id: 'sc_safety',
            label: 'Query Safety',
            value: 'Parameterized',
            sublabel: 'No AI-generated SQL',
            icon: <ShieldCheck className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'sc_engine',
            label: 'Mode',
            value: 'Live Data',
            sublabel: 'Scoped to active org',
            icon: <Sparkles className="h-4 w-4" />,
          },
        ]}
      />

      <Card className="flex h-[calc(100vh-370px)] min-h-[420px] flex-col overflow-hidden">
        {/* Conversation Feed */}
        <CardContent className="flex-1 overflow-y-auto p-5 space-y-5">
          {isLoading ? (
            <div className="py-12 text-center text-sm text-muted">Loading conversation…</div>
          ) : messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center px-4">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-indigo-300">
                <Sparkles className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-foreground">
                Ask anything about your organization&apos;s spend
              </h2>
              <p className="mt-1 max-w-md text-xs text-muted">
                Every prompt is classified into a whitelisted, tenant-scoped Drizzle query. AI never generates or executes SQL.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2 max-w-2xl">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleSubmit(q)}
                    className="rounded-full border border-border bg-surface-muted/60 px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-[#4F46E5] hover:bg-indigo-50 hover:text-[#4F46E5] dark:hover:bg-indigo-950/50 dark:hover:text-indigo-300 cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'assistant' && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-indigo-300">
                    <Bot className="h-4 w-4" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm sm:max-w-[75%] ${
                    msg.role === 'user'
                      ? 'bg-[#4F46E5] text-white'
                      : 'border border-border bg-surface-muted/50 text-foreground w-full'
                  }`}
                >
                  {msg.role === 'assistant' && msg.queryLabel && (
                    <div className="mb-1.5 flex items-center gap-1.5">
                      <Badge variant="brand" className="text-[10px]">
                        {msg.queryLabel}
                      </Badge>
                    </div>
                  )}
                  <p className="leading-relaxed">{msg.content}</p>
                  {msg.role === 'assistant' && msg.chart && <EmbeddedChart chart={msg.chart} />}
                </div>
                {msg.role === 'user' && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-muted">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))
          )}
          {sendMutation.isPending && (
            <div className="flex gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60">
                <Bot className="h-4 w-4 animate-pulse" />
              </div>
              <div className="rounded-2xl border border-border bg-surface-muted/50 px-4 py-3 text-xs text-muted">
                Running whitelisted analytics query…
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </CardContent>

        {/* Prompt Suggestions + Input */}
        <div className="border-t border-border bg-surface p-3 space-y-2.5">
          {messages.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {QUICK_PROMPTS.slice(0, 5).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSubmit(q)}
                  className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-[#4F46E5] hover:text-[#4F46E5] cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask e.g. 'Show budget vs actual' or 'Which vendors cost the most?'"
              disabled={sendMutation.isPending}
              maxLength={500}
            />
            <Button type="submit" disabled={sendMutation.isPending || input.trim().length < 2}>
              <Send className="h-4 w-4" />
              Ask
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
}
