import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useLock } from '@/features/lock/LockContext';
import { getRuntimeCredentials } from '@/lib/api';
import {
  getMeta,
  getOutboxCount,
  isStoreUnlocked,
  subscribeLocalWrites,
  subscribeStore,
} from '@/lib/db';
import type { SyncBadgeStatus } from '@/lib/types';
import {
  clearRetryTimer,
  getSyncEngineSnapshot,
  resetSyncEngineState,
  SAVE_SYNC_DEBOUNCE_MS,
  subscribeSyncEngine,
  sync,
  SYNC_INTERVAL_MS,
  type SyncRunResult,
} from './syncEngine';

export interface UseSyncResult {
  status: SyncBadgeStatus;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  online: boolean;
  syncNow: () => Promise<SyncRunResult>;
}

const SyncContext = createContext<UseSyncResult | null>(null);

function readPendingCountSafe(): number {
  return isStoreUnlocked() ? getOutboxCount() : 0;
}

function readLastSyncedSafe(): string | null {
  return isStoreUnlocked() ? (getMeta('lastSyncedAt') ?? null) : null;
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const { status: lockStatus } = useLock();
  const engine = useSyncExternalStore(subscribeSyncEngine, getSyncEngineSnapshot);

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const pendingCount = useSyncExternalStore(subscribeStore, readPendingCountSafe, readPendingCountSafe);
  const lastSyncedAt = useSyncExternalStore(subscribeStore, readLastSyncedSafe, readLastSyncedSafe);

  const saveDebounceRef = useRef<number | null>(null);
  const isConfigured =
    lockStatus === 'unlocked' && isStoreUnlocked() && getRuntimeCredentials() !== null;

  const syncNow = useCallback(async (): Promise<SyncRunResult> => {
    clearRetryTimer();
    return sync();
  }, []);

  // Reset engine state whenever locked or returning to setup
  useEffect(() => {
    if (lockStatus !== 'unlocked') {
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
      }
      resetSyncEngineState();
    }
  }, [lockStatus]);

  // Track online/offline & trigger sync immediately on 'online'
  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      if (lockStatus === 'unlocked' && isStoreUnlocked() && getRuntimeCredentials() !== null) {
        clearRetryTimer();
        void sync();
      }
    };
    const handleOffline = () => {
      setOnline(false);
      clearRetryTimer();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [lockStatus]);

  // Run sync on unlock, every 60s while visible, and 1s after any local save
  useEffect(() => {
    if (lockStatus !== 'unlocked' || !isConfigured) return;

    void sync();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void sync();
      }
    }, SYNC_INTERVAL_MS);

    const unsubscribeWrites = subscribeLocalWrites(() => {
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
      }
      saveDebounceRef.current = window.setTimeout(() => {
        saveDebounceRef.current = null;
        void sync();
      }, SAVE_SYNC_DEBOUNCE_MS);
    });

    return () => {
      window.clearInterval(intervalId);
      unsubscribeWrites();
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
      }
    };
  }, [lockStatus, isConfigured]);

  const status: SyncBadgeStatus = useMemo(() => {
    if (!isConfigured) return 'not_configured';
    if (!online) return 'offline';
    if (engine.lastError !== null) return 'error';
    if (pendingCount > 0) return 'pending';
    return 'synced';
  }, [isConfigured, online, engine.lastError, pendingCount]);

  const value = useMemo<UseSyncResult>(
    () => ({
      status,
      pendingCount,
      isSyncing: engine.isSyncing,
      lastSyncedAt,
      lastError: engine.lastError,
      online,
      syncNow,
    }),
    [status, pendingCount, engine.isSyncing, lastSyncedAt, engine.lastError, online, syncNow]
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): UseSyncResult {
  const ctx = useContext(SyncContext);
  if (!ctx) {
    throw new Error('useSync must be used inside a SyncProvider.');
  }
  return ctx;
}
