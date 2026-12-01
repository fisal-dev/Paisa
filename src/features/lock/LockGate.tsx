import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from '@/lib/motion';
import { useLock } from './LockContext';
import { LockScreen } from './LockScreen';

const SetupScreen = lazy(() => import('./SetupScreen'));

function GateFallback() {
  return (
    <div className="min-h-[100dvh] w-full bg-canvas">
      <div className="mx-auto min-h-[100dvh] w-full max-w-[480px] bg-app sm:border-x sm:border-border-subtle" />
    </div>
  );
}

export function LockGate({ children }: { children: ReactNode }) {
  const { status, unlock, completeSetup, resetDevice } = useLock();
  const [fadingLock, setFadingLock] = useState(false);
  const fadeTimerRef = useRef<number | null>(null);

  const handleUnlock = useCallback(() => {
    setFadingLock(true);
    unlock();
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    const duration = prefersReducedMotion() ? 90 : 220;
    fadeTimerRef.current = window.setTimeout(() => {
      setFadingLock(false);
      fadeTimerRef.current = null;
    }, duration);
  }, [unlock]);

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

  if (status === 'locked') {
    return <LockScreen onUnlock={handleUnlock} onResetDevice={resetDevice} />;
  }

  return (
    <>
      {children}
      {fadingLock ? (
        <LockScreen exiting onUnlock={handleUnlock} onResetDevice={resetDevice} />
      ) : null}
    </>
  );
}
