import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-brand text-brand-on hover:bg-brand-hover active:scale-[0.98] shadow-sm',
  secondary:
    'bg-surface-muted text-ink-primary border border-border-subtle hover:bg-surface-hover active:scale-[0.98]',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-surface-muted hover:text-ink-primary active:scale-[0.98]',
  danger:
    'bg-expense-soft text-expense hover:opacity-90 active:scale-[0.98]',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-xs font-semibold rounded-xl gap-1.5',
  md: 'h-11 px-4 text-sm font-semibold rounded-xl gap-2',
  lg: 'h-12 px-5 text-base font-semibold rounded-2xl gap-2',
  icon: 'h-10 w-10 rounded-xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-[transform,opacity] duration-150 cursor-pointer disabled:opacity-50 disabled:pointer-events-none select-none',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    />
  );
}
