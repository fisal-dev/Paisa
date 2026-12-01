import { lazy, Suspense, useEffect, useState } from 'react';
import { Lock, RotateCcw } from 'lucide-react';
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

export function LockScreen({ onUnlock, onResetDevice }: LockScreenProps) {
  const [pin, setPin] = useState('');
  const [shaking, setShaking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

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

  const handlePinComplete = async (enteredPin: string) => {
    if (isLockedOut || checking) return;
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

  return (
    <div className="min-h-[100dvh] w-full bg-canvas">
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

        {/* Center PIN Pad */}
        <div className="my-6 flex flex-1 flex-col items-center justify-center">
          <PinPad
            value={pin}
            onChange={(next) => {
              setPin(next);
              if (error && !isLockedOut) setError(null);
            }}
            onComplete={(entered) => void handlePinComplete(entered)}
            disabled={isLockedOut || checking || shaking}
            shaking={shaking}
            error={statusError}
            helper={
              !statusError && lockout.failedAttempts > 0
                ? `${LOCK_MAX_ATTEMPTS - lockout.failedAttempts} attempts remaining`
                : null
            }
            enableKeyboard={!resetOpen}
          />
        </div>

        {/* Bottom Escape Hatch */}
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Forgot PIN? Reset device</span>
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
