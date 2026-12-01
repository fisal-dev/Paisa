import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Button } from '@/components/ui';

export interface ResetDeviceModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmReset: () => Promise<void>;
}

export function ResetDeviceModal({
  open,
  onClose,
  onConfirmReset,
}: ResetDeviceModalProps) {
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !resetting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, resetting, onClose]);

  if (!open) return null;

  const handleConfirm = async () => {
    setResetting(true);
    try {
      await onConfirmReset();
      onClose();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-device-title"
      onClick={() => {
        if (!resetting) onClose();
      }}
    >
      <div
        className="w-full max-w-[400px] rounded-3xl border border-border-subtle bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-expense-soft text-expense">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={resetting}
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <h2
          id="reset-device-title"
          className="mt-3 text-lg font-bold tracking-tight text-ink-primary"
        >
          Reset this device?
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          This removes your saved API URL, secret key, 4-digit PIN, and cached local
          entries from this browser. Any unsynced offline entries will be lost, while
          data already in your Google Sheet stays untouched.
        </p>

        <div className="mt-5 flex gap-2.5">
          <Button
            variant="secondary"
            className="flex-1"
            onClick={onClose}
            disabled={resetting}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            onClick={() => void handleConfirm()}
            disabled={resetting}
          >
            {resetting ? 'Resetting…' : 'Reset device'}
          </Button>
        </div>
      </div>
    </div>
  );
}
