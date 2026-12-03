import { useEffect, useState, type FormEvent } from 'react';
import { Check, X } from 'lucide-react';
import { Button, cn, Portal } from '@/components/ui';
import {
  CATEGORY_COLOR_NAMES,
  CATEGORY_EMOJI_PRESETS,
  getCategoryColorStyle,
} from '@/lib/categoryColors';
import { saveCategoryLocal } from '@/lib/db';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import type { Category, EntryType } from '@/lib/types';

interface CategoryFormModalProps {
  open: boolean;
  initialType: EntryType;
  editingCategory: Category | null;
  existingNames: readonly string[];
  nextOrder: number;
  onClose: () => void;
  /** Called with the saved category (used by Quick Add to select it). */
  onSaved?: (category: Category) => void;
}

export function CategoryFormModal(props: CategoryFormModalProps) {
  const { mounted, visible, animating } = usePresence(props.open, 196);
  useBackToClose(props.open, props.onClose);
  if (!mounted) return null;
  const formKey = props.editingCategory
    ? `${props.editingCategory.type}:${props.editingCategory.name}`
    : `new:${props.initialType}`;
  return (
    <CategoryFormModalContent
      key={formKey}
      {...props}
      visible={visible}
      animating={animating}
    />
  );
}

interface CategoryFormModalContentProps extends CategoryFormModalProps {
  visible: boolean;
  animating: boolean;
}

function CategoryFormModalContent({
  open,
  initialType,
  editingCategory,
  existingNames,
  nextOrder,
  onClose,
  onSaved,
  visible,
  animating,
}: CategoryFormModalContentProps) {
  const isEdit = editingCategory !== null;

  const [name, setName] = useState(() => editingCategory?.name ?? '');
  const [type, setType] = useState<EntryType>(() => editingCategory?.type ?? initialType);
  const [icon, setIcon] = useState(() =>
    editingCategory ? editingCategory.icon || '🏷️' : initialType === 'income' ? '💰' : '🍽️'
  );
  const [color, setColor] = useState<string>(() =>
    editingCategory ? editingCategory.color || 'slate' : initialType === 'income' ? 'emerald' : 'orange'
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
      const saved = await saveCategoryLocal(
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
      onSaved?.(saved);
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
        'paisa-dialog-backdrop fixed inset-0 z-[55] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4',
        !visible && 'pointer-events-none'
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="category-modal-title"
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
          ) : null}

          {/* Name + Custom Emoji */}
          <div className="grid grid-cols-[1fr_72px] gap-2.5">
            <div className="min-w-0">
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
                className="h-11 w-full rounded-xl border border-border-subtle bg-app px-3 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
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
                className="h-11 w-full rounded-xl border border-border-subtle bg-app text-center text-lg focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          {/* Emoji Presets (≥44px targets, fits 320px cleanly even with classic scrollbars) */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-ink-secondary">Quick icons</p>
            <div className="grid grid-cols-5 min-[375px]:grid-cols-6 gap-1.5">
              {CATEGORY_EMOJI_PRESETS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setIcon(emoji)}
                  aria-label={`Select icon ${emoji}`}
                  className={cn(
                    'flex h-11 min-w-[44px] items-center justify-center rounded-xl border text-base cursor-pointer',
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

          {/* Tailwind Color Swatches (≥44px hit targets, 5-col on 320px, 6-col on ≥375px) */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-ink-secondary">Color</p>
            <div className="grid grid-cols-5 min-[375px]:grid-cols-6 justify-items-center gap-1">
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
                    className="flex h-11 w-11 items-center justify-center rounded-full cursor-pointer"
                  >
                    <span
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-full',
                        selected && 'ring-2 ring-brand ring-offset-2 ring-offset-surface'
                      )}
                      style={{ backgroundColor: style.hex }}
                    >
                      {selected ? (
                        <Check className="h-4 w-4 text-white stroke-[3]" aria-hidden="true" />
                      ) : null}
                    </span>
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
    </Portal>
  );
}
