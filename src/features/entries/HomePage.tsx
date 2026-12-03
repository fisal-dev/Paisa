import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ChevronLeft,
  ChevronRight,
  CornerUpLeft,
  Download,
  FileText,
  Plus,
  Wallet,
} from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import {
  buildSlipEntryNote,
  computeSlipDefaultEntryDate,
  findSalaryCategoryName,
  getNewPayslipBannerItems,
} from '@/features/slips/slipSalaryHelpers';
import { DEFAULT_CATEGORIES } from '@/lib/categoryColors';
import {
  formatDayHeader,
  formatMonthYear,
  getMonthName,
  getMonthShortName,
  isValidMonthKey,
  shiftMonthKey,
} from '@/lib/dates';
import {
  dismissSlipBannerLocal,
  restoreEntryLocal,
  softDeleteEntryLocal,
  useCategories,
  useDismissedSlipIds,
  useEntries,
  useSlips,
} from '@/lib/db';
import { formatINR } from '@/lib/money';
import { prefersReducedMotion, useDirection, useFlip } from '@/lib/motion';
import { useLiveISTClock } from '@/lib/useLiveISTClock';
import type { Category, Entry } from '@/lib/types';
import { MonthSummaryCard } from './MonthSummaryCard';
import { SwipeableEntryRow } from './SwipeableEntryRow';

interface DayGroup {
  date: string;
  entries: Entry[];
  daySpent: number;
}

const ExportDialog = lazy(() => import('@/features/export/ExportDialog'));

const MONTH_SWIPE_THRESHOLD_PX = 56;

// Tracks months already viewed this session so row entrance stagger only plays
// on the first visit to a switched month (never on initial app load or sync refresh).
const visitedMonthsThisSession = new Set<string>();

export function HomePage() {
  const { open: quickAddOpen, openQuickAdd, openQuickAddPrefilled, openEditEntry, showToast } = useQuickAdd();
  const [searchParams, setSearchParams] = useSearchParams();

  const { currentMonth, today, greeting, todayDisplay } = useLiveISTClock();
  const [exitingIds, setExitingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [exportRequested, setExportRequested] = useState(false);

  const paramMonth = searchParams.get('month');
  const monthKey =
    paramMonth && isValidMonthKey(paramMonth) ? paramMonth : currentMonth;

  const { direction: monthDir } = useDirection(monthKey);
  const entriesSectionRef = useRef<HTMLElement | null>(null);

  const allEntries = useEntries();
  const dbCategories = useCategories();
  const allSlips = useSlips();
  const dismissedSlipIds = useDismissedSlipIds();

  const newPayslipBanners = useMemo(
    () => getNewPayslipBannerItems(allSlips, allEntries, dismissedSlipIds),
    [allSlips, allEntries, dismissedSlipIds]
  );

  // Salary & all entries count in the month of their entry date (YYYY-MM).
  // Filtered synchronously from the in-memory decrypted store (0 CLS on unlock).
  const entries = useMemo(() => {
    const start = `${monthKey}-01`;
    const end = `${monthKey}-31`;
    return allEntries
      .filter((row) => !row.deleted && row.date >= start && row.date <= end)
      .sort((a, b) =>
        b.date !== a.date
          ? b.date.localeCompare(a.date)
          : b.createdAt.localeCompare(a.createdAt)
      );
  }, [allEntries, monthKey]);

  // Mark month as visited once rendered so revisits & sync refreshes never re-stagger rows
  useEffect(() => {
    visitedMonthsThisSession.add(monthKey);
  }, [monthKey]);

  const shouldStaggerMonth =
    monthDir !== 'none' && !visitedMonthsThisSession.has(monthKey);

  const entriesIdsKey = useMemo(() => entries.map((e) => e.id).join(','), [entries]);
  const { capturePositions } = useFlip(entriesSectionRef, entriesIdsKey);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const def of DEFAULT_CATEGORIES) {
      map.set(def.name, def);
    }
    for (const cat of dbCategories) {
      map.set(cat.name, cat);
    }
    return map;
  }, [dbCategories]);

  const { totalIncome, totalSpent, balance } = useMemo(() => {
    let inc = 0;
    let exp = 0;
    for (const entry of entries) {
      if (entry.type === 'income') inc += entry.amount;
      else exp += entry.amount;
    }
    return {
      totalIncome: inc,
      totalSpent: exp,
      balance: inc - exp,
    };
  }, [entries]);

  const dayGroups = useMemo<DayGroup[]>(() => {
    const map = new Map<string, DayGroup>();
    for (const entry of entries) {
      const existing = map.get(entry.date);
      if (existing) {
        existing.entries.push(entry);
        if (entry.type === 'expense') existing.daySpent += entry.amount;
      } else {
        map.set(entry.date, {
          date: entry.date,
          entries: [entry],
          daySpent: entry.type === 'expense' ? entry.amount : 0,
        });
      }
    }
    return Array.from(map.values());
  }, [entries]);

  const setMonth = (nextMonth: string) => {
    setSearchParams(nextMonth === currentMonth ? {} : { month: nextMonth }, {
      replace: true,
    });
  };

  const handleShiftMonth = (delta: number) => {
    setMonth(shiftMonthKey(monthKey, delta));
  };

  const handleDeleteEntry = async (entry: Entry) => {
    setExitingIds((prev) => {
      const next = new Set(prev);
      next.add(entry.id);
      return next;
    });
    if (!prefersReducedMotion()) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 105);
      });
    }
    capturePositions();
    const deleted = await softDeleteEntryLocal(entry.id);
    setExitingIds((prev) => {
      const next = new Set(prev);
      next.delete(entry.id);
      return next;
    });
    if (!deleted) return;
    showToast(
      `Deleted ${formatINR(deleted.amount)} · ${deleted.category}`,
      async () => {
        await restoreEntryLocal(deleted.id);
      }
    );
  };

  // Horizontal swipe gesture on the month header / summary card / empty area
  const swipeStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const handleMonthSwipeStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    if (quickAddOpen || exportOpen) return;
    if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        '[data-entry-row], button, a, input, textarea, select, [data-testid="payslip-banners"], [data-testid="app-bottom-tabbar"], [role="dialog"]'
      )
    ) {
      return;
    }
    swipeStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
  };

  const handleMonthSwipeEnd = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || start.pointerId !== event.pointerId) return;

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;

    if (
      Math.abs(dx) >= MONTH_SWIPE_THRESHOLD_PX &&
      Math.abs(dx) > Math.abs(dy) * 1.4
    ) {
      if (dx < 0) {
        handleShiftMonth(1); // Swipe left -> next month
      } else {
        handleShiftMonth(-1); // Swipe right -> previous month
      }
    }
  };

  return (
    <div
      data-testid="home-month-view"
      className="flex flex-1 min-h-0 flex-col gap-5"
      onPointerDown={handleMonthSwipeStart}
      onPointerUp={handleMonthSwipeEnd}
      onPointerCancel={() => {
        swipeStartRef.current = null;
      }}
      style={{ touchAction: 'pan-y', paddingBottom: '6.5rem' }}
    >
      {/* New payslip banners (email / share only, max 2 stacked + "+N more") */}
      {newPayslipBanners.length > 0 ? (
        <div data-testid="payslip-banners" className="flex flex-col gap-2">
          {newPayslipBanners.slice(0, 2).map((slip) => (
            <div
              key={slip.id}
              data-testid={`payslip-banner-${slip.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand/25 bg-brand-soft/60 px-3.5 py-2.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-brand">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                </span>
                <p className="min-w-0 text-xs font-semibold text-ink-primary">
                  {getMonthName(slip.month)} payslip received. Add salary entry
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  data-testid={`payslip-banner-add-${slip.id}`}
                  onClick={() => {
                    const salaryCategory = findSalaryCategoryName(dbCategories);
                    openQuickAddPrefilled({
                      type: 'income',
                      category: salaryCategory,
                      date: computeSlipDefaultEntryDate(slip),
                      note: buildSlipEntryNote(slip.month),
                      sourceSlipId: slip.id,
                    });
                  }}
                  className="min-h-[36px] px-3 text-xs"
                >
                  Add
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid={`payslip-banner-dismiss-${slip.id}`}
                  onClick={() => void dismissSlipBannerLocal(slip.id)}
                  className="min-h-[36px] px-2.5 text-xs text-ink-muted"
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
          {newPayslipBanners.length > 2 ? (
            <Link
              to="/slips"
              data-testid="payslip-banner-more"
              className="self-start px-1 text-xs font-bold text-brand hover:underline"
            >
              +{newPayslipBanners.length - 2} more
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Synchronous IST Greeting & Today's Date (present on first paint) */}
      <div className="flex items-baseline justify-between gap-2">
        <p
          data-testid="home-greeting"
          className="min-w-0 truncate text-xs font-semibold text-ink-secondary"
        >
          {greeting}
        </p>
        <p
          data-testid="home-today-date"
          className="shrink-0 whitespace-nowrap text-xs font-medium text-ink-muted"
        >
          {todayDisplay}
        </p>
      </div>

      {/* Month Switcher — fixed 44px row height, entries line fixed at h-4 */}
      <div className="flex h-11 items-center justify-between gap-1.5">
        <Button
          variant="secondary"
          size="icon"
          onClick={() => handleShiftMonth(-1)}
          aria-label="Previous month"
        >
          <ChevronLeft className="h-5 w-5" />
        </Button>

        <div className="flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden text-center">
          <h1
            key={monthKey}
            className={cn(
              'max-w-full truncate text-base min-[360px]:text-lg font-bold leading-tight tracking-tight text-ink-primary',
              monthDir === 'forward' && 'paisa-title-next',
              monthDir === 'backward' && 'paisa-title-prev'
            )}
          >
            {formatMonthYear(monthKey)}
          </h1>
          <div className="flex h-4 items-center gap-1.5">
            <p className="text-xs font-medium text-ink-muted tabular-money whitespace-nowrap">
              {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
            </p>
            {monthKey !== currentMonth ? (
              <button
                type="button"
                onClick={() => setMonth(currentMonth)}
                aria-label="Go to current month"
                className="-my-2 inline-flex min-h-[44px] items-center px-1 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1 rounded-full border border-brand/40 px-2.5 py-0.5 text-[11px] font-bold text-brand whitespace-nowrap">
                  <CornerUpLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {getMonthShortName(currentMonth)}
                  {monthKey.slice(0, 4) !== currentMonth.slice(0, 4)
                    ? ` ${currentMonth.slice(0, 4)}`
                    : ''}
                </span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="secondary"
            size="icon"
            onClick={() => handleShiftMonth(1)}
            aria-label="Next month"
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            onClick={() => {
              setExportRequested(true);
              setExportOpen(true);
            }}
            aria-label="Export"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Directional slide wrapper for month switches (un-animated on first paint) */}
      <div
        key={monthKey}
        className={cn(
          'flex flex-col gap-5',
          monthDir === 'forward' && 'paisa-slide-next',
          monthDir === 'backward' && 'paisa-slide-prev'
        )}
      >
        {/* Income / Spent / Balance + Spent % Bar Card */}
        <MonthSummaryCard
          income={totalIncome}
          spent={totalSpent}
          balance={balance}
        />

        {/* Day-Grouped Entries (newest first) or Friendly Empty State */}
        <section ref={entriesSectionRef} aria-label="Entries" className="flex flex-col gap-4">
          {dayGroups.length === 0 ? (
            <Card className="flex flex-col items-center justify-center px-5 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <Wallet className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="mt-3.5 text-base font-bold text-ink-primary">
                No entries for {formatMonthYear(monthKey)}
              </h2>
              <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-ink-muted">
                Log your first expense or salary for this month — it takes under 5 seconds and
                works offline.
              </p>
              <Button
                variant="primary"
                size="md"
                onClick={openQuickAdd}
                className="mt-4"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add entry</span>
              </Button>
            </Card>
          ) : (
            (() => {
              let rowCounter = 0;
              return dayGroups.map((group) => (
                <div
                  key={group.date}
                  data-flip-id={`day-${group.date}`}
                  className="flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h2 className="min-w-0 truncate text-xs font-bold uppercase tracking-wider text-ink-muted">
                      {formatDayHeader(group.date, today)}
                    </h2>
                    <span
                      data-testid={`day-spent-${group.date}`}
                      className="shrink-0 whitespace-nowrap font-mono text-xs font-semibold text-ink-muted tabular-money"
                    >
                      {group.daySpent > 0 ? `Spent ${formatINR(group.daySpent)}` : '₹0 spent'}
                    </span>
                  </div>

                  <Card
                    padded={false}
                    className="divide-y divide-border-subtle overflow-hidden"
                    data-entry-row="true"
                  >
                    {group.entries.map((entry) => {
                      const idx = rowCounter++;
                      const isExiting = exitingIds.has(entry.id);
                      const staggerStyle: CSSProperties | undefined =
                        shouldStaggerMonth && idx < 8
                          ? ({ '--stagger': idx } as CSSProperties)
                          : undefined;
                      return (
                        <div
                          key={entry.id}
                          data-flip-id={entry.id}
                          className={cn(
                            isExiting && 'paisa-row-exit',
                            !isExiting && shouldStaggerMonth && idx < 8 && 'paisa-row-enter'
                          )}
                          style={staggerStyle}
                        >
                          <SwipeableEntryRow
                            entry={entry}
                            category={categoryMap.get(entry.category)}
                            onEdit={openEditEntry}
                            onDelete={(target) => void handleDeleteEntry(target)}
                          />
                        </div>
                      );
                    })}
                  </Card>
                </div>
              ));
            })()
          )}
        </section>
      </div>

      {exportRequested ? (
        <Suspense fallback={null}>
          <ExportDialog
            open={exportOpen}
            initialPeriod={{ kind: 'month', monthKey }}
            onClose={() => setExportOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
