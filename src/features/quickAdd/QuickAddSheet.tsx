import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Delete,
  Plus,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { Button, cn, useBodyScrollLock } from '@/components/ui';
import { hasSalaryEntryInMonth } from '@/features/slips/slipSalaryHelpers';
import { DEFAULT_CATEGORIES, getCategoryColorStyle } from '@/lib/categoryColors';
import { formatShortDate, getMonthName } from '@/lib/dates';
import {
  restoreEntryLocal,
  saveEntryLocal,
  softDeleteEntryLocal,
  updateSlipEntryLinkLocal,
  useCategories,
  useEntries,
} from '@/lib/db';
import { formatINR } from '@/lib/money';
import { useDirection, usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import { useDesktopHorizontalScroll } from '@/lib/useDesktopHorizontalScroll';
import { useLiveISTClock } from '@/lib/useLiveISTClock';
import { CategoryFormModal } from '@/features/categories/CategoryFormModal';
import type { Category, EntryType } from '@/lib/types';
import { useQuickAdd } from './QuickAddContext';

const MAX_AMOUNT_DIGITS = 8; // Up to ₹9,99,99,999
const MAX_SUGGESTIONS = 50;
const KEYPAD_TOP_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function QuickAddSheet() {
  const { open, editingEntry, prefill, closeSheet, showToast } = useQuickAdd();
  const { mounted, visible, animating } = usePresence(open, 196);
  useBodyScrollLock(open);
  useBackToClose(open, closeSheet);

  if (!mounted) return null;

  return (
    <QuickAddSheetContent
      open={open}
      sheetVisible={visible}
      animating={animating}
      editingEntry={editingEntry}
      prefill={prefill}
      closeSheet={closeSheet}
      showToast={showToast}
    />
  );
}

interface QuickAddSheetContentProps {
  open: boolean;
  sheetVisible: boolean;
  animating: boolean;
  editingEntry: ReturnType<typeof useQuickAdd>['editingEntry'];
  prefill: ReturnType<typeof useQuickAdd>['prefill'];
  closeSheet: () => void;
  showToast: ReturnType<typeof useQuickAdd>['showToast'];
}

function QuickAddSheetContent({
  open,
  sheetVisible,
  animating,
  editingEntry,
  prefill,
  closeSheet,
  showToast,
}: QuickAddSheetContentProps) {
  const isEditMode = editingEntry !== null;
  const { today, yesterday, cutoff30Days } = useLiveISTClock();

  const [type, setType] = useState<EntryType>(
    () => editingEntry?.type ?? prefill?.type ?? 'expense'
  );
  const { direction: typeDir } = useDirection(type);
  const [amountDigits, setAmountDigits] = useState(() =>
    editingEntry && editingEntry.amount > 0 ? String(Math.round(editingEntry.amount)) : ''
  );
  const [category, setCategory] = useState(
    () => editingEntry?.category ?? prefill?.category ?? ''
  );
  const [item, setItem] = useState(() => editingEntry?.item ?? prefill?.item ?? '');
  const [pickedDate, setPickedDate] = useState<string | null>(() =>
    editingEntry?.date ? editingEntry.date : (prefill?.date ?? null)
  );
  const date = pickedDate ?? today;
  const setDate = (next: string) => setPickedDate(next);
  const [note, setNote] = useState(() => editingEntry?.note ?? prefill?.note ?? '');
  const [showNote, setShowNote] = useState(() => Boolean(editingEntry?.note || prefill?.note));
  const [addedCount, setAddedCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const [newlyCreatedCategory, setNewlyCreatedCategory] = useState<string | null>(null);
  const [prevSessionKey, setPrevSessionKey] = useState<string>(
    () => `${open ? '1' : '0'}:${editingEntry?.id ?? prefill?.sourceSlipId ?? 'new'}`
  );

  // Reset form state smoothly when opening a new session or switching edited entry
  // without unmounting the sheet DOM node (keeps mid-close reopen interruptible & fast).
  const sessionKey = `${open ? '1' : '0'}:${editingEntry?.id ?? prefill?.sourceSlipId ?? 'new'}`;
  if (sessionKey !== prevSessionKey) {
    setPrevSessionKey(sessionKey);
    if (open) {
      if (editingEntry) {
        setType(editingEntry.type);
        setAmountDigits(editingEntry.amount > 0 ? String(Math.round(editingEntry.amount)) : '');
        setCategory(editingEntry.category);
        setItem(editingEntry.item);
        setPickedDate(editingEntry.date || null);
        setNote(editingEntry.note);
        setShowNote(Boolean(editingEntry.note));
        setAddedCount(0);
      } else if (prefill) {
        setType(prefill.type);
        setAmountDigits('');
        setCategory(prefill.category);
        setItem(prefill.item ?? '');
        setPickedDate(prefill.date || null);
        setNote(prefill.note);
        setShowNote(Boolean(prefill.note));
        setAddedCount(0);
      } else {
        setType('expense');
        setAmountDigits('');
        setCategory('');
        setItem('');
        setPickedDate(null);
        setNote('');
        setShowNote(false);
        setAddedCount(0);
      }
      setNewlyCreatedCategory(null);
    }
  }

  // Every category name (both types, incl. archived) — names must be unique
  const allCategories = useCategories();
  const allEntries = useEntries();
  const allCategoryNames = useMemo(() => allCategories.map((c) => c.name), [allCategories]);
  const nextCategoryOrder = useMemo(
    () => allCategories.reduce((max, c) => Math.max(max, c.order), 0) + 1,
    [allCategories]
  );

  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const amountDisplayRef = useRef<HTMLDivElement | null>(null);
  const setCategoryRowEl = useDesktopHorizontalScroll();
  const setSuggestionRowEl = useDesktopHorizontalScroll();
  const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Focus amount display when opened with a salary slip prefill (amount starts empty)
  useEffect(() => {
    if (open && prefill?.sourceSlipId) {
      amountDisplayRef.current?.focus();
    }
  }, [open, prefill?.sourceSlipId]);

  const duplicateSalaryMonthName = useMemo(() => {
    if (!prefill?.sourceSlipId || type !== 'income' || !category) return null;
    const creditMonth = date.slice(0, 7);
    if (!creditMonth || creditMonth.length !== 7) return null;
    if (hasSalaryEntryInMonth(allEntries, creditMonth, category)) {
      return getMonthName(creditMonth);
    }
    return null;
  }, [prefill?.sourceSlipId, type, category, date, allEntries]);

  // Scroll newly created category chip into view once rendered
  useEffect(() => {
    if (!newlyCreatedCategory) return;
    const el = chipRefs.current.get(newlyCreatedCategory);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [newlyCreatedCategory, allCategories]);

  // Categories for chosen type, sorted by most used in the last 30 days
  const sortedCategories = useMemo((): Category[] => {
    const dbCats = allCategories.filter((c) => c.type === type);
    const activeDbCats = dbCats.filter((c) => !c.archived);

    let list: Category[] =
      activeDbCats.length > 0
        ? activeDbCats
        : DEFAULT_CATEGORIES.filter((c) => c.type === type);

    // If editing an entry whose category was archived or custom, keep it selectable
    if (
      editingEntry &&
      editingEntry.type === type &&
      editingEntry.category &&
      !list.some((c) => c.name === editingEntry.category)
    ) {
      const archivedMatch = dbCats.find((c) => c.name === editingEntry.category);
      list = [
        archivedMatch ?? {
          name: editingEntry.category,
          type,
          icon: '🏷️',
          color: 'slate',
          order: 999,
          archived: false,
        },
        ...list,
      ];
    }

    const usageCounts = new Map<string, number>();
    for (const entry of allEntries) {
      if (entry.deleted || entry.type !== type || entry.date < cutoff30Days) continue;
      usageCounts.set(entry.category, (usageCounts.get(entry.category) ?? 0) + 1);
    }

    return [...list].sort((a, b) => {
      const countDiff = (usageCounts.get(b.name) ?? 0) - (usageCounts.get(a.name) ?? 0);
      if (countDiff !== 0) return countDiff;
      if (a.order !== b.order) return a.order - b.order;
      return a.name.localeCompare(b.name);
    });
  }, [allCategories, allEntries, type, cutoff30Days, editingEntry]);

  // 50 most recent distinct items for the selected category
  const itemSuggestions = useMemo((): string[] => {
    if (!category) return [];
    const rows = allEntries
      .filter((r) => !r.deleted && r.category === category)
      .sort((a, b) =>
        b.date !== a.date
          ? b.date.localeCompare(a.date)
          : b.createdAt.localeCompare(a.createdAt)
      );

    const seen = new Set<string>();
    const distinct: string[] = [];
    for (const row of rows) {
      const trimmed = row.item.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      distinct.push(trimmed);
      if (distinct.length >= MAX_SUGGESTIONS) break;
    }
    return distinct;
  }, [allEntries, category]);

  const filteredSuggestions = useMemo(() => {
    const q = item.trim().toLowerCase();
    if (!q) return itemSuggestions;
    return itemSuggestions.filter(
      (s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q
    );
  }, [item, itemSuggestions]);

  const amount = amountDigits ? Number(amountDigits) : 0;
  const canSave = amount > 0 && category.trim().length > 0 && !saving;

  const appendKey = (key: string) => {
    setAmountDigits((prev) => {
      if (key === '00') {
        if (prev.length === 0) return '';
        if (prev.length >= MAX_AMOUNT_DIGITS) return prev;
        if (prev.length === MAX_AMOUNT_DIGITS - 1) return `${prev}0`;
        return `${prev}00`;
      }
      if (prev.length >= MAX_AMOUNT_DIGITS) return prev;
      if (prev === '' && key === '0') return '';
      return `${prev}${key}`;
    });
  };

  const backspaceAmount = () => {
    setAmountDigits((prev) => prev.slice(0, -1));
  };

  // Keyboard support for desktop convenience when not typing in Item/Note/Date
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (newCategoryOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSheet();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        appendKey(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        backspaceAmount();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeSheet, newCategoryOpen]);

  const handleTypeChange = (nextType: EntryType) => {
    if (nextType === type) return;
    setType(nextType);
    setCategory('');
  };

  const handleOpenDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        // Fallback to focus/click below
      }
    }
    input.focus();
    input.click();
  };

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);

    try {
      if (editingEntry) {
        const updated = await saveEntryLocal({
          id: editingEntry.id,
          date,
          type,
          category,
          item,
          amount,
          note,
          recurringId: editingEntry.recurringId,
          createdAt: editingEntry.createdAt,
          deleted: false,
        });
        closeSheet();
        showToast(`Updated ${formatINR(updated.amount)} · ${updated.category}`);
      } else {
        const saved = await saveEntryLocal({
          date,
          type,
          category,
          item,
          amount,
          note,
        });

        if (prefill?.sourceSlipId) {
          await updateSlipEntryLinkLocal(prefill.sourceSlipId, saved.id);
          closeSheet();
          showToast(
            `Saved ${formatINR(saved.amount)} · ${saved.category}`,
            async () => {
              await softDeleteEntryLocal(saved.id);
            }
          );
        } else {
          // Reset amount + item + note, keep sheet open for "Add another"
          setAmountDigits('');
          setItem('');
          setNote('');
          setShowNote(false);
          setAddedCount((c) => c + 1);

          showToast(
            `Saved ${formatINR(saved.amount)} · ${saved.category}`,
            async () => {
              await softDeleteEntryLocal(saved.id);
            }
          );
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingEntry || saving) return;
    setSaving(true);
    try {
      const deleted = await softDeleteEntryLocal(editingEntry.id);
      closeSheet();
      if (deleted) {
        showToast(
          `Deleted ${formatINR(deleted.amount)} · ${deleted.category}`,
          async () => {
            await restoreEntryLocal(deleted.id);
          }
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const isToday = date === today;
  const isYesterday = date === yesterday;
  const isCustomDate = !isToday && !isYesterday;

  return (
    <div
      data-state={sheetVisible ? 'open' : 'closed'}
      className={cn(
        'paisa-sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 backdrop-blur-[2px] overscroll-contain',
        !sheetVisible && 'pointer-events-none'
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-heading"
      onClick={closeSheet}
    >
      <div
        data-state={sheetVisible ? 'open' : 'closed'}
        data-animating={animating ? 'true' : undefined}
        className="paisa-sheet-panel flex w-full max-w-[480px] flex-col rounded-t-3xl border-t border-border-subtle bg-surface shadow-2xl overscroll-contain"
        style={{
          maxHeight: 'calc(100dvh - var(--safe-top) - 0.5rem)',
          paddingBottom: 'max(0.875rem, calc(0.75rem + var(--safe-bottom)))',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle + Header Row */}
        <div className="shrink-0 px-3 pt-2.5 pb-2 min-[360px]:px-4">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border-strong" />

          <div className="flex items-center justify-between gap-1.5">
            <h2 id="quick-add-heading" className="sr-only">
              {isEditMode ? 'Edit entry' : addedCount > 0 ? 'Add another entry' : 'Quick Add'}
            </h2>

            {/* Expense / Income Sliding Segmented Toggle */}
            <div
              role="tablist"
              aria-label="Entry type"
              className="relative grid shrink-0 grid-cols-2 rounded-xl border border-border-subtle bg-surface-muted p-0.5"
            >
              <div
                aria-hidden="true"
                className="paisa-pill-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/2)] rounded-lg bg-surface shadow-xs"
                style={{
                  transform: type === 'income' ? 'translateX(100%)' : 'translateX(0%)',
                }}
              />
              <button
                type="button"
                role="tab"
                aria-selected={type === 'expense'}
                onClick={() => handleTypeChange('expense')}
                className={cn(
                  'relative z-10 min-h-[44px] rounded-lg px-3 text-xs font-bold paisa-press transition-opacity duration-150 cursor-pointer whitespace-nowrap',
                  type === 'expense' ? 'text-expense' : 'text-ink-muted'
                )}
              >
                Expense
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={type === 'income'}
                onClick={() => handleTypeChange('income')}
                className={cn(
                  'relative z-10 min-h-[44px] rounded-lg px-3 text-xs font-bold paisa-press transition-opacity duration-150 cursor-pointer whitespace-nowrap',
                  type === 'income' ? 'text-income' : 'text-ink-muted'
                )}
              >
                Income
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {!isEditMode && addedCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-income-soft px-2 py-1 text-[11px] font-bold text-income whitespace-nowrap">
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Add another
                </span>
              ) : isEditMode ? (
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={saving}
                  aria-label="Delete entry"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl bg-expense-soft px-2.5 text-xs font-bold text-expense transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              ) : null}

              <Button
                variant="ghost"
                size="icon"
                onClick={closeSheet}
                aria-label="Close quick add"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </div>

        {/* Scrollable Details Area */}
        <div className="flex-1 overflow-y-auto px-3 pb-2 min-[360px]:px-4 overscroll-contain">
          {/* Large Amount Display (no system keyboard) */}
          <div
            ref={amountDisplayRef}
            tabIndex={-1}
            aria-label="Amount"
            aria-live="polite"
            className="flex flex-col items-center justify-center rounded-2xl border border-border-subtle bg-app/75 py-2.5 px-3 min-[360px]:py-3 min-[360px]:px-4 focus:outline-none focus:ring-2 focus:ring-brand/40"
          >
            <p
              data-testid="quick-add-amount"
              className={cn(
                'max-w-full truncate whitespace-nowrap font-mono text-3xl min-[360px]:text-4xl font-extrabold tracking-tight tabular-money',
                amount === 0
                  ? 'text-ink-muted/60'
                  : type === 'income'
                    ? 'text-income'
                    : 'text-ink-primary'
              )}
            >
              {formatINR(amount)}
            </p>
          </div>

          {duplicateSalaryMonthName ? (
            <div
              data-testid="salary-duplicate-warning"
              role="alert"
              className="mt-2.5 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                A salary entry already exists for {duplicateSalaryMonthName}. Add anyway?
              </span>
            </div>
          ) : null}

          {/* Category Chips (sorted by most used in last 30 days) */}
          <div className="mt-2.5 overflow-hidden">
            <div
              key={type}
              ref={setCategoryRowEl}
              role="radiogroup"
              aria-label="Category"
              className={cn(
                'no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 py-0.5 min-[360px]:-mx-4 min-[360px]:px-4 [@media(hover:hover)_and_(pointer:fine)]:cursor-grab [@media(hover:hover)_and_(pointer:fine)]:[mask-image:linear-gradient(to_right,transparent,#000_16px,#000_calc(100%-32px),transparent)]',
                typeDir === 'forward' && 'paisa-seg-next',
                typeDir === 'backward' && 'paisa-seg-prev'
              )}
            >
              {sortedCategories.map((cat) => {
                const selected = category === cat.name;
                const style = getCategoryColorStyle(cat.color);
                return (
                  <button
                    key={cat.name}
                    ref={(el) => {
                      if (el) chipRefs.current.set(cat.name, el);
                      else chipRefs.current.delete(cat.name);
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setCategory(cat.name)}
                    className={cn(
                      'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold paisa-press cursor-pointer',
                      newlyCreatedCategory === cat.name && 'paisa-chip-fade',
                      selected
                        ? `${style.selectedBg} ${style.selectedBorder} ${style.selectedText} shadow-xs`
                        : 'border-border-subtle bg-app text-ink-secondary paisa-hover-muted'
                    )}
                  >
                    {cat.icon ? (
                      <span className="text-sm leading-none" aria-hidden="true">
                        {cat.icon}
                      </span>
                    ) : (
                      <span
                        className={cn('h-2 w-2 rounded-full', style.dot)}
                        aria-hidden="true"
                      />
                    )}
                    <span className="whitespace-nowrap">{cat.name}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setNewCategoryOpen(true)}
                aria-label="Add new category"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-dashed border-border-strong px-3 text-xs font-semibold text-ink-secondary hover:border-brand hover:text-brand cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                New
              </button>
            </div>
          </div>

          {amount > 0 && !category ? (
            <p role="status" className="mt-1.5 px-1 text-[11px] font-semibold text-expense">
              Pick a category to save
            </p>
          ) : null}

          {/* Item Input + Note Toggle + Date Chips */}
          <div className="mt-2.5 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={item}
                onChange={(e) => setItem(e.target.value)}
                placeholder="Item (optional)"
                aria-label="Item"
                maxLength={80}
                className="h-11 min-w-0 flex-1 rounded-xl border border-border-subtle bg-app px-3 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNote((prev) => !prev)}
                aria-label={showNote ? 'Hide note' : 'Add note'}
                aria-pressed={showNote}
                className={cn(
                  'flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-xl border px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap',
                  showNote || note
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-border-subtle bg-app text-ink-muted hover:text-ink-primary'
                )}
              >
                <StickyNote className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Note</span>
              </button>
            </div>

            {/* 50 most recent distinct item suggestions for selected category */}
            {category && filteredSuggestions.length > 0 ? (
              <div
                ref={setSuggestionRowEl}
                aria-label="Recent item suggestions"
                className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 py-0.5 min-[360px]:-mx-4 min-[360px]:px-4 [@media(hover:hover)_and_(pointer:fine)]:cursor-grab [@media(hover:hover)_and_(pointer:fine)]:[mask-image:linear-gradient(to_right,transparent,#000_16px,#000_calc(100%-32px),transparent)]"
              >
                {filteredSuggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setItem(suggestion)}
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded-full border border-border-subtle bg-surface-muted px-3 text-xs font-medium text-ink-secondary hover:border-brand hover:bg-brand-soft hover:text-brand cursor-pointer whitespace-nowrap"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Optional Note Field (transform + opacity reveal only) */}
            {showNote ? (
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Note (optional, e.g. 6.94 Ltr)"
                aria-label="Note"
                maxLength={140}
                className="paisa-note-reveal h-11 w-full rounded-xl border border-border-subtle bg-app px-3 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
              />
            ) : null}

            {/* Date Chips: Today / Yesterday / Pick */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setDate(today)}
                aria-pressed={isToday}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3 text-xs font-semibold cursor-pointer whitespace-nowrap',
                  isToday
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-border-subtle bg-app text-ink-muted hover:text-ink-primary'
                )}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setDate(yesterday)}
                aria-pressed={isYesterday}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3 text-xs font-semibold cursor-pointer whitespace-nowrap',
                  isYesterday
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-border-subtle bg-app text-ink-muted hover:text-ink-primary'
                )}
              >
                Yesterday
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={handleOpenDatePicker}
                  aria-pressed={isCustomDate}
                  className={cn(
                    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border px-3 text-xs font-semibold cursor-pointer whitespace-nowrap',
                    isCustomDate
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-border-subtle bg-app text-ink-muted hover:text-ink-primary'
                  )}
                >
                  <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{isCustomDate ? formatShortDate(date) : 'Pick'}</span>
                </button>
                <input
                  ref={dateInputRef}
                  type="date"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) setDate(e.target.value);
                  }}
                  aria-label="Pick entry date"
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
                  tabIndex={-1}
                />
              </div>

              <span className="ml-auto font-mono text-[11px] font-medium text-ink-muted tabular-money whitespace-nowrap">
                {date}
              </span>
            </div>
          </div>
        </div>

        {/* Docked Custom Numeric Keypad (0-9, 00, backspace) + Save CTA */}
        <div className="shrink-0 border-t border-border-subtle bg-surface px-3 pt-2.5 min-[360px]:px-4">
          <div className="grid grid-cols-3 gap-1.5 min-[360px]:gap-2">
            {KEYPAD_TOP_DIGITS.map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => appendKey(digit)}
                aria-label={`Amount ${digit}`}
                className="flex h-12 items-center justify-center rounded-xl border border-border-subtle bg-app font-mono text-xl font-bold text-ink-primary transition-transform duration-100 hover:bg-surface-muted active:scale-95 active:bg-brand-soft select-none cursor-pointer tabular-money"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              onClick={() => appendKey('00')}
              aria-label="Amount 00"
              className="flex h-12 items-center justify-center rounded-xl border border-border-subtle bg-app font-mono text-lg font-bold text-ink-secondary transition-transform duration-100 hover:bg-surface-muted active:scale-95 active:bg-brand-soft select-none cursor-pointer tabular-money"
            >
              00
            </button>

            <button
              type="button"
              onClick={() => appendKey('0')}
              aria-label="Amount 0"
              className="flex h-12 items-center justify-center rounded-xl border border-border-subtle bg-app font-mono text-xl font-bold text-ink-primary transition-transform duration-100 hover:bg-surface-muted active:scale-95 active:bg-brand-soft select-none cursor-pointer tabular-money"
            >
              0
            </button>

            <button
              type="button"
              onClick={backspaceAmount}
              disabled={amountDigits.length === 0}
              aria-label="Backspace amount"
              className="flex h-12 items-center justify-center rounded-xl border border-border-subtle bg-app text-ink-secondary transition-transform duration-100 hover:bg-surface-muted hover:text-ink-primary active:scale-95 disabled:opacity-35 disabled:pointer-events-none select-none cursor-pointer"
            >
              <Delete className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2.5 flex gap-2">
            {!isEditMode && addedCount > 0 ? (
              <Button variant="secondary" size="lg" onClick={closeSheet} className="px-4">
                Done
              </Button>
            ) : null}

            <Button
              variant="primary"
              size="lg"
              disabled={!canSave}
              onClick={() => void handleSave()}
              className="flex-1"
            >
              <Check className="h-5 w-5" aria-hidden="true" />
              <span>
                {isEditMode
                  ? 'Update'
                  : addedCount > 0
                    ? 'Save another'
                    : 'Save'}
              </span>
            </Button>
          </div>
        </div>
      </div>

      <div onClick={(e) => e.stopPropagation()}>
        <CategoryFormModal
          open={newCategoryOpen}
          initialType={type}
          editingCategory={null}
          existingNames={allCategoryNames}
          nextOrder={nextCategoryOrder}
          onClose={() => setNewCategoryOpen(false)}
          onSaved={(saved) => {
            setType(saved.type);
            setCategory(saved.name);
            setNewlyCreatedCategory(saved.name);
          }}
        />
      </div>
    </div>
  );
}

export default QuickAddSheet;
