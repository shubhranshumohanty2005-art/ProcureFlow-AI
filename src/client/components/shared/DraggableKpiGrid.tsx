import { useMemo, type ReactNode } from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import {
  DraggableWidgetGrid,
  type WidgetItem,
} from '@/components/ui/draggable-widget-grid';
import { cn } from '@/lib/utils';

export type KpiTone = 'default' | 'success' | 'warning' | 'danger' | 'brand';

export interface DraggableKpiItem {
  id: string;
  label: string;
  value: string;
  sublabel?: string;
  delta?: number;
  icon?: ReactNode;
  tone?: KpiTone;
}

const DOT_COLORS: Record<KpiTone, string> = {
  default: 'bg-slate-400',
  brand: 'bg-[#4F46E5]',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  danger: 'bg-rose-500',
};

const TONE_RING: Record<KpiTone, string> = {
  default: '',
  brand: 'ring-indigo-300/60 dark:ring-indigo-700/60',
  success: 'ring-emerald-300/60 dark:ring-emerald-800/60',
  warning: 'ring-amber-300/60 dark:ring-amber-800/60',
  danger: 'ring-rose-300/60 dark:ring-rose-800/60',
};

export interface DraggableKpiGridProps {
  items: DraggableKpiItem[];
  storageKey: string;
  maxColumns?: number;
  cellSize?: number;
  rowAspect?: number;
  className?: string;
}

/**
 * Reusable persistent DraggableWidgetGrid specialized for KPI telemetry strips
 * across signed-in workspace pages. Excludes landing, login/onboarding, and sidebar.
 */
export function DraggableKpiGrid({
  items,
  storageKey,
  maxColumns = 4,
  cellSize = 235,
  rowAspect = 0.6,
  className,
}: DraggableKpiGridProps) {
  const widgetItems = useMemo<WidgetItem[]>(
    () => items.map((item) => ({ id: item.id, size: 'sm', label: item.label })),
    [items],
  );

  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  return (
    <DraggableWidgetGrid
      items={widgetItems}
      storageKey={storageKey}
      maxColumns={maxColumns}
      cellSize={cellSize}
      rowAspect={rowAspect}
      className={className}
      renderItem={(widget) => {
        const kpi = byId.get(widget.id);
        if (!kpi) return null;
        const tone = kpi.tone ?? 'default';
        return (
          <section
            className={cn(
              'flex h-full flex-col gap-3 p-4 sm:p-5',
              tone !== 'default' && `ring-1 ring-inset rounded-[var(--widget-radius)] ${TONE_RING[tone]}`,
            )}
          >
            <header className="flex items-start justify-between gap-2 leading-none">
              <h3 className="truncate text-[11px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                {kpi.label}
              </h3>
              {kpi.icon && (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-surface-muted/80 text-muted-foreground">
                  {kpi.icon}
                </div>
              )}
            </header>

            <div className="flex items-baseline gap-2">
              <span className="text-[26px] font-normal leading-none tracking-tight tabular-nums text-card-foreground sm:text-[28px]">
                {kpi.value}
              </span>
              {kpi.delta !== undefined && (
                <span
                  className={cn(
                    'inline-flex items-center gap-0.5 text-xs font-medium tabular-nums',
                    kpi.delta >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400',
                  )}
                >
                  {kpi.delta >= 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" />
                  )}
                  {kpi.delta > 0 ? `+${kpi.delta}%` : `${kpi.delta}%`}
                </span>
              )}
            </div>

            {kpi.sublabel && (
              <div className="mt-auto flex items-center gap-2 text-xs text-muted-foreground">
                {tone !== 'default' && (
                  <span aria-hidden="true" className="relative inline-flex size-2 shrink-0">
                    {(tone === 'danger' || tone === 'warning') && (
                      <span
                        className={cn(
                          'absolute inset-0 animate-ping rounded-full opacity-50 motion-reduce:hidden',
                          DOT_COLORS[tone],
                        )}
                      />
                    )}
                    <span className={cn('relative size-2 rounded-full', DOT_COLORS[tone])} />
                  </span>
                )}
                <span className="truncate">{kpi.sublabel}</span>
              </div>
            )}
          </section>
        );
      }}
    />
  );
}
