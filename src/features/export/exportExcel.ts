import { db } from '@/lib/db';
import { getMonthName, getMonthShortName, getMonthsInYear } from '@/lib/dates';
import type { Entry } from '@/lib/types';

type XlsxModule = typeof import('xlsx');
type WorkSheet = import('xlsx').WorkSheet;

const INR_NUM_FMT = '₹#,##0';
const PCT_NUM_FMT = '0.0%';
const DATE_NUM_FMT = 'dd-mmm-yyyy';

function parseDateForExcel(dateStr: string): Date | string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return dateStr;
  return new Date(Date.UTC(y, mo - 1, d));
}

export function getYearExportFilename(year: number): string {
  return `Paisa_${year}.xlsx`;
}

export function getAllExportFilename(): string {
  return 'Paisa_all.xlsx';
}

function applyColumnFormats(
  XLSX: XlsxModule,
  ws: WorkSheet,
  rowCount: number,
  formatsByColIndex: Record<number, string>
): void {
  // Data starts on row index 1 (row 0 is header)
  for (let r = 1; r <= rowCount; r++) {
    for (const [colKey, numFmt] of Object.entries(formatsByColIndex)) {
      const c = Number(colKey);
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr] as { t?: string; z?: string } | undefined;
      if (cell && (cell.t === 'n' || cell.t === 'd')) {
        cell.z = numFmt;
      }
    }
  }
}

function buildEntriesSheet(XLSX: XlsxModule, entries: readonly Entry[]): WorkSheet {
  const sorted = [...entries].sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : a.createdAt.localeCompare(b.createdAt)
  );

  const aoa: Array<Array<string | number | Date>> = [
    ['Date', 'Type', 'Category', 'Item', 'Amount ₹', 'Note'],
  ];

  for (const e of sorted) {
    aoa.push([
      parseDateForExcel(e.date),
      e.type === 'income' ? 'Income' : 'Expense',
      e.category,
      e.item,
      Math.round(Math.abs(e.amount)),
      e.note,
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, UTC: true });
  ws['!cols'] = [
    { wch: 13 }, // Date
    { wch: 10 }, // Type
    { wch: 24 }, // Category
    { wch: 28 }, // Item
    { wch: 15 }, // Amount ₹
    { wch: 28 }, // Note
  ];
  applyColumnFormats(XLSX, ws, sorted.length, { 0: DATE_NUM_FMT, 4: INR_NUM_FMT });
  return ws;
}

function buildMonthlySheetForYear(
  XLSX: XlsxModule,
  year: number,
  entries: readonly Entry[]
): WorkSheet {
  const byMonth = new Map<string, { income: number; expense: number }>();
  const months = getMonthsInYear(year);
  for (const mKey of months) {
    byMonth.set(mKey, { income: 0, expense: 0 });
  }

  for (const e of entries) {
    const bucket = byMonth.get(e.date.slice(0, 7));
    if (!bucket) continue;
    if (e.type === 'income') bucket.income += e.amount;
    else bucket.expense += e.amount;
  }

  const aoa: Array<Array<string | number | null>> = [
    ['Month', 'Income', 'Expenses', 'Balance', 'Spent %'],
  ];

  let totalIncome = 0;
  let totalExpenses = 0;

  for (const mKey of months) {
    const bucket = byMonth.get(mKey) ?? { income: 0, expense: 0 };
    const inc = Math.round(bucket.income);
    const exp = Math.round(bucket.expense);
    const bal = inc - exp;
    const spentRatio = inc > 0 ? exp / inc : null;

    totalIncome += inc;
    totalExpenses += exp;

    aoa.push([getMonthName(mKey), inc, exp, bal, spentRatio]);
  }

  const totalBalance = totalIncome - totalExpenses;
  const totalSpentRatio = totalIncome > 0 ? totalExpenses / totalIncome : null;
  aoa.push(['TOTAL', totalIncome, totalExpenses, totalBalance, totalSpentRatio]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 15 }, // Month
    { wch: 16 }, // Income
    { wch: 16 }, // Expenses
    { wch: 16 }, // Balance
    { wch: 12 }, // Spent %
  ];
  applyColumnFormats(XLSX, ws, months.length + 1, {
    1: INR_NUM_FMT,
    2: INR_NUM_FMT,
    3: INR_NUM_FMT,
    4: PCT_NUM_FMT,
  });
  return ws;
}

function buildMonthlySheetAllYears(
  XLSX: XlsxModule,
  years: readonly number[],
  entries: readonly Entry[]
): WorkSheet {
  const byMonth = new Map<string, { income: number; expense: number }>();
  const allMonthKeys: string[] = [];

  for (const y of years) {
    for (const mKey of getMonthsInYear(y)) {
      allMonthKeys.push(mKey);
      byMonth.set(mKey, { income: 0, expense: 0 });
    }
  }

  for (const e of entries) {
    const bucket = byMonth.get(e.date.slice(0, 7));
    if (!bucket) continue;
    if (e.type === 'income') bucket.income += e.amount;
    else bucket.expense += e.amount;
  }

  const aoa: Array<Array<string | number | null>> = [
    ['Month', 'Income', 'Expenses', 'Balance', 'Spent %'],
  ];

  let totalIncome = 0;
  let totalExpenses = 0;

  for (const mKey of allMonthKeys) {
    const bucket = byMonth.get(mKey) ?? { income: 0, expense: 0 };
    const inc = Math.round(bucket.income);
    const exp = Math.round(bucket.expense);
    const bal = inc - exp;
    const spentRatio = inc > 0 ? exp / inc : null;

    totalIncome += inc;
    totalExpenses += exp;

    const yearStr = mKey.slice(0, 4);
    aoa.push([`${getMonthShortName(mKey)} ${yearStr}`, inc, exp, bal, spentRatio]);
  }

  const totalBalance = totalIncome - totalExpenses;
  const totalSpentRatio = totalIncome > 0 ? totalExpenses / totalIncome : null;
  aoa.push(['TOTAL', totalIncome, totalExpenses, totalBalance, totalSpentRatio]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 15 }, // Month
    { wch: 16 }, // Income
    { wch: 16 }, // Expenses
    { wch: 16 }, // Balance
    { wch: 12 }, // Spent %
  ];
  applyColumnFormats(XLSX, ws, allMonthKeys.length + 1, {
    1: INR_NUM_FMT,
    2: INR_NUM_FMT,
    3: INR_NUM_FMT,
    4: PCT_NUM_FMT,
  });
  return ws;
}

function buildCategoriesSheet(XLSX: XlsxModule, entries: readonly Entry[]): WorkSheet {
  const spendMap = new Map<string, number>();
  let totalSpend = 0;

  for (const e of entries) {
    if (e.type !== 'expense' || e.amount <= 0) continue;
    const cat = e.category || 'Other';
    const amt = Math.round(e.amount);
    spendMap.set(cat, (spendMap.get(cat) ?? 0) + amt);
    totalSpend += amt;
  }

  const ranked = Array.from(spendMap.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );

  const aoa: Array<Array<string | number>> = [['Category', 'Amount', '% of spend']];

  for (const [category, amount] of ranked) {
    const share = totalSpend > 0 ? amount / totalSpend : 0;
    aoa.push([category, amount, share]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 26 }, // Category
    { wch: 16 }, // Amount
    { wch: 14 }, // % of spend
  ];
  applyColumnFormats(XLSX, ws, ranked.length, {
    1: INR_NUM_FMT,
    2: PCT_NUM_FMT,
  });
  return ws;
}

function buildYearsSheet(
  XLSX: XlsxModule,
  years: readonly number[],
  entries: readonly Entry[]
): WorkSheet {
  const byYear = new Map<number, { income: number; expense: number }>();
  for (const y of years) {
    byYear.set(y, { income: 0, expense: 0 });
  }

  for (const e of entries) {
    const y = Number(e.date.slice(0, 4));
    const bucket = byYear.get(y);
    if (!bucket) continue;
    if (e.type === 'income') bucket.income += e.amount;
    else bucket.expense += e.amount;
  }

  const aoa: Array<Array<string | number>> = [
    ['Year', 'Income', 'Expenses', 'Balance', 'Savings rate'],
  ];

  for (const y of years) {
    const bucket = byYear.get(y) ?? { income: 0, expense: 0 };
    const inc = Math.round(bucket.income);
    const exp = Math.round(bucket.expense);
    const bal = inc - exp;
    const savingsRate = inc > 0 ? bal / inc : 0;
    aoa.push([y, inc, exp, bal, savingsRate]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 10 }, // Year
    { wch: 16 }, // Income
    { wch: 16 }, // Expenses
    { wch: 16 }, // Balance
    { wch: 15 }, // Savings rate
  ];
  applyColumnFormats(XLSX, ws, years.length, {
    1: INR_NUM_FMT,
    2: INR_NUM_FMT,
    3: INR_NUM_FMT,
    4: PCT_NUM_FMT,
  });
  return ws;
}

function triggerWorkbookDownload(XLSX: XlsxModule, wb: import('xlsx').WorkBook, filename: string): void {
  const arrayBuffer = XLSX.write(wb, {
    bookType: 'xlsx',
    type: 'array',
    cellDates: true,
  }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}

/**
 * Dynamically imports SheetJS and downloads `Paisa_<year>.xlsx`
 * containing Entries, Monthly (with TOTAL), and Categories sheets.
 * Deleted entries are excluded.
 */
export async function exportYearToExcel(year: number): Promise<string> {
  const [XLSX, rawEntries] = await Promise.all([
    import('xlsx'),
    db.entries.where('date').between(`${year}-01-01`, `${year}-12-31`, true, true).toArray(),
  ]);

  const activeEntries = rawEntries.filter((e) => !e.deleted);
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(wb, buildEntriesSheet(XLSX, activeEntries), 'Entries');
  XLSX.utils.book_append_sheet(
    wb,
    buildMonthlySheetForYear(XLSX, year, activeEntries),
    'Monthly'
  );
  XLSX.utils.book_append_sheet(wb, buildCategoriesSheet(XLSX, activeEntries), 'Categories');

  const filename = getYearExportFilename(year);
  triggerWorkbookDownload(XLSX, wb, filename);
  return filename;
}

/**
 * Dynamically imports SheetJS and downloads `Paisa_all.xlsx`
 * containing Entries, Monthly (with TOTAL), Categories, and Years sheets.
 * Deleted entries are excluded.
 */
export async function exportAllToExcel(): Promise<string> {
  const [XLSX, rawEntries] = await Promise.all([import('xlsx'), db.entries.toArray()]);

  const activeEntries = rawEntries.filter((e) => !e.deleted);

  const yearSet = new Set<number>();
  for (const e of activeEntries) {
    const y = Number(e.date.slice(0, 4));
    if (Number.isInteger(y) && y >= 2000 && y <= 2100) {
      yearSet.add(y);
    }
  }
  const years =
    yearSet.size > 0
      ? Array.from(yearSet).sort((a, b) => a - b)
      : [new Date().getFullYear()];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, buildEntriesSheet(XLSX, activeEntries), 'Entries');
  XLSX.utils.book_append_sheet(
    wb,
    buildMonthlySheetAllYears(XLSX, years, activeEntries),
    'Monthly'
  );
  XLSX.utils.book_append_sheet(wb, buildCategoriesSheet(XLSX, activeEntries), 'Categories');
  XLSX.utils.book_append_sheet(wb, buildYearsSheet(XLSX, years, activeEntries), 'Years');

  const filename = getAllExportFilename();
  triggerWorkbookDownload(XLSX, wb, filename);
  return filename;
}
