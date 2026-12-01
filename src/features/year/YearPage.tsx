import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  PieChart as PieChartIcon,
  TrendingUp,
} from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import { ExportDialog } from '@/features/export/ExportDialog';
import { getCategoryColorStyle } from '@/lib/categoryColors';
import { currentYearIST, getMonthShortName } from '@/lib/dates';
import { db } from '@/lib/db';
import { formatINR } from '@/lib/money';
import { useDirection } from '@/lib/motion';
import { useDesktopHorizontalScroll } from '@/lib/useDesktopHorizontalScroll';
import type { Category, Entry } from '@/lib/types';
import {
  selectAvailableYears,
  selectMonthCategoryBreakdown,
  selectYearAnalytics,
  type KpiDelta,
} from './selectors';
import {
  CategoryDonutChart,
  MonthlyBarChart,
  StackedMonthlyChart,
} from './YearCharts';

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
  const currentYear = currentYearIST();
  const [exportOpen, setExportOpen] = useState(false);

  const allEntries = useLiveQuery(() => db.entries.toArray(), [], [] as Entry[]);
  const allCategories = useLiveQuery(() => db.categories.toArray(), [], [] as Category[]);

  const availableYears = useMemo(
    () => selectAvailableYears(allEntries, currentYear),
    [allEntries, currentYear]
  );

  const [pickedYear, setPickedYear] = useState<number>(currentYear);
  const selectedYear = availableYears.includes(pickedYear) ? pickedYear : currentYear;
  const { direction: yearDir } = useDirection(selectedYear);

  // Month filter for "Spend by Category" (null = All months in selectedYear)
  const [filterMonthKey, setFilterMonthKey] = useState<string | null>(null);
  // Highlighted category on "Spending by month & category" stacked chart
  const [highlightedCategory, setHighlightedCategory] = useState<string | null>(null);

  const setMonthFilterRowEl = useDesktopHorizontalScroll();

  const selectYearWithSlide = (nextYear: number) => {
    if (nextYear === selectedYear) return;
    setPickedYear(nextYear);
    setFilterMonthKey(null);
    setHighlightedCategory(null);
  };

  const analytics = useMemo(
    () => selectYearAnalytics(allEntries, selectedYear, allCategories),
    [allEntries, selectedYear, allCategories]
  );

  const {
    kpis,
    comparison,
    monthlySeries,
    categoryBreakdown,
    monthlySummaries,
    stackedMonthly,
    monthsWithData,
  } = analytics;

  const monthsWithDataSet = useMemo(() => new Set(monthsWithData), [monthsWithData]);
  const activeFilterMonth =
    filterMonthKey &&
    filterMonthKey.startsWith(`${selectedYear}-`) &&
    monthsWithDataSet.has(filterMonthKey)
      ? filterMonthKey
      : null;
  const { direction: filterDir } = useDirection(activeFilterMonth ?? '');

  const filteredCategoryStats = useMemo(() => {
    if (!activeFilterMonth) {
      return { breakdown: categoryBreakdown, totalSpent: kpis.spent };
    }
    return selectMonthCategoryBreakdown(allEntries, activeFilterMonth, allCategories);
  }, [activeFilterMonth, categoryBreakdown, kpis.spent, allEntries, allCategories]);

  const activeHighlight =
    highlightedCategory &&
    stackedMonthly.series.some((s) => s.name === highlightedCategory)
      ? highlightedCategory
      : null;

  const yearIndex = availableYears.indexOf(selectedYear);
  const canGoPrev = yearIndex > 0;
  const canGoNext = yearIndex >= 0 && yearIndex < availableYears.length - 1;

  const handleOpenMonthOnHome = (monthKey: string) => {
    navigate(`/?month=${monthKey}`);
  };

  const handleBarSelectMonth = (monthKey: string) => {
    if (!monthsWithDataSet.has(monthKey)) return;
    setFilterMonthKey((prev) => (prev === monthKey ? null : monthKey));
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

          <div className="overflow-hidden px-1.5">
            <h1
              key={selectedYear}
              data-testid="selected-year-heading"
              className={cn(
                'font-mono text-lg min-[360px]:text-xl font-extrabold tracking-tight text-ink-primary tabular-money whitespace-nowrap',
                yearDir === 'forward' && 'paisa-title-next',
                yearDir === 'backward' && 'paisa-title-prev'
              )}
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
          onClick={() => setExportOpen(true)}
          aria-label={`Export ${selectedYear}`}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Export {selectedYear}</span>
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
                  'min-h-[44px] shrink-0 rounded-full border px-4 font-mono text-xs font-bold tabular-money paisa-press cursor-pointer whitespace-nowrap',
                  active
                    ? 'border-brand bg-brand text-brand-on'
                    : 'border-border-subtle bg-surface text-ink-secondary paisa-hover-muted'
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
        key={selectedYear}
        aria-label="Annual key metrics"
        className={cn(
          'grid grid-cols-2 gap-2.5 min-[360px]:gap-3',
          yearDir === 'forward' && 'paisa-slide-next',
          yearDir === 'backward' && 'paisa-slide-prev'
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
              'mt-1 truncate whitespace-nowrap font-mono text-base min-[360px]:text-lg font-extrabold tabular-money',
              kpis.savingsRate < 0 ? 'text-expense' : 'text-brand'
            )}
          >
            {kpis.savingsRate}%
          </p>
          <DeltaLine delta={comparison?.savingsRate} />
        </Card>

        <Card
          data-testid="kpi-avg-monthly"
          className="col-span-2 flex items-center justify-between gap-3 p-3.5 min-[360px]:p-4"
        >
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
              <TrendingUp className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
              <span className="truncate">Avg monthly spend</span>
            </p>
            <p className="mt-1 truncate whitespace-nowrap font-mono text-base min-[360px]:text-lg font-extrabold text-ink-primary tabular-money">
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
            <p className="text-xs text-ink-muted">Tap a month bar to filter categories</p>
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

        <MonthlyBarChart data={monthlySeries} onSelectMonth={handleBarSelectMonth} />
      </Card>

      {/* 4b. Month by month summary list (newest first) */}
      <Card padded={false} className="overflow-hidden">
        <div className="border-b border-border-subtle px-4 py-3.5">
          <h2 className="text-sm font-bold text-ink-primary">Month by month</h2>
          <p className="text-xs text-ink-muted">Tap a month to open it on Home</p>
        </div>

        {monthlySummaries.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-ink-muted">
            No monthly activity recorded in {selectedYear}.
          </div>
        ) : (
          <div
            data-testid="month-by-month-list"
            className="divide-y divide-border-subtle"
          >
            {monthlySummaries.map((m) => {
              const barPct = Math.min(100, Math.max(0, Math.round(m.spentRatio * 100)));
              const barColor =
                m.spentRatio > 1
                  ? '#f43f5e' // red > 100%
                  : m.spentRatio >= 0.7
                    ? '#f59e0b' // amber 70–100%
                    : '#10b981'; // green < 70%
              const topStyle = m.topCategory
                ? getCategoryColorStyle(m.topCategory.color)
                : null;

              return (
                <button
                  key={m.monthKey}
                  type="button"
                  onClick={() => handleOpenMonthOnHome(m.monthKey)}
                  aria-label={`Open ${m.monthName} ${selectedYear} on Home`}
                  className="flex min-h-[56px] w-full flex-col gap-2 px-4 py-3 text-left paisa-hover-muted paisa-press cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-bold text-ink-primary">
                        {m.monthName}
                      </span>
                      {m.topCategory && topStyle ? (
                        <span
                          className={cn(
                            'inline-flex max-w-[130px] shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            topStyle.selectedBg,
                            topStyle.selectedBorder,
                            topStyle.selectedText
                          )}
                        >
                          <span aria-hidden="true">{m.topCategory.icon}</span>
                          <span className="truncate">{m.topCategory.name}</span>
                        </span>
                      ) : null}
                    </div>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-ink-muted"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-money">
                    <div className="min-w-0">
                      <span className="block font-sans text-[10px] font-medium text-ink-muted">
                        Income
                      </span>
                      <span className="block truncate whitespace-nowrap font-bold text-income">
                        {formatINR(m.income)}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block font-sans text-[10px] font-medium text-ink-muted">
                        Spent
                      </span>
                      <span className="block truncate whitespace-nowrap font-bold text-expense">
                        {formatINR(m.spent)}
                      </span>
                    </div>
                    <div className="min-w-0 text-right">
                      <span className="block font-sans text-[10px] font-medium text-ink-muted">
                        Saved
                      </span>
                      <span
                        className={cn(
                          'block truncate whitespace-nowrap font-bold',
                          m.saved < 0 ? 'text-expense' : 'text-ink-primary'
                        )}
                      >
                        {formatINR(m.saved)}
                      </span>
                    </div>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="paisa-bar-scale h-full w-full rounded-full"
                      style={{
                        transform: `scaleX(${barPct / 100})`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* 4c. Stacked Monthly Chart: Spending by month & category */}
      {stackedMonthly.series.length > 0 ? (
        <Card>
          <div className="mb-3">
            <h2 className="text-sm font-bold text-ink-primary">
              Spending by month &amp; category
            </h2>
            <p className="text-xs text-ink-muted">
              Top {Math.min(6, stackedMonthly.series.length)} categories · Tap legend to highlight
            </p>
          </div>

          <StackedMonthlyChart
            data={stackedMonthly}
            highlightedCategory={activeHighlight}
          />

          <div
            role="group"
            aria-label="Highlight category in chart"
            className="mt-3 flex flex-wrap gap-1.5 border-t border-border-subtle pt-3"
          >
            {stackedMonthly.series.map((s) => {
              const selected = activeHighlight === s.name;
              const dimmed = activeHighlight !== null && !selected;
              return (
                <button
                  key={s.name}
                  type="button"
                  aria-pressed={selected}
                  data-testid={`stacked-legend-${s.name}`}
                  onClick={() =>
                    setHighlightedCategory((prev) => (prev === s.name ? null : s.name))
                  }
                  className={cn(
                    'inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold paisa-press transition-opacity duration-150 cursor-pointer',
                    selected
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-border-subtle bg-app text-ink-secondary paisa-hover-muted',
                    dimmed && 'opacity-45'
                  )}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: s.hex }}
                    aria-hidden="true"
                  />
                  <span className="max-w-[140px] truncate">{s.name}</span>
                </button>
              );
            })}
          </div>
        </Card>
      ) : null}

      {/* 4a. Category Donut + Month Filter + Ranked List */}
      <Card padded={false} className="overflow-hidden">
        <div className="border-b border-border-subtle px-4 py-3.5">
          <h2
            data-testid="spend-by-category-title"
            className="text-sm font-bold text-ink-primary"
          >
            {activeFilterMonth
              ? `Spend by Category · ${getMonthShortName(activeFilterMonth)}`
              : 'Spend by Category'}
          </h2>
          <p className="text-xs text-ink-muted">
            {activeFilterMonth
              ? `Ranked highest to lowest for ${getMonthShortName(activeFilterMonth)} ${selectedYear}`
              : `Ranked highest to lowest for ${selectedYear}`}
          </p>

          {/* Horizontal Month Filter Chips (All, Jan..Dec) */}
          <div
            ref={setMonthFilterRowEl}
            role="tablist"
            aria-label="Filter categories by month"
            className="no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 py-0.5 [@media(hover:hover)_and_(pointer:fine)]:cursor-grab [@media(hover:hover)_and_(pointer:fine)]:[mask-image:linear-gradient(to_right,transparent,#000_16px,#000_calc(100%-32px),transparent)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeFilterMonth === null}
              data-testid="cat-month-chip-all"
              onClick={() => setFilterMonthKey(null)}
              className={cn(
                'inline-flex min-h-[44px] shrink-0 items-center rounded-xl border px-3 text-xs font-semibold paisa-press cursor-pointer whitespace-nowrap',
                activeFilterMonth === null
                  ? 'border-brand bg-brand text-brand-on shadow-xs'
                  : 'border-border-subtle bg-app text-ink-secondary paisa-hover-muted'
              )}
            >
              All
            </button>
            {monthlySeries.map((m) => {
              const hasData = monthsWithDataSet.has(m.monthKey);
              const selected = activeFilterMonth === m.monthKey;
              return (
                <button
                  key={m.monthKey}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={!hasData}
                  data-testid={`cat-month-chip-${m.monthLabel.toLowerCase()}`}
                  onClick={() => setFilterMonthKey(m.monthKey)}
                  className={cn(
                    'inline-flex min-h-[44px] shrink-0 items-center rounded-xl border px-3 font-mono text-xs font-semibold paisa-press cursor-pointer whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none',
                    selected
                      ? 'border-brand bg-brand text-brand-on shadow-xs'
                      : 'border-border-subtle bg-app text-ink-secondary paisa-hover-muted'
                  )}
                >
                  {m.monthLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div
          key={activeFilterMonth ?? 'all'}
          className={cn(
            filterDir === 'forward' && 'paisa-seg-next',
            filterDir === 'backward' && 'paisa-seg-prev'
          )}
        >
          {filteredCategoryStats.breakdown.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
                <PieChartIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-semibold text-ink-primary">
                No expenses recorded{' '}
                {activeFilterMonth
                  ? `in ${getMonthShortName(activeFilterMonth)} ${selectedYear}`
                  : `in ${selectedYear}`}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Category shares will appear here once you log expenses.
              </p>
            </div>
          ) : (
            <>
              <div className="px-4 py-4">
                <CategoryDonutChart
                  data={filteredCategoryStats.breakdown}
                  totalSpent={filteredCategoryStats.totalSpent}
                />
              </div>

              <div
                data-testid="category-ranked-list"
                className="divide-y divide-border-subtle border-t border-border-subtle"
              >
                {filteredCategoryStats.breakdown.map((cat) => {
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
                              className="paisa-bar-scale h-full w-full rounded-full"
                              style={{
                                transform: `scaleX(${Math.max(0.02, Math.min(1, cat.percent / 100))})`,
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
        </div>
      </Card>

      <ExportDialog
        open={exportOpen}
        initialPeriod={{ kind: 'year', year: selectedYear }}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}

export default YearPage;
