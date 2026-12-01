import { DEFAULT_CATEGORIES, getCategoryColorStyle } from '@/lib/categoryColors';
import { getMonthShortName, getMonthsInYear } from '@/lib/dates';
import { formatCompactINR } from '@/lib/money';
import type { Category, Entry } from '@/lib/types';

export interface MonthlyBarPoint {
  monthKey: string; // YYYY-MM
  monthLabel: string; // Jan..Dec
  income: number;
  expense: number;
}

export interface CategorySpendItem {
  name: string;
  icon: string;
  color: string;
  hex: string;
  amount: number;
  percent: number; // 0–100 (exact float)
}

export interface YearKpiStats {
  income: number;
  spent: number;
  saved: number;
  savingsRate: number; // integer %
  avgMonthlySpend: number; // spent / monthsWithExpense
  monthsWithExpense: number;
  entryCount: number;
}

export interface KpiDelta {
  label: string; // e.g. "+12% vs 2025" or "+4 pts vs 2025"
  tone: 'positive' | 'negative' | 'neutral';
}

export interface YearComparison {
  prevYear: number;
  income: KpiDelta;
  spent: KpiDelta;
  saved: KpiDelta;
  savingsRate: KpiDelta;
  avgMonthlySpend: KpiDelta;
}

export interface YearAnalytics {
  year: number;
  kpis: YearKpiStats;
  comparison: YearComparison | null;
  monthlySeries: MonthlyBarPoint[];
  categoryBreakdown: CategorySpendItem[];
}

/**
 * Returns sorted ascending list of years that have any non-deleted entry,
 * always including `currentYear`.
 */
export function selectAvailableYears(entries: readonly Entry[], currentYear: number): number[] {
  const years = new Set<number>([currentYear]);
  for (const entry of entries) {
    if (entry.deleted) continue;
    const y = Number(entry.date.slice(0, 4));
    if (Number.isInteger(y) && y >= 2000 && y <= 2100) {
      years.add(y);
    }
  }
  return Array.from(years).sort((a, b) => a - b);
}

function computeYearKpis(entries: readonly Entry[], yearPrefix: string): YearKpiStats {
  let income = 0;
  let spent = 0;
  let entryCount = 0;
  const expenseMonths = new Set<string>();

  for (const entry of entries) {
    if (entry.deleted || !entry.date.startsWith(yearPrefix)) continue;
    entryCount++;
    if (entry.type === 'income') {
      income += entry.amount;
    } else {
      spent += entry.amount;
      if (entry.amount > 0) {
        expenseMonths.add(entry.date.slice(0, 7));
      }
    }
  }

  const saved = income - spent;
  const savingsRate = income > 0 ? Math.round((saved / income) * 100) : 0;
  const monthsWithExpense = expenseMonths.size;
  const avgMonthlySpend =
    monthsWithExpense > 0 ? Math.round(spent / monthsWithExpense) : 0;

  return {
    income,
    spent,
    saved,
    savingsRate,
    avgMonthlySpend,
    monthsWithExpense,
    entryCount,
  };
}

function buildCurrencyDelta(
  current: number,
  previous: number,
  prevYear: number,
  higherIsBetter: boolean
): KpiDelta {
  const diff = current - previous;
  if (diff === 0) {
    return { label: `Same as ${prevYear}`, tone: 'neutral' };
  }

  const isGood = higherIsBetter ? diff > 0 : diff < 0;
  const tone: KpiDelta['tone'] = isGood ? 'positive' : 'negative';

  if (previous === 0) {
    const sign = diff > 0 ? '+' : '−';
    return {
      label: `${sign}${formatCompactINR(Math.abs(diff))} vs ${prevYear}`,
      tone,
    };
  }

  const pct = Math.round((diff / Math.abs(previous)) * 100);
  if (pct === 0) {
    const sign = diff > 0 ? '+' : '−';
    return {
      label: `${sign}${formatCompactINR(Math.abs(diff))} vs ${prevYear}`,
      tone,
    };
  }

  const sign = pct > 0 ? '+' : '';
  return {
    label: `${sign}${pct}% vs ${prevYear}`,
    tone,
  };
}

function buildRateDelta(currentRate: number, prevRate: number, prevYear: number): KpiDelta {
  const diff = currentRate - prevRate;
  if (diff === 0) {
    return { label: `Same as ${prevYear}`, tone: 'neutral' };
  }
  const sign = diff > 0 ? '+' : '';
  return {
    label: `${sign}${diff} pts vs ${prevYear}`,
    tone: diff > 0 ? 'positive' : 'negative',
  };
}

export function selectYearAnalytics(
  entries: readonly Entry[],
  year: number,
  categories: readonly Category[]
): YearAnalytics {
  const yearPrefix = `${year}-`;
  const prevYear = year - 1;
  const prevPrefix = `${prevYear}-`;

  const kpis = computeYearKpis(entries, yearPrefix);
  const prevKpis = computeYearKpis(entries, prevPrefix);

  const comparison: YearComparison | null =
    prevKpis.entryCount > 0
      ? {
          prevYear,
          income: buildCurrencyDelta(kpis.income, prevKpis.income, prevYear, true),
          spent: buildCurrencyDelta(kpis.spent, prevKpis.spent, prevYear, false),
          saved: buildCurrencyDelta(kpis.saved, prevKpis.saved, prevYear, true),
          savingsRate: buildRateDelta(kpis.savingsRate, prevKpis.savingsRate, prevYear),
          avgMonthlySpend: buildCurrencyDelta(
            kpis.avgMonthlySpend,
            prevKpis.avgMonthlySpend,
            prevYear,
            false
          ),
        }
      : null;

  // Build Jan–Dec series
  const monthMap = new Map<string, MonthlyBarPoint>();
  for (const monthKey of getMonthsInYear(year)) {
    monthMap.set(monthKey, {
      monthKey,
      monthLabel: getMonthShortName(monthKey),
      income: 0,
      expense: 0,
    });
  }

  // Build category lookup map (Defaults overridden by Dexie categories)
  const categoryMeta = new Map<string, Category>();
  for (const def of DEFAULT_CATEGORIES) {
    categoryMeta.set(def.name, def);
  }
  for (const cat of categories) {
    categoryMeta.set(cat.name, cat);
  }

  const spendByCategory = new Map<string, number>();

  for (const entry of entries) {
    if (entry.deleted || !entry.date.startsWith(yearPrefix)) continue;

    const monthKey = entry.date.slice(0, 7);
    const point = monthMap.get(monthKey);
    if (point) {
      if (entry.type === 'income') point.income += entry.amount;
      else point.expense += entry.amount;
    }

    if (entry.type === 'expense' && entry.amount > 0) {
      const catName = entry.category || 'Other';
      spendByCategory.set(catName, (spendByCategory.get(catName) ?? 0) + entry.amount);
    }
  }

  const categoryBreakdown: CategorySpendItem[] = Array.from(spendByCategory.entries())
    .map(([name, amount]) => {
      const meta = categoryMeta.get(name);
      const color = meta?.color ?? 'slate';
      const style = getCategoryColorStyle(color);
      return {
        name,
        icon: meta?.icon || '🏷️',
        color,
        hex: style.hex,
        amount,
        percent: kpis.spent > 0 ? (amount / kpis.spent) * 100 : 0,
      };
    })
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  return {
    year,
    kpis,
    comparison,
    monthlySeries: Array.from(monthMap.values()),
    categoryBreakdown,
  };
}
