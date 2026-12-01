import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Fingerprint, Lock, RotateCcw } from 'lucide-react';
import { cn } from '@/components/ui';
import {
  isAndroidBrowser,
  isBiometricEnabled,
  isPlatformBiometricAvailable,
  verifyBiometricCredential,
} from './biometric';
import { PinPad } from './PinPad';
import {
  clearLockoutState,
  getLockoutState,
  LOCK_MAX_ATTEMPTS,
  recordFailedPinAttempt,
  verifyPin,
} from './storage';

const ResetDeviceModal = lazy(() => import('./ResetDeviceModal'));

export interface LockScreenProps {
  onUnlock: () => void;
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
  const [error, setError] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(() => isBiometricEnabled());
  const [biometricWaiting, setBiometricWaiting] = useState(false);
  const [biometricNotice, setBiometricNotice] = useState<string | null>(null);
  const autoPromptedRef = useRef(false);

  const [lockout, setLockout] = useState(() => getLockoutState());
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingSeconds =
    lockout.lockedUntil !== null
      ? Math.max(0, Math.ceil((lockout.lockedUntil - nowMs) / 1000))
      : 0;
  const isLockedOut = remainingSeconds > 0;

  useEffect(() => {
    if (lockout.lockedUntil === null) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (lockout.lockedUntil !== null && now >= lockout.lockedUntil) {
        clearLockoutState();
        setLockout({ failedAttempts: 0, lockedUntil: null });
        setError(null);
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [lockout.lockedUntil]);

  const handleBiometricUnlock = useCallback(async () => {
    if (exiting || isLockedOut || biometricWaiting || checking || !isBiometricEnabled()) {
      return;
    }

    setBiometricWaiting(true);
    try {
      const result = await verifyBiometricCredential();
      if (result.ok) {
        clearLockoutState();
        setPin('');
        setError(null);
        onUnlock();
        return;
      }

      if (result.reason === 'not_found') {
        setBiometricEnabled(false);
        setBiometricNotice('Fingerprint turned off — use PIN');
      }
      // Cancelled or failed: stay silently on the PIN pad; never count toward PIN lockout.
    } finally {
      setBiometricWaiting(false);
    }
  }, [exiting, isLockedOut, biometricWaiting, checking, onUnlock]);

  useEffect(() => {
    if (exiting || !biometricEnabled) return;
    let active = true;

    void isPlatformBiometricAvailable().then((available) => {
      if (!active) return;
      setBiometricAvailable(available);
      // Android supports automatic WebAuthn prompt once on open; iOS/Safari requires a tap.
      if (available && isAndroidBrowser() && !isLockedOut && !autoPromptedRef.current) {
        autoPromptedRef.current = true;
        void handleBiometricUnlock();
      }
    });

    return () => {
      active = false;
    };
  }, [exiting, biometricEnabled, isLockedOut, handleBiometricUnlock]);

  const handlePinComplete = async (enteredPin: string) => {
    if (exiting || isLockedOut || checking) return;
    setChecking(true);

    try {
      const valid = await verifyPin(enteredPin);
      if (valid) {
        clearLockoutState();
        setPin('');
        setError(null);
        onUnlock();
        return;
      }

      const nextLockout = recordFailedPinAttempt();
      setLockout(nextLockout);
      setNowMs(Date.now());
      triggerErrorVibration();
      setShaking(true);

      if (nextLockout.lockedUntil !== null) {
        setError('Too many wrong attempts.');
      } else {
        const triesLeft = Math.max(0, LOCK_MAX_ATTEMPTS - nextLockout.failedAttempts);
        setError(
          `Incorrect PIN · ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left`
        );
      }

      window.setTimeout(() => {
        setShaking(false);
        setPin('');
      }, 440);
    } finally {
      setChecking(false);
    }
  };

  const statusError = isLockedOut
    ? `Locked for ${remainingSeconds}s`
    : error;

  const showBiometricButton = biometricEnabled && biometricAvailable;

  return (
    <div
      className={cn(
        'min-h-[100dvh] w-full bg-canvas',
        exiting && 'fixed inset-0 z-50 pointer-events-none paisa-lock-fade-out'
      )}
    >
      <div
        className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col justify-between bg-app px-5 sm:border-x sm:border-border-subtle"
        style={{
          boxShadow: 'var(--shadow-shell)',
          paddingTop: 'calc(2.5rem + var(--safe-top))',
          paddingBottom: 'calc(1.5rem + var(--safe-bottom))',
        }}
      >
        {/* Top Emblem */}
        <div className="flex flex-col items-center text-center">
          <div
            className="flex h-14 w-14 items-center justify-center rounded-2xl text-2xl font-extrabold text-white shadow-md"
            style={{
              background: 'linear-gradient(145deg, #27457B 0%, #1F3864 60%, #132444 100%)',
            }}
            aria-hidden="true"
          >
            ₹
          </div>
          <h1 className="mt-4 text-xl font-extrabold tracking-tight text-ink-primary">
            Paisa is locked
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isLockedOut
                ? `Try again in ${remainingSeconds} seconds`
                : 'Enter your 4-digit PIN to unlock'}
            </span>
          </p>
        </div>

        {/* Center Fingerprint Trigger + PIN Pad */}
        <div className="my-5 flex flex-1 flex-col items-center justify-center">
          {showBiometricButton ? (
            <button
              type="button"
              data-testid="biometric-unlock-btn"
              onClick={() => void handleBiometricUnlock()}
              disabled={isLockedOut || biometricWaiting || checking || exiting}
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
              if (error && !isLockedOut) setError(null);
            }}
            onComplete={(entered) => void handlePinComplete(entered)}
            disabled={isLockedOut || checking || exiting}
            shaking={shaking}
            error={statusError}
            helper={
              !statusError && lockout.failedAttempts > 0
                ? `${LOCK_MAX_ATTEMPTS - lockout.failedAttempts} attempts remaining`
                : null
            }
          />
        </div>

        {/* Footer Reset Link */}
        <div className="flex flex-col items-center gap-1 text-center">
          <button
            type="button"
            onClick={() => setResetOpen(true)}
            disabled={exiting}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-ink-muted paisa-hover-muted paisa-press cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Forgot PIN? Reset this device</span>
          </button>
        </div>
      </div>

      {resetOpen ? (
        <Suspense fallback={null}>
          <ResetDeviceModal
            open={resetOpen}
            onClose={() => setResetOpen(false)}
            onConfirmReset={onResetDevice}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
