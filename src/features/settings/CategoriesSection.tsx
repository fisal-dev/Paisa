import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  ArchiveRestore,
  GripVertical,
  Pencil,
  Plus,
} from 'lucide-react';
import { Button, Card, cn } from '@/components/ui';
import { getCategoryColorStyle } from '@/lib/categoryColors';
import { db, reorderCategoriesLocal, saveCategoryLocal } from '@/lib/db';
import { useDirection } from '@/lib/motion';
import type { Category, EntryType } from '@/lib/types';
import { CategoryFormModal } from '@/features/categories/CategoryFormModal';

const DRAG_ACTIVATION_PX = 6;

interface DragSession {
  pointerId: number;
  catName: string;
  startY: number;
  activated: boolean;
  draftOrder: Category[];
  selectedType: EntryType;
  incomeCount: number;
  handleEl: HTMLButtonElement | null;
}

export function CategoriesSection() {
  const allCategories = useLiveQuery(() => db.categories.toArray(), [], [] as Category[]);
  const [selectedType, setSelectedType] = useState<EntryType>('expense');
  const { direction: typeDir } = useDirection(selectedType);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);

  // Drag-to-reorder UI state (mirrors ref-backed session for rendering)
  const [draggingName, setDraggingName] = useState<string | null>(null);
  const [draftOrder, setDraftOrder] = useState<Category[] | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const detachListenersRef = useRef<(() => void) | null>(null);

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

  const finishDrag = useCallback((commit: boolean) => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;

    if (detachListenersRef.current) {
      detachListenersRef.current();
      detachListenersRef.current = null;
    }

    if (session.handleEl) {
      try {
        if (session.handleEl.hasPointerCapture(session.pointerId)) {
          session.handleEl.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore release errors when element moved or detached
      }
    }

    setDraggingName(null);
    setDraftOrder(null);

    if (!commit || !session.activated || session.draftOrder.length < 2) {
      return;
    }

    const baseOffset = session.selectedType === 'income' ? 1 : session.incomeCount + 1;
    const updated: Category[] = [];
    for (let i = 0; i < session.draftOrder.length; i++) {
      const cat = session.draftOrder[i];
      if (!cat) continue;
      const newOrder = baseOffset + i;
      if (cat.order !== newOrder) {
        updated.push({ ...cat, order: newOrder });
      }
    }

    if (updated.length > 0) {
      void reorderCategoriesLocal(updated);
    }
  }, []);

  // Cancel any in-flight drag on unmount
  useEffect(() => {
    return () => {
      finishDrag(false);
    };
  }, [finishDrag]);

  const handleSelectType = (nextType: EntryType) => {
    if (sessionRef.current) {
      finishDrag(false);
    }
    setSelectedType(nextType);
  };

  const handleDragStart = (event: PointerEvent<HTMLButtonElement>, catName: string) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    if (sessionRef.current) {
      finishDrag(false);
    }
    event.preventDefault();

    const handleEl = event.currentTarget;
    const pointerId = event.pointerId;
    const session: DragSession = {
      pointerId,
      catName,
      startY: event.clientY,
      activated: false,
      draftOrder: [...activeList],
      selectedType,
      incomeCount: counts.income,
      handleEl,
    };
    sessionRef.current = session;

    try {
      handleEl.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic capture failures
    }

    const onWindowPointerMove = (e: globalThis.PointerEvent) => {
      const cur = sessionRef.current;
      if (!cur || cur.pointerId !== e.pointerId) return;

      if (!cur.activated) {
        if (Math.abs(e.clientY - cur.startY) < DRAG_ACTIVATION_PX) {
          return;
        }
        cur.activated = true;
        setDraggingName(cur.catName);
        setDraftOrder(cur.draftOrder);
      }

      const container = listRef.current;
      if (!container) return;

      const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-cat-row]'));
      if (rows.length < 2) return;

      const pointerY = e.clientY;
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

      const fromIndex = cur.draftOrder.findIndex((c) => c.name === cur.catName);
      if (fromIndex === -1 || fromIndex === targetIndex) return;

      const next = [...cur.draftOrder];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) return;
      next.splice(targetIndex, 0, moved);
      cur.draftOrder = next;
      setDraftOrder(next);
    };

    const onWindowPointerUp = (e: globalThis.PointerEvent) => {
      if (sessionRef.current?.pointerId !== e.pointerId) return;
      finishDrag(true);
    };

    const onWindowPointerCancel = (e: globalThis.PointerEvent) => {
      if (sessionRef.current?.pointerId !== e.pointerId) return;
      finishDrag(false);
    };

    const onWindowBlur = () => {
      finishDrag(false);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        finishDrag(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        finishDrag(false);
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('keydown', onKeyDown);

    detachListenersRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  };

  const handleLostPointerCapture = (event: PointerEvent<HTMLButtonElement>) => {
    const cur = sessionRef.current;
    if (!cur || cur.pointerId !== event.pointerId) return;
    // If pointer is no longer down when capture drops (e.g. Android dropped capture at release),
    // finish cleanly. Otherwise keep window listeners active until pointerup.
    if (event.buttons === 0) {
      finishDrag(true);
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
          onClick={() => handleSelectType('expense')}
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
          onClick={() => handleSelectType('income')}
          className={cn(
            'relative z-10 min-h-[44px] flex-1 rounded-lg text-xs font-bold paisa-press cursor-pointer tabular-money whitespace-nowrap',
            selectedType === 'income' ? 'text-ink-primary' : 'text-ink-muted'
          )}
        >
          Income ({counts.income})
        </button>
      </div>

      {/* Active Categories List (Drag Reorderable) */}
      <div
        key={selectedType}
        className={cn(
          'flex flex-col gap-3',
          typeDir === 'forward' && 'paisa-seg-next',
          typeDir === 'backward' && 'paisa-seg-prev'
        )}
      >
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
                  data-dragging={isDragging ? 'true' : undefined}
                  className={cn(
                    'flex items-center gap-1.5 px-1.5 py-1.5 min-[360px]:gap-2 min-[360px]:px-2.5',
                    isDragging ? 'bg-brand-soft/60 ring-1 ring-inset ring-brand' : 'bg-surface'
                  )}
                >
                  <button
                    type="button"
                    aria-label={`Reorder ${cat.name}`}
                    onPointerDown={(e) => handleDragStart(e, cat.name)}
                    onLostPointerCapture={handleLostPointerCapture}
                    style={{ touchAction: 'none' }}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted cursor-grab active:cursor-grabbing"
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
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted cursor-pointer"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleArchive(cat)}
                      aria-label={`Archive ${cat.name}`}
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted paisa-hover-expense cursor-pointer"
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
      </div>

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
