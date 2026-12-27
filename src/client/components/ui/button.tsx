import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'group relative inline-flex items-center justify-center gap-2 overflow-hidden whitespace-nowrap rounded-full text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 cursor-pointer shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-[#4F46E5] text-white border border-[#4F46E5] shadow-xs',
        secondary:
          'bg-surface-muted text-foreground border border-border',
        outline:
          'border border-border bg-surface text-foreground',
        ghost: 'text-foreground hover:bg-surface-muted',
        destructive: 'bg-rose-600 text-white border border-rose-600 shadow-xs',
        success: 'bg-emerald-600 text-white border border-emerald-600 shadow-xs',
        link: 'rounded-none overflow-visible text-[#4F46E5] underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-5 py-2',
        sm: 'h-8 px-4 text-xs',
        lg: 'h-10 px-6 text-sm',
        icon: 'h-9 w-9 rounded-lg overflow-visible',
        'icon-sm': 'h-8 w-8 rounded-lg overflow-visible',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

const HOVER_DOT_STYLES: Record<string, string> = {
  default: 'bg-[#312E81]',
  secondary: 'bg-[#4F46E5]',
  outline: 'bg-[#4F46E5]',
  ghost: 'bg-[#4F46E5]',
  destructive: 'bg-rose-800',
  success: 'bg-emerald-800',
};

function renderInteractiveContent(children: React.ReactNode, variant: string, isSmall: boolean) {
  const dotBg = HOVER_DOT_STYLES[variant] ?? HOVER_DOT_STYLES.default;
  return (
    <>
      <span className="relative z-10 inline-flex items-center justify-center gap-2 transition-all duration-300 group-hover:translate-x-10 group-hover:opacity-0 motion-reduce:transition-none">
        {children}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 flex h-full w-full -translate-x-10 items-center justify-center gap-1.5 text-white opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:opacity-100 motion-reduce:transition-none"
      >
        <span className="inline-flex items-center justify-center gap-1.5">{children}</span>
        <ArrowRight className={cn('shrink-0', isSmall ? 'h-3.5 w-3.5' : 'h-4 w-4')} />
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute left-[18%] top-[44%] h-2 w-2 scale-[1] rounded-full opacity-0 transition-all duration-300 group-hover:left-0 group-hover:top-0 group-hover:h-full group-hover:w-full group-hover:scale-[1.8] group-hover:opacity-100 motion-reduce:transition-none',
          dotBg,
        )}
      />
    </>
  );
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', asChild = false, children, ...props }, ref) => {
    const resolvedVariant = variant ?? 'default';
    const resolvedSize = size ?? 'default';
    const isInteractive =
      resolvedVariant !== 'link' && resolvedSize !== 'icon' && resolvedSize !== 'icon-sm';
    const classes = cn(buttonVariants({ variant: resolvedVariant, size: resolvedSize, className }));

    if (asChild && React.isValidElement<{ className?: string; children?: React.ReactNode }>(children)) {
      const childProps = children.props;
      const mergedChildren = isInteractive
        ? renderInteractiveContent(childProps.children, resolvedVariant, resolvedSize === 'sm')
        : childProps.children;
      return React.cloneElement(
        children,
        {
          ...props,
          className: cn(classes, childProps.className),
          ref,
        } as React.HTMLAttributes<HTMLElement>,
        mergedChildren,
      );
    }

    return (
      <button className={classes} ref={ref} {...props}>
        {isInteractive
          ? renderInteractiveContent(children, resolvedVariant, resolvedSize === 'sm')
          : children}
      </button>
    );
  },
);
Button.displayName = 'Button';
