import { ApiError, getRuntimeCredentials, post } from '@/lib/api';
import { bytesToBase64 } from '@/lib/crypto';
import {
  applyPulledData,
  applyPulledSlips,
  deleteOutboxSeqs,
  getAllCategories,
  getAllOutbox,
  getAllRecurring,
  getCategoryByName,
  getEntryById,
  getMeta,
  getRecurringById,
  getSlipById,
  isStoreUnlocked,
  readSlipBytesLocal,
} from '@/lib/db';
import type {
  Category,
  CategoryUpsertInput,
  Entry,
  MetaRecord,
  RecurringRule,
  Slip,
} from '@/lib/types';

export const SYNC_INTERVAL_MS = 60_000; // 60 s while visible
export const SAVE_SYNC_DEBOUNCE_MS = 1_000; // 1 s after any save
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
const PULL_OVERLAP_MS = 5 * 60 * 1000; // 5-minute overlap window to close server read/write races
const SYNC_SCHEMA_VERSION = 2;

export interface SyncEngineSnapshot {
  isSyncing: boolean;
  lastError: string | null;
  consecutiveFailures: number;
  nextRetryAt: number | null;
}

export interface SyncRunResult {
  ok: boolean;
  skipped?: 'not_configured' | 'offline';
  pushedCount?: number;
  pulledEntries?: number;
  error?: string;
}

type SyncListener = () => void;

let snapshot: SyncEngineSnapshot = {
  isSyncing: false,
  lastError: null,
  consecutiveFailures: 0,
  nextRetryAt: null,
};

const listeners = new Set<SyncListener>();
const syncSuccessListeners = new Set<SyncListener>();
let inFlightPromise: Promise<SyncRunResult> | null = null;
let rerunRequested = false;
let retryTimerId: number | null = null;
let lastSyncSuccessAt = 0;

export function subscribeSyncSuccess(listener: SyncListener): () => void {
  syncSuccessListeners.add(listener);
  return () => {
    syncSuccessListeners.delete(listener);
  };
}

export function isSyncInFlight(): boolean {
  return inFlightPromise !== null;
}

export function getLastSyncSuccessAt(): number {
  return lastSyncSuccessAt;
}

function emit(patch: Partial<SyncEngineSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSyncEngine(listener: SyncListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSyncEngineSnapshot(): SyncEngineSnapshot {
  return snapshot;
}

export function clearRetryTimer(): void {
  if (retryTimerId !== null) {
    window.clearTimeout(retryTimerId);
    retryTimerId = null;
  }
}

export function resetSyncEngineState(): void {
  clearRetryTimer();
  rerunRequested = false;
  lastSyncSuccessAt = 0;
  emit({
    isSyncing: false,
    lastError: null,
    consecutiveFailures: 0,
    nextRetryAt: null,
  });
}

function compareIso(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb)) {
    return ta - tb;
  }
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function computeOverlapSince(rawCursor: string): string | undefined {
  const trimmed = rawCursor.trim();
  if (!trimmed) return undefined;
  const parsedMs = Date.parse(trimmed);
  return Number.isFinite(parsedMs)
    ? new Date(Math.max(0, parsedMs - PULL_OVERLAP_MS)).toISOString()
    : trimmed;
}

/**
 * Shared slip merge logic used by both single-request `pull` (`includeSlips: true`)
 * and the `listSlips` fallback for older backends.
 */
async function mergePulledSlips(
  pulledSlips: readonly Slip[],
  serverTime: string
): Promise<void> {
  if (!isStoreUnlocked()) return;

  const pendingSlipIds = new Set(
    getAllOutbox()
      .filter(
        (r) =>
          r.table === 'slipUpload' ||
          r.table === 'slipUpdate' ||
          r.table === 'slipDelete'
      )
      .map((r) => r.rowId)
  );

  const incomingSlips: Slip[] = [];
  for (const s of pulledSlips) {
    if (!s || !s.id) continue;
    const existing = getSlipById(s.id);
    if (
      pendingSlipIds.has(s.id) &&
      existing?.updatedAt &&
      (!s.updatedAt || compareIso(s.updatedAt, existing.updatedAt) <= 0)
    ) {
      continue;
    }
    if (
      !existing ||
      !existing.updatedAt ||
      !s.updatedAt ||
      compareIso(s.updatedAt, existing.updatedAt) >= 0
    ) {
      incomingSlips.push(s);
    }
  }

  await applyPulledSlips({
    slipsToPut: incomingSlips,
    metaUpdates: [{ key: 'lastSlipsServerTime', value: serverTime }],
  });
}

async function runSyncOnce(): Promise<SyncRunResult> {
  if (!isStoreUnlocked() || !getRuntimeCredentials()) {
    return { ok: false, skipped: 'not_configured' };
  }

  if (!isOnline()) {
    return { ok: false, skipped: 'offline' };
  }

  clearRetryTimer();
  emit({ isSyncing: true, nextRetryAt: null });
  const syncStartedAt = import.meta.env.DEV ? performance.now() : 0;

  try {
    // 1. Skip the push step entirely when the outbox is empty
    const outboxRows = getAllOutbox();
    let pushedCount = 0;

    if (outboxRows.length > 0) {
      const sentSeqs: number[] = [];
      const entryIdSet = new Set<string>();
      const categoryRenameMap = new Map<string, string | undefined>();
      const recurringIdSet = new Set<string>();
      const slipOutboxRows: typeof outboxRows = [];

      for (const row of outboxRows) {
        if (
          row.table === 'slipUpload' ||
          row.table === 'slipUpdate' ||
          row.table === 'slipDelete'
        ) {
          slipOutboxRows.push(row);
          continue;
        }
        if (typeof row.seq === 'number') {
          sentSeqs.push(row.seq);
        }
        if (row.table === 'entries') {
          entryIdSet.add(row.rowId);
        } else if (row.table === 'categories') {
          if (!categoryRenameMap.has(row.rowId) || row.prevName) {
            categoryRenameMap.set(row.rowId, row.prevName);
          }
        } else if (row.table === 'recurring') {
          recurringIdSet.add(row.rowId);
        }
      }

      const entriesToPush: Entry[] = [];
      for (const id of entryIdSet) {
        const item = getEntryById(id);
        if (item !== undefined) entriesToPush.push(item);
      }

      const categoriesToPush: CategoryUpsertInput[] = [];
      for (const [name, prevName] of categoryRenameMap) {
        const cat = getCategoryByName(name);
        if (!cat) continue;
        categoriesToPush.push(prevName ? { ...cat, prevName } : cat);
      }

      const recurringToPush: RecurringRule[] = [];
      for (const id of recurringIdSet) {
        const item = getRecurringById(id);
        if (item !== undefined) recurringToPush.push(item);
      }

      pushedCount =
        entriesToPush.length + categoriesToPush.length + recurringToPush.length;

      if (pushedCount > 0) {
        await post('batchUpsert', {
          entries: entriesToPush,
          categories: categoriesToPush,
          recurring: recurringToPush,
        });
      }

      if (!isStoreUnlocked()) {
        emit({ isSyncing: false });
        return { ok: false, skipped: 'not_configured' };
      }

      if (sentSeqs.length > 0) {
        await deleteOutboxSeqs(sentSeqs);
      }

      // 1b. Flush slip outbox items one by one (uploadSlip, updateSlip, deleteSlip)
      for (const sRow of slipOutboxRows) {
        if (!isStoreUnlocked()) break;
        const slip = getSlipById(sRow.rowId);

        if (sRow.table === 'slipUpload') {
          if (!slip || slip.deleted) {
            if (typeof sRow.seq === 'number') await deleteOutboxSeqs([sRow.seq]);
            continue;
          }
          const rawBytes = await readSlipBytesLocal(slip.id);
          if (!rawBytes) {
            if (typeof sRow.seq === 'number') await deleteOutboxSeqs([sRow.seq]);
            continue;
          }
          const uploadRes = await post('uploadSlip', {
            id: slip.id,
            month: slip.month,
            fileName: slip.fileName,
            size: slip.size,
            sha256: slip.sha256,
            source: slip.source,
            receivedAt: slip.receivedAt,
            dataBase64: bytesToBase64(new Uint8Array(rawBytes)),
          });
          if (isStoreUnlocked()) {
            await applyPulledSlips({
              slipsToPut: [uploadRes.data.slip],
              metaUpdates: [],
            });
            if (typeof sRow.seq === 'number') await deleteOutboxSeqs([sRow.seq]);
          }
        } else if (sRow.table === 'slipUpdate') {
          if (!slip || slip.deleted) {
            if (typeof sRow.seq === 'number') await deleteOutboxSeqs([sRow.seq]);
            continue;
          }
          const updRes = await post('updateSlip', {
            id: slip.id,
            month: slip.month,
            entryId: slip.entryId ?? '',
          });
          if (isStoreUnlocked()) {
            await applyPulledSlips({
              slipsToPut: [updRes.data.slip],
              metaUpdates: [],
            });
            if (typeof sRow.seq === 'number') await deleteOutboxSeqs([sRow.seq]);
          }
        } else if (sRow.table === 'slipDelete') {
          try {
            await post('deleteSlip', { id: sRow.rowId });
          } catch (delErr) {
            // Ignore NOT_FOUND (slip was never uploaded or already deleted remotely)
            if (!(delErr instanceof ApiError && delErr.code === 'NOT_FOUND')) {
              throw delErr;
            }
          }
          if (isStoreUnlocked() && typeof sRow.seq === 'number') {
            await deleteOutboxSeqs([sRow.seq]);
          }
        }
      }
    }

    // 2. One-time full resync migration when syncSchemaVersion < 2
    const currentSchema = Number(getMeta('syncSchemaVersion') ?? '0');
    const needsSchemaResync =
      !Number.isFinite(currentSchema) || currentSchema < SYNC_SCHEMA_VERSION;

    // Pull entries/categories/recurring + slips in ONE round trip (with 5-min overlap)
    const since = needsSchemaResync
      ? undefined
      : computeOverlapSince(getMeta('lastServerTime') ?? '');
    const slipsSince = computeOverlapSince(getMeta('lastSlipsServerTime') ?? '');

    const pullRes = await post('pull', {
      ...(since ? { since } : {}),
      includeSlips: true,
      ...(slipsSince ? { slipsSince } : {}),
    });

    // Guard against user locking while network request was in flight
    if (!isStoreUnlocked()) {
      emit({ isSyncing: false });
      return { ok: false, skipped: 'not_configured' };
    }

    // 3. Merge pulled records atomically, keeping newer updatedAt for entries
    const remainingOutbox = getAllOutbox();
    const pendingEntryIds = new Set(
      remainingOutbox.filter((r) => r.table === 'entries').map((r) => r.rowId)
    );
    const pendingCategoryNames = new Set(
      remainingOutbox.filter((r) => r.table === 'categories').map((r) => r.rowId)
    );
    const pendingRecurringIds = new Set(
      remainingOutbox.filter((r) => r.table === 'recurring').map((r) => r.rowId)
    );

    const incomingEntries = pullRes.data.entries ?? [];
    const entriesToPut: Entry[] = [];
    for (const incoming of incomingEntries) {
      if (!incoming) continue;
      const existing = getEntryById(incoming.id);

      if (
        pendingEntryIds.has(incoming.id) &&
        existing?.updatedAt &&
        (!incoming.updatedAt || compareIso(incoming.updatedAt, existing.updatedAt) <= 0)
      ) {
        continue;
      }

      if (
        !existing ||
        !existing.updatedAt ||
        !incoming.updatedAt ||
        compareIso(incoming.updatedAt, existing.updatedAt) >= 0
      ) {
        entriesToPut.push(incoming);
      }
    }

    let categoriesToReplace: Category[] | null = null;
    if (Array.isArray(pullRes.data.categories) && pullRes.data.categories.length > 0) {
      const merged = new Map<string, Category>();
      for (const existing of getAllCategories()) merged.set(existing.name, existing);
      for (const cat of pullRes.data.categories) {
        if (!pendingCategoryNames.has(cat.name)) {
          merged.set(cat.name, cat);
        }
      }
      categoriesToReplace = Array.from(merged.values());
    }

    let recurringToReplace: RecurringRule[] | null = null;
    if (Array.isArray(pullRes.data.recurring) && pullRes.data.recurring.length > 0) {
      const merged = new Map<string, RecurringRule>();
      for (const existing of getAllRecurring()) merged.set(existing.id, existing);
      for (const rule of pullRes.data.recurring) {
        if (!pendingRecurringIds.has(rule.id)) {
          merged.set(rule.id, rule);
        }
      }
      recurringToReplace = Array.from(merged.values());
    }

    const metaUpdates: MetaRecord[] = [
      { key: 'lastServerTime', value: pullRes.serverTime },
      { key: 'lastSyncedAt', value: new Date().toISOString() },
    ];
    if (needsSchemaResync) {
      metaUpdates.push({ key: 'syncSchemaVersion', value: String(SYNC_SCHEMA_VERSION) });
    }

    await applyPulledData({
      entriesToPut,
      categoriesToReplace,
      recurringToReplace,
      metaUpdates,
    });

    // 4. Merge slips from pull response, or fall back to listSlips on older backends
    if (isStoreUnlocked()) {
      if (Array.isArray(pullRes.data.slips)) {
        await mergePulledSlips(pullRes.data.slips, pullRes.serverTime);
      } else {
        try {
          const slipsRes = await post('listSlips', slipsSince ? { since: slipsSince } : {});
          await mergePulledSlips(slipsRes.data.slips ?? [], slipsRes.serverTime);
        } catch (slipErr) {
          // Older backend deployment without listSlips shouldn't break entries sync
          if (!(slipErr instanceof ApiError && slipErr.code === 'UNKNOWN_ACTION')) {
            throw slipErr;
          }
        }
      }
    }

    lastSyncSuccessAt = Date.now();
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.debug(`[sync] total ${Math.round(performance.now() - syncStartedAt)}ms`);
    }

    emit({
      isSyncing: false,
      lastError: null,
      consecutiveFailures: 0,
      nextRetryAt: null,
    });

    for (const listener of syncSuccessListeners) {
      try {
        listener();
      } catch {
        // Never break sync return on subscriber error
      }
    }

    return {
      ok: true,
      pushedCount,
      pulledEntries: incomingEntries.length,
    };
  } catch (err) {
    const message =
      err instanceof ApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Sync failed';

    const failures = snapshot.consecutiveFailures + 1;
    const delayMs = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
    const nextRetryAt = isOnline() ? Date.now() + delayMs : null;

    emit({
      isSyncing: false,
      lastError: message,
      consecutiveFailures: failures,
      nextRetryAt,
    });

    if (isOnline() && isStoreUnlocked() && getRuntimeCredentials()) {
      clearRetryTimer();
      retryTimerId = window.setTimeout(() => {
        retryTimerId = null;
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void sync();
        }
      }, delayMs);
    }

    return { ok: false, error: message };
  }
}

export function sync(): Promise<SyncRunResult> {
  if (inFlightPromise) {
    rerunRequested = true;
    return inFlightPromise;
  }

  inFlightPromise = runSyncOnce().finally(() => {
    inFlightPromise = null;
    if (
      rerunRequested &&
      snapshot.lastError === null &&
      isOnline() &&
      isStoreUnlocked() &&
      getRuntimeCredentials()
    ) {
      rerunRequested = false;
      void sync();
    } else {
      rerunRequested = false;
    }
  });

  return inFlightPromise;
}
