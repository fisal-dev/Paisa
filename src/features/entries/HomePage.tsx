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
import { useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight, CornerUpLeft, Download, Plus, Wallet } from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { DEFAULT_CATEGORIES } from '@/lib/categoryColors';
import {
  formatDayHeader,
  formatMonthYear,
  getMonthShortName,
  isValidMonthKey,
  shiftMonthKey,
} from '@/lib/dates';
import { db, restoreEntryLocal, softDeleteEntryLocal } from '@/lib/db';
import {
  getWarmCategories,
  getWarmHomeEntries,
  updateWarmHomeCache,
} from '@/lib/homeCache';
import { formatINR } from '@/lib/money';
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
const EMPTY_ENTRIES: Entry[] = [];
const EMPTY_CATEGORIES: Category[] = [];

export function HomePage() {
  const { openQuickAdd, openEditEntry, showToast } = useQuickAdd();
  const [searchParams, setSearchParams] = useSearchParams();

  const { currentMonth, today, greeting, todayDisplay } = useLiveISTClock();
  const [slideState, setSlideState] = useState<{ dir: 'next' | 'prev' | null; seq: number }>({
    dir: null,
    seq: 0,
  });
  const [collapsingIds, setCollapsingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [mountSnapshotIds, setMountSnapshotIds] = useState<ReadonlySet<string> | null>(() => {
    const warm = getWarmHomeEntries(currentMonth);
    return warm ? new Set(warm.map((e) => e.id)) : null;
  });

  const paramMonth = searchParams.get('month');
  const monthKey =
    paramMonth && isValidMonthKey(paramMonth) ? paramMonth : currentMonth;

  const warmEntries = getWarmHomeEntries(monthKey);
  const warmCategories = getWarmCategories();

  // Salary & all entries count in the month of their entry date (YYYY-MM).
  // Uses warm in-memory snapshot from LockScreen so unlock renders on frame 1 with 0 CLS.
  const entriesResult = useLiveQuery(
    async () => {
      const start = `${monthKey}-01`;
      const end = `${monthKey}-31`;
      const rows = await db.entries
        .where('date')
        .between(start, end, true, true)
        .toArray();
      return rows
        .filter((row) => !row.deleted)
        .sort((a, b) =>
          b.date !== a.date
            ? b.date.localeCompare(a.date)
            : b.createdAt.localeCompare(a.createdAt)
        );
    },
    [monthKey],
    warmEntries
  );

  const dbCategoriesResult = useLiveQuery(
    () => db.categories.toArray(),
    [],
    warmCategories
  );

  const isLoadingMonth = entriesResult === undefined;
  const entries = entriesResult ?? EMPTY_ENTRIES;
  const dbCategories = dbCategoriesResult ?? EMPTY_CATEGORIES;

  // Keep warm cache fresh so returning from /year or /settings also paints with 0 CLS
  useEffect(() => {
    if (entriesResult !== undefined && dbCategoriesResult !== undefined) {
      updateWarmHomeCache(monthKey, entriesResult, dbCategoriesResult);
    }
  }, [monthKey, entriesResult, dbCategoriesResult]);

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
    const dir: 'next' | 'prev' = nextMonth > monthKey ? 'next' : 'prev';
    setSlideState((prev) => ({ dir, seq: prev.seq + 1 }));
    setSearchParams(nextMonth === currentMonth ? {} : { month: nextMonth }, {
      replace: true,
    });
  };

  const handleShiftMonth = (delta: number) => {
    setMonth(shiftMonthKey(monthKey, delta));
  };

  const handleDeleteEntry = async (entry: Entry) => {
    setCollapsingIds((prev) => {
      const next = new Set(prev);
      next.add(entry.id);
      return next;
    });
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 180);
    });
    const deleted = await softDeleteEntryLocal(entry.id);
    setCollapsingIds((prev) => {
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

  // Capture initial entry IDs on first data paint when cold-started (no warm cache)
  if (mountSnapshotIds === null && !isLoadingMonth) {
    setMountSnapshotIds(new Set(entries.map((e) => e.id)));
  }

  // Horizontal swipe gesture on the month header / summary card / empty area
  const swipeStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const handleMonthSwipeStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-entry-row]')) return;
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
      className="flex flex-col gap-5"
      onPointerDown={handleMonthSwipeStart}
      onPointerUp={handleMonthSwipeEnd}
      onPointerCancel={() => {
        swipeStartRef.current = null;
      }}
      style={{ touchAction: 'pan-y' }}
    >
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

        <div className="flex min-w-0 flex-1 flex-col items-center justify-center text-center">
          <h1 className="max-w-full truncate text-base min-[360px]:text-lg font-bold leading-tight tracking-tight text-ink-primary">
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
            onClick={() => setExportOpen(true)}
            aria-label="Export"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Directional slide wrapper for month switches (un-animated on first paint) */}
      <div
        key={`${monthKey}-${slideState.seq}`}
        className={cn(
          'flex flex-col gap-5',
          slideState.dir === 'next' && 'paisa-slide-next',
          slideState.dir === 'prev' && 'paisa-slide-prev'
        )}
      >
        {/* Income / Spent / Balance + Spent % Bar Card */}
        <MonthSummaryCard
          income={totalIncome}
          spent={totalSpent}
          balance={balance}
        />

        {/* Day-Grouped Entries (newest first) or Friendly Empty State */}
        <section aria-label="Entries" className="flex flex-col gap-4">
          {isLoadingMonth ? (
            <div className="min-h-[220px]" aria-hidden="true" />
          ) : dayGroups.length === 0 ? (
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
                <div key={group.date} className="flex flex-col gap-2">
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
                      const isNewRow =
                        mountSnapshotIds !== null && !mountSnapshotIds.has(entry.id);
                      const isCollapsing = collapsingIds.has(entry.id);
                      const staggerStyle: CSSProperties | undefined =
                        isNewRow && idx < 8
                          ? ({ '--stagger': idx } as CSSProperties)
                          : undefined;
                      return (
                        <div
                          key={entry.id}
                          className={cn(
                            'paisa-row-collapse',
                            isNewRow && idx < 8 && 'paisa-row-enter'
                          )}
                          data-collapsing={isCollapsing ? 'true' : undefined}
                          style={staggerStyle}
                        >
                          <div>
                            <SwipeableEntryRow
                              entry={entry}
                              category={categoryMap.get(entry.category)}
                              onEdit={openEditEntry}
                              onDelete={(target) => void handleDeleteEntry(target)}
                            />
                          </div>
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

      {exportOpen ? (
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
