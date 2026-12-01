import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  ArchiveRestore,
  GripVertical,
  Pencil,
  Plus,
} from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import {
  getCategoryColorStyle,
} from '@/lib/categoryColors';
import { db, reorderCategoriesLocal, saveCategoryLocal } from '@/lib/db';
import type { Category, EntryType } from '@/lib/types';
import { CategoryFormModal } from '@/features/categories/CategoryFormModal';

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

      {/* Type Tabs with sliding pill (200ms ease-out) */}
      <div
        role="tablist"
        aria-label="Category type filter"
        className="relative grid w-full grid-cols-2 rounded-xl border border-border-subtle bg-surface-muted p-0.5"
      >
        <div
          aria-hidden="true"
          className="paisa-pill-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/2)] rounded-lg bg-surface shadow-xs"
          style={{
            transform: selectedType === 'income' ? 'translateX(100%)' : 'translateX(0%)',
          }}
        />
        <button
          type="button"
          role="tab"
          aria-selected={selectedType === 'expense'}
          onClick={() => setSelectedType('expense')}
          className={cn(
            'relative z-10 min-h-[44px] flex-1 rounded-lg text-xs font-bold paisa-press cursor-pointer tabular-money whitespace-nowrap',
            selectedType === 'expense' ? 'text-ink-primary' : 'text-ink-muted'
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
            'relative z-10 min-h-[44px] flex-1 rounded-lg text-xs font-bold paisa-press cursor-pointer tabular-money whitespace-nowrap',
            selectedType === 'income' ? 'text-ink-primary' : 'text-ink-muted'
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
                    'flex items-center gap-1.5 px-1.5 py-1.5 min-[360px]:gap-2 min-[360px]:px-2.5',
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
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-grab active:cursor-grabbing"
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

                  <div className="flex shrink-0 items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCat(cat);
                        setModalOpen(true);
                      }}
                      aria-label={`Edit ${cat.name}`}
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleArchive(cat)}
                      aria-label={`Archive ${cat.name}`}
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-expense cursor-pointer"
                    >
                      <Archive className="h-4 w-4" aria-hidden="true" />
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
                className="flex items-center justify-between gap-2 px-3.5 py-1.5 opacity-80"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="shrink-0 text-sm leading-none" aria-hidden="true">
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
                  className="px-2.5 text-xs"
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
