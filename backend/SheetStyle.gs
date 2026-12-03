/**
 * One-off sheet styling for the Paisa DB spreadsheet.
 * Run styleAllSheets() from the Apps Script editor. Safe to re-run.
 * Formatting only: never reads or changes data. The API writes values and
 * number formats only, so this styling survives every sync.
 */
const STYLE = {
  navy: '#1E3560',
  band: '#F3F6FB',
  text: '#1F2A44',
  line: '#D5DCE8',
  income: '#1B7F4B',
  expense: '#C0392B',
  muted: '#9AA3B2',
};

const STYLE_TAB_COLORS = {
  Entries: '#2E7D6B',
  Categories: '#7C5CBF',
  Recurring: '#D98324',
  Settings: '#6B7686',
  Slips: '#2F6FDE',
};

const STYLE_WIDTHS = {
  id: 90, date: 95, type: 80, category: 160, item: 240, amount: 105, note: 240,
  recurringId: 90, createdAt: 150, updatedAt: 150, deleted: 75, syncedAt: 150,
  name: 190, icon: 60, color: 90, order: 70, archived: 80,
  dayOfMonth: 100, startMonth: 105, endMonth: 105, active: 70, lastGenerated: 120,
  key: 200, value: 340,
  month: 100, fileName: 300, driveFileId: 120, size: 90, sha256: 140, source: 80, receivedAt: 160,
};

const STYLE_HIDDEN = {
  Entries: ['id', 'recurringId', 'createdAt', 'updatedAt', 'syncedAt'],
  Recurring: ['id'],
  Slips: ['id', 'driveFileId', 'sha256', 'entryId', 'updatedAt', 'syncedAt'],
};

const STYLE_CENTER = ['type', 'deleted', 'active', 'archived', 'order', 'dayOfMonth', 'source', 'icon', 'month', 'date'];

function styleAllSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(STYLE_TAB_COLORS).forEach(function (name) {
    const sheet = ss.getSheetByName(name);
    if (sheet) styleOneSheet_(sheet, SCHEMAS[name], name);
  });
  const dash = ss.getSheetByName('Dashboard');
  if (dash) dash.setTabColor(STYLE.navy);
  SpreadsheetApp.flush();
  return 'styled';
}

function styleOneSheet_(sheet, headers, name) {
  const cols = headers.length;
  const rows = Math.max(sheet.getMaxRows(), 2);

  sheet.setTabColor(STYLE_TAB_COLORS[name]);
  sheet.setFrozenRows(1);
  sheet.setHiddenGridlines(true);

  sheet
    .getRange(1, 1, rows, cols)
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontColor(STYLE.text)
    .setVerticalAlignment('middle');

  const header = sheet.getRange(1, 1, 1, cols);
  header
    .setBackground(STYLE.navy)
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setHorizontalAlignment('left');
  sheet.setRowHeight(1, 34);

  sheet
    .getRange(2, 1, rows - 1, cols)
    .setBorder(null, null, null, null, null, true, STYLE.line, SpreadsheetApp.BorderStyle.SOLID);

  sheet.showColumns(1, cols);
  for (let i = 0; i < cols; i++) {
    const h = headers[i];
    sheet.setColumnWidth(i + 1, STYLE_WIDTHS[h] || 110);
    const body = sheet.getRange(2, i + 1, rows - 1, 1);
    if (STYLE_CENTER.indexOf(h) !== -1) {
      body.setHorizontalAlignment('center');
      sheet.getRange(1, i + 1).setHorizontalAlignment('center');
    }
    if (h === 'amount') {
      body.setNumberFormat('"₹"#,##0.00').setHorizontalAlignment('right');
      sheet.getRange(1, i + 1).setHorizontalAlignment('right');
    }
    if (h === 'size') {
      body.setNumberFormat('#,##0.0,"KB"').setHorizontalAlignment('right');
      sheet.getRange(1, i + 1).setHorizontalAlignment('right');
    }
    if (h === 'sha256' || h === 'driveFileId' || h === 'id') {
      body.setFontColor(STYLE.muted);
    }
  }
  (STYLE_HIDDEN[name] || []).forEach(function (h) {
    const idx = headers.indexOf(h);
    if (idx !== -1) sheet.hideColumns(idx + 1);
  });

  const range = sheet.getRange(2, 1, rows - 1, cols);
  const rules = [];
  const deletedIdx = headers.indexOf('deleted');
  if (deletedIdx !== -1) {
    const dl = colLetter_(deletedIdx + 1);
    rules.push(
      SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied('=OR($' + dl + '2=TRUE,$' + dl + '2="TRUE")')
        .setFontColor(STYLE.muted)
        .setStrikethrough(true)
        .setRanges([range])
        .build()
    );
  }
  if (name === 'Entries') {
    const tl = colLetter_(headers.indexOf('type') + 1);
    const al = headers.indexOf('amount') + 1;
    const tcols = [sheet.getRange(2, headers.indexOf('type') + 1, rows - 1, 1), sheet.getRange(2, al, rows - 1, 1)];
    rules.push(
      SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied('=$' + tl + '2="income"')
        .setFontColor(STYLE.income)
        .setBold(true)
        .setRanges(tcols)
        .build(),
      SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied('=$' + tl + '2="expense"')
        .setFontColor(STYLE.expense)
        .setBold(true)
        .setRanges(tcols)
        .build()
    );
  }
  rules.push(
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND(ISEVEN(ROW()),$A2<>"")')
      .setBackground(STYLE.band)
      .setRanges([range])
      .build()
  );
  sheet.setConditionalFormatRules(rules);

  if (!sheet.getFilter()) {
    sheet.getRange(1, 1, rows, cols).createFilter();
  }
}

function colLetter_(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
