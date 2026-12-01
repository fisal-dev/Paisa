import type { ReactNode } from 'react';
import { useLock } from './LockContext';
import { LockScreen } from './LockScreen';
import { SetupScreen } from './SetupScreen';

export function LockGate({ children }: { children: ReactNode }) {
  const { status, unlock, completeSetup, resetDevice } = useLock();

  if (status === 'setup') {
    return <SetupScreen onSetupComplete={completeSetup} />;
  }

  if (status === 'locked') {
    return <LockScreen onUnlock={unlock} onResetDevice={resetDevice} />;
  }

  return <>{children}</>;
}
