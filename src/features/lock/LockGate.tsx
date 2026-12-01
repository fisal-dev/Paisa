import { lazy, Suspense, type ReactNode } from 'react';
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

  if (status === 'setup') {
    return (
      <Suspense fallback={<GateFallback />}>
        <SetupScreen onSetupComplete={completeSetup} />
      </Suspense>
    );
  }

  if (status === 'locked') {
    return <LockScreen onUnlock={unlock} onResetDevice={resetDevice} />;
  }

  return <>{children}</>;
}
