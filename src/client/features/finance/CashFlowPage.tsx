import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BadgePercent,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  IndianRupee,
} from 'lucide-react';
import { formatINRCompact } from '@shared/money.ts';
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
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

type EventType = 'paid' | 'scheduled' | 'due' | 'early_pay_cutoff' | 'contract_expiry';

interface CashFlowEvent {
  id: string;
  date: string;
  type: EventType;
  title: string;
  subtitle: string;
  amountPaise: number;
  discountPaise?: number;
  entityType: 'invoice' | 'contract';
  entityId: string;
  status: string;
}

interface CashFlowResponse {
  windowStart: string;
  windowEnd: string;
  today: string;
  summary: {
    paidLast30Paise: number;
    dueNext7Paise: number;
    dueNext30Paise: number;
    dueNext60Paise: number;
    earlyPaySavingsWindowPaise: number;
    expiringContractsCount: number;
  };
  events: CashFlowEvent[];
  groupedByDate: Record<string, CashFlowEvent[]>;
}

const EVENT_META: Record<EventType, { label: string; dot: string; chip: string }> = {
  paid: {
    label: 'Paid',
    dot: 'bg-emerald-500',
    chip: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  scheduled: {
    label: 'Scheduled',
    dot: 'bg-[#4F46E5]',
    chip: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  },
  due: {
    label: 'Due Date',
    dot: 'bg-rose-500',
    chip: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  },
  early_pay_cutoff: {
    label: 'Early-Pay Cutoff',
    dot: 'bg-amber-500',
    chip: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  },
  contract_expiry: {
    label: 'Contract Expiry',
    dot: 'bg-sky-500',
    chip: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  },
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CashFlowPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'cash-flow'],
    queryFn: () => api.get<CashFlowResponse>('/finance/cash-flow'),
  });

  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<EventType | 'all'>('all');

  const viewDate = useMemo(() => {
    const base = new Date();
    return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + monthOffset, 1));
  }, [monthOffset]);

  const calendarCells = useMemo(() => {
    const year = viewDate.getUTCFullYear();
    const month = viewDate.getUTCMonth();
    const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells: ({ dateStr: string; day: number } | null)[] = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ dateStr: `${year}-${mm}-${dd}`, day: d });
    }
    return cells;
  }, [viewDate]);

  if (isLoading) {
    return (
      <div>
        <PageHeader title="Cash Flow Calendar" description="Upcoming payables, early-pay cutoffs, and settled payouts." />
        <LoadingState />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Cash Flow Calendar" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load cash flow calendar'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const filteredEvents = data.events.filter((e) => {
    if (filterType !== 'all' && e.type !== filterType) return false;
    if (selectedDate && e.date !== selectedDate) return false;
    return true;
  });

  const monthLabel = viewDate.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cash Flow Calendar"
        description={`Rolling 90-day view (${formatDateIN(data.windowStart)} – ${formatDateIN(data.windowEnd)}) covering payouts, due dates, early-pay cutoffs, and contract renewals.`}
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_cash_flow"
        items={[
          {
            id: 'cf_due_30',
            label: 'Due Next 30 Days',
            value: formatINRCompact(data.summary.dueNext30Paise),
            sublabel: `${formatINRCompact(data.summary.dueNext7Paise)} in next 7 days`,
            icon: <Clock className="h-4 w-4" />,
            tone: 'warning',
          },
          {
            id: 'cf_due_60',
            label: 'Due Next 60 Days',
            value: formatINRCompact(data.summary.dueNext60Paise),
            sublabel: 'Scheduled + unpaid payables',
            icon: <IndianRupee className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'cf_paid_30',
            label: 'Paid (Last 30 Days)',
            value: formatINRCompact(data.summary.paidLast30Paise),
            sublabel: 'Settled outflows',
            icon: <CheckCircle2 className="h-4 w-4" />,
            tone: 'success',
          },
          {
            id: 'cf_savings',
            label: 'Early-Pay Savings Window',
            value: formatINRCompact(data.summary.earlyPaySavingsWindowPaise),
            sublabel: `${data.summary.expiringContractsCount} contract(s) expiring`,
            icon: <BadgePercent className="h-4 w-4" />,
          },
        ]}
      />

      {/* Filter legend */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilterType('all')}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
            filterType === 'all'
              ? 'bg-[#4F46E5] text-white'
              : 'border border-border bg-surface text-muted hover:text-foreground'
          }`}
        >
          All Events ({data.events.length})
        </button>
        {(Object.keys(EVENT_META) as EventType[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setFilterType(t)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
              filterType === t
                ? 'bg-foreground text-surface'
                : 'border border-border bg-surface text-muted hover:text-foreground'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${EVENT_META[t].dot}`} />
            {EVENT_META[t].label}
          </button>
        ))}
        {selectedDate && (
          <Button variant="ghost" size="sm" onClick={() => setSelectedDate(null)}>
            Clear date ({formatDateIN(selectedDate)})
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Monthly Calendar Grid */}
        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#4F46E5]" />
              {monthLabel}
            </CardTitle>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" onClick={() => setMonthOffset((m) => m - 1)} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" onClick={() => { setMonthOffset(0); setSelectedDate(null); }}>
                Today
              </Button>
              <Button variant="outline" size="icon-sm" onClick={() => setMonthOffset((m) => m + 1)} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted mb-2">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell, idx) => {
                if (!cell) return <div key={`empty-${idx}`} className="h-20 rounded-lg bg-transparent" />;
                const dayEvents = (data.groupedByDate[cell.dateStr] ?? []).filter(
                  (e) => filterType === 'all' || e.type === filterType,
                );
                const isToday = cell.dateStr === data.today;
                const isSelected = cell.dateStr === selectedDate;

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setSelectedDate(isSelected ? null : cell.dateStr)}
                    className={`flex h-20 flex-col items-start justify-between rounded-lg border p-1.5 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#4F46E5] bg-indigo-50/70 dark:bg-indigo-950/40'
                        : isToday
                          ? 'border-indigo-300 bg-surface-muted/40 dark:border-indigo-700'
                          : 'border-border/70 bg-surface hover:bg-surface-muted/50'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-semibold tabular-nums ${
                        isToday ? 'text-[#4F46E5] dark:text-indigo-400' : 'text-foreground'
                      }`}
                    >
                      {cell.day}
                    </span>
                    <div className="w-full space-y-0.5 overflow-hidden">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          className={`truncate rounded px-1 py-0.5 text-[9px] font-medium ${EVENT_META[ev.type].chip}`}
                        >
                          {ev.type === 'contract_expiry' ? 'Contract' : formatINRCompact(ev.amountPaise)}
                        </div>
                      ))}
                      {dayEvents.length > 2 && (
                        <div className="text-[9px] text-muted pl-1">+{dayEvents.length - 2} more</div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Upcoming Timeline List */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>{selectedDate ? `Events on ${formatDateIN(selectedDate)}` : 'Timeline'}</CardTitle>
            <CardDescription>{filteredEvents.length} scheduled item(s)</CardDescription>
          </CardHeader>
          <CardContent className="max-h-[480px] overflow-y-auto space-y-2.5">
            {filteredEvents.length === 0 ? (
              <EmptyState
                title={data.events.length === 0 ? 'No cash-flow events yet' : 'No events match filter'}
                description={
                  data.events.length === 0
                    ? 'Invoices, scheduled payouts, early-pay cutoffs, and contract renewals within the 90-day window will appear here.'
                    : 'Try selecting a different month, event type, or clearing the selected date.'
                }
                icon={<FileText className="h-5 w-5" />}
              />
            ) : (
              filteredEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border/80 bg-surface-muted/20 p-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className={`mt-1.5 h-2.5 w-2.5 rounded-full shrink-0 ${EVENT_META[ev.type].dot}`} />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-foreground">{ev.title}</p>
                      <p className="truncate text-[11px] text-muted">{ev.subtitle}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <Badge className={`text-[10px] ${EVENT_META[ev.type].chip}`}>
                          {EVENT_META[ev.type].label}
                        </Badge>
                        <span className="text-[10px] text-muted tabular-nums">
                          {formatDateIN(ev.date)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-xs font-bold text-foreground">
                      {formatINRCompact(ev.amountPaise)}
                    </p>
                    {ev.discountPaise ? (
                      <p className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        -{formatINRCompact(ev.discountPaise)}
                      </p>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
