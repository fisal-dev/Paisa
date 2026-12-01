import type { HTMLAttributes } from 'react';
import { cn } from './cn';

export type BadgeTone = 'neutral' | 'brand' | 'income' | 'expense' | 'warning';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-surface-muted text-ink-secondary border-border-subtle',
  brand: 'bg-brand-soft text-brand border-transparent',
  income: 'bg-income-soft text-income border-transparent',
  expense: 'bg-expense-soft text-expense border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
};

export function Badge({ tone = 'neutral', className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap',
        toneClasses[tone],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
