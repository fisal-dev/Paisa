import { useEffect, useState } from 'react';
import { Fingerprint, X } from 'lucide-react';
import { cn, Portal } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import { OfflineAuthError, verifyCurrentPinOnline } from './authFlow';
import { PrfUnsupportedError } from './biometric';
import { PinPad } from './PinPad';

export interface ConfirmPinModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  onClose: () => void;
  onVerified: () => Promise<void> | void;
}

export function ConfirmPinModal(props: ConfirmPinModalProps) {
  const { mounted, visible, animating } = usePresence(props.open, 154);
  useBackToClose(props.open, props.onClose);
  if (!mounted) return null;
  return (
    <ConfirmPinModalContent {...props} visible={visible} animating={animating} />
  );
}

interface ConfirmPinModalContentProps extends ConfirmPinModalProps {
  visible: boolean;
  animating: boolean;
}

function ConfirmPinModalContent({
  open,
  title,
  subtitle,
  onClose,
  onVerified,
  visible,
  animating,
}: ConfirmPinModalContentProps) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  const handleComplete = async (entered: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await verifyCurrentPinOnline(entered);
      setError(null);
      await onVerified();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'WRONG_PIN') {
        setError('Incorrect PIN. Try again.');
        setShaking(true);
        window.setTimeout(() => {
          setShaking(false);
          setDraft('');
        }, 400);
        return;
      }
      const msg =
        err instanceof PrfUnsupportedError || err instanceof OfflineAuthError || err instanceof ApiError
          ? err.message
          : err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Fingerprint setup was cancelled.'
            : err instanceof Error
              ? err.message
              : 'Could not enable fingerprint unlock.';
      setError(msg);
      setDraft('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Portal>
    <div
      data-state={visible ? 'open' : 'closed'}
      className={cn(
        'paisa-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] overscroll-contain',
        !visible && 'pointer-events-none'
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-pin-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        data-state={visible ? 'open' : 'closed'}
        data-animating={animating ? 'true' : undefined}
        className="paisa-dialog-panel w-full max-w-[380px] overflow-y-auto rounded-3xl border border-border-subtle bg-surface p-5 shadow-2xl overscroll-contain"
        style={{
          maxHeight: 'calc(100dvh - var(--safe-top) - var(--safe-bottom) - 2rem)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <Fingerprint className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="confirm-pin-title"
                className="text-base font-bold text-ink-primary"
              >
                {title}
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted paisa-press cursor-pointer disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <PinPad
          value={draft}
          onChange={(next) => {
            setDraft(next);
            if (error) setError(null);
          }}
          onComplete={(entered) => void handleComplete(entered)}
          disabled={busy}
          shaking={shaking}
          error={error}
          helper={busy ? 'Waiting for fingerprint…' : null}
        />
      </div>
    </div>
    </Portal>
  );
}
