import { useEffect, type ReactNode } from 'react';
import { Delete } from 'lucide-react';
import { cn } from '@/components/ui';

export interface PinPadProps {
  value: string;
  onChange: (next: string) => void;
  onComplete: (pin: string) => void;
  disabled?: boolean;
  shaking?: boolean;
  loading?: boolean;
  error?: string | null;
  helper?: string | null;
  leftAction?: ReactNode;
  enableKeyboard?: boolean;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function PinPad({
  value,
  onChange,
  onComplete,
  disabled = false,
  shaking = false,
  loading = false,
  error = null,
  helper = null,
  leftAction,
  enableKeyboard = true,
}: PinPadProps) {
  const pushDigit = (digit: string) => {
    if (disabled || value.length >= 4) return;
    const next = `${value}${digit}`;
    onChange(next);
    if (next.length === 4) {
      onComplete(next);
    }
  };

  const popDigit = () => {
    if (disabled || value.length === 0) return;
    onChange(value.slice(0, -1));
  };

  useEffect(() => {
    if (!enableKeyboard || disabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        pushDigit(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        popDigit();
      } else if (event.key === 'Escape' && value.length > 0) {
        event.preventDefault();
        onChange('');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  return (
    <div className="flex w-full flex-col items-center">
      {/* 4-Dot Indicator */}
      <div
        className={cn(
          'flex items-center justify-center gap-4 py-2',
          shaking && 'animate-paisa-shake'
        )}
        role="group"
        aria-label={`PIN entry, ${value.length} of 4 digits entered`}
      >
        {[0, 1, 2, 3].map((index) => {
          const filled = index < value.length;
          return (
            <span
              key={index}
              className={cn(
                'h-4 w-4 rounded-full border-2 transition-[transform,opacity] duration-[120ms]',
                error && shaking
                  ? 'border-expense bg-expense scale-105'
                  : filled
                    ? 'border-brand bg-brand scale-110'
                    : 'border-border-strong bg-transparent',
                loading && filled && 'paisa-pin-dot-pulse'
              )}
              style={
                loading && filled ? { animationDelay: `${index * 90}ms` } : undefined
              }
            />
          );
        })}
      </div>

      {/* Status / Error Line (fixed min-height so keypad never jumps) */}
      <div className="mt-2 flex min-h-6 items-center justify-center px-4 text-center">
        {error ? (
          <p role="alert" className="text-xs font-semibold text-expense tabular-money">
            {error}
          </p>
        ) : helper ? (
          <p
            data-testid="pin-pad-helper"
            role="status"
            className="text-xs font-medium text-ink-muted tabular-money"
          >
            {helper}
          </p>
        ) : null}
      </div>

      {/* Numeric Keypad */}
      <div className="paisa-pin-grid mt-5 grid w-full max-w-[272px] grid-cols-3 justify-items-center gap-3.5">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={disabled}
            onClick={() => pushDigit(digit)}
            aria-label={`Digit ${digit}`}
            className="paisa-pin-key flex h-16 w-16 items-center justify-center rounded-2xl border border-border-subtle bg-surface font-mono text-2xl font-bold text-ink-primary shadow-xs paisa-press paisa-hover-muted active:bg-brand-soft active:border-brand disabled:opacity-40 disabled:pointer-events-none select-none cursor-pointer tabular-money"
          >
            {digit}
          </button>
        ))}

        {/* Bottom-left optional slot */}
        <div className="paisa-pin-key flex h-16 w-16 items-center justify-center">
          {leftAction ?? null}
        </div>

        {/* Zero */}
        <button
          type="button"
          disabled={disabled}
          onClick={() => pushDigit('0')}
          aria-label="Digit 0"
          className="paisa-pin-key flex h-16 w-16 items-center justify-center rounded-2xl border border-border-subtle bg-surface font-mono text-2xl font-bold text-ink-primary shadow-xs paisa-press paisa-hover-muted active:bg-brand-soft active:border-brand disabled:opacity-40 disabled:pointer-events-none select-none cursor-pointer tabular-money"
        >
          0
        </button>

        {/* Backspace */}
        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={popDigit}
          aria-label="Delete last digit"
          className="paisa-pin-key flex h-16 w-16 items-center justify-center rounded-2xl text-ink-secondary paisa-press paisa-hover-muted disabled:opacity-30 disabled:pointer-events-none select-none cursor-pointer"
        >
          <Delete className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
