import type { jsPDF } from 'jspdf';
import type { RowInput } from 'jspdf-autotable';
import { getMonthName, getMonthShortName } from '@/lib/dates';
import { formatCompactINR, formatINR } from '@/lib/money';
import {
  formatUtcDateDisplay,
  formatUtcDayHeaderShort,
  getExportFilename,
  loadExportDataset,
  triggerBlobDownload,
  type ExportCategoryRow,
  type ExportPeriod,
} from './exportData';

export type { ExportPeriod } from './exportData';

const MARGIN_MM = 14;
const PAGE_W = 210;
const PAGE_H = 297;
const CONTENT_W = PAGE_W - MARGIN_MM * 2; // 182mm

type RGB = [number, number, number];

const RGB_NAVY: RGB = [31, 56, 100]; // #1F3864
const RGB_INCOME: RGB = [21, 128, 61]; // #15803D
const RGB_EXPENSE: RGB = [185, 28, 28]; // #B91C1C
const RGB_MUTED: RGB = [107, 114, 128]; // #6B7280
const RGB_INK: RGB = [15, 23, 42]; // #0F172A
const RGB_BAND: RGB = [243, 246, 250]; // #F3F6FA
const RGB_CARD: RGB = [238, 242, 248]; // #EEF2F8
const RGB_BORDER: RGB = [217, 223, 232]; // #D9DFE8
const RGB_WHITE: RGB = [255, 255, 255];

function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return RGB_NAVY;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return RGB_NAVY;
  return [r, g, b];
}

function formatPct(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '';
  return `${(ratio * 100).toFixed(1)}%`;
}

function ensureSpace(doc: jsPDF, y: number, neededMm: number): number {
  if (y + neededMm > PAGE_H - 18) {
    doc.addPage();
    return 18;
  }
  return y;
}

function drawSectionTitle(doc: jsPDF, title: string, y: number): number {
  const startY = ensureSpace(doc, y, 16);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...RGB_NAVY);
  doc.text(title, MARGIN_MM, startY);
  doc.setDrawColor(...RGB_BORDER);
  doc.setLineWidth(0.35);
  doc.line(MARGIN_MM, startY + 2.2, PAGE_W - MARGIN_MM, startY + 2.2);
  return startY + 6.5;
}

function drawMiniBarChart(
  doc: jsPDF,
  items: ReadonlyArray<{ label: string; income: number; spent: number }>,
  y: number
): number {
  if (items.length === 0) return y;
  const chartH = 38;
  const startY = ensureSpace(doc, y, chartH + 14);
  const maxVal = Math.max(
    1,
    ...items.map((it) => Math.max(it.income, it.spent))
  );

  const leftPad = 14;
  const plotX = MARGIN_MM + leftPad;
  const plotW = CONTENT_W - leftPad;
  const plotTop = startY + 3;
  const plotH = chartH - 11;
  const baseY = plotTop + plotH;

  // Light baseline & mid gridline
  doc.setDrawColor(...RGB_BORDER);
  doc.setLineWidth(0.25);
  doc.line(plotX, baseY, plotX + plotW, baseY);
  doc.line(plotX, plotTop + plotH / 2, plotX + plotW, plotTop + plotH / 2);

  // Y-axis compact labels
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...RGB_MUTED);
  doc.text(formatCompactINR(maxVal), plotX - 2, plotTop + 2, { align: 'right' });
  doc.text(formatCompactINR(Math.round(maxVal / 2)), plotX - 2, plotTop + plotH / 2 + 1.5, {
    align: 'right',
  });
  doc.text('0', plotX - 2, baseY, { align: 'right' });

  const slotW = plotW / items.length;
  const pairW = Math.min(slotW * 0.68, 12);
  const barW = Math.max(1.8, (pairW - 1) / 2);

  items.forEach((item, idx) => {
    const cx = plotX + idx * slotW + slotW / 2;
    const incH = (item.income / maxVal) * plotH;
    const expH = (item.spent / maxVal) * plotH;

    if (incH > 0.2) {
      doc.setFillColor(...RGB_INCOME);
      doc.rect(cx - barW - 0.4, baseY - incH, barW, incH, 'F');
    }
    if (expH > 0.2) {
      doc.setFillColor(...RGB_EXPENSE);
      doc.rect(cx + 0.4, baseY - expH, barW, expH, 'F');
    }

    doc.setFont('NotoSans', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...RGB_MUTED);
    doc.text(item.label, cx, baseY + 4.5, { align: 'center' });
  });

  // Mini legend top-right
  const legY = startY + 0.5;
  doc.setFillColor(...RGB_INCOME);
  doc.rect(PAGE_W - MARGIN_MM - 36, legY - 2, 2.5, 2.5, 'F');
  doc.setFontSize(7.5);
  doc.setTextColor(...RGB_MUTED);
  doc.text('Income', PAGE_W - MARGIN_MM - 32, legY);

  doc.setFillColor(...RGB_EXPENSE);
  doc.rect(PAGE_W - MARGIN_MM - 16, legY - 2, 2.5, 2.5, 'F');
  doc.text('Spent', PAGE_W - MARGIN_MM - 12, legY);

  return baseY + 9;
}

function getLastAutoTableY(doc: jsPDF, fallback: number): number {
  const maybe = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return typeof maybe.lastAutoTable?.finalY === 'number' ? maybe.lastAutoTable.finalY : fallback;
}

export async function generatePdfBlob(
  period: ExportPeriod
): Promise<{ blob: Blob; filename: string }> {
  const [{ jsPDF: JsPDF }, autoTableMod, { registerPdfFonts }, ds] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./fonts/loadPdfFonts'),
    loadExportDataset(period),
  ]);

  const autoTable = autoTableMod.default;
  const doc = new JsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  doc.setProperties({
    title: ds.documentTitle,
    subject: ds.pdfSubtitle,
    author: 'Paisa',
    creator: 'Paisa',
  });

  await registerPdfFonts(doc);

  // ── Page 1 Navy Header Band ─────────────────────────────────────────────
  doc.setFillColor(...RGB_NAVY);
  doc.rect(0, 0, PAGE_W, 27, 'F');

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...RGB_WHITE);
  doc.text('Paisa', MARGIN_MM, 12.5);

  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(235, 242, 255);
  doc.text(ds.pdfSubtitle, MARGIN_MM, 20.5);

  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(ds.generatedShortIST, PAGE_W - MARGIN_MM, 13, { align: 'right' });

  let y = 35;

  // ── 1. Summary KPI Cards ────────────────────────────────────────────────
  y = drawSectionTitle(doc, 'Summary', y);

  const cardGap = 3.5;
  const cardW = (CONTENT_W - cardGap * 3) / 4;
  const cardH = 19;

  const kpiCards: Array<{ label: string; value: string; color: RGB }> = [
    { label: 'INCOME', value: formatINR(ds.income), color: RGB_INCOME },
    { label: 'SPENT', value: formatINR(ds.spent), color: RGB_EXPENSE },
    {
      label: 'SAVED',
      value: formatINR(ds.saved),
      color: ds.saved >= 0 ? RGB_NAVY : RGB_EXPENSE,
    },
    {
      label: 'SAVINGS RATE',
      value: ds.savingsRate !== null ? formatPct(ds.savingsRate) : '—',
      color: RGB_NAVY,
    },
  ];

  kpiCards.forEach((card, idx) => {
    const cx = MARGIN_MM + idx * (cardW + cardGap);
    doc.setFillColor(...RGB_CARD);
    doc.setDrawColor(...RGB_BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(cx, y, cardW, cardH, 2.2, 2.2, 'FD');

    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...RGB_MUTED);
    doc.text(card.label, cx + 3.2, y + 6.2);

    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...card.color);
    doc.text(card.value, cx + 3.2, y + 14.5, { maxWidth: cardW - 6.4 });
  });

  y += cardH + 8;

  // ── 2. Monthly breakdown (Year export only) ─────────────────────────────
  if (period.kind === 'year') {
    y = drawSectionTitle(doc, 'Monthly breakdown', y);

    const monthBody: RowInput[] = ds.monthlyRows.map((m) => [
      { content: m.monthName, styles: { textColor: m.hasData ? RGB_INK : RGB_MUTED } },
      {
        content: formatINR(m.income),
        styles: { halign: 'right', textColor: m.hasData ? RGB_INCOME : RGB_MUTED },
      },
      {
        content: formatINR(m.spent),
        styles: { halign: 'right', textColor: m.hasData ? RGB_EXPENSE : RGB_MUTED },
      },
      {
        content: formatINR(m.saved),
        styles: {
          halign: 'right',
          textColor: m.hasData ? (m.saved >= 0 ? RGB_INCOME : RGB_EXPENSE) : RGB_MUTED,
        },
      },
      {
        content: formatPct(m.savingsRate),
        styles: { halign: 'center', textColor: m.hasData ? RGB_INK : RGB_MUTED },
      },
    ]);

    monthBody.push([
      { content: 'TOTAL', styles: { fontStyle: 'bold', textColor: RGB_NAVY, fillColor: RGB_CARD } },
      {
        content: formatINR(ds.income),
        styles: { halign: 'right', fontStyle: 'bold', textColor: RGB_INCOME, fillColor: RGB_CARD },
      },
      {
        content: formatINR(ds.spent),
        styles: { halign: 'right', fontStyle: 'bold', textColor: RGB_EXPENSE, fillColor: RGB_CARD },
      },
      {
        content: formatINR(ds.saved),
        styles: {
          halign: 'right',
          fontStyle: 'bold',
          textColor: ds.saved >= 0 ? RGB_INCOME : RGB_EXPENSE,
          fillColor: RGB_CARD,
        },
      },
      {
        content: formatPct(ds.savingsRate),
        styles: { halign: 'center', fontStyle: 'bold', textColor: RGB_NAVY, fillColor: RGB_CARD },
      },
    ]);

    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: 16 },
      head: [['Month', 'Income', 'Spent', 'Saved', 'Savings %']],
      body: monthBody,
      theme: 'grid',
      styles: {
        font: 'NotoSans',
        fontSize: 8.5,
        cellPadding: 2.2,
        lineColor: RGB_BORDER,
        lineWidth: 0.2,
        textColor: RGB_INK,
      },
      headStyles: {
        fillColor: RGB_NAVY,
        textColor: RGB_WHITE,
        fontStyle: 'bold',
        halign: 'center',
      },
      alternateRowStyles: { fillColor: RGB_BAND },
      columnStyles: {
        0: { cellWidth: 38 },
        1: { cellWidth: 38, halign: 'right' },
        2: { cellWidth: 38, halign: 'right' },
        3: { cellWidth: 38, halign: 'right' },
        4: { cellWidth: 30, halign: 'center' },
      },
    });

    y = getLastAutoTableY(doc, y) + 5;
    y = drawMiniBarChart(
      doc,
      ds.monthlyRows.map((m) => ({
        label: getMonthShortName(m.monthKey),
        income: m.income,
        spent: m.spent,
      })),
      y
    );
  }

  // ── 3. Years breakdown (All-years export only) ──────────────────────────
  if (period.kind === 'all' && ds.yearRows.length > 0) {
    y = drawSectionTitle(doc, 'Years', y);

    const yearBody: RowInput[] = ds.yearRows.map((yr) => [
      { content: String(yr.year), styles: { fontStyle: 'bold', halign: 'center' } },
      { content: formatINR(yr.income), styles: { halign: 'right', textColor: RGB_INCOME } },
      { content: formatINR(yr.spent), styles: { halign: 'right', textColor: RGB_EXPENSE } },
      {
        content: formatINR(yr.saved),
        styles: {
          halign: 'right',
          textColor: yr.saved >= 0 ? RGB_INCOME : RGB_EXPENSE,
        },
      },
      { content: formatPct(yr.savingsRate), styles: { halign: 'center' } },
    ]);

    yearBody.push([
      {
        content: 'TOTAL',
        styles: { fontStyle: 'bold', halign: 'center', textColor: RGB_NAVY, fillColor: RGB_CARD },
      },
      {
        content: formatINR(ds.income),
        styles: { halign: 'right', fontStyle: 'bold', textColor: RGB_INCOME, fillColor: RGB_CARD },
      },
      {
        content: formatINR(ds.spent),
        styles: { halign: 'right', fontStyle: 'bold', textColor: RGB_EXPENSE, fillColor: RGB_CARD },
      },
      {
        content: formatINR(ds.saved),
        styles: {
          halign: 'right',
          fontStyle: 'bold',
          textColor: ds.saved >= 0 ? RGB_INCOME : RGB_EXPENSE,
          fillColor: RGB_CARD,
        },
      },
      {
        content: formatPct(ds.savingsRate),
        styles: { halign: 'center', fontStyle: 'bold', textColor: RGB_NAVY, fillColor: RGB_CARD },
      },
    ]);

    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: 16 },
      head: [['Year', 'Income', 'Spent', 'Saved', 'Savings %']],
      body: yearBody,
      theme: 'grid',
      styles: {
        font: 'NotoSans',
        fontSize: 8.5,
        cellPadding: 2.2,
        lineColor: RGB_BORDER,
        lineWidth: 0.2,
        textColor: RGB_INK,
      },
      headStyles: {
        fillColor: RGB_NAVY,
        textColor: RGB_WHITE,
        fontStyle: 'bold',
        halign: 'center',
      },
      alternateRowStyles: { fillColor: RGB_BAND },
      columnStyles: {
        0: { cellWidth: 28, halign: 'center' },
        1: { cellWidth: 41, halign: 'right' },
        2: { cellWidth: 41, halign: 'right' },
        3: { cellWidth: 41, halign: 'right' },
        4: { cellWidth: 31, halign: 'center' },
      },
    });

    y = getLastAutoTableY(doc, y) + 5;
    y = drawMiniBarChart(
      doc,
      ds.yearRows.map((yr) => ({
        label: String(yr.year),
        income: yr.income,
        spent: yr.spent,
      })),
      y
    );
  }

  // ── Helper to draw Category Table with color dot + share bar ────────────
  const drawCategoryTable = (
    title: string,
    rows: ExportCategoryRow[],
    amountColor: RGB
  ) => {
    if (rows.length === 0) return;
    y = drawSectionTitle(doc, title, y);

    const body: RowInput[] = rows.map((cat) => [
      cat.name,
      { content: String(cat.count), styles: { halign: 'center' } },
      { content: formatINR(cat.amount), styles: { halign: 'right', textColor: amountColor } },
      { content: formatPct(cat.share), styles: { halign: 'right' } },
    ]);

    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: 16 },
      head: [['Category', 'Entries', 'Amount', 'Share']],
      body,
      theme: 'grid',
      styles: {
        font: 'NotoSans',
        fontSize: 8.5,
        cellPadding: 2.3,
        lineColor: RGB_BORDER,
        lineWidth: 0.2,
        textColor: RGB_INK,
      },
      headStyles: {
        fillColor: RGB_NAVY,
        textColor: RGB_WHITE,
        fontStyle: 'bold',
        halign: 'center',
      },
      alternateRowStyles: { fillColor: RGB_BAND },
      columnStyles: {
        0: { cellWidth: 74, cellPadding: { top: 2.3, right: 2.3, bottom: 2.3, left: 7.5 } },
        1: { cellWidth: 22, halign: 'center' },
        2: { cellWidth: 40, halign: 'right' },
        3: { cellWidth: 46, halign: 'right' },
      },
      didDrawCell(data) {
        if (data.section !== 'body') return;
        const cat = rows[data.row.index];
        if (!cat) return;
        const dotRgb = hexToRgb(cat.hex);

        // Color dot in Category column with clear gap before text
        if (data.column.index === 0) {
          doc.setFillColor(...dotRgb);
          doc.circle(data.cell.x + 3.6, data.cell.y + data.cell.height / 2, 1.35, 'F');
        }

        // Thin horizontal share bar next to the % in Share column
        if (data.column.index === 3 && cat.share !== null && cat.share > 0) {
          const maxBarW = Math.max(8, data.cell.width - 18);
          const barW = Math.max(0.8, Math.min(1, cat.share) * maxBarW);
          const barH = 2.2;
          const barX = data.cell.x + 2.5;
          const barY = data.cell.y + (data.cell.height - barH) / 2;

          doc.setFillColor(...RGB_BORDER);
          doc.roundedRect(barX, barY, maxBarW, barH, 0.8, 0.8, 'F');
          doc.setFillColor(...dotRgb);
          doc.roundedRect(barX, barY, barW, barH, 0.8, 0.8, 'F');
        }
      },
    });

    y = getLastAutoTableY(doc, y) + 8;
  };

  // ── 4. Spending by category ─────────────────────────────────────────────
  drawCategoryTable('Spending by category', ds.expenseCategories, RGB_EXPENSE);

  // ── 5. Income by category (only if > 1 income category) ─────────────────
  if (ds.incomeCategories.length > 1) {
    drawCategoryTable('Income by category', ds.incomeCategories, RGB_INCOME);
  }

  // ── 6. Transactions ─────────────────────────────────────────────────────
  y = drawSectionTitle(doc, 'Transactions', y);

  const txBody: RowInput[] = [];
  const pushEntryRow = (e: (typeof ds.entries)[number]) => {
    const isInc = e.type === 'income';
    const amtText = `${isInc ? '+' : '-'}${formatINR(Math.round(Math.abs(e.amount)))}`;
    txBody.push([
      { content: formatUtcDateDisplay(e.date), styles: { halign: 'center' } },
      e.category,
      e.item.trim() || e.category,
      { content: e.note, styles: { textColor: RGB_MUTED } },
      {
        content: amtText,
        styles: {
          halign: 'right',
          fontStyle: 'bold',
          textColor: isInc ? RGB_INCOME : RGB_EXPENSE,
        },
      },
    ]);
  };

  if (period.kind === 'month') {
    const byDate = new Map<string, typeof ds.entries>();
    for (const e of ds.entries) {
      const list = byDate.get(e.date);
      if (list) list.push(e);
      else byDate.set(e.date, [e]);
    }
    for (const [dateStr, dayEntries] of byDate.entries()) {
      const daySpent = dayEntries
        .filter((e) => e.type === 'expense')
        .reduce((s, e) => s + Math.round(Math.abs(e.amount)), 0);
      txBody.push([
        {
          content: `${formatUtcDayHeaderShort(dateStr)} · Spent ${formatINR(daySpent)}`,
          colSpan: 5,
          styles: {
            fillColor: RGB_CARD,
            textColor: RGB_NAVY,
            fontStyle: 'bold',
            fontSize: 8.5,
          },
        },
      ]);
      for (const e of dayEntries) pushEntryRow(e);
    }
  } else if (period.kind === 'year') {
    const byMonth = new Map<string, typeof ds.entries>();
    for (const e of ds.entries) {
      const mk = e.date.slice(0, 7);
      const list = byMonth.get(mk);
      if (list) list.push(e);
      else byMonth.set(mk, [e]);
    }
    for (const [mk, mEntries] of byMonth.entries()) {
      const mInc = mEntries
        .filter((e) => e.type === 'income')
        .reduce((s, e) => s + Math.round(Math.abs(e.amount)), 0);
      const mSpent = mEntries
        .filter((e) => e.type === 'expense')
        .reduce((s, e) => s + Math.round(Math.abs(e.amount)), 0);
      txBody.push([
        {
          content: `${getMonthName(mk)} ${mk.slice(0, 4)}   ·   Income ${formatINR(mInc)}   ·   Spent ${formatINR(mSpent)}`,
          colSpan: 5,
          styles: {
            fillColor: RGB_NAVY,
            textColor: RGB_WHITE,
            fontStyle: 'bold',
            fontSize: 8.5,
          },
        },
      ]);
      for (const e of mEntries) pushEntryRow(e);
    }
  } else {
    // All years: group by year, then month
    const byYear = new Map<string, Map<string, typeof ds.entries>>();
    for (const e of ds.entries) {
      const yStr = e.date.slice(0, 4);
      const mk = e.date.slice(0, 7);
      let mMap = byYear.get(yStr);
      if (!mMap) {
        mMap = new Map();
        byYear.set(yStr, mMap);
      }
      const list = mMap.get(mk);
      if (list) list.push(e);
      else mMap.set(mk, [e]);
    }
    for (const [yStr, mMap] of byYear.entries()) {
      let yInc = 0;
      let ySpent = 0;
      for (const list of mMap.values()) {
        for (const e of list) {
          if (e.type === 'income') yInc += Math.round(Math.abs(e.amount));
          else ySpent += Math.round(Math.abs(e.amount));
        }
      }
      txBody.push([
        {
          content: `${yStr}   ·   Income ${formatINR(yInc)}   ·   Spent ${formatINR(ySpent)}`,
          colSpan: 5,
          styles: {
            fillColor: RGB_NAVY,
            textColor: RGB_WHITE,
            fontStyle: 'bold',
            fontSize: 9,
          },
        },
      ]);
      for (const [mk, mEntries] of mMap.entries()) {
        const mInc = mEntries
          .filter((e) => e.type === 'income')
          .reduce((s, e) => s + Math.round(Math.abs(e.amount)), 0);
        const mSpent = mEntries
          .filter((e) => e.type === 'expense')
          .reduce((s, e) => s + Math.round(Math.abs(e.amount)), 0);
        txBody.push([
          {
            content: `${getMonthName(mk)} ${yStr} · Income ${formatINR(mInc)} · Spent ${formatINR(mSpent)}`,
            colSpan: 5,
            styles: {
              fillColor: RGB_CARD,
              textColor: RGB_NAVY,
              fontStyle: 'bold',
              fontSize: 8,
            },
          },
        ]);
        for (const e of mEntries) pushEntryRow(e);
      }
    }
  }

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: 16 },
    head: [['Date', 'Category', 'Item', 'Note', 'Amount']],
    body: txBody,
    theme: 'grid',
    showHead: 'everyPage',
    styles: {
      font: 'NotoSans',
      fontSize: 8,
      cellPadding: 2,
      lineColor: RGB_BORDER,
      lineWidth: 0.2,
      textColor: RGB_INK,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: RGB_NAVY,
      textColor: RGB_WHITE,
      fontStyle: 'bold',
      halign: 'center',
    },
    alternateRowStyles: { fillColor: RGB_BAND },
    columnStyles: {
      0: { cellWidth: 24, halign: 'center' },
      1: { cellWidth: 32 },
      2: { cellWidth: 46 },
      3: { cellWidth: 48 },
      4: { cellWidth: 32, halign: 'right' },
    },
  });

  // ── Footer on every page ────────────────────────────────────────────────
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(...RGB_BORDER);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_MM, PAGE_H - 12, PAGE_W - MARGIN_MM, PAGE_H - 12);
    doc.setFont('NotoSans', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...RGB_MUTED);
    doc.text(`Paisa · ${ds.periodLabel}`, MARGIN_MM, PAGE_H - 7.5);
    doc.text(`Page ${p} of ${pageCount}`, PAGE_W - MARGIN_MM, PAGE_H - 7.5, {
      align: 'right',
    });
  }

  const blob = doc.output('blob');
  const filename = getExportFilename(period, 'pdf', ds.entries);
  return { blob, filename };
}

export async function exportToPdf(period: ExportPeriod): Promise<string> {
  const { blob, filename } = await generatePdfBlob(period);
  triggerBlobDownload(blob, filename);
  return filename;
}
