import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Loader2, Pencil, Play, Plus, Repeat, X } from 'lucide-react';
import { Button, Card, cn, Portal } from '@/components/ui';
import { useSync } from '@/features/sync/SyncContext';
import { api, ApiError } from '@/lib/api';
import { DEFAULT_CATEGORIES, getCategoryColorStyle } from '@/lib/categoryColors';
import { currentMonthKeyIST } from '@/lib/dates';
import { db, saveRecurringRuleLocal } from '@/lib/db';
import { formatSignedINR } from '@/lib/money';
import { usePresence } from '@/lib/motion';
import type { Category, EntryType, RecurringRule } from '@/lib/types';

interface RecurringFormModalProps {
  open: boolean;
  editingRule: RecurringRule | null;
  categories: readonly Category[];
  onClose: () => void;
}

function RecurringFormModal(props: RecurringFormModalProps) {
  const { mounted, visible, animating } = usePresence(props.open, 196);
  if (!mounted) return null;
  return (
    <RecurringFormModalContent
      key={props.editingRule ? props.editingRule.id : 'new'}
      {...props}
      visible={visible}
      animating={animating}
    />
  );
}

interface RecurringFormModalContentProps extends RecurringFormModalProps {
  visible: boolean;
  animating: boolean;
}

function RecurringFormModalContent({
  open,
  editingRule,
  categories,
  onClose,
  visible,
  animating,
}: RecurringFormModalContentProps) {
  const isEdit = editingRule !== null;

  const [type, setType] = useState<EntryType>(() => editingRule?.type ?? 'expense');
  const [pickedCategory, setPickedCategory] = useState(() => {
    if (editingRule) return editingRule.category;
    return (
      categories.find((c) => c.type === 'expense' && !c.archived)?.name ??
      DEFAULT_CATEGORIES.find((c) => c.type === 'expense')?.name ??
      ''
    );
  });
  const [item, setItem] = useState(() => editingRule?.item ?? '');
  const [amountStr, setAmountStr] = useState(() =>
    editingRule ? String(Math.round(editingRule.amount)) : ''
  );
  const [dayOfMonthStr, setDayOfMonthStr] = useState(() =>
    editingRule ? String(editingRule.dayOfMonth) : '1'
  );
  const [startMonth, setStartMonth] = useState(
    () => editingRule?.startMonth || currentMonthKeyIST()
  );
  const [endMonth, setEndMonth] = useState(() => editingRule?.endMonth || '');
  const [active, setActive] = useState(() => editingRule?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const typeCategories = useMemo(() => {
    const activeDb = categories
      .filter((c) => c.type === type && !c.archived)
      .sort((a, b) => (a.order !== b.order ? a.order - b.order : a.name.localeCompare(b.name)));
    if (activeDb.length > 0) return activeDb;
    return DEFAULT_CATEGORIES.filter((c) => c.type === type);
  }, [categories, type]);

  const category = typeCategories.some((c) => c.name === pickedCategory)
    ? pickedCategory
    : (typeCategories[0]?.name ?? '');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedItem = item.trim();
    if (!trimmedItem) {
      setError('Item name is required.');
      return;
    }

    const amount = Math.round(Number(amountStr));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter an amount greater than ₹0.');
      return;
    }

    const dayOfMonth = Math.floor(Number(dayOfMonthStr));
    if (!Number.isFinite(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) {
      setError('Day of month must be between 1 and 28.');
      return;
    }

    if (!/^\d{4}-\d{2}$/.test(startMonth)) {
      setError('Choose a valid start month (YYYY-MM).');
      return;
    }

    if (endMonth && (!/^\d{4}-\d{2}$/.test(endMonth) || endMonth < startMonth)) {
      setError('End month must be on or after the start month.');
      return;
    }

    if (!category) {
      setError('Select a category.');
      return;
    }

    setSaving(true);
    try {
      await saveRecurringRuleLocal({
        id: editingRule?.id,
        type,
        category,
        item: trimmedItem,
        amount,
        dayOfMonth,
        startMonth,
        endMonth: endMonth.trim(),
        active,
        lastGenerated: editingRule?.lastGenerated ?? '',
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Portal>
    <div
      data-state={visible ? 'open' : 'closed'}
      className={cn(
        'paisa-dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4',
        !visible && 'pointer-events-none'
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="recurring-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        data-state={visible ? 'open' : 'closed'}
        data-animating={animating ? 'true' : undefined}
        className="paisa-responsive-dialog max-h-[calc(100dvh-var(--safe-top)-1rem)] w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-t-3xl border border-border-subtle bg-surface px-4 pt-3 shadow-2xl min-[360px]:px-5 sm:max-w-[420px] sm:rounded-3xl"
        style={{ paddingBottom: 'max(1.25rem, calc(1rem + var(--safe-bottom)))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border-strong sm:hidden" />

        <div className="flex items-center justify-between pb-3">
          <h3 id="recurring-modal-title" className="text-base font-bold text-ink-primary">
            {isEdit ? 'Edit recurring rule' : 'New recurring rule'}
          </h3>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={saving}
            aria-label="Close recurring rule form"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
          {/* Type Toggle */}
          <div className="relative grid w-full grid-cols-2 rounded-xl border border-border-subtle bg-surface-muted p-0.5">
            <div
              aria-hidden="true"
              className="paisa-pill-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/2)] rounded-lg bg-surface shadow-xs"
              style={{
                transform: type === 'income' ? 'translateX(100%)' : 'translateX(0%)',
              }}
            />
            <button
              type="button"
              onClick={() => setType('expense')}
              className={cn(
                'relative z-10 min-h-[44px] flex-1 rounded-lg text-xs font-bold paisa-press cursor-pointer',
                type === 'expense' ? 'text-expense' : 'text-ink-muted hover:text-ink-primary'
              )}
            >
              Expense
            </button>
            <button
              type="button"
              onClick={() => setType('income')}
              className={cn(
                'relative z-10 min-h-[44px] flex-1 rounded-lg text-xs font-bold paisa-press cursor-pointer',
                type === 'income' ? 'text-income' : 'text-ink-muted hover:text-ink-primary'
              )}
            >
              Income
            </button>
          </div>

          {/* Category */}
          <div>
            <label
              htmlFor="rec-category"
              className="mb-1 block text-xs font-semibold text-ink-secondary"
            >
              Category
            </label>
            <select
              id="rec-category"
              value={category}
              onChange={(e) => setPickedCategory(e.target.value)}
              className="h-11 w-full rounded-xl border border-border-subtle bg-app px-3 text-base sm:text-sm text-ink-primary focus:border-brand focus:outline-none"
            >
              {typeCategories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.icon ? `${c.icon} ` : ''}
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Item */}
          <div>
            <label
              htmlFor="rec-item"
              className="mb-1 block text-xs font-semibold text-ink-secondary"
            >
              Item
            </label>
            <input
              id="rec-item"
              type="text"
              required
              maxLength={80}
              value={item}
              onChange={(e) => setItem(e.target.value)}
              placeholder={type === 'income' ? 'e.g. Monthly Salary' : 'e.g. Gym Membership'}
              className="h-11 w-full rounded-xl border border-border-subtle bg-app px-3 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
            />
          </div>

          {/* Amount + Day of month (1-28) */}
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <label
                htmlFor="rec-amount"
                className="mb-1 block text-xs font-semibold text-ink-secondary"
              >
                Amount (₹)
              </label>
              <input
                id="rec-amount"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="1100"
                className="h-11 w-full rounded-xl border border-border-subtle bg-app px-3 font-mono text-base sm:text-sm text-ink-primary placeholder:font-sans placeholder:text-ink-muted/70 focus:border-brand focus:outline-none tabular-money"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="rec-day"
                className="mb-1 block truncate text-xs font-semibold text-ink-secondary"
              >
                Day of month (1–28)
              </label>
              <input
                id="rec-day"
                type="number"
                inputMode="numeric"
                min={1}
                max={28}
                step={1}
                required
                value={dayOfMonthStr}
                onChange={(e) => setDayOfMonthStr(e.target.value)}
                className="h-11 w-full rounded-xl border border-border-subtle bg-app px-3 font-mono text-base sm:text-sm text-ink-primary focus:border-brand focus:outline-none tabular-money"
              />
            </div>
          </div>

          {/* Start Month + Optional End Month */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label
                htmlFor="rec-start-month"
                className="mb-1 block text-xs font-semibold text-ink-secondary"
              >
                Start month
              </label>
              <input
                id="rec-start-month"
                type="month"
                required
                value={startMonth}
                onChange={(e) => setStartMonth(e.target.value)}
                className="h-11 w-full rounded-xl border border-border-subtle bg-app px-2.5 font-mono text-base sm:text-xs text-ink-primary focus:border-brand focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <div className="mb-1 flex h-4 items-center justify-between gap-2">
                <label
                  htmlFor="rec-end-month"
                  className="text-xs font-semibold text-ink-secondary"
                >
                  End month
                </label>
                {endMonth ? (
                  <button
                    type="button"
                    onClick={() => setEndMonth('')}
                    className="-my-2 inline-flex min-h-[44px] items-center px-1 text-[11px] font-semibold text-brand hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                ) : (
                  <span className="text-[10px] text-ink-muted">Optional</span>
                )}
              </div>
              <input
                id="rec-end-month"
                type="month"
                value={endMonth}
                onChange={(e) => setEndMonth(e.target.value)}
                className="h-11 w-full rounded-xl border border-border-subtle bg-app px-2.5 font-mono text-base sm:text-xs text-ink-primary focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          {/* Active Toggle (≥44px hit target) */}
          <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-app pl-3.5 pr-1.5 py-1">
            <div>
              <p className="text-xs font-semibold text-ink-primary">Active rule</p>
              <p className="text-[11px] text-ink-muted">Runs daily at 6 AM IST</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={active}
              aria-label="Active rule"
              onClick={() => setActive((a) => !a)}
              className="inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center px-1 cursor-pointer"
            >
              <span
                className={cn(
                  'relative inline-flex h-6 w-11 items-center rounded-full p-0.5',
                  active ? 'bg-brand' : 'bg-border-strong'
                )}
              >
                <span
                  className={cn(
                    'h-5 w-5 rounded-full bg-white shadow-xs transition-transform duration-150',
                    active ? 'translate-x-5' : 'translate-x-0'
                  )}
                />
              </span>
            </button>
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-xl border border-expense/25 bg-expense-soft px-3 py-2 text-xs font-semibold text-expense"
            >
              {error}
            </p>
          ) : null}

          <div className="flex gap-2.5 pt-1">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={saving}>
              {saving ? 'Saving…' : isEdit ? 'Save rule' : 'Add rule'}
            </Button>
          </div>
        </form>
      </div>
    </div>
    </Portal>
  );
}

export function RecurringSection() {
  const { status, pendingCount, syncNow } = useSync();
  const rules = useLiveQuery(() => db.recurring.toArray(), [], [] as RecurringRule[]);
  const categories = useLiveQuery(() => db.categories.toArray(), [], [] as Category[]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genFeedback, setGenFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const def of DEFAULT_CATEGORIES) map.set(def.name, def);
    for (const cat of categories) map.set(cat.name, cat);
    return map;
  }, [categories]);

  const sortedRules = useMemo(() => {
    return [...rules].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (a.dayOfMonth !== b.dayOfMonth) return a.dayOfMonth - b.dayOfMonth;
      return a.item.localeCompare(b.item);
    });
  }, [rules]);

  const handleToggleActive = async (rule: RecurringRule) => {
    await saveRecurringRuleLocal({ ...rule, active: !rule.active });
  };

  const handleGenerateNow = async () => {
    if (generating || status === 'offline' || status === 'not_configured') return;
    setGenerating(true);
    setGenFeedback(null);

    try {
      // Push any pending local recurring rule edits before server-side generation
      if (pendingCount > 0) {
        await syncNow();
      }

      const res = await api.generateRecurring();
      await syncNow();

      const count = res.data.created.length;
      setGenFeedback({
        tone: 'success',
        text:
          count > 0
            ? `Generated ${count} ${count === 1 ? 'entry' : 'entries'} for ${res.data.month} and synced.`
            : `All due recurring entries for ${res.data.month} are already up to date.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not generate recurring entries.';
      setGenFeedback({ tone: 'error', text: msg });
    } finally {
      setGenerating(false);
    }
  };

  const canGenerate = status !== 'offline' && status !== 'not_configured' && !generating;

  return (
    <section aria-label="Recurring rules" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-ink-primary">Recurring Rules</h2>
          <p className="text-xs text-ink-muted">Auto-runs daily at 6 AM IST on Apps Script</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleGenerateNow()}
            disabled={!canGenerate}
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{generating ? 'Running…' : 'Generate now'}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditingRule(null);
              setModalOpen(true);
            }}
            aria-label="Add recurring rule"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add</span>
          </Button>
        </div>
      </div>

      {genFeedback ? (
        <div
          role={genFeedback.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-semibold',
            genFeedback.tone === 'error'
              ? 'border-expense/25 bg-expense-soft text-expense'
              : 'border-income/25 bg-income-soft text-income'
          )}
        >
          {genFeedback.text}
        </div>
      ) : null}

      <Card padded={false} className="overflow-hidden">
        {sortedRules.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
              <Repeat className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mt-2.5 text-sm font-semibold text-ink-primary">No recurring rules yet</p>
            <p className="mt-0.5 text-xs text-ink-muted">
              Add monthly salary, gym, or recharge rules to log them automatically.
            </p>
          </div>
        ) : (
          <div data-testid="recurring-rules-list" className="divide-y divide-border-subtle">
            {sortedRules.map((rule) => {
              const cat = categoryMap.get(rule.category);
              const style = getCategoryColorStyle(cat?.color ?? '');
              return (
                <div
                  key={rule.id}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2 min-[360px]:gap-2.5 min-[360px]:px-3.5',
                    !rule.active && 'opacity-65'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm leading-none',
                      style.selectedBg,
                      style.selectedBorder
                    )}
                    aria-hidden="true"
                  >
                    {cat?.icon || (rule.type === 'income' ? '💰' : '🏷️')}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="min-w-0 truncate text-sm font-semibold text-ink-primary">
                        {rule.item}
                      </p>
                      <p
                        className={cn(
                          'shrink-0 whitespace-nowrap font-mono text-xs font-bold tabular-money',
                          rule.type === 'income' ? 'text-income' : 'text-ink-primary'
                        )}
                      >
                        {formatSignedINR(rule.amount, rule.type)}
                      </p>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-ink-muted tabular-money">
                      Day {rule.dayOfMonth} · {rule.category} · {rule.startMonth}
                      {rule.endMonth ? ` → ${rule.endMonth}` : ''}
                      {rule.lastGenerated ? ` · Last ${rule.lastGenerated}` : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRule(rule);
                        setModalOpen(true);
                      }}
                      aria-label={`Edit rule ${rule.item}`}
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.active}
                      aria-label={`Toggle ${rule.item} active`}
                      onClick={() => void handleToggleActive(rule)}
                      className="inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center px-1 cursor-pointer"
                    >
                      <span
                        className={cn(
                          'relative inline-flex h-5 w-9 items-center rounded-full p-0.5',
                          rule.active ? 'bg-brand' : 'bg-border-strong'
                        )}
                      >
                        <span
                          className={cn(
                            'paisa-switch-knob h-4 w-4 rounded-full bg-white shadow-xs',
                            rule.active ? 'translate-x-4' : 'translate-x-0'
                          )}
                        />
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <RecurringFormModal
        open={modalOpen}
        editingRule={editingRule}
        categories={categories}
        onClose={() => setModalOpen(false)}
      />
    </section>
  );
}
