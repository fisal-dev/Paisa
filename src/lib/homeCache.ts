import { currentMonthKeyIST } from './dates';
import { db } from './db';
import type { Category, Entry } from './types';

interface WarmHomeSnapshot {
  monthKey: string;
  entries: Entry[];
  categories: Category[];
}

let warmSnapshot: WarmHomeSnapshot | null = null;
let warmPromise: Promise<WarmHomeSnapshot> | null = null;

function sortMonthEntries(rows: readonly Entry[]): Entry[] {
  return rows
    .filter((row) => !row.deleted)
    .sort((a, b) =>
      b.date !== a.date
        ? b.date.localeCompare(a.date)
        : b.createdAt.localeCompare(a.createdAt)
    );
}

/**
 * Opens IndexedDB and pre-reads the given month's entries + categories into memory
 * (typically called while the Lock screen is displayed so unlock paints real data
 * on frame 1 with zero layout shift, even offline).
 */
export function warmHomeData(monthKey: string = currentMonthKeyIST()): Promise<WarmHomeSnapshot> {
  if (warmSnapshot && warmSnapshot.monthKey === monthKey) {
    return Promise.resolve(warmSnapshot);
  }
  if (warmPromise) return warmPromise;

  warmPromise = (async () => {
    await db.open();
    const start = `${monthKey}-01`;
    const end = `${monthKey}-31`;
    const [rawEntries, categories] = await Promise.all([
      db.entries.where('date').between(start, end, true, true).toArray(),
      db.categories.toArray(),
    ]);
    const snapshot: WarmHomeSnapshot = {
      monthKey,
      entries: sortMonthEntries(rawEntries),
      categories,
    };
    warmSnapshot = snapshot;
    return snapshot;
  })().finally(() => {
    warmPromise = null;
  });

  return warmPromise;
}

export function getWarmHomeEntries(monthKey: string): Entry[] | undefined {
  return warmSnapshot && warmSnapshot.monthKey === monthKey
    ? warmSnapshot.entries
    : undefined;
}

export function getWarmCategories(): Category[] | undefined {
  return warmSnapshot ? warmSnapshot.categories : undefined;
}

export function updateWarmHomeCache(
  monthKey: string,
  entries: Entry[],
  categories: Category[]
): void {
  warmSnapshot = { monthKey, entries, categories };
}

export function clearWarmHomeCache(): void {
  warmSnapshot = null;
}
