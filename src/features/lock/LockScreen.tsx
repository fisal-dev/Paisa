import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Fingerprint, Lock, RotateCcw, WifiOff } from 'lucide-react';
import { BrandMark, Button, cn } from '@/components/ui';
import { ApiError, hasRecentKeyedCall, warmFireAndForget } from '@/lib/api';
import { DEMO_PIN, exitDemo, isDemo } from '@/lib/demo';
import type { UnlockOptions } from './LockContext';
import { PinPad } from './PinPad';

const ResetDeviceModal = lazy(() => import('./ResetDeviceModal'));
const WARM_DEBOUNCE_MS = 60_000;
const SLOW_UNLOCK_MS = 4_000;

let lastWarmSentAt = 0;

function fireWarmIfNeeded(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (hasRecentKeyedCall()) return;
  const now = Date.now();
  if (now - lastWarmSentAt < WARM_DEBOUNCE_MS) return;
  lastWarmSentAt = now;
  warmFireAndForget();
}

function hasStoredBiometricV2(): boolean {
  if (isDemo) return false;
  try {
    const raw = localStorage.getItem('paisa.biometric');
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { version?: number; credentialId?: string };
    return parsed?.version === 2 && Boolean(parsed.credentialId);
  } catch {
    return false;
  }
}

export interface LockScreenProps {
  onUnlock: (options?: UnlockOptions) => void;
  onResetDevice: () => Promise<void>;
  exiting?: boolean;
}

function triggerErrorVibration(): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([45, 35, 45]);
    } catch {
      // Ignore unsupported environments
    }
  }
}

export function LockScreen({ onUnlock, onResetDevice, exiting = false }: LockScreenProps) {
  const [pin, setPin] = useState('');
  const [shaking, setShaking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [slowUnlock, setSlowUnlock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceLocked, setDeviceLocked] = useState(false);
  const [retryUntilMs, setRetryUntilMs] = useState<number>(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resetOpen, setResetOpen] = useState(false);

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(
    () => hasStoredBiometricV2()
  );
  const [biometricWaiting, setBiometricWaiting] = useState(false);
  const [biometricNotice, setBiometricNotice] = useState<string | null>(null);
  const autoPromptedRef = useRef(false);

  useEffect(() => {
    if (!exiting) {
      fireWarmIfNeeded();
    }

    const onOnline = () => {
      setOnline(true);
      setError((prev) =>
        prev && /internet|offline|network/i.test(prev) ? null : prev
      );
      if (!exiting) fireWarmIfNeeded();
    };
    const onOffline = () => setOnline(false);
    const onVisibilityChange = () => {
      if (!exiting && document.visibilityState === 'visible') {
        fireWarmIfNeeded();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [exiting]);

  const retrySeconds =
    retryUntilMs > nowMs ? Math.ceil((retryUntilMs - nowMs) / 1000) : 0;
  const inCooldown = retrySeconds > 0;

  useEffect(() => {
    if (retryUntilMs <= Date.now()) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= retryUntilMs) {
        setRetryUntilMs(0);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [retryUntilMs]);

  const handleBiometricUnlock = useCallback(async () => {
    if (exiting || deviceLocked || biometricWaiting || checking || !hasStoredBiometricV2()) {
      return;
    }

    setBiometricWaiting(true);
    try {
      const { unlockWithBiometricPrf } = await import('./biometric');
      const result = await unlockWithBiometricPrf();
      if (result.ok) {
        setPin('');
        setError(null);
        onUnlock();
        return;
      }

      if (result.reason === 'not_found') {
        setBiometricEnabled(false);
        setBiometricNotice('Fingerprint turned off — use PIN');
      } else if (result.reason === 'unsupported') {
        setBiometricNotice("Fingerprint unlock isn't supported on this browser.");
      }
    } finally {
      setBiometricWaiting(false);
    }
  }, [exiting, deviceLocked, biometricWaiting, checking, onUnlock]);

  useEffect(() => {
    if (exiting || !biometricEnabled) return;
    let active = true;

    void import('./biometric').then(async ({ isAndroidBrowser, isPlatformBiometricAvailable }) => {
      const available = await isPlatformBiometricAvailable();
      if (!active) return;
      setBiometricAvailable(available);
      if (available && isAndroidBrowser() && !deviceLocked && !autoPromptedRef.current) {
        autoPromptedRef.current = true;
        void handleBiometricUnlock();
      }
    });

    return () => {
      active = false;
    };
  }, [exiting, biometricEnabled, deviceLocked, handleBiometricUnlock]);

  const shakePin = (message: string) => {
    setError(message);
    triggerErrorVibration();
    setShaking(true);
    window.setTimeout(() => {
      setShaking(false);
      setPin('');
    }, 440);
  };

  const handlePinComplete = async (enteredPin: string) => {
    if (exiting || deviceLocked || inCooldown || checking || !online) return;
    setChecking(true);
    setSlowUnlock(false);
    setError(null);

    const slowTimer = window.setTimeout(() => {
      setSlowUnlock(true);
    }, SLOW_UNLOCK_MS);

    try {
      const {
        CorruptLocalStateError,
        OfflineAuthError,
        unlockWithPin,
      } = await import('./authFlow');

      try {
        await unlockWithPin(enteredPin);
        setPin('');
        onUnlock({ viaPin: true });
      } catch (err) {
        if (err instanceof OfflineAuthError) {
          setError(err.message);
          setPin('');
          return;
        }

        if (err instanceof CorruptLocalStateError) {
          setDeviceLocked(true);
          setError(err.message);
          setPin('');
          return;
        }

        if (err instanceof ApiError) {
          if (err.code === 'DEVICE_LOCKED') {
            setDeviceLocked(true);
            shakePin('Too many wrong tries. Reset this device with your secret key.');
            return;
          }
          if (err.code === 'WRONG_PIN') {
            const left =
              typeof err.data?.attemptsLeft === 'number' ? err.data.attemptsLeft : null;
            shakePin(
              left !== null
                ? `Wrong PIN · ${left} ${left === 1 ? 'try' : 'tries'} left`
                : 'Wrong PIN. Try again.'
            );
            return;
          }
          if (err.code === 'RETRY_AFTER') {
            const waitMs =
              typeof err.data?.retryAfterMs === 'number' ? err.data.retryAfterMs : 2000;
            setNowMs(Date.now());
            setRetryUntilMs(Date.now() + waitMs);
            shakePin(`Please wait ${Math.max(1, Math.ceil(waitMs / 1000))}s before trying again.`);
            return;
          }
          shakePin(err.message);
          return;
        }

        shakePin('Could not verify PIN. Please check your connection and try again.');
      }
    } finally {
      window.clearTimeout(slowTimer);
      setSlowUnlock(false);
      setChecking(false);
    }
  };

  const showBiometricButton = biometricEnabled && biometricAvailable && !deviceLocked;
  const offlineMessage = !online
    ? 'Connect to the internet to unlock with PIN'
    : null;

  const pinPadDisabled = !online || deviceLocked || inCooldown || checking || exiting;

  return (
    <div
      className={cn(
        'min-h-[100dvh] w-full bg-canvas',
        exiting && 'fixed inset-0 z-50 pointer-events-none paisa-lock-fade-out'
      )}
    >
      <div
        className="paisa-lock-shell paisa-full mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col justify-between bg-app px-5 sm:border-x sm:border-border-subtle"
        style={{
          boxShadow: 'var(--shadow-shell)',
          paddingTop: 'max(1rem, calc(2rem + var(--safe-top)))',
          paddingBottom: 'max(1rem, calc(1.25rem + var(--safe-bottom)))',
          paddingLeft: 'max(1.25rem, var(--safe-left))',
          paddingRight: 'max(1.25rem, var(--safe-right))',
        }}
      >
        {/* Top Emblem */}
        <div className="paisa-lock-header mt-auto flex flex-col items-center text-center">
          <BrandMark size={56} className="paisa-lock-emblem rounded-2xl shadow-md" />
          <h1 className="mt-3 text-xl font-extrabold tracking-tight text-ink-primary">
            Paisa is locked
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {deviceLocked
                ? 'Device locked — reset required'
                : isDemo
                  ? `Demo PIN: ${DEMO_PIN}`
                  : 'Enter your 4-digit PIN to unlock'}
            </span>
          </p>
        </div>

        {/* Center Offline Banner + Biometric Button + PIN Pad */}
        <div className="paisa-lock-center my-5 flex flex-col items-center justify-center">
          {offlineMessage ? (
            <div
              data-testid="lock-offline-banner"
              role="status"
              className="mb-4 flex items-center gap-2 rounded-2xl border border-warning/30 bg-warning-soft px-4 py-2.5 text-center text-xs font-semibold text-warning"
            >
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{offlineMessage}</span>
            </div>
          ) : null}

          {showBiometricButton ? (
            <button
              type="button"
              data-testid="biometric-unlock-btn"
              onClick={() => void handleBiometricUnlock()}
              disabled={biometricWaiting || checking || exiting}
              aria-label="Unlock with fingerprint"
              className={cn(
                'mb-4 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-brand/30 bg-brand-soft px-4 py-2 text-xs font-bold text-brand paisa-press cursor-pointer disabled:opacity-40 disabled:pointer-events-none',
                biometricWaiting && 'paisa-biometric-pulse'
              )}
            >
              <Fingerprint className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{biometricWaiting ? 'Waiting for fingerprint…' : 'Unlock with fingerprint'}</span>
            </button>
          ) : biometricNotice ? (
            <p
              data-testid="biometric-auto-disabled-notice"
              role="status"
              className="mb-3 rounded-full border border-warning/30 bg-warning-soft px-3.5 py-1.5 text-xs font-semibold text-warning"
            >
              {biometricNotice}
            </p>
          ) : null}

          <PinPad
            value={pin}
            onChange={(next) => {
              setPin(next);
              if (error && !deviceLocked) setError(null);
            }}
            onComplete={(entered) => void handlePinComplete(entered)}
            disabled={pinPadDisabled}
            shaking={shaking}
            loading={checking}
            error={error}
            helper={
              checking
                ? slowUnlock
                  ? 'Still unlocking — slow connection'
                  : 'Unlocking…'
                : inCooldown
                  ? `Wait ${retrySeconds}s…`
                  : null
            }
          />

          {deviceLocked ? (
            <Button
              variant="danger"
              size="md"
              data-testid="locked-reset-btn"
              onClick={() => setResetOpen(true)}
              className="mt-5"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Reset this device</span>
            </Button>
          ) : null}
        </div>

        {/* Footer Reset Link */}
        <div className="paisa-lock-footer mb-auto mt-4 flex flex-col items-center gap-1 text-center">
          <button
            type="button"
            data-testid="forgot-pin-reset-btn"
            onClick={() => (isDemo ? exitDemo() : setResetOpen(true))}
            disabled={exiting}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-ink-muted paisa-hover-muted paisa-press cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isDemo ? 'Exit demo' : 'Forgot PIN? Reset this device'}</span>
          </button>
        </div>
      </div>

      <Suspense fallback={null}>
        <ResetDeviceModal
          open={resetOpen}
          onClose={() => setResetOpen(false)}
          onConfirmReset={onResetDevice}
        />
      </Suspense>
    </div>
  );
}
