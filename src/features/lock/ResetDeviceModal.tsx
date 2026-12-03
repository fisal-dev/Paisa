import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import { Button, cn, Portal } from '@/components/ui';
import { sync } from '@/features/sync/syncEngine';
import { api, ApiError } from '@/lib/api';
import { getRawOutboxCount, isStoreUnlocked } from '@/lib/db';
import { getDeviceRecord, getKnownApiUrl } from '@/lib/deviceRecord';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';

export interface ResetDeviceModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmReset: () => Promise<void>;
}

const MAX_KEY_TRIES = 3;
const KEY_COOLDOWN_MS = 30_000;

export function ResetDeviceModal(props: ResetDeviceModalProps) {
  const { mounted, visible, animating } = usePresence(props.open, 154);
  useBackToClose(props.open, props.onClose);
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
  const [secretKey, setSecretKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [wrongKeyCount, setWrongKeyCount] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingCount, setPendingCount] = useState(0);
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Safe plaintext row count of the encrypted outbox store (works even when locked)
  useEffect(() => {
    if (!open) return;
    let active = true;
    void getRawOutboxCount().then((count) => {
      if (active) setPendingCount(count);
    });
    return () => {
      active = false;
    };
  }, [open, syncing]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const cooldownSec =
    cooldownUntil > nowMs ? Math.ceil((cooldownUntil - nowMs) / 1000) : 0;

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= cooldownUntil) {
        setCooldownUntil(0);
        setWrongKeyCount(0);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !resetting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, resetting, onClose]);

  const handleSyncNow = async () => {
    if (syncing || resetting || !isStoreUnlocked()) return;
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resetting || cooldownSec > 0) return;

    if (!online) {
      setKeyError('Connect to the internet to reset.');
      return;
    }

    const trimmedKey = secretKey.trim();
    if (!trimmedKey) {
      setKeyError('Enter your secret key to confirm reset.');
      return;
    }

    const apiUrl = getKnownApiUrl();
    if (!apiUrl) {
      await onConfirmReset();
      onClose();
      return;
    }

    setResetting(true);
    setKeyError(null);

    try {
      const creds = { apiUrl, apiKey: trimmedKey };
      await api.verifyKey(creds);

      const deviceId = getDeviceRecord()?.deviceId;
      if (deviceId) {
        await api.revokeDevice({ deviceId }, creds).catch(() => undefined);
      }

      await onConfirmReset();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNAUTHORIZED') {
        const nextWrong = wrongKeyCount + 1;
        setWrongKeyCount(nextWrong);
        if (nextWrong >= MAX_KEY_TRIES) {
          setNowMs(Date.now());
          setCooldownUntil(Date.now() + KEY_COOLDOWN_MS);
          setKeyError('That secret key is incorrect. Wait 30 seconds before trying again.');
        } else {
          setKeyError('That secret key is incorrect.');
        }
      } else if (err instanceof ApiError) {
        setKeyError(err.message);
      } else {
        setKeyError('Could not verify your secret key. Check your internet connection.');
      }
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
            Enter your secret key to revoke this device and wipe all encrypted local data.
            Data already synced to your Google Sheet stays untouched.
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
              {isStoreUnlocked() ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleSyncNow()}
                  disabled={syncing || resetting || !online}
                  className="mt-2.5 w-full"
                >
                  {syncing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{syncing ? 'Syncing…' : 'Sync now'}</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 flex flex-col gap-3">
            <div>
              <label
                htmlFor="reset-secret-key"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-secondary"
              >
                <KeyRound className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                Secret Key
              </label>
              <div className="relative">
                <input
                  id="reset-secret-key"
                  data-testid="reset-secret-key-input"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={secretKey}
                  onChange={(e) => {
                    setSecretKey(e.target.value);
                    if (keyError) setKeyError(null);
                  }}
                  disabled={resetting || !online || cooldownSec > 0}
                  placeholder="Enter your secret key"
                  className="h-11 w-full rounded-xl border border-border-subtle bg-app pl-3.5 pr-12 font-mono text-base sm:text-sm text-ink-primary placeholder:font-sans placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  aria-label={showKey ? 'Hide secret key' : 'Show secret key'}
                  className="absolute right-0 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-ink-muted">
                Forgot it? Set a new key: in Apps Script run setupKey(&apos;new-long-random-key&apos;), then use it here and on your other devices.
              </p>
            </div>

            {!online ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning"
              >
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Connect to the internet to reset.</span>
              </div>
            ) : keyError ? (
              <p
                role="alert"
                data-testid="reset-key-error"
                className="rounded-xl border border-expense/25 bg-expense-soft px-3 py-2 text-xs font-semibold text-expense"
              >
                {keyError}
              </p>
            ) : null}

            <div className="mt-1 flex gap-2.5">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={onClose}
                disabled={resetting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                data-testid="reset-confirm-btn"
                className="flex-1"
                disabled={resetting || !online || cooldownSec > 0 || !secretKey.trim()}
              >
                {resetting
                  ? 'Resetting…'
                  : cooldownSec > 0
                    ? `Wait ${cooldownSec}s`
                    : hasPending
                      ? 'Reset anyway'
                      : 'Reset device'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </Portal>
  );
}

export default ResetDeviceModal;
