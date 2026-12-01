import { DEFAULT_CATEGORIES, getCategoryColorStyle } from '@/lib/categoryColors';
import {
  formatMonthYear,
  getMonthName,
  getMonthShortName,
  getMonthsInYear,
  IST_TIMEZONE,
} from '@/lib/dates';
import { getAllCategories, getAllEntries } from '@/lib/db';
import type { Category, Entry, EntryType } from '@/lib/types';

export type ExportPeriod =
  | { kind: 'month'; monthKey: string } // 'YYYY-MM'
  | { kind: 'year'; year: number }
  | { kind: 'all' };

export type ExportFormat = 'excel' | 'pdf';

export interface ExportCategoryRow {
  name: string;
  type: EntryType;
  count: number;
  amount: number;
  share: number | null; // 0..1 ratio of its type total
  hex: string;
  icon: string;
}

export interface ExportMonthlyRow {
  monthKey: string;
  monthName: string;
  income: number;
  spent: number;
  saved: number;
  savingsRate: number | null; // null when income === 0
  hasData: boolean;
}

export interface ExportYearRow {
  year: number;
  income: number;
  spent: number;
  saved: number;
  savingsRate: number | null; // null when income === 0
}

export interface ExportDataset {
  period: ExportPeriod;
  periodLabel: string; // e.g. 'December 2026', '2026', 'All Years'
  documentTitle: string; // e.g. 'Paisa Statement · December 2026', 'Paisa Report · 2026'
  pdfSubtitle: string; // e.g. 'December 2026 Statement', '2026 Annual Report', 'All-time Report'
  generatedLongIST: string; // e.g. 'Generated on 1 Dec 2026, 8:54 PM IST'
  generatedShortIST: string; // e.g. 'Generated 1 Dec 2026'
  entries: Entry[];
  income: number;
  spent: number;
  saved: number;
  savingsRate: number | null;
  biggestExpense: Entry | null;
  expenseCategories: ExportCategoryRow[];
  incomeCategories: ExportCategoryRow[];
  top5Categories: ExportCategoryRow[];
  monthlyRows: ExportMonthlyRow[];
  yearRows: ExportYearRow[];
}

export function getExportPeriodLabel(period: ExportPeriod): string {
  if (period.kind === 'month') return formatMonthYear(period.monthKey);
  if (period.kind === 'year') return String(period.year);
  return 'All Years';
}

export function getExportPdfSubtitle(period: ExportPeriod): string {
  if (period.kind === 'month') return `${formatMonthYear(period.monthKey)} Statement`;
  if (period.kind === 'year') return `${period.year} Annual Report`;
  return 'All-time Report';
}

export function getExportDocumentTitle(period: ExportPeriod): string {
  if (period.kind === 'month') return `Paisa Statement · ${formatMonthYear(period.monthKey)}`;
  if (period.kind === 'year') return `Paisa Report · ${period.year}`;
  return 'Paisa Report · All Years';
}

export function getExportFilename(
  period: ExportPeriod,
  ext: 'xlsx' | 'pdf',
  entries?: readonly Entry[]
): string {
  if (period.kind === 'month') {
    const [yearStr = ''] = period.monthKey.split('-');
    const monthName = getMonthName(period.monthKey);
    return `Paisa_Statement_${monthName}_${yearStr}.${ext}`;
  }
  if (period.kind === 'year') {
    return `Paisa_Report_${period.year}.${ext}`;
  }

  // All years: derive range from first to last month with non-deleted entries
  let minMonth = '';
  let maxMonth = '';
  if (entries) {
    for (const e of entries) {
      if (e.deleted || !e.date || e.date.length < 7) continue;
      const mk = e.date.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mk)) continue;
      if (!minMonth || mk < minMonth) minMonth = mk;
      if (!maxMonth || mk > maxMonth) maxMonth = mk;
    }
  }

  if (!minMonth || !maxMonth) {
    return `Paisa_Report_All_Years.${ext}`;
  }

  const formatShortMonthYear = (mk: string) =>
    `${getMonthShortName(mk)}_${mk.slice(0, 4)}`;

  if (minMonth === maxMonth) {
    return `Paisa_Report_${formatShortMonthYear(minMonth)}.${ext}`;
  }

  return `Paisa_Report_${formatShortMonthYear(minMonth)}_to_${formatShortMonthYear(maxMonth)}.${ext}`;
}

const istLongDateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const istShortDateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const utcDayHeaderFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const utcShortDayFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

const utcTableDateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

export function parseIsoDateUTC(dateStr: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return null;
  return new Date(Date.UTC(y, mo - 1, d));
}

export function formatUtcDayHeaderLong(dateStr: string): string {
  const dt = parseIsoDateUTC(dateStr);
  return dt ? utcDayHeaderFmt.format(dt) : dateStr;
}

export function formatUtcDayHeaderShort(dateStr: string): string {
  const dt = parseIsoDateUTC(dateStr);
  return dt ? utcShortDayFmt.format(dt) : dateStr;
}

export function formatUtcDateDisplay(dateStr: string): string {
  const dt = parseIsoDateUTC(dateStr);
  return dt ? utcTableDateFmt.format(dt).replace(/\s+/g, '-') : dateStr;
}

function formatGeneratedLongIST(now: Date): string {
  const formatted = istLongDateTimeFmt
    .format(now)
    .replace(/\bam\b/i, 'AM')
    .replace(/\bpm\b/i, 'PM');
  return `Generated on ${formatted} IST`;
}

function formatGeneratedShortIST(now: Date): string {
  return `Generated ${istShortDateFmt.format(now)}`;
}

export async function loadExportDataset(period: ExportPeriod): Promise<ExportDataset> {
  const allEntries = getAllEntries();
  const dbCategories = getAllCategories();

  const rawEntries =
    period.kind === 'month'
      ? allEntries.filter(
          (e) => e.date >= `${period.monthKey}-01` && e.date <= `${period.monthKey}-31`
        )
      : period.kind === 'year'
        ? allEntries.filter(
            (e) => e.date >= `${period.year}-01-01` && e.date <= `${period.year}-12-31`
          )
        : allEntries;

  const catMap = new Map<string, Category>();
  for (const def of DEFAULT_CATEGORIES) catMap.set(`${def.type}:${def.name}`, def);
  for (const cat of dbCategories) catMap.set(`${cat.type}:${cat.name}`, cat);

  const entries = rawEntries
    .filter((e) => !e.deleted)
    .sort((a, b) =>
      a.date !== b.date
        ? a.date.localeCompare(b.date)
        : a.createdAt.localeCompare(b.createdAt)
    );

  let income = 0;
  let spent = 0;
  let biggestExpense: Entry | null = null;

  const expCatMap = new Map<string, { count: number; amount: number }>();
  const incCatMap = new Map<string, { count: number; amount: number }>();

  for (const e of entries) {
    const amt = Math.round(Math.abs(e.amount));
    const catName = e.category || 'Other';
    if (e.type === 'income') {
      income += amt;
      const cur = incCatMap.get(catName) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += amt;
      incCatMap.set(catName, cur);
    } else {
      spent += amt;
      if (!biggestExpense || amt > Math.round(Math.abs(biggestExpense.amount))) {
        biggestExpense = e;
      }
      const cur = expCatMap.get(catName) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += amt;
      expCatMap.set(catName, cur);
    }
  }

  const saved = income - spent;
  const savingsRate = income > 0 ? saved / income : null;

  const buildCatRows = (
    map: Map<string, { count: number; amount: number }>,
    type: EntryType,
    total: number
  ): ExportCategoryRow[] =>
    Array.from(map.entries())
      .map(([name, info]) => {
        const meta = catMap.get(`${type}:${name}`);
        const style = getCategoryColorStyle(meta?.color ?? '');
        return {
          name,
          type,
          count: info.count,
          amount: info.amount,
          share: total > 0 ? info.amount / total : null,
          hex: style.hex,
          icon: meta?.icon ?? '',
        };
      })
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  const expenseCategories = buildCatRows(expCatMap, 'expense', spent);
  const incomeCategories = buildCatRows(incCatMap, 'income', income);
  const top5Categories = expenseCategories.slice(0, 5);

  // Monthly breakdown (for year export): trim to [firstMonthWithData .. lastMonthWithData],
  // keeping any 0-activity months in the middle.
  const monthlyRows: ExportMonthlyRow[] = [];
  if (period.kind === 'year') {
    const months = getMonthsInYear(period.year);
    const byMonth = new Map<string, { income: number; spent: number; count: number }>();
    for (const mKey of months) byMonth.set(mKey, { income: 0, spent: 0, count: 0 });
    for (const e of entries) {
      const b = byMonth.get(e.date.slice(0, 7));
      if (!b) continue;
      b.count += 1;
      if (e.type === 'income') b.income += Math.round(Math.abs(e.amount));
      else b.spent += Math.round(Math.abs(e.amount));
    }
    const all12: ExportMonthlyRow[] = months.map((mKey) => {
      const b = byMonth.get(mKey) ?? { income: 0, spent: 0, count: 0 };
      const mSaved = b.income - b.spent;
      return {
        monthKey: mKey,
        monthName: getMonthName(mKey),
        income: b.income,
        spent: b.spent,
        saved: mSaved,
        savingsRate: b.income > 0 ? mSaved / b.income : null,
        hasData: b.count > 0,
      };
    });
    const firstIdx = all12.findIndex((r) => r.hasData);
    let lastIdx = -1;
    for (let i = all12.length - 1; i >= 0; i--) {
      if (all12[i]?.hasData) {
        lastIdx = i;
        break;
      }
    }
    if (firstIdx !== -1 && lastIdx >= firstIdx) {
      monthlyRows.push(...all12.slice(firstIdx, lastIdx + 1));
    }
  }

  // Years breakdown (for all-years export)
  const yearRows: ExportYearRow[] = [];
  if (period.kind === 'all') {
    const byYear = new Map<number, { income: number; spent: number }>();
    for (const e of entries) {
      const y = Number(e.date.slice(0, 4));
      if (!Number.isInteger(y) || y < 2000 || y > 2100) continue;
      const b = byYear.get(y) ?? { income: 0, spent: 0 };
      if (e.type === 'income') b.income += Math.round(Math.abs(e.amount));
      else b.spent += Math.round(Math.abs(e.amount));
      byYear.set(y, b);
    }
    for (const y of Array.from(byYear.keys()).sort((a, b) => a - b)) {
      const b = byYear.get(y) ?? { income: 0, spent: 0 };
      const ySaved = b.income - b.spent;
      yearRows.push({
        year: y,
        income: b.income,
        spent: b.spent,
        saved: ySaved,
        savingsRate: b.income > 0 ? ySaved / b.income : null,
      });
    }
  }

  const now = new Date();
  return {
    period,
    periodLabel: getExportPeriodLabel(period),
    documentTitle: getExportDocumentTitle(period),
    pdfSubtitle: getExportPdfSubtitle(period),
    generatedLongIST: formatGeneratedLongIST(now),
    generatedShortIST: formatGeneratedShortIST(now),
    entries,
    income,
    spent,
    saved,
    savingsRate,
    biggestExpense,
    expenseCategories,
    incomeCategories,
    top5Categories,
    monthlyRows,
    yearRows,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoke right after download starts so export blobs are never retained in memory
  window.requestAnimationFrame(() => {
    URL.revokeObjectURL(url);
  });
}
