import { useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { Button, cn, Portal } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import { commitChangeDevicePin, OfflineAuthError, verifyCurrentPinOnline } from './authFlow';
import { PinPad } from './PinPad';

export interface ChangePinModalProps {
  open: boolean;
  onClose: () => void;
  onPinChanged?: () => void;
}

type ChangeStep = 'current' | 'new' | 'confirm' | 'done';

export function ChangePinModal(props: ChangePinModalProps) {
  const { mounted, visible, animating } = usePresence(props.open, 196);
  useBackToClose(props.open, props.onClose);
  if (!mounted) return null;
  return (
    <ChangePinModalContent {...props} visible={visible} animating={animating} />
  );
}

interface ChangePinModalContentProps extends ChangePinModalProps {
  visible: boolean;
  animating: boolean;
}

function ChangePinModalContent({
  open,
  onClose,
  onPinChanged,
  visible,
  animating,
}: ChangePinModalContentProps) {
  const [step, setStep] = useState<ChangeStep>('current');
  const [draft, setDraft] = useState('');
  const [newPin, setNewPin] = useState('');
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

  const shakeWithError = (message: string) => {
    setError(message);
    setShaking(true);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([40, 30, 40]);
      } catch {
        // Ignore
      }
    }
    window.setTimeout(() => {
      setShaking(false);
      setDraft('');
    }, 440);
  };

  const handleComplete = async (entered: string) => {
    if (busy) return;

    if (step === 'current') {
      setBusy(true);
      try {
        await verifyCurrentPinOnline(entered);
        setError(null);
        setDraft('');
        setStep('new');
      } catch (err) {
        if (err instanceof OfflineAuthError) {
          shakeWithError(err.message);
        } else if (err instanceof ApiError && err.code === 'WRONG_PIN') {
          shakeWithError('Current PIN is incorrect.');
        } else if (err instanceof ApiError) {
          shakeWithError(err.message);
        } else {
          shakeWithError('Could not verify current PIN. Check your connection.');
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (step === 'new') {
      setNewPin(entered);
      setError(null);
      window.setTimeout(() => {
        setDraft('');
        setStep('confirm');
      }, 120);
      return;
    }

    if (step === 'confirm') {
      if (entered !== newPin) {
        shakeWithError("New PINs didn't match. Try again.");
        return;
      }
      setBusy(true);
      try {
        await commitChangeDevicePin(entered);
        onPinChanged?.();
        setStep('done');
        window.setTimeout(() => {
          onClose();
        }, 1200);
      } catch (err) {
        if (err instanceof OfflineAuthError || err instanceof ApiError) {
          shakeWithError(err.message);
        } else {
          shakeWithError('Could not update PIN. Please try again.');
        }
      } finally {
        setBusy(false);
      }
    }
  };

  const heading =
    step === 'current'
      ? 'Enter current PIN'
      : step === 'new'
        ? 'Enter new 4-digit PIN'
        : step === 'confirm'
          ? 'Confirm new PIN'
          : 'PIN updated';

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
      aria-labelledby="change-pin-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        data-state={visible ? 'open' : 'closed'}
        data-animating={animating ? 'true' : undefined}
        className="paisa-responsive-dialog max-h-[calc(100dvh-var(--safe-top)-1rem)] w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-t-3xl border border-border-subtle bg-surface px-4 pt-3 shadow-2xl min-[360px]:px-5 sm:max-w-[400px] sm:rounded-3xl"
        style={{ paddingBottom: 'max(1.5rem, calc(1rem + var(--safe-bottom)))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border-strong sm:hidden" />

        <div className="flex items-center justify-between pb-3">
          <h2 id="change-pin-title" className="text-base font-bold text-ink-primary">
            {heading}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={busy}
            aria-label="Close change PIN dialog"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        {step === 'done' ? (
          <div className="flex flex-col items-center py-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-income-soft text-income">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-semibold text-ink-primary">
              Your 4-digit PIN has been updated.
            </p>
          </div>
        ) : (
          <div className="py-2">
            <PinPad
              value={draft}
              onChange={(next) => {
                setDraft(next);
                if (error) setError(null);
              }}
              onComplete={(pin) => void handleComplete(pin)}
              disabled={busy || shaking}
              shaking={shaking}
              error={error}
            />
          </div>
        )}
      </div>
    </div>
    </Portal>
  );
}
