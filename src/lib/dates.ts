export const IST_TIMEZONE = 'Asia/Kolkata';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const istDatePartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istDateTimePartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const weekdayFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

function extractParts(
  formatter: Intl.DateTimeFormat,
  date: Date
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return map;
}

/** Returns today's date in Asia/Kolkata as `yyyy-mm-dd`. */
export function todayIST(now: Date = new Date()): string {
  const parts = extractParts(istDatePartsFormatter, now);
  return `${parts.year ?? '1970'}-${parts.month ?? '01'}-${parts.day ?? '01'}`;
}

/** Shifts a `yyyy-mm-dd` date string by `deltaDays` (e.g. -1 for yesterday). */
export function shiftDateString(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return todayIST();
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Returns yesterday's date in Asia/Kolkata as `yyyy-mm-dd`. */
export function yesterdayIST(now: Date = new Date()): string {
  return shiftDateString(todayIST(now), -1);
}

/** Returns the `yyyy-mm-dd` date `days` ago in Asia/Kolkata. */
export function daysAgoIST(days: number, now: Date = new Date()): string {
  return shiftDateString(todayIST(now), -days);
}

/** Formats a `yyyy-mm-dd` date compactly as `"15 Nov"`. */
export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return `${d} ${getMonthShortName(m)}`;
}

/** Returns the current IST timestamp as ISO-8601 with `+05:30` offset. */
export function nowISOIST(now: Date = new Date()): string {
  const p = extractParts(istDateTimePartsFormatter, now);
  return `${p.year ?? '1970'}-${p.month ?? '01'}-${p.day ?? '01'}T${p.hour ?? '00'}:${p.minute ?? '00'}:${p.second ?? '00'}+05:30`;
}

/** Returns the current month key in Asia/Kolkata as `yyyy-mm`. */
export function currentMonthKeyIST(now: Date = new Date()): string {
  return todayIST(now).slice(0, 7);
}

/** Returns the current year in Asia/Kolkata as a 4-digit number. */
export function currentYearIST(now: Date = new Date()): number {
  return Number(todayIST(now).slice(0, 4));
}

/** Converts a `yyyy-mm-dd` date string into its `yyyy-mm` month key. */
export function toMonthKey(dateStr: string): string {
  return dateStr.slice(0, 7);
}

/** Validates a `yyyy-mm-dd` date string. */
export function isValidDateString(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value);
}

/** Validates a `yyyy-mm` month key. */
export function isValidMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Shifts a `yyyy-mm` month key by `deltaMonths` (e.g. -1 for previous month). */
export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yearPart, monthPart] = monthKey.split('-');
  const year = Number(yearPart);
  const monthIndex = Number(monthPart) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIndex)) {
    return currentMonthKeyIST();
  }
  const date = new Date(Date.UTC(year, monthIndex + deltaMonths, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/** Returns full month name (`January`–`December`) from 1-based month number (1–12) or `yyyy-mm` key. */
export function getMonthName(monthOrKey: number | string): string {
  const monthNumber =
    typeof monthOrKey === 'number'
      ? monthOrKey
      : Number(monthOrKey.includes('-') ? monthOrKey.split('-')[1] : monthOrKey);
  return MONTH_NAMES[monthNumber - 1] ?? MONTH_NAMES[0];
}

/** Returns short month name (`Jan`–`Dec`) from 1-based month number (1–12) or `yyyy-mm` key. */
export function getMonthShortName(monthOrKey: number | string): string {
  const monthNumber =
    typeof monthOrKey === 'number'
      ? monthOrKey
      : Number(monthOrKey.includes('-') ? monthOrKey.split('-')[1] : monthOrKey);
  return MONTH_SHORT_NAMES[monthNumber - 1] ?? MONTH_SHORT_NAMES[0];
}

/** Formats `yyyy-mm` into `"December 2026"`. */
export function formatMonthYear(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const name = getMonthName(Number(monthStr));
  return `${name} ${yearStr ?? ''}`.trim();
}

/** Returns all 12 `yyyy-mm` month keys for a given year. */
export function getMonthsInYear(year: number): string[] {
  return Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, '0');
    return `${year}-${m}`;
  });
}

/** Formats a `yyyy-mm-dd` date for day-group headings (Today / Yesterday / "Tue, 1 Dec"). */
export function formatDayHeader(dateStr: string, referenceToday: string = todayIST()): string {
  if (dateStr === referenceToday) return 'Today';

  const [ty, tm, td] = referenceToday.split('-').map(Number);
  if (ty && tm && td) {
    const yest = new Date(Date.UTC(ty, tm - 1, td - 1));
    const yestStr = `${yest.getUTCFullYear()}-${String(yest.getUTCMonth() + 1).padStart(2, '0')}-${String(yest.getUTCDate()).padStart(2, '0')}`;
    if (dateStr === yestStr) return 'Yesterday';
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return weekdayFormatter.format(new Date(Date.UTC(y, m - 1, d)));
}
