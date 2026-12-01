import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { isStoreUnlocked } from '@/lib/db';
import { prefersReducedMotion } from '@/lib/motion';
import { useLock, type UnlockOptions } from './LockContext';
import { LockScreen } from './LockScreen';

const SetupScreen = lazy(() => import('./SetupScreen'));

function GateFallback() {
  return (
    <div className="min-h-[100dvh] w-full bg-canvas">
      <div className="mx-auto min-h-[100dvh] w-full max-w-[480px] bg-app sm:border-x sm:border-border-subtle" />
    </div>
  );
}

/**
 * Opaque brand screen shown immediately on `visibilitychange` (hidden) / `pagehide`
 * so the OS app-switcher thumbnail never reveals financial amounts.
 */
function PrivacyCover() {
  return (
    <div
      data-testid="privacy-cover"
      aria-hidden="true"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center text-white"
      style={{
        background: 'linear-gradient(145deg, #27457B 0%, #1F3864 60%, #132444 100%)',
      }}
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/12 text-3xl font-extrabold shadow-lg">
        ₹
      </div>
      <p className="mt-4 text-lg font-extrabold tracking-tight">Paisa</p>
    </div>
  );
}

export function LockGate({ children }: { children: ReactNode }) {
  const { status, privacyHidden, unlock, completeSetup, resetDevice } = useLock();
  const [fadingLock, setFadingLock] = useState(false);
  const fadeTimerRef = useRef<number | null>(null);

  const handleUnlock = useCallback(
    (options?: UnlockOptions) => {
      setFadingLock(true);
      unlock(options);
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
      const duration = prefersReducedMotion() ? 90 : 220;
      fadeTimerRef.current = window.setTimeout(() => {
        setFadingLock(false);
        fadeTimerRef.current = null;
      }, duration);
    },
    [unlock]
  );

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
    };
  }, []);

  if (status === 'setup') {
    return (
      <Suspense fallback={<GateFallback />}>
        <SetupScreen onSetupComplete={completeSetup} />
      </Suspense>
    );
  }

  if (status === 'locked' || !isStoreUnlocked()) {
    return <LockScreen onUnlock={handleUnlock} onResetDevice={resetDevice} />;
  }

  return (
    <>
      {children}
      {fadingLock ? (
        <LockScreen exiting onUnlock={handleUnlock} onResetDevice={resetDevice} />
      ) : null}
      {privacyHidden ? <PrivacyCover /> : null}
    </>
  );
}
