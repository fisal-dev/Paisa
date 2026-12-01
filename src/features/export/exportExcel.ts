import type { Borders, Fill, Font, Worksheet } from 'exceljs';
import { formatINR } from '@/lib/money';
import {
  formatUtcDateDisplay,
  formatUtcDayHeaderLong,
  getExportFilename,
  loadExportDataset,
  parseIsoDateUTC,
  triggerBlobDownload,
  type ExportDataset,
  type ExportPeriod,
} from './exportData';

export type { ExportPeriod } from './exportData';

const COLORS = {
  navy: 'FF1F3864',
  white: 'FFFFFFFF',
  income: 'FF15803D',
  expense: 'FFB91C1C',
  muted: 'FF6B7280',
  ink: 'FF0F172A',
  band: 'FFF3F6FA',
  card: 'FFEEF2F8',
  border: 'FFD9DFE8',
} as const;

const INR_FMT = '"₹"#,##0';
const PCT_FMT = '0.0%';
const DATE_FMT = 'DD-MMM-YYYY';

const THIN_BORDER: Partial<Borders> = {
  top: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

const TOTAL_BORDER: Partial<Borders> = {
  top: { style: 'medium', color: { argb: COLORS.navy } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

function solidFill(argb: string): Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function font(opts: Partial<Font> = {}): Partial<Font> {
  return { name: 'Calibri', size: 11, color: { argb: COLORS.ink }, ...opts };
}

function addTitleBlock(
  ws: Worksheet,
  colCount: number,
  sheetLabel: string,
  ds: ExportDataset
): void {
  ws.mergeCells(1, 1, 1, colCount);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `Paisa — ${sheetLabel} · ${ds.periodLabel}`;
  titleCell.font = font({ size: 16, bold: true, color: { argb: COLORS.white } });
  titleCell.fill = solidFill(COLORS.navy);
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, colCount);
  const genCell = ws.getCell(2, 1);
  genCell.value = ds.generatedLongIST;
  genCell.font = font({ size: 9, color: { argb: COLORS.muted } });
  genCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 16;

  ws.getRow(3).height = 10;
}

function styleTableHeader(ws: Worksheet, rowIdx: number, headers: readonly string[]): void {
  const row = ws.getRow(rowIdx);
  row.height = 22;
  headers.forEach((h, i) => {
    const cell = row.getCell(i + 1);
    cell.value = h;
    cell.font = font({ size: 10, bold: true, color: { argb: COLORS.white } });
    cell.fill = solidFill(COLORS.navy);
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = THIN_BORDER;
  });
}

function applyPrintSetup(
  ws: Worksheet,
  colCount: number,
  lastRow: number,
  options: { landscape?: boolean; repeatHeaderRow?: number; freezeRow?: number }
): void {
  const lastCol = ws.getColumn(colCount).letter;
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: options.landscape ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printArea: `A1:${lastCol}${Math.max(1, lastRow)}`,
    printTitlesRow: options.repeatHeaderRow
      ? `${options.repeatHeaderRow}:${options.repeatHeaderRow}`
      : undefined,
  };
  if (options.freezeRow) {
    ws.views = [{ state: 'frozen', ySplit: options.freezeRow, showGridLines: true }];
  }
}

function buildSummarySheet(wb: import('exceljs').Workbook, ds: ExportDataset): void {
  const ws = wb.addWorksheet('Summary');
  ws.columns = [
    { width: 24 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
  ];

  addTitleBlock(ws, 4, 'Summary', ds);

  // KPI block: 4 cards in one row (Row 4 labels, Row 5 values)
  const kpis: Array<{
    label: string;
    value: number | null;
    numFmt: string;
    color: string;
  }> = [
    { label: 'INCOME', value: ds.income, numFmt: INR_FMT, color: COLORS.income },
    { label: 'SPENT', value: ds.spent, numFmt: INR_FMT, color: COLORS.expense },
    {
      label: 'SAVED',
      value: ds.saved,
      numFmt: INR_FMT,
      color: ds.saved >= 0 ? COLORS.income : COLORS.expense,
    },
    {
      label: 'SAVINGS RATE',
      value: ds.savingsRate,
      numFmt: PCT_FMT,
      color: COLORS.navy,
    },
  ];

  const labelRow = ws.getRow(4);
  const valueRow = ws.getRow(5);
  labelRow.height = 18;
  valueRow.height = 28;

  kpis.forEach((kpi, idx) => {
    const col = idx + 1;
    const lCell = labelRow.getCell(col);
    lCell.value = kpi.label;
    lCell.font = font({ size: 9, bold: true, color: { argb: COLORS.muted } });
    lCell.fill = solidFill(COLORS.card);
    lCell.alignment = { vertical: 'bottom', horizontal: 'center' };
    lCell.border = {
      top: { style: 'thin', color: { argb: COLORS.border } },
      left: { style: 'thin', color: { argb: COLORS.border } },
      right: { style: 'thin', color: { argb: COLORS.border } },
    };

    const vCell = valueRow.getCell(col);
    if (kpi.value !== null) {
      vCell.value = kpi.value;
      vCell.numFmt = kpi.numFmt;
    }
    vCell.font = font({ size: 14, bold: true, color: { argb: kpi.color } });
    vCell.fill = solidFill(COLORS.card);
    vCell.alignment = { vertical: 'middle', horizontal: 'center' };
    vCell.border = {
      bottom: { style: 'thin', color: { argb: COLORS.border } },
      left: { style: 'thin', color: { argb: COLORS.border } },
      right: { style: 'thin', color: { argb: COLORS.border } },
    };
  });

  ws.getRow(6).height = 12;

  // Highlights: Biggest expense & Number of entries
  const highlightTitle = ws.getRow(7);
  highlightTitle.height = 20;
  ws.mergeCells(7, 1, 7, 4);
  highlightTitle.getCell(1).value = 'Highlights';
  highlightTitle.getCell(1).font = font({ size: 11, bold: true, color: { argb: COLORS.navy } });
  highlightTitle.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

  const entriesCountRow = ws.getRow(8);
  entriesCountRow.height = 19;
  entriesCountRow.getCell(1).value = 'Total entries';
  entriesCountRow.getCell(1).font = font({ bold: true, color: { argb: COLORS.muted } });
  entriesCountRow.getCell(1).border = THIN_BORDER;
  entriesCountRow.getCell(1).fill = solidFill(COLORS.band);
  ws.mergeCells(8, 2, 8, 4);
  entriesCountRow.getCell(2).value = ds.entries.length;
  entriesCountRow.getCell(2).font = font({ bold: true });
  entriesCountRow.getCell(2).alignment = { vertical: 'middle', horizontal: 'left' };
  for (let c = 2; c <= 4; c++) entriesCountRow.getCell(c).border = THIN_BORDER;

  const biggestRow = ws.getRow(9);
  biggestRow.height = 19;
  biggestRow.getCell(1).value = 'Biggest expense';
  biggestRow.getCell(1).font = font({ bold: true, color: { argb: COLORS.muted } });
  biggestRow.getCell(1).border = THIN_BORDER;
  biggestRow.getCell(1).fill = solidFill(COLORS.band);
  ws.mergeCells(9, 2, 9, 4);
  if (ds.biggestExpense) {
    const be = ds.biggestExpense;
    const itemLabel = be.item.trim() || be.category;
    biggestRow.getCell(2).value = `${itemLabel} (${be.category}) · ${formatUtcDateDisplay(be.date)} · ${formatINR(Math.round(Math.abs(be.amount)))}`;
    biggestRow.getCell(2).font = font({ bold: true, color: { argb: COLORS.expense } });
  } else {
    biggestRow.getCell(2).value = 'No expenses recorded';
    biggestRow.getCell(2).font = font({ color: { argb: COLORS.muted } });
  }
  biggestRow.getCell(2).alignment = { vertical: 'middle', horizontal: 'left' };
  for (let c = 2; c <= 4; c++) biggestRow.getCell(c).border = THIN_BORDER;

  ws.getRow(10).height = 12;

  // Top 5 categories
  const topTitleRow = ws.getRow(11);
  topTitleRow.height = 20;
  ws.mergeCells(11, 1, 11, 3);
  topTitleRow.getCell(1).value = 'Top 5 categories';
  topTitleRow.getCell(1).font = font({ size: 11, bold: true, color: { argb: COLORS.navy } });

  styleTableHeader(ws, 12, ['Category', 'Spent', 'Share']);

  let curRow = 13;
  if (ds.top5Categories.length === 0) {
    ws.mergeCells(curRow, 1, curRow, 3);
    const emptyCell = ws.getCell(curRow, 1);
    emptyCell.value = 'No expense categories in this period';
    emptyCell.font = font({ color: { argb: COLORS.muted } });
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(curRow).height = 18;
    for (let c = 1; c <= 3; c++) ws.getCell(curRow, c).border = THIN_BORDER;
    curRow += 1;
  } else {
    ds.top5Categories.forEach((cat, idx) => {
      const r = ws.getRow(curRow);
      r.height = 18;
      const fill = idx % 2 === 1 ? solidFill(COLORS.band) : solidFill(COLORS.white);

      r.getCell(1).value = cat.name;
      r.getCell(1).font = font();
      r.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

      r.getCell(2).value = cat.amount;
      r.getCell(2).numFmt = INR_FMT;
      r.getCell(2).font = font({ color: { argb: COLORS.expense } });
      r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };

      if (cat.share !== null) {
        r.getCell(3).value = cat.share;
        r.getCell(3).numFmt = PCT_FMT;
      }
      r.getCell(3).font = font();
      r.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };

      for (let c = 1; c <= 3; c++) {
        r.getCell(c).fill = fill;
        r.getCell(c).border = THIN_BORDER;
      }
      curRow += 1;
    });
  }

  applyPrintSetup(ws, 4, curRow - 1, { landscape: false, freezeRow: 3 });
}

function buildEntriesSheet(wb: import('exceljs').Workbook, ds: ExportDataset): void {
  const ws = wb.addWorksheet('Entries');
  ws.columns = [
    { width: 14 }, // Date
    { width: 11 }, // Type
    { width: 22 }, // Category
    { width: 30 }, // Item
    { width: 16 }, // Amount
    { width: 32 }, // Note
  ];

  addTitleBlock(ws, 6, 'Entries', ds);
  const headerRowIdx = 4;
  styleTableHeader(ws, headerRowIdx, ['Date', 'Type', 'Category', 'Item', 'Amount', 'Note']);

  let curRow = 5;
  let dataBandIdx = 0;

  const writeEntryRow = (e: ExportDataset['entries'][number]) => {
    const r = ws.getRow(curRow);
    r.height = 18;
    const fill = dataBandIdx % 2 === 1 ? solidFill(COLORS.band) : solidFill(COLORS.white);
    dataBandIdx += 1;

    const dt = parseIsoDateUTC(e.date);
    const c1 = r.getCell(1);
    c1.value = dt ?? e.date;
    if (dt) c1.numFmt = DATE_FMT;
    c1.font = font();
    c1.alignment = { vertical: 'middle', horizontal: 'center' };

    const c2 = r.getCell(2);
    c2.value = e.type === 'income' ? 'Income' : 'Expense';
    c2.font = font({
      bold: true,
      color: { argb: e.type === 'income' ? COLORS.income : COLORS.expense },
    });
    c2.alignment = { vertical: 'middle', horizontal: 'center' };

    const c3 = r.getCell(3);
    c3.value = e.category;
    c3.font = font();
    c3.alignment = { vertical: 'middle', horizontal: 'left' };

    const c4 = r.getCell(4);
    c4.value = e.item;
    c4.font = font();
    c4.alignment = { vertical: 'middle', horizontal: 'left' };

    const c5 = r.getCell(5);
    c5.value = Math.round(Math.abs(e.amount));
    c5.numFmt = INR_FMT;
    c5.font = font({
      color: { argb: e.type === 'income' ? COLORS.income : COLORS.expense },
    });
    c5.alignment = { vertical: 'middle', horizontal: 'right' };

    const c6 = r.getCell(6);
    c6.value = e.note;
    c6.font = font({ color: { argb: COLORS.muted } });
    c6.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    for (let c = 1; c <= 6; c++) {
      r.getCell(c).fill = fill;
      r.getCell(c).border = THIN_BORDER;
    }
    curRow += 1;
  };

  if (ds.period.kind === 'month') {
    // Group by day with light subheader row per date
    const byDate = new Map<string, ExportDataset['entries']>();
    for (const e of ds.entries) {
      const list = byDate.get(e.date);
      if (list) list.push(e);
      else byDate.set(e.date, [e]);
    }
    for (const [dateStr, dayEntries] of byDate.entries()) {
      const daySpent = dayEntries
        .filter((e) => e.type === 'expense')
        .reduce((sum, e) => sum + Math.round(Math.abs(e.amount)), 0);

      const sub = ws.getRow(curRow);
      sub.height = 20;
      ws.mergeCells(curRow, 1, curRow, 4);
      sub.getCell(1).value = formatUtcDayHeaderLong(dateStr);
      sub.getCell(1).font = font({ size: 10, bold: true, color: { argb: COLORS.navy } });
      sub.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

      sub.getCell(5).value = daySpent;
      sub.getCell(5).numFmt = INR_FMT;
      sub.getCell(5).font = font({
        size: 10,
        bold: true,
        color: { argb: daySpent > 0 ? COLORS.expense : COLORS.muted },
      });
      sub.getCell(5).alignment = { vertical: 'middle', horizontal: 'right' };

      sub.getCell(6).value = 'Day spent';
      sub.getCell(6).font = font({ size: 9, color: { argb: COLORS.muted } });
      sub.getCell(6).alignment = { vertical: 'middle', horizontal: 'left' };

      for (let c = 1; c <= 6; c++) {
        sub.getCell(c).fill = solidFill(COLORS.card);
        sub.getCell(c).border = THIN_BORDER;
      }
      curRow += 1;
      dataBandIdx = 0;

      for (const e of dayEntries) {
        writeEntryRow(e);
      }
    }
  } else {
    for (const e of ds.entries) {
      writeEntryRow(e);
    }
    if (ds.entries.length > 0) {
      ws.autoFilter = {
        from: { row: headerRowIdx, column: 1 },
        to: { row: curRow - 1, column: 6 },
      };
    }
  }

  // Totals row
  const totRow = ws.getRow(curRow);
  totRow.height = 21;
  totRow.getCell(1).value = 'TOTAL';
  totRow.getCell(1).font = font({ bold: true, color: { argb: COLORS.navy } });
  totRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

  totRow.getCell(4).value = `Net (${ds.entries.length} entries)`;
  totRow.getCell(4).font = font({ bold: true, color: { argb: COLORS.muted } });
  totRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

  totRow.getCell(5).value = ds.saved;
  totRow.getCell(5).numFmt = INR_FMT;
  totRow.getCell(5).font = font({
    bold: true,
    color: { argb: ds.saved >= 0 ? COLORS.income : COLORS.expense },
  });
  totRow.getCell(5).alignment = { vertical: 'middle', horizontal: 'right' };

  for (let c = 1; c <= 6; c++) {
    totRow.getCell(c).fill = solidFill(COLORS.card);
    totRow.getCell(c).border = TOTAL_BORDER;
  }

  applyPrintSetup(ws, 6, curRow, {
    landscape: true,
    repeatHeaderRow: headerRowIdx,
    freezeRow: headerRowIdx,
  });
}

function buildByCategorySheet(wb: import('exceljs').Workbook, ds: ExportDataset): void {
  const ws = wb.addWorksheet('By Category');
  ws.columns = [
    { width: 26 }, // Category
    { width: 12 }, // Type
    { width: 11 }, // Entries
    { width: 18 }, // Amount
    { width: 16 }, // Share of type
  ];

  addTitleBlock(ws, 5, 'By Category', ds);
  const headerRowIdx = 4;
  styleTableHeader(ws, headerRowIdx, ['Category', 'Type', 'Entries', 'Amount', 'Share of type']);

  let curRow = 5;

  const writeBlock = (
    rows: ExportDataset['expenseCategories'],
    typeLabel: 'Expense' | 'Income',
    totalAmount: number,
    color: string
  ) => {
    if (rows.length === 0) return;
    let totalCount = 0;
    rows.forEach((cat, idx) => {
      totalCount += cat.count;
      const r = ws.getRow(curRow);
      r.height = 18;
      const fill = idx % 2 === 1 ? solidFill(COLORS.band) : solidFill(COLORS.white);

      r.getCell(1).value = cat.name;
      r.getCell(1).font = font();
      r.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

      r.getCell(2).value = typeLabel;
      r.getCell(2).font = font({ color: { argb: color } });
      r.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };

      r.getCell(3).value = cat.count;
      r.getCell(3).font = font();
      r.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };

      r.getCell(4).value = cat.amount;
      r.getCell(4).numFmt = INR_FMT;
      r.getCell(4).font = font({ color: { argb: color } });
      r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

      if (cat.share !== null) {
        r.getCell(5).value = cat.share;
        r.getCell(5).numFmt = PCT_FMT;
      }
      r.getCell(5).font = font();
      r.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

      for (let c = 1; c <= 5; c++) {
        r.getCell(c).fill = fill;
        r.getCell(c).border = THIN_BORDER;
      }
      curRow += 1;
    });

    // Block subtotal
    const sub = ws.getRow(curRow);
    sub.height = 20;
    sub.getCell(1).value = `${typeLabel} Subtotal`;
    sub.getCell(1).font = font({ bold: true, color: { argb: COLORS.navy } });
    sub.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

    sub.getCell(2).value = typeLabel;
    sub.getCell(2).font = font({ bold: true, color: { argb: color } });
    sub.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };

    sub.getCell(3).value = totalCount;
    sub.getCell(3).font = font({ bold: true });
    sub.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };

    sub.getCell(4).value = totalAmount;
    sub.getCell(4).numFmt = INR_FMT;
    sub.getCell(4).font = font({ bold: true, color: { argb: color } });
    sub.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

    sub.getCell(5).value = totalAmount > 0 ? 1 : null;
    if (totalAmount > 0) sub.getCell(5).numFmt = PCT_FMT;
    sub.getCell(5).font = font({ bold: true });
    sub.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

    for (let c = 1; c <= 5; c++) {
      sub.getCell(c).fill = solidFill(COLORS.card);
      sub.getCell(c).border = TOTAL_BORDER;
    }
    curRow += 1;
  };

  writeBlock(ds.expenseCategories, 'Expense', ds.spent, COLORS.expense);
  if (ds.expenseCategories.length > 0 && ds.incomeCategories.length > 0) {
    ws.getRow(curRow).height = 10;
    curRow += 1;
  }
  writeBlock(ds.incomeCategories, 'Income', ds.income, COLORS.income);

  applyPrintSetup(ws, 5, Math.max(curRow - 1, headerRowIdx), {
    landscape: false,
    repeatHeaderRow: headerRowIdx,
    freezeRow: headerRowIdx,
  });
}

function buildMonthlySheet(wb: import('exceljs').Workbook, ds: ExportDataset): void {
  const ws = wb.addWorksheet('Monthly');
  ws.columns = [
    { width: 16 }, // Month
    { width: 17 }, // Income
    { width: 17 }, // Spent
    { width: 17 }, // Saved
    { width: 14 }, // Savings %
  ];

  addTitleBlock(ws, 5, 'Monthly', ds);
  const headerRowIdx = 4;
  styleTableHeader(ws, headerRowIdx, ['Month', 'Income', 'Spent', 'Saved', 'Savings %']);

  let curRow = 5;
  ds.monthlyRows.forEach((m, idx) => {
    const r = ws.getRow(curRow);
    r.height = 18;
    const fill = idx % 2 === 1 ? solidFill(COLORS.band) : solidFill(COLORS.white);
    const muted = !m.hasData;

    r.getCell(1).value = m.monthName;
    r.getCell(1).font = font({ color: { argb: muted ? COLORS.muted : COLORS.ink } });
    r.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

    r.getCell(2).value = m.income;
    r.getCell(2).numFmt = INR_FMT;
    r.getCell(2).font = font({ color: { argb: muted ? COLORS.muted : COLORS.income } });
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };

    r.getCell(3).value = m.spent;
    r.getCell(3).numFmt = INR_FMT;
    r.getCell(3).font = font({ color: { argb: muted ? COLORS.muted : COLORS.expense } });
    r.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };

    r.getCell(4).value = m.saved;
    r.getCell(4).numFmt = INR_FMT;
    r.getCell(4).font = font({
      color: {
        argb: muted ? COLORS.muted : m.saved >= 0 ? COLORS.income : COLORS.expense,
      },
    });
    r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

    if (m.savingsRate !== null) {
      r.getCell(5).value = m.savingsRate;
      r.getCell(5).numFmt = PCT_FMT;
    }
    r.getCell(5).font = font({ color: { argb: muted ? COLORS.muted : COLORS.ink } });
    r.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

    for (let c = 1; c <= 5; c++) {
      r.getCell(c).fill = fill;
      r.getCell(c).border = THIN_BORDER;
    }
    curRow += 1;
  });

  // Totals row
  const tot = ws.getRow(curRow);
  tot.height = 21;
  tot.getCell(1).value = 'TOTAL';
  tot.getCell(1).font = font({ bold: true, color: { argb: COLORS.navy } });
  tot.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

  tot.getCell(2).value = ds.income;
  tot.getCell(2).numFmt = INR_FMT;
  tot.getCell(2).font = font({ bold: true, color: { argb: COLORS.income } });
  tot.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };

  tot.getCell(3).value = ds.spent;
  tot.getCell(3).numFmt = INR_FMT;
  tot.getCell(3).font = font({ bold: true, color: { argb: COLORS.expense } });
  tot.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };

  tot.getCell(4).value = ds.saved;
  tot.getCell(4).numFmt = INR_FMT;
  tot.getCell(4).font = font({
    bold: true,
    color: { argb: ds.saved >= 0 ? COLORS.income : COLORS.expense },
  });
  tot.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

  if (ds.savingsRate !== null) {
    tot.getCell(5).value = ds.savingsRate;
    tot.getCell(5).numFmt = PCT_FMT;
  }
  tot.getCell(5).font = font({ bold: true });
  tot.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

  for (let c = 1; c <= 5; c++) {
    tot.getCell(c).fill = solidFill(COLORS.card);
    tot.getCell(c).border = TOTAL_BORDER;
  }

  applyPrintSetup(ws, 5, curRow, {
    landscape: false,
    repeatHeaderRow: headerRowIdx,
    freezeRow: headerRowIdx,
  });
}

function buildYearsSheet(wb: import('exceljs').Workbook, ds: ExportDataset): void {
  const ws = wb.addWorksheet('Years');
  ws.columns = [
    { width: 12 }, // Year
    { width: 18 }, // Income
    { width: 18 }, // Spent
    { width: 18 }, // Saved
    { width: 14 }, // Savings %
  ];

  addTitleBlock(ws, 5, 'Years', ds);
  const headerRowIdx = 4;
  styleTableHeader(ws, headerRowIdx, ['Year', 'Income', 'Spent', 'Saved', 'Savings %']);

  let curRow = 5;
  ds.yearRows.forEach((yr, idx) => {
    const r = ws.getRow(curRow);
    r.height = 18;
    const fill = idx % 2 === 1 ? solidFill(COLORS.band) : solidFill(COLORS.white);

    r.getCell(1).value = yr.year;
    r.getCell(1).font = font({ bold: true });
    r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

    r.getCell(2).value = yr.income;
    r.getCell(2).numFmt = INR_FMT;
    r.getCell(2).font = font({ color: { argb: COLORS.income } });
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };

    r.getCell(3).value = yr.spent;
    r.getCell(3).numFmt = INR_FMT;
    r.getCell(3).font = font({ color: { argb: COLORS.expense } });
    r.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };

    r.getCell(4).value = yr.saved;
    r.getCell(4).numFmt = INR_FMT;
    r.getCell(4).font = font({
      color: { argb: yr.saved >= 0 ? COLORS.income : COLORS.expense },
    });
    r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

    if (yr.savingsRate !== null) {
      r.getCell(5).value = yr.savingsRate;
      r.getCell(5).numFmt = PCT_FMT;
    }
    r.getCell(5).font = font();
    r.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

    for (let c = 1; c <= 5; c++) {
      r.getCell(c).fill = fill;
      r.getCell(c).border = THIN_BORDER;
    }
    curRow += 1;
  });

  // Totals row
  const tot = ws.getRow(curRow);
  tot.height = 21;
  tot.getCell(1).value = 'TOTAL';
  tot.getCell(1).font = font({ bold: true, color: { argb: COLORS.navy } });
  tot.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

  tot.getCell(2).value = ds.income;
  tot.getCell(2).numFmt = INR_FMT;
  tot.getCell(2).font = font({ bold: true, color: { argb: COLORS.income } });
  tot.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };

  tot.getCell(3).value = ds.spent;
  tot.getCell(3).numFmt = INR_FMT;
  tot.getCell(3).font = font({ bold: true, color: { argb: COLORS.expense } });
  tot.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };

  tot.getCell(4).value = ds.saved;
  tot.getCell(4).numFmt = INR_FMT;
  tot.getCell(4).font = font({
    bold: true,
    color: { argb: ds.saved >= 0 ? COLORS.income : COLORS.expense },
  });
  tot.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };

  if (ds.savingsRate !== null) {
    tot.getCell(5).value = ds.savingsRate;
    tot.getCell(5).numFmt = PCT_FMT;
  }
  tot.getCell(5).font = font({ bold: true });
  tot.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

  for (let c = 1; c <= 5; c++) {
    tot.getCell(c).fill = solidFill(COLORS.card);
    tot.getCell(c).border = TOTAL_BORDER;
  }

  applyPrintSetup(ws, 5, curRow, {
    landscape: false,
    repeatHeaderRow: headerRowIdx,
    freezeRow: headerRowIdx,
  });
}

export async function generateExcelBlob(
  period: ExportPeriod
): Promise<{ blob: Blob; filename: string }> {
  const [excelMod, ds] = await Promise.all([
    import('exceljs'),
    loadExportDataset(period),
  ]);

  const ExcelJS = excelMod.default ?? excelMod;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Paisa';
  wb.title = ds.documentTitle;
  wb.created = new Date();

  buildSummarySheet(wb, ds);
  buildEntriesSheet(wb, ds);
  buildByCategorySheet(wb, ds);
  if (period.kind === 'year') {
    buildMonthlySheet(wb, ds);
  } else if (period.kind === 'all') {
    buildYearsSheet(wb, ds);
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const filename = getExportFilename(period, 'xlsx', ds.entries);
  return { blob, filename };
}

export async function exportToExcel(period: ExportPeriod): Promise<string> {
  const { blob, filename } = await generateExcelBlob(period);
  triggerBlobDownload(blob, filename);
  return filename;
}
