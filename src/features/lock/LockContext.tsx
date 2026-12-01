import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { isDeviceConfigured, LOCK_IDLE_TIMEOUT_MS, resetDeviceData } from './storage';
import { warmHomeData } from '@/lib/homeCache';
import { resumedAfterUpdate, setUnlockedForResume } from './resumeAfterUpdate';

export type LockStatus = 'setup' | 'locked' | 'unlocked';

export interface LockContextValue {
  status: LockStatus;
  unlock: () => void;
  completeSetup: () => void;
  lockNow: () => void;
  resetDevice: () => Promise<void>;
}

const LockContext = createContext<LockContextValue | null>(null);

export function LockProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LockStatus>(() => {
    if (!isDeviceConfigured()) return 'setup';
    return resumedAfterUpdate ? 'unlocked' : 'locked';
  });
  const hiddenAtRef = useRef<number | null>(null);

  // Prime IndexedDB + current month snapshot while the Lock screen is shown
  // so unlocking paints Home synchronously on frame 1 with zero layout shift.
  useEffect(() => {
    setUnlockedForResume(status === 'unlocked');
  }, [status]);

  useEffect(() => {
    if (status === 'locked') {
      void warmHomeData();
    }
  }, [status]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }

      if (document.visibilityState === 'visible') {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (
          hiddenAt !== null &&
          Date.now() - hiddenAt > LOCK_IDLE_TIMEOUT_MS &&
          isDeviceConfigured()
        ) {
          setStatus('locked');
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const unlock = useCallback(() => {
    hiddenAtRef.current = null;
    setStatus('unlocked');
  }, []);

  const completeSetup = useCallback(() => {
    hiddenAtRef.current = null;
    setStatus('unlocked');
  }, []);

  const lockNow = useCallback(() => {
    hiddenAtRef.current = null;
    setStatus(isDeviceConfigured() ? 'locked' : 'setup');
  }, []);

  const resetDevice = useCallback(async () => {
    await resetDeviceData();
    hiddenAtRef.current = null;
    setStatus('setup');
  }, []);

  const value = useMemo<LockContextValue>(
    () => ({
      status,
      unlock,
      completeSetup,
      lockNow,
      resetDevice,
    }),
    [status, unlock, completeSetup, lockNow, resetDevice]
  );

  return <LockContext.Provider value={value}>{children}</LockContext.Provider>;
}

export function useLock(): LockContextValue {
  const ctx = useContext(LockContext);
  if (!ctx) {
    throw new Error('useLock must be used inside a LockProvider.');
  }
  return ctx;
}
