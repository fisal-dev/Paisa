import type { EntryType } from './types';

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const inrNumberFormatter = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 0,
});

/**
 * Formats a number in Indian Rupees with en-IN lakh/crore grouping.
 * Example: 125000 -> "₹1,25,000", -450 -> "-₹450".
 */
export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return inrWholeFormatter.format(safe);
}

/**
 * Formats an unsigned number using Indian grouping without the ₹ symbol.
 * Example: 125000 -> "1,25,000".
 */
export function formatINRDigits(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(Math.abs(amount)) : 0;
  return inrNumberFormatter.format(safe);
}

/**
 * Formats an entry amount with an explicit + or − sign based on type.
 */
export function formatSignedINR(amount: number, type: EntryType): string {
  const formatted = formatINR(Math.abs(amount));
  return type === 'income' ? `+${formatted}` : `−${formatted}`;
}

/**
 * Compact Indian currency formatting for chart axes and tight KPI tiles.
 * Examples: 125000 -> "₹1.25L", 25000 -> "₹25k", 850 -> "₹850".
 */
export function formatCompactINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '−' : '';
  const abs = Math.abs(safe);

  if (abs >= 1_00_00_000) {
    const cr = abs / 1_00_00_000;
    return `${sign}₹${trimTrailingZero(cr.toFixed(cr >= 10 ? 1 : 2))}Cr`;
  }
  if (abs >= 1_00_000) {
    const lakh = abs / 1_00_000;
    return `${sign}₹${trimTrailingZero(lakh.toFixed(lakh >= 10 ? 1 : 2))}L`;
  }
  if (abs >= 1_000) {
    const k = abs / 1_000;
    return `${sign}₹${trimTrailingZero(k.toFixed(k >= 100 ? 0 : 1))}k`;
  }
  return `${sign}${inrWholeFormatter.format(Math.round(abs))}`;
}

function trimTrailingZero(value: string): string {
  return value.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}
