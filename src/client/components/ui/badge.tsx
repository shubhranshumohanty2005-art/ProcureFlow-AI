import * as React from 'react';
import { STATUS_COLORS } from '@shared/constants.ts';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'outline';
  status?: string;
}

const variantClasses: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-surface-muted text-foreground',
  brand: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  success: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  danger: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  outline: 'border border-border text-muted bg-transparent',
};

export function Badge({ className, variant = 'default', status, children, ...props }: BadgeProps) {
  const statusClass = status ? STATUS_COLORS[status] : undefined;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize whitespace-nowrap',
        statusClass ?? variantClasses[variant],
        className,
      )}
      {...props}
    >
      {children ?? (status ? status.replace(/_/g, ' ') : null)}
    </span>
  );
}
