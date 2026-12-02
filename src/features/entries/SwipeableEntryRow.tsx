import { useRef, useState, type PointerEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { cn } from '@/components/ui';
import { getCategoryColorStyle } from '@/lib/categoryColors';
import { formatSignedINR } from '@/lib/money';
import type { Category, Entry } from '@/lib/types';

export interface SwipeableEntryRowProps {
  entry: Entry;
  category?: Category;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}

const DELETE_THRESHOLD_PX = 84;
const MAX_SWIPE_PX = 128;

export function SwipeableEntryRow({
  entry,
  category,
  onEdit,
  onDelete,
}: SwipeableEntryRowProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);
  const axisLockRef = useRef<'none' | 'x' | 'y'>('none');
  const didSwipeRef = useRef(false);

  const colorStyle = getCategoryColorStyle(category?.color ?? '');
  const icon = category?.icon || (entry.type === 'income' ? '💰' : '🏷️');
  const title = entry.item.trim() || entry.category;
  const showCategorySub = entry.item.trim().length > 0;
  const pastThreshold = offsetX <= -DELETE_THRESHOLD_PX;

  const resetSwipe = () => {
    setDragging(false);
    setOffsetX(0);
    pointerIdRef.current = null;
    axisLockRef.current = 'none';
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    startXRef.current = event.clientX;
    startYRef.current = event.clientY;
    pointerIdRef.current = event.pointerId;
    axisLockRef.current = 'none';
    didSwipeRef.current = false;
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;

    const dx = event.clientX - startXRef.current;
    const dy = event.clientY - startYRef.current;

    if (axisLockRef.current === 'none') {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        axisLockRef.current = 'y';
        return;
      }
      if (dx < -10 && Math.abs(dx) > Math.abs(dy)) {
        axisLockRef.current = 'x';
        didSwipeRef.current = true;
        setDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore capture errors in synthetic events
        }
      } else {
        return;
      }
    }

    if (axisLockRef.current !== 'x') return;

    // Stop horizontal drag from bubbling to month-swipe container
    event.stopPropagation();

    const clamped = Math.max(-MAX_SWIPE_PX, Math.min(0, dx));
    setOffsetX(clamped);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;

    const shouldDelete = axisLockRef.current === 'x' && offsetX <= -DELETE_THRESHOLD_PX;
    if (axisLockRef.current === 'x') {
      event.stopPropagation();
    }

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }

    resetSwipe();

    if (shouldDelete) {
      onDelete(entry);
    }
  };

  const handleClick = () => {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    onEdit(entry);
  };

  return (
    <div
      data-testid={`entry-row-${entry.id}`}
      className="relative overflow-hidden bg-surface"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      style={{ touchAction: 'pan-y' }}
    >
      {/* Red Delete Reveal Backdrop (mounted only while swiping left) */}
      {offsetX < 0 ? (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center overflow-hidden text-white',
            pastThreshold ? 'bg-rose-600' : 'bg-rose-500'
          )}
          style={{ width: -offsetX }}
        >
          <div className="flex min-w-[72px] flex-col items-center gap-0.5 text-[11px] font-bold">
            <Trash2
              className={cn('h-5 w-5 transition-transform duration-150', pastThreshold && 'scale-125')}
            />
            <span>{pastThreshold ? 'Release' : 'Delete'}</span>
          </div>
        </div>
      ) : null}

      {/* Foreground Row Content */}
      <button
        type="button"
        onClick={handleClick}
        className={cn(
          'relative flex w-full items-center gap-3 bg-surface px-3.5 py-3 text-left hover:bg-surface-muted cursor-pointer',
          !dragging && 'transition-transform duration-200 ease-out'
        )}
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
        }}
      >
        {/* Category Icon + Color Badge */}
        <span
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-base leading-none',
            colorStyle.selectedBg,
            colorStyle.selectedBorder
          )}
          aria-hidden="true"
        >
          {icon}
        </span>

        {/* Item, Category, Muted Note */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink-primary">{title}</p>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
            {showCategorySub ? (
              <span className="max-w-[55%] truncate font-medium text-ink-secondary">
                {entry.category}
              </span>
            ) : null}
            {showCategorySub && entry.note ? (
              <span className="shrink-0" aria-hidden="true">·</span>
            ) : null}
            {entry.note ? (
              <span className="min-w-0 flex-1 truncate text-ink-muted">{entry.note}</span>
            ) : !showCategorySub ? (
              <span className="truncate text-ink-muted capitalize">{entry.type}</span>
            ) : null}
          </div>
        </div>

        {/* Amount (green for income, never wraps) */}
        <p
          className={cn(
            'shrink-0 whitespace-nowrap font-mono text-sm font-bold tabular-money',
            entry.type === 'income' ? 'text-income' : 'text-ink-primary'
          )}
        >
          {formatSignedINR(entry.amount, entry.type)}
        </p>
      </button>
    </div>
  );
}
