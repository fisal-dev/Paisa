import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Loader2, RefreshCw, X } from 'lucide-react';
import { Button, cn, Portal } from '@/components/ui';
import { sync } from '@/features/sync/syncEngine';
import { db } from '@/lib/db';
import { usePresence } from '@/lib/motion';

export interface ResetDeviceModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmReset: () => Promise<void>;
}

export function ResetDeviceModal(props: ResetDeviceModalProps) {
  const { mounted, visible, animating } = usePresence(props.open, 154);
  if (!mounted) return null;
  return (
    <ResetDeviceModalContent {...props} visible={visible} animating={animating} />
  );
}

interface ResetDeviceModalContentProps extends ResetDeviceModalProps {
  visible: boolean;
  animating: boolean;
}

function ResetDeviceModalContent({
  open,
  onClose,
  onConfirmReset,
  visible,
  animating,
}: ResetDeviceModalContentProps) {
  const [resetting, setResetting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const pendingCount = useLiveQuery(() => db.outbox.count(), [], 0);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !resetting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, resetting, onClose]);

  const handleSyncNow = async () => {
    if (syncing || resetting) return;
    setSyncing(true);
    setSyncError(null);
    try {
      const result = await sync();
      if (!result.ok) {
        if (result.skipped === 'offline') {
          setSyncError('You appear to be offline. Connect to the internet and try again.');
        } else if (result.error) {
          setSyncError(result.error);
        }
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleConfirm = async () => {
    setResetting(true);
    try {
      await onConfirmReset();
      onClose();
    } finally {
      setResetting(false);
    }
  };

  const hasPending = pendingCount > 0;
  const pendingWarningText =
    pendingCount === 1
      ? "1 change hasn't synced yet. It will be lost."
      : `${pendingCount} changes haven't synced yet. They will be lost.`;

  return (
    <Portal>
    <div
      data-state={visible ? 'open' : 'closed'}
      className={cn(
        'paisa-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]',
        !visible && 'pointer-events-none'
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-device-title"
      onClick={() => {
        if (!resetting) onClose();
      }}
    >
      <div
        data-state={visible ? 'open' : 'closed'}
        data-animating={animating ? 'true' : undefined}
        className="paisa-dialog-panel max-h-[calc(100dvh-var(--safe-top)-1.5rem)] w-full max-w-[400px] overflow-y-auto overscroll-contain rounded-3xl border border-border-subtle bg-surface p-5 shadow-2xl"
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
          entries from this browser. Data already synced to your Google Sheet stays
          untouched.
        </p>

        {/* Unsynced Outbox Warning */}
        {hasPending ? (
          <div
            data-testid="reset-pending-warning"
            role="alert"
            className="mt-4 rounded-2xl border border-warning/30 bg-warning-soft p-3.5"
          >
            <p className="text-xs font-bold text-warning tabular-money">
              {pendingWarningText}
            </p>
            {syncError ? (
              <p className="mt-1 text-[11px] font-semibold text-expense">{syncError}</p>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleSyncNow()}
              disabled={syncing || resetting}
              className="mt-2.5 w-full"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{syncing ? 'Syncing…' : 'Sync now'}</span>
            </Button>
          </div>
        ) : null}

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
            {resetting
              ? 'Resetting…'
              : hasPending
                ? 'Reset anyway'
                : 'Reset device'}
          </Button>
        </div>
      </div>
    </div>
    </Portal>
  );
}

export default ResetDeviceModal;
