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
import { flushSync } from 'react-dom';
import { isStoreUnlocked, lockEncryptedStore } from '@/lib/db';
import { getDeviceRecord } from '@/lib/deviceRecord';
import { isDeviceConfigured, LOCK_IDLE_TIMEOUT_MS, resetDeviceData } from './storage';
import { setUnlockedForResume } from './resumeAfterUpdate';

export type LockStatus = 'setup' | 'locked' | 'unlocked';

export interface UnlockOptions {
  migrated?: boolean;
  viaPin?: boolean;
}

export interface LockContextValue {
  status: LockStatus;
  privacyHidden: boolean;
  weakKey: boolean;
  justMigrated: boolean;
  unlockedViaPin: boolean;
  clearJustMigrated: () => void;
  unlock: (options?: UnlockOptions) => void;
  completeSetup: () => void;
  lockNow: () => void;
  resetDevice: () => Promise<void>;
}

const LockContext = createContext<LockContextValue | null>(null);

export function LockProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LockStatus>(() => {
    if (!isDeviceConfigured()) return 'setup';
    // Data key lives only in memory — never start unlocked unless DK is actually loaded
    return isStoreUnlocked() ? 'unlocked' : 'locked';
  });
  const [privacyHidden, setPrivacyHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [weakKey, setWeakKey] = useState<boolean>(() => Boolean(getDeviceRecord()?.weakKey));
  const [justMigrated, setJustMigrated] = useState(false);
  const [unlockedViaPin, setUnlockedViaPin] = useState(false);

  const hiddenAtRef = useRef<number | null>(null);
  const bgLockTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setUnlockedForResume(status === 'unlocked');
  }, [status]);

  const performLock = useCallback(() => {
    if (bgLockTimerRef.current !== null) {
      window.clearTimeout(bgLockTimerRef.current);
      bgLockTimerRef.current = null;
    }
    hiddenAtRef.current = null;
    // Unmount unlocked screens synchronously before wiping the in-memory store
    flushSync(() => {
      setUnlockedViaPin(false);
      setStatus(isDeviceConfigured() ? 'locked' : 'setup');
    });
    lockEncryptedStore();
  }, []);

  // Immediate privacy cover on visibilitychange / pagehide + 60s background auto-lock
  useEffect(() => {
    const handleHidden = () => {
      setPrivacyHidden(true);
      if (hiddenAtRef.current === null) {
        hiddenAtRef.current = Date.now();
      }
      if (bgLockTimerRef.current === null && isDeviceConfigured()) {
        bgLockTimerRef.current = window.setTimeout(() => {
          bgLockTimerRef.current = null;
          if (document.visibilityState === 'hidden') {
            performLock();
          }
        }, LOCK_IDLE_TIMEOUT_MS);
      }
    };

    const handleVisible = () => {
      if (bgLockTimerRef.current !== null) {
        window.clearTimeout(bgLockTimerRef.current);
        bgLockTimerRef.current = null;
      }
      const hiddenAt = hiddenAtRef.current;
      hiddenAtRef.current = null;

      if (
        hiddenAt !== null &&
        Date.now() - hiddenAt >= LOCK_IDLE_TIMEOUT_MS &&
        isDeviceConfigured()
      ) {
        performLock();
      }
      setPrivacyHidden(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleHidden();
      } else if (document.visibilityState === 'visible') {
        handleVisible();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handleHidden);
    window.addEventListener('pageshow', handleVisible);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handleHidden);
      window.removeEventListener('pageshow', handleVisible);
      if (bgLockTimerRef.current !== null) {
        window.clearTimeout(bgLockTimerRef.current);
        bgLockTimerRef.current = null;
      }
    };
  }, [performLock]);

  const unlock = useCallback((options?: UnlockOptions) => {
    if (bgLockTimerRef.current !== null) {
      window.clearTimeout(bgLockTimerRef.current);
      bgLockTimerRef.current = null;
    }
    hiddenAtRef.current = null;
    setWeakKey(Boolean(getDeviceRecord()?.weakKey));
    setUnlockedViaPin(Boolean(options?.viaPin));
    if (options?.migrated) {
      setJustMigrated(true);
    }
    setStatus('unlocked');
  }, []);

  const completeSetup = useCallback(() => {
    hiddenAtRef.current = null;
    setWeakKey(Boolean(getDeviceRecord()?.weakKey));
    setStatus('unlocked');
  }, []);

  const lockNow = useCallback(() => {
    performLock();
  }, [performLock]);

  const resetDevice = useCallback(async () => {
    if (bgLockTimerRef.current !== null) {
      window.clearTimeout(bgLockTimerRef.current);
      bgLockTimerRef.current = null;
    }
    hiddenAtRef.current = null;
    flushSync(() => {
      setWeakKey(false);
      setJustMigrated(false);
      setUnlockedViaPin(false);
      setStatus('setup');
    });
    await resetDeviceData();
  }, []);

  const clearJustMigrated = useCallback(() => {
    setJustMigrated(false);
  }, []);

  const value = useMemo<LockContextValue>(
    () => ({
      status,
      privacyHidden,
      weakKey,
      justMigrated,
      unlockedViaPin,
      clearJustMigrated,
      unlock,
      completeSetup,
      lockNow,
      resetDevice,
    }),
    [
      status,
      privacyHidden,
      weakKey,
      justMigrated,
      unlockedViaPin,
      clearJustMigrated,
      unlock,
      completeSetup,
      lockNow,
      resetDevice,
    ]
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
