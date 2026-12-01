import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { cn } from '@/components/ui';
import { formatINR } from '@/lib/money';

export interface MonthSummaryCardProps {
  income: number;
  spent: number;
  balance: number;
}

export function MonthSummaryCard({ income, spent, balance }: MonthSummaryCardProps) {
  // Cross-fade summary amounts only when values change after first mount (no count-up or load fade)
  const [initialValues] = useState(() => ({ income, spent, balance }));
  const incomeChanged = income !== initialValues.income;
  const spentChanged = spent !== initialValues.spent;
  const balanceChanged = balance !== initialValues.balance;
  const isNegative = balance < 0;
  const rawPct =
    income > 0 ? Math.round((spent / income) * 100) : spent > 0 ? 100 : 0;
  const clampedPct = Math.min(100, Math.max(0, rawPct));

  const barColor =
    rawPct >= 100 || isNegative
      ? '#fb7185' // rose-400
      : rawPct >= 80
        ? '#fbbf24' // amber-400
        : '#34d399'; // emerald-400

  return (
    <section
      aria-label="Monthly summary"
      className="relative overflow-hidden rounded-3xl p-5 text-white shadow-lg select-none"
      style={{
        background: 'linear-gradient(145deg, #27457B 0%, #1F3864 55%, #132444 100%)',
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/[0.06]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-14 -left-10 h-36 w-36 rounded-full bg-emerald-400/[0.08]"
      />

      {/* Balance Row */}
      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-100/80">
            Balance
          </p>
          <p
            key={balanceChanged ? `bal-${balance}` : 'bal-init'}
            data-testid="month-balance"
            className={cn(
              'mt-1 truncate whitespace-nowrap font-mono text-2xl min-[360px]:text-3xl font-bold tracking-tight tabular-money',
              isNegative ? 'text-rose-300' : 'text-white',
              balanceChanged && 'paisa-value-fade'
            )}
          >
            {formatINR(balance)}
          </p>
        </div>

        <span
          data-testid="spent-percent"
          className={cn(
            'shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-money',
            rawPct >= 100 || isNegative
              ? 'bg-rose-500/25 text-rose-200'
              : 'bg-white/12 text-blue-50'
          )}
        >
          {rawPct}% spent
        </span>
      </div>

      {/* Spent % Progress Bar */}
      <div className="relative mt-4">
        <div
          role="progressbar"
          aria-label="Percentage of income spent"
          aria-valuenow={clampedPct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 w-full overflow-hidden rounded-full bg-white/15"
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${clampedPct}%`,
              backgroundColor: barColor,
            }}
          />
        </div>
      </div>

      {/* Income & Spent Split */}
      <div className="relative mt-4 grid grid-cols-2 gap-3 border-t border-white/12 pt-4">
        <div className="flex min-w-0 items-center gap-2 min-[360px]:gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15 text-emerald-300">
            <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium text-blue-100/75">Income</p>
            <p
              key={incomeChanged ? `inc-${income}` : 'inc-init'}
              data-testid="month-income"
              className={cn(
                'truncate whitespace-nowrap font-mono text-xs min-[360px]:text-sm font-semibold text-emerald-200 tabular-money',
                incomeChanged && 'paisa-value-fade'
              )}
            >
              {formatINR(income)}
            </p>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-2 min-[360px]:gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-400/15 text-rose-300">
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium text-blue-100/75">Spent</p>
            <p
              key={spentChanged ? `sp-${spent}` : 'sp-init'}
              data-testid="month-spent"
              className={cn(
                'truncate whitespace-nowrap font-mono text-xs min-[360px]:text-sm font-semibold text-white tabular-money',
                spentChanged && 'paisa-value-fade'
              )}
            >
              {formatINR(spent)}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
