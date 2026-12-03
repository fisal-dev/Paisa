import { DEFAULT_CATEGORIES } from '@/lib/categoryColors';
import { formatMonthYear, shiftMonthKey, todayIST } from '@/lib/dates';
import type { Category, Entry, Slip } from '@/lib/types';

/**
 * Salary entries are filed in the CREDIT month: the calendar month after the slip's pay month
 * (e.g. October 2026 slip -> November 2026 entry).
 */
export function computeSlipCreditMonth(slipMonth: string): string {
  return shiftMonthKey(slipMonth, 1);
}

/**
 * Default entry date for a salary slip:
 * 1st of the credit month, unless `receivedAt` falls inside that credit month (in IST),
 * in which case use that date.
 */
export function computeSlipDefaultEntryDate(slip: Pick<Slip, 'month' | 'receivedAt'>): string {
  const creditMonth = computeSlipCreditMonth(slip.month);
  if (slip.receivedAt) {
    const parsed = new Date(slip.receivedAt);
    if (!Number.isNaN(parsed.getTime())) {
      const receivedDateIST = todayIST(parsed);
      if (receivedDateIST.startsWith(`${creditMonth}-`)) {
        return receivedDateIST;
      }
    }
  }
  return `${creditMonth}-01`;
}

/**
 * Finds the active salary income category in the user's categories (falling back to 'Salary').
 */
export function findSalaryCategoryName(categories: readonly Category[]): string {
  const activeIncome = categories.filter((c) => c.type === 'income' && !c.archived);
  const salaryMatch = activeIncome.find((c) => c.name.trim().toLowerCase() === 'salary');
  if (salaryMatch) return salaryMatch.name;
  if (activeIncome[0]) return activeIncome[0].name;
  const fallback = DEFAULT_CATEGORIES.find((c) => c.type === 'income');
  return fallback?.name ?? 'Salary';
}

/**
 * Returns the live (non-deleted) linked Entry for a slip, or undefined if unlinked or deleted.
 */
export function findLinkedEntryForSlip(
  slip: Slip,
  entries: readonly Entry[]
): Entry | undefined {
  const eid = slip.entryId?.trim();
  if (!eid) return undefined;
  return entries.find((e) => e.id === eid && !e.deleted);
}

/**
 * Checks whether any active salary income entry already exists in the given YYYY-MM month.
 */
export function hasSalaryEntryInMonth(
  entries: readonly Entry[],
  monthKey: string,
  salaryCategoryName: string
): boolean {
  const targetCat = salaryCategoryName.trim().toLowerCase();
  const prefix = `${monthKey}-`;
  return entries.some(
    (e) =>
      !e.deleted &&
      e.type === 'income' &&
      e.date.startsWith(prefix) &&
      e.category.trim().toLowerCase() === targetCat
  );
}

/**
 * Returns slips that should trigger the "new payslip" dot and Home banner:
 * - active (not deleted)
 * - source is 'email' or 'share' (manual uploads never trigger)
 * - not linked to a live entry
 * - not in this device's dismissed list
 */
export function getNewPayslipBannerItems(
  slips: readonly Slip[],
  entries: readonly Entry[],
  dismissedIds: ReadonlySet<string>
): Slip[] {
  return slips.filter(
    (slip) =>
      !slip.deleted &&
      (slip.source === 'email' || slip.source === 'share') &&
      !dismissedIds.has(slip.id) &&
      !findLinkedEntryForSlip(slip, entries)
  );
}

export function buildSlipEntryNote(slipMonth: string): string {
  return `Salary slip ${formatMonthYear(slipMonth)}`;
}
