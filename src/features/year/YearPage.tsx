import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  PieChart as PieChartIcon,
  TrendingUp,
} from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import { exportYearToExcel } from '@/features/export';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { getCategoryColorStyle } from '@/lib/categoryColors';
import { currentYearIST } from '@/lib/dates';
import { db } from '@/lib/db';
import { formatINR } from '@/lib/money';
import type { Category, Entry } from '@/lib/types';
import {
  selectAvailableYears,
  selectYearAnalytics,
  type KpiDelta,
} from './selectors';
import { CategoryDonutChart, MonthlyBarChart } from './YearCharts';

function DeltaLine({ delta }: { delta: KpiDelta | undefined }) {
  if (!delta) return null;
  return (
    <p
      className={cn(
        'mt-1 truncate text-[11px] font-semibold tabular-money',
        delta.tone === 'positive'
          ? 'text-income'
          : delta.tone === 'negative'
            ? 'text-expense'
            : 'text-ink-muted'
      )}
    >
      {delta.label}
    </p>
  );
}

function formatSharePercent(percent: number): string {
  if (percent <= 0) return '0%';
  if (percent < 0.5) return '<1%';
  return `${Math.round(percent)}%`;
}

export function YearPage() {
  const navigate = useNavigate();
  const { showToast } = useQuickAdd();
  const currentYear = currentYearIST();
  const [exporting, setExporting] = useState(false);

  const allEntries = useLiveQuery(() => db.entries.toArray(), [], [] as Entry[]);
  const allCategories = useLiveQuery(() => db.categories.toArray(), [], [] as Category[]);

  const availableYears = useMemo(
    () => selectAvailableYears(allEntries, currentYear),
    [allEntries, currentYear]
  );

  const [pickedYear, setPickedYear] = useState<number>(currentYear);
  const [yearSlide, setYearSlide] = useState<{ dir: 'next' | 'prev' | null; seq: number }>({
    dir: null,
    seq: 0,
  });
  const selectedYear = availableYears.includes(pickedYear) ? pickedYear : currentYear;

  const selectYearWithSlide = (nextYear: number) => {
    if (nextYear === selectedYear) return;
    setYearSlide((prev) => ({
      dir: nextYear > selectedYear ? 'next' : 'prev',
      seq: prev.seq + 1,
    }));
    setPickedYear(nextYear);
  };

  const analytics = useMemo(
    () => selectYearAnalytics(allEntries, selectedYear, allCategories),
    [allEntries, selectedYear, allCategories]
  );

  const { kpis, comparison, monthlySeries, categoryBreakdown } = analytics;
  const yearIndex = availableYears.indexOf(selectedYear);
  const canGoPrev = yearIndex > 0;
  const canGoNext = yearIndex >= 0 && yearIndex < availableYears.length - 1;

  const handleSelectMonth = (monthKey: string) => {
    navigate(`/?month=${monthKey}`);
  };

  const handleExportYear = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const filename = await exportYearToExcel(selectedYear);
      showToast(`Exported ${filename}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Year Picker + Export Button */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="secondary"
            size="icon"
            disabled={!canGoPrev}
            onClick={() => {
              const prev = availableYears[yearIndex - 1];
              if (prev !== undefined) selectYearWithSlide(prev);
            }}
            aria-label="Previous year"
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>

          <div className="px-1.5">
            <h1
              data-testid="selected-year-heading"
              className="font-mono text-lg min-[360px]:text-xl font-extrabold tracking-tight text-ink-primary tabular-money whitespace-nowrap"
            >
              {selectedYear}
            </h1>
          </div>

          <Button
            variant="secondary"
            size="icon"
            disabled={!canGoNext}
            onClick={() => {
              const next = availableYears[yearIndex + 1];
              if (next !== undefined) selectYearWithSlide(next);
            }}
            aria-label="Next year"
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>

        <Button
          variant="secondary"
          size="sm"
          disabled={exporting}
          onClick={() => void handleExportYear()}
          aria-label={`Export ${selectedYear} to Excel`}
        >
          {exporting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{exporting ? 'Exporting…' : `Export ${selectedYear}`}</span>
        </Button>
      </div>

      {/* Year Quick-Switch Pills (shown when more than one year is available) */}
      {availableYears.length > 1 ? (
        <div
          role="tablist"
          aria-label="Select year"
          className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 min-[360px]:-mx-4 min-[360px]:px-4"
        >
          {availableYears.map((y) => {
            const active = y === selectedYear;
            return (
              <button
                key={y}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectYearWithSlide(y)}
                className={cn(
                  'min-h-[44px] shrink-0 rounded-full border px-4 font-mono text-xs font-bold tabular-money cursor-pointer whitespace-nowrap',
                  active
                    ? 'border-brand bg-brand text-brand-on'
                    : 'border-border-subtle bg-surface text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
                )}
              >
                {y}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Directional slide for KPI cards on year switch */}
      <section
        key={`kpis-${selectedYear}-${yearSlide.seq}`}
        aria-label="Annual key metrics"
        className={cn(
          'grid grid-cols-2 gap-2.5 min-[360px]:gap-3',
          yearSlide.dir === 'next' && 'paisa-slide-next',
          yearSlide.dir === 'prev' && 'paisa-slide-prev'
        )}
      >
        <Card data-testid="kpi-income" className="min-w-0 p-3.5 min-[360px]:p-4">
          <p className="truncate text-xs font-semibold text-ink-muted">Total income</p>
          <p className="mt-1 truncate whitespace-nowrap font-mono text-base min-[360px]:text-lg font-extrabold text-income tabular-money">
            {formatINR(kpis.income)}
          </p>
          <DeltaLine delta={comparison?.income} />
        </Card>

        <Card data-testid="kpi-spent" className="min-w-0 p-3.5 min-[360px]:p-4">
          <p className="truncate text-xs font-semibold text-ink-muted">Total spent</p>
          <p className="mt-1 truncate whitespace-nowrap font-mono text-base min-[360px]:text-lg font-extrabold text-expense tabular-money">
            {formatINR(kpis.spent)}
          </p>
          <DeltaLine delta={comparison?.spent} />
        </Card>

        <Card data-testid="kpi-saved" className="min-w-0 p-3.5 min-[360px]:p-4">
          <p className="truncate text-xs font-semibold text-ink-muted">Saved</p>
          <p
            className={cn(
              'mt-1 truncate whitespace-nowrap font-mono text-base min-[360px]:text-lg font-extrabold tabular-money',
              kpis.saved < 0 ? 'text-expense' : 'text-ink-primary'
            )}
          >
            {formatINR(kpis.saved)}
          </p>
          <DeltaLine delta={comparison?.saved} />
        </Card>

        <Card data-testid="kpi-savings-rate" className="min-w-0 p-3.5 min-[360px]:p-4">
          <p className="truncate text-xs font-semibold text-ink-muted">Savings rate</p>
          <p
            className={cn(
              'mt-1 flex items-center gap-1.5 whitespace-nowrap font-mono text-base min-[360px]:text-lg font-extrabold tabular-money',
              kpis.savingsRate < 0 ? 'text-expense' : 'text-brand'
            )}
          >
            <TrendingUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{kpis.savingsRate}%</span>
          </p>
          <DeltaLine delta={comparison?.savingsRate} />
        </Card>

        <Card data-testid="kpi-avg-monthly" className="col-span-2 flex items-center justify-between gap-3 p-3.5 min-[360px]:p-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-ink-muted">Avg monthly spend</p>
            <p className="mt-1 truncate whitespace-nowrap font-mono text-lg min-[360px]:text-xl font-extrabold text-ink-primary tabular-money">
              {formatINR(kpis.avgMonthlySpend)}
            </p>
            <DeltaLine delta={comparison?.avgMonthlySpend} />
          </div>
          <span className="shrink-0 whitespace-nowrap rounded-xl bg-surface-muted px-2.5 py-1.5 text-right font-mono text-[11px] font-semibold text-ink-secondary tabular-money">
            {kpis.monthsWithExpense}{' '}
            {kpis.monthsWithExpense === 1 ? 'month' : 'months'}
            <br />
            <span className="font-sans font-normal text-ink-muted">with spend</span>
          </span>
        </Card>
      </section>

      {/* Grouped Bar Chart: Jan–Dec Income vs Expense */}
      <Card>
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-ink-primary">Income vs Spent</h2>
            <p className="text-xs text-ink-muted">Tap any month bar to open it</p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-semibold text-ink-secondary">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" aria-hidden="true" />
              Income
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-rose-500" aria-hidden="true" />
              Spent
            </span>
          </div>
        </div>

        <MonthlyBarChart data={monthlySeries} onSelectMonth={handleSelectMonth} />

        {/* Accessible quick-tap month row for 1-tap navigation on any device (≥44px targets) */}
        <div
          aria-label="Open month on Home"
          className="mt-3 grid grid-cols-4 min-[360px]:grid-cols-6 gap-1.5 border-t border-border-subtle pt-3"
        >
          {monthlySeries.map((m) => {
            const hasActivity = m.income > 0 || m.expense > 0;
            return (
              <button
                key={m.monthKey}
                type="button"
                onClick={() => handleSelectMonth(m.monthKey)}
                aria-label={`Open ${m.monthLabel} ${selectedYear}`}
                className={cn(
                  'min-h-[44px] rounded-xl text-center font-mono text-xs font-semibold cursor-pointer whitespace-nowrap',
                  hasActivity
                    ? 'bg-surface-muted text-ink-primary hover:bg-brand-soft hover:text-brand'
                    : 'text-ink-muted/70 hover:bg-surface-muted hover:text-ink-secondary'
                )}
              >
                {m.monthLabel}
              </button>
            );
          })}
        </div>
      </Card>

      {/* Category Donut + Ranked List */}
      <Card padded={false} className="overflow-hidden">
        <div className="border-b border-border-subtle px-4 py-3.5">
          <h2 className="text-sm font-bold text-ink-primary">Spend by Category</h2>
          <p className="text-xs text-ink-muted">Ranked highest to lowest for {selectedYear}</p>
        </div>

        {categoryBreakdown.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
              <PieChartIcon className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-semibold text-ink-primary">
              No expenses recorded in {selectedYear}
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Category shares will appear here once you log expenses.
            </p>
          </div>
        ) : (
          <>
            <div className="px-4 py-4">
              <CategoryDonutChart data={categoryBreakdown} totalSpent={kpis.spent} />
            </div>

            <div
              data-testid="category-ranked-list"
              className="divide-y divide-border-subtle border-t border-border-subtle"
            >
              {categoryBreakdown.map((cat) => {
                const style = getCategoryColorStyle(cat.color);
                return (
                  <div
                    key={cat.name}
                    className="flex items-center gap-3 px-4 py-3"
                  >
                    <span
                      className={cn(
                        'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm leading-none',
                        style.selectedBg,
                        style.selectedBorder
                      )}
                      aria-hidden="true"
                    >
                      {cat.icon}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="min-w-0 truncate text-sm font-semibold text-ink-primary">
                          {cat.name}
                        </p>
                        <p className="shrink-0 whitespace-nowrap font-mono text-sm font-bold text-ink-primary tabular-money">
                          {formatINR(cat.amount)}
                        </p>
                      </div>

                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.min(100, cat.percent))}%`,
                              backgroundColor: cat.hex,
                            }}
                          />
                        </div>
                        <span className="w-9 shrink-0 text-right font-mono text-[11px] font-semibold text-ink-muted tabular-money">
                          {formatSharePercent(cat.percent)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

export default YearPage;
