import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  ArchiveRestore,
  Check,
  GripVertical,
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import {
  CATEGORY_COLOR_NAMES,
  CATEGORY_EMOJI_PRESETS,
  getCategoryColorStyle,
} from '@/lib/categoryColors';
import { db, reorderCategoriesLocal, saveCategoryLocal } from '@/lib/db';
import type { Category, EntryType } from '@/lib/types';

interface CategoryFormModalProps {
  open: boolean;
  initialType: EntryType;
  editingCategory: Category | null;
  existingNames: readonly string[];
  nextOrder: number;
  onClose: () => void;
}

function CategoryFormModal({
  open,
  initialType,
  editingCategory,
  existingNames,
  nextOrder,
  onClose,
}: CategoryFormModalProps) {
  const isEdit = editingCategory !== null;

  const [name, setName] = useState('');
  const [type, setType] = useState<EntryType>(initialType);
  const [icon, setIcon] = useState('🏷️');
  const [color, setColor] = useState<string>('orange');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingCategory) {
      setName(editingCategory.name);
      setType(editingCategory.type);
      setIcon(editingCategory.icon || '🏷️');
      setColor(editingCategory.color || 'slate');
    } else {
      setName('');
      setType(initialType);
      setIcon(initialType === 'income' ? '💰' : '🍽️');
      setColor(initialType === 'income' ? 'emerald' : 'orange');
    }
    setError(null);
  }, [open, editingCategory, initialType]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Category name is required.');
      return;
    }

    const lower = trimmedName.toLowerCase();
    const originalLower = editingCategory?.name.trim().toLowerCase() ?? '';
    const duplicate = existingNames.some(
      (n) => n.toLowerCase() === lower && n.toLowerCase() !== originalLower
    );
    if (duplicate) {
      setError('A category with that name already exists.');
      return;
    }

    setSaving(true);
    try {
      await saveCategoryLocal(
        {
          name: trimmedName,
          type,
          icon: icon.trim() || '🏷️',
          color,
          order: editingCategory ? editingCategory.order : nextOrder,
          archived: editingCategory ? editingCategory.archived : false,
        },
        editingCategory ? editingCategory.name : undefined
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="category-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-t-3xl border border-border-subtle bg-surface px-5 pt-3 shadow-2xl sm:max-w-[420px] sm:rounded-3xl"
        style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border-strong sm:hidden" />

        <div className="flex items-center justify-between pb-3">
          <h3 id="category-modal-title" className="text-base font-bold text-ink-primary">
            {isEdit ? 'Edit category' : 'New category'}
          </h3>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={saving}
            aria-label="Close category form"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
          {/* Type Toggle (only editable on create so existing entries stay type-consistent) */}
          {!isEdit ? (
            <div className="inline-flex w-full rounded-xl border border-border-subtle bg-surface-muted p-0.5">
              <button
                type="button"
                onClick={() => setType('expense')}
                className={cn(
                  'flex-1 rounded-lg py-2 text-xs font-bold cursor-pointer',
                  type === 'expense'
                    ? 'bg-surface text-expense shadow-xs'
                    : 'text-ink-muted hover:text-ink-primary'
                )}
              >
                Expense
              </button>
              <button
                type="button"
                onClick={() => setType('income')}
                className={cn(
                  'flex-1 rounded-lg py-2 text-xs font-bold cursor-pointer',
                  type === 'income'
                    ? 'bg-surface text-income shadow-xs'
                    : 'text-ink-muted hover:text-ink-primary'
                )}
              >
                Income
              </button>
            </div>
          ) : null}

          {/* Name + Custom Emoji */}
          <div className="grid grid-cols-[1fr_76px] gap-2.5">
            <div>
              <label
                htmlFor="cat-name-input"
                className="mb-1 block text-xs font-semibold text-ink-secondary"
              >
                Name
              </label>
              <input
                id="cat-name-input"
                type="text"
                required
                maxLength={40}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. Coffee & Snacks"
                className="h-10 w-full rounded-xl border border-border-subtle bg-app px-3 text-sm text-ink-primary placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cat-icon-input"
                className="mb-1 block text-xs font-semibold text-ink-secondary"
              >
                Icon
              </label>
              <input
                id="cat-icon-input"
                type="text"
                maxLength={4}
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-subtle bg-app text-center text-lg focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          {/* Emoji Presets */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-ink-secondary">Quick icons</p>
            <div className="grid grid-cols-8 gap-1.5">
              {CATEGORY_EMOJI_PRESETS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setIcon(emoji)}
                  aria-label={`Select icon ${emoji}`}
                  className={cn(
                    'flex h-9 items-center justify-center rounded-xl border text-base cursor-pointer',
                    icon === emoji
                      ? 'border-brand bg-brand-soft'
                      : 'border-border-subtle bg-app hover:bg-surface-muted'
                  )}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          {/* Tailwind Color Swatches */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-ink-secondary">Color</p>
            <div className="grid grid-cols-9 gap-2">
              {CATEGORY_COLOR_NAMES.map((cName) => {
                const style = getCategoryColorStyle(cName);
                const selected = color === cName;
                return (
                  <button
                    key={cName}
                    type="button"
                    onClick={() => setColor(cName)}
                    aria-label={`Color ${cName}`}
                    aria-pressed={selected}
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-full cursor-pointer',
                      selected && 'ring-2 ring-brand ring-offset-2 ring-offset-surface'
                    )}
                    style={{ backgroundColor: style.hex }}
                  >
                    {selected ? (
                      <Check className="h-4 w-4 text-white stroke-[3]" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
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
              {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Add category'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CategoriesSection() {
  const allCategories = useLiveQuery(() => db.categories.toArray(), [], [] as Category[]);
  const [selectedType, setSelectedType] = useState<EntryType>('expense');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);

  // Drag-to-reorder state
  const [draggingName, setDraggingName] = useState<string | null>(null);
  const [draftOrder, setDraftOrder] = useState<Category[] | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const { activeList, archivedList, counts, nextOrder } = useMemo(() => {
    const byType = allCategories.filter((c) => c.type === selectedType);
    const active = byType
      .filter((c) => !c.archived)
      .sort((a, b) => (a.order !== b.order ? a.order - b.order : a.name.localeCompare(b.name)));
    const archived = byType
      .filter((c) => c.archived)
      .sort((a, b) => a.name.localeCompare(b.name));

    const expenseCount = allCategories.filter((c) => c.type === 'expense' && !c.archived).length;
    const incomeCount = allCategories.filter((c) => c.type === 'income' && !c.archived).length;
    const maxOrder = allCategories.reduce((max, c) => Math.max(max, c.order), 0);

    return {
      activeList: active,
      archivedList: archived,
      counts: { expense: expenseCount, income: incomeCount },
      nextOrder: maxOrder + 1,
    };
  }, [allCategories, selectedType]);

  const displayedActive = draftOrder ?? activeList;
  const allNames = useMemo(() => allCategories.map((c) => c.name), [allCategories]);

  const handleDragStart = (event: PointerEvent<HTMLButtonElement>, catName: string) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    activePointerIdRef.current = event.pointerId;
    setDraggingName(catName);
    setDraftOrder(activeList);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic capture failures
    }
  };

  const handleDragMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== event.pointerId || !draggingName) return;
    const container = listRef.current;
    if (!container) return;

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-cat-row]')
    );
    if (rows.length < 2) return;

    const pointerY = event.clientY;
    let targetIndex = rows.length - 1;
    for (let i = 0; i < rows.length; i++) {
      const rowEl = rows[i];
      if (!rowEl) continue;
      const rect = rowEl.getBoundingClientRect();
      if (pointerY < rect.top + rect.height / 2) {
        targetIndex = i;
        break;
      }
    }

    setDraftOrder((prev) => {
      if (!prev) return prev;
      const fromIndex = prev.findIndex((c) => c.name === draggingName);
      if (fromIndex === -1 || fromIndex === targetIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) return prev;
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const handleDragEnd = async (event: PointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }

    const finalOrder = draftOrder;
    setDraggingName(null);
    setDraftOrder(null);

    if (!finalOrder || finalOrder.length < 2) return;

    // Assign clean sequential order numbers based on existing sorted slots (or 1..N)
    const baseOffset = selectedType === 'income' ? 1 : counts.income + 1;
    const updated: Category[] = [];
    for (let i = 0; i < finalOrder.length; i++) {
      const cat = finalOrder[i];
      if (!cat) continue;
      const newOrder = baseOffset + i;
      if (cat.order !== newOrder) {
        updated.push({ ...cat, order: newOrder });
      }
    }

    if (updated.length > 0) {
      await reorderCategoriesLocal(updated);
    }
  };

  const handleToggleArchive = async (cat: Category) => {
    await saveCategoryLocal({ ...cat, archived: !cat.archived });
  };

  return (
    <section aria-label="Categories" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-ink-primary">Categories</h2>
          <p className="text-xs text-ink-muted">Drag handles to reorder · Archived stay on old entries</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setEditingCat(null);
            setModalOpen(true);
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add</span>
        </Button>
      </div>

      {/* Type Tabs */}
      <div
        role="tablist"
        aria-label="Category type filter"
        className="inline-flex w-full rounded-xl border border-border-subtle bg-surface-muted p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedType === 'expense'}
          onClick={() => setSelectedType('expense')}
          className={cn(
            'flex-1 rounded-lg py-1.5 text-xs font-bold cursor-pointer tabular-money',
            selectedType === 'expense'
              ? 'bg-surface text-ink-primary shadow-xs'
              : 'text-ink-muted hover:text-ink-primary'
          )}
        >
          Expense ({counts.expense})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={selectedType === 'income'}
          onClick={() => setSelectedType('income')}
          className={cn(
            'flex-1 rounded-lg py-1.5 text-xs font-bold cursor-pointer tabular-money',
            selectedType === 'income'
              ? 'bg-surface text-ink-primary shadow-xs'
              : 'text-ink-muted hover:text-ink-primary'
          )}
        >
          Income ({counts.income})
        </button>
      </div>

      {/* Active Categories List (Drag Reorderable) */}
      <Card padded={false} className="overflow-hidden">
        {displayedActive.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-ink-muted">
            No active {selectedType} categories yet. Tap Add to create one.
          </p>
        ) : (
          <div
            ref={listRef}
            data-testid="categories-active-list"
            className="divide-y divide-border-subtle"
          >
            {displayedActive.map((cat) => {
              const style = getCategoryColorStyle(cat.color);
              const isDragging = draggingName === cat.name;
              return (
                <div
                  key={cat.name}
                  data-cat-row={cat.name}
                  className={cn(
                    'flex items-center gap-2.5 px-3 py-2.5',
                    isDragging ? 'bg-brand-soft/60 ring-1 ring-inset ring-brand' : 'bg-surface'
                  )}
                >
                  <button
                    type="button"
                    aria-label={`Reorder ${cat.name}`}
                    onPointerDown={(e) => handleDragStart(e, cat.name)}
                    onPointerMove={handleDragMove}
                    onPointerUp={(e) => void handleDragEnd(e)}
                    onPointerCancel={(e) => void handleDragEnd(e)}
                    style={{ touchAction: 'none' }}
                    className="flex h-8 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-grab active:cursor-grabbing"
                  >
                    <GripVertical className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <span
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-sm leading-none',
                      style.selectedBg,
                      style.selectedBorder
                    )}
                    aria-hidden="true"
                  >
                    {cat.icon || '🏷️'}
                  </span>

                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-primary">
                    {cat.name}
                  </span>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCat(cat);
                        setModalOpen(true);
                      }}
                      aria-label={`Edit ${cat.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleArchive(cat)}
                      aria-label={`Archive ${cat.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-expense cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Archived Categories (if any) */}
      {archivedList.length > 0 ? (
        <Card padded={false} className="overflow-hidden">
          <div className="border-b border-border-subtle bg-surface-muted/50 px-4 py-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Archived ({archivedList.length})
            </p>
          </div>
          <div
            data-testid="categories-archived-list"
            className="divide-y divide-border-subtle"
          >
            {archivedList.map((cat) => (
              <div
                key={cat.name}
                className="flex items-center justify-between gap-2.5 px-4 py-2.5 opacity-80"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="text-sm leading-none" aria-hidden="true">
                    {cat.icon || '🏷️'}
                  </span>
                  <span className="truncate text-sm font-medium text-ink-secondary line-through">
                    {cat.name}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleToggleArchive(cat)}
                  aria-label={`Restore ${cat.name}`}
                  className="h-8 px-2.5 text-xs"
                >
                  <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restore</span>
                </Button>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <CategoryFormModal
        open={modalOpen}
        initialType={selectedType}
        editingCategory={editingCat}
        existingNames={allNames}
        nextOrder={nextOrder}
        onClose={() => setModalOpen(false)}
      />
    </section>
  );
}
