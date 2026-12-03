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
  getLastSyncSuccessAt,
  getSyncEngineSnapshot,
  isSyncInFlight,
  resetSyncEngineState,
  SAVE_SYNC_DEBOUNCE_MS,
  subscribeSyncEngine,
  subscribeSyncSuccess,
  sync,
  SYNC_INTERVAL_MS,
  type SyncErrorKind,
  type SyncOptions,
  type SyncRunResult,
} from './syncEngine';

const TRIGGER_DEBOUNCE_MS = 300;
const FOCUS_SYNC_STALE_MS = 60_000;

export interface UseSyncResult {
  status: SyncBadgeStatus;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastErrorKind: SyncErrorKind | null;
  nextRetryAt: number | null;
  online: boolean;
  syncNow: (options?: SyncOptions) => Promise<SyncRunResult>;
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
  const triggerDebounceRef = useRef<number | null>(null);
  const isConfigured =
    lockStatus === 'unlocked' && isStoreUnlocked() && getRuntimeCredentials() !== null;

  const lastSuccessTimestamp = useCallback((): number => {
    const memTs = getLastSyncSuccessAt();
    if (memTs > 0) return memTs;
    const stored = isStoreUnlocked() ? getMeta('lastSyncedAt') : undefined;
    if (!stored) return 0;
    const parsed = Date.parse(stored);
    return Number.isFinite(parsed) ? parsed : 0;
  }, []);

  const scheduleDebouncedTrigger = useCallback(
    (kind: 'online' | 'focus') => {
      if (triggerDebounceRef.current !== null) {
        window.clearTimeout(triggerDebounceRef.current);
      }
      triggerDebounceRef.current = window.setTimeout(() => {
        triggerDebounceRef.current = null;
        if (lockStatus !== 'unlocked' || !isStoreUnlocked() || getRuntimeCredentials() === null) {
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;

        if (kind === 'focus') {
          if (document.visibilityState !== 'visible') return;
          if (isSyncInFlight()) return;
          if (Date.now() - lastSuccessTimestamp() <= FOCUS_SYNC_STALE_MS) return;
          void sync();
          return;
        }

        // 'online': clear backoff timer and sync if not already syncing (or if outbox has pending items)
        clearRetryTimer();
        if (!isSyncInFlight() || getOutboxCount() > 0) {
          void sync();
        }
      }, TRIGGER_DEBOUNCE_MS);
    },
    [lockStatus, lastSuccessTimestamp]
  );

  const syncNow = useCallback(async (options?: SyncOptions): Promise<SyncRunResult> => {
    clearRetryTimer();
    return sync(options);
  }, []);

  // Reset engine state whenever locked or returning to setup
  useEffect(() => {
    if (lockStatus !== 'unlocked') {
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
      }
      if (triggerDebounceRef.current !== null) {
        window.clearTimeout(triggerDebounceRef.current);
        triggerDebounceRef.current = null;
      }
      resetSyncEngineState();
    }
  }, [lockStatus]);

  // Track online/offline & debounce visibility/focus/online sync triggers
  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      scheduleDebouncedTrigger('online');
    };
    const handleOffline = () => {
      setOnline(false);
      clearRetryTimer();
    };
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        scheduleDebouncedTrigger('focus');
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      if (triggerDebounceRef.current !== null) {
        window.clearTimeout(triggerDebounceRef.current);
        triggerDebounceRef.current = null;
      }
    };
  }, [scheduleDebouncedTrigger]);

  // Trigger silent background pre-save of newest slips after each successful sync
  useEffect(() => {
    if (lockStatus !== 'unlocked' || !isConfigured) return;
    return subscribeSyncSuccess(() => {
      void import('@/features/slips/slipFetchQueue')
        .then((m) => m.scheduleBackgroundPreSave())
        .catch(() => undefined);
    });
  }, [lockStatus, isConfigured]);

  // Run one sync on unlock, periodic 60s refresh while visible, and 1s after any local save
  useEffect(() => {
    if (lockStatus !== 'unlocked' || !isConfigured) return;

    void sync();

    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !isSyncInFlight() &&
        Date.now() - lastSuccessTimestamp() >= SYNC_INTERVAL_MS
      ) {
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
  }, [lockStatus, isConfigured, lastSuccessTimestamp]);

  const status: SyncBadgeStatus = useMemo(() => {
    if (!isConfigured) return 'not_configured';
    if (!online) return 'offline';
    if (engine.lastError !== null) {
      return engine.lastErrorKind === 'timeout' ? 'slow' : 'error';
    }
    if (pendingCount > 0) return 'pending';
    return 'synced';
  }, [isConfigured, online, engine.lastError, engine.lastErrorKind, pendingCount]);

  const value = useMemo<UseSyncResult>(
    () => ({
      status,
      pendingCount,
      isSyncing: engine.isSyncing,
      lastSyncedAt,
      lastError: engine.lastError,
      lastErrorKind: engine.lastErrorKind,
      nextRetryAt: engine.nextRetryAt,
      online,
      syncNow,
    }),
    [
      status,
      pendingCount,
      engine.isSyncing,
      lastSyncedAt,
      engine.lastError,
      engine.lastErrorKind,
      engine.nextRetryAt,
      online,
      syncNow,
    ]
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
