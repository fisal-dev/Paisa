import { useState } from 'react';
import { CheckCircle2, RotateCcw, X } from 'lucide-react';
import { useQuickAdd } from './QuickAddContext';

export function UndoToast() {
  const { toast, dismissToast } = useQuickAdd();
  const [undoing, setUndoing] = useState(false);

  if (!toast) return null;

  const handleUndo = async () => {
    if (!toast.onUndo || undoing) return;
    setUndoing(true);
    try {
      await toast.onUndo();
      dismissToast();
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[60] mx-auto w-full max-w-[480px] px-4"
      style={{ top: 'calc(var(--safe-top) + 0.75rem)' }}
    >
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex items-center justify-between gap-2.5 rounded-2xl border border-slate-700/60 bg-slate-900 px-3.5 py-2.5 text-white shadow-xl dark:border-border-strong dark:bg-surface"
      >
        <div className="flex min-w-0 items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <p className="truncate text-xs font-semibold tabular-money">{toast.text}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {toast.onUndo ? (
            <button
              type="button"
              onClick={() => void handleUndo()}
              disabled={undoing}
              className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-bold text-emerald-300 transition-opacity hover:bg-white/25 disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Undo</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
