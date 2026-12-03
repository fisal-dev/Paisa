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
// Backoff schedule: 5s, 15s, 45s, 2m, 5m (cap)
export const BACKOFF_SCHEDULE_MS = [5_000, 15_000, 45_000, 120_000, 300_000] as const;
const BACKOFF_JITTER_RATIO = 0.15; // +/- 15% jitter
const DATA_VERSION_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes
const PULL_OVERLAP_MS = 5 * 60 * 1000; // 5-minute overlap window to close server read/write races
const SYNC_SCHEMA_VERSION = 2;

export type SyncErrorKind = 'timeout' | 'error';

export interface SyncEngineSnapshot {
  isSyncing: boolean;
  lastError: string | null;
  lastErrorKind: SyncErrorKind | null;
  consecutiveFailures: number;
  nextRetryAt: number | null;
}

export interface SyncOptions {
  /** Manual refresh / user tap: bypasses `knownVersion` short-circuit. */
  manual?: boolean;
}

export interface SyncRunResult {
  ok: boolean;
  skipped?: 'not_configured' | 'offline';
  pushedCount?: number;
  pulledEntries?: number;
  unchanged?: boolean;
  error?: string;
  errorKind?: SyncErrorKind;
}

type SyncListener = () => void;

let snapshot: SyncEngineSnapshot = {
  isSyncing: false,
  lastError: null,
  lastErrorKind: null,
  consecutiveFailures: 0,
  nextRetryAt: null,
};

const listeners = new Set<SyncListener>();
const syncSuccessListeners = new Set<SyncListener>();
let inFlightPromise: Promise<SyncRunResult> | null = null;
let rerunRequested = false;
let rerunManual = false;
let retryTimerId: number | null = null;
let lastSyncSuccessAt = 0;

export function computeBackoffDelayMs(consecutiveFailures: number): number {
  const idx = Math.max(0, Math.min(consecutiveFailures - 1, BACKOFF_SCHEDULE_MS.length - 1));
  const base = BACKOFF_SCHEDULE_MS[idx]!;
  const jitter = Math.round(base * (Math.random() * (BACKOFF_JITTER_RATIO * 2) - BACKOFF_JITTER_RATIO));
  return Math.max(1_000, base + jitter);
}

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
  rerunManual = false;
  lastSyncSuccessAt = 0;
  emit({
    isSyncing: false,
    lastError: null,
    lastErrorKind: null,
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

async function runSyncOnce(options?: SyncOptions): Promise<SyncRunResult> {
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
    let pushedAny = false;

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
        pushedAny = true;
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
            pushedAny = true;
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
            pushedAny = true;
            await applyPulledSlips({
              slipsToPut: [updRes.data.slip],
              metaUpdates: [],
            });
            if (typeof sRow.seq === 'number') await deleteOutboxSeqs([sRow.seq]);
          }
        } else if (sRow.table === 'slipDelete') {
          try {
            await post('deleteSlip', { id: sRow.rowId });
            pushedAny = true;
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

      // Clear stored dataVersion on any push success so a stale version can never hide data
      if (pushedAny && isStoreUnlocked()) {
        await applyPulledData({
          entriesToPut: [],
          categoriesToReplace: null,
          recurringToReplace: null,
          metaUpdates: [
            { key: 'dataVersion', value: '' },
            { key: 'dataVersionAt', value: '' },
          ],
        });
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

    // Determine whether we can send `knownVersion` for the v9 short-circuit:
    // Never send when: outbox pushed in this run, manual refresh, schema resync,
    // app was closed > 10 min (lastSyncedAt > 10m), or stored dataVersion is > 10m old.
    const nowMs = Date.now();
    const storedDataVersion = (getMeta('dataVersion') ?? '').trim();
    const storedDataVersionAtMs = Date.parse(getMeta('dataVersionAt') ?? '');
    const storedLastSyncedAtMs = Date.parse(getMeta('lastSyncedAt') ?? '');
    const canSendKnownVersion =
      !pushedAny &&
      !options?.manual &&
      !needsSchemaResync &&
      storedDataVersion.length > 0 &&
      Number.isFinite(storedDataVersionAtMs) &&
      nowMs - storedDataVersionAtMs <= DATA_VERSION_MAX_AGE_MS &&
      Number.isFinite(storedLastSyncedAtMs) &&
      nowMs - storedLastSyncedAtMs <= DATA_VERSION_MAX_AGE_MS;

    const pullRes = await post('pull', {
      ...(since ? { since } : {}),
      includeSlips: true,
      ...(slipsSince ? { slipsSince } : {}),
      ...(canSendKnownVersion ? { knownVersion: storedDataVersion } : {}),
    });

    // Guard against user locking while network request was in flight
    if (!isStoreUnlocked()) {
      emit({ isSyncing: false });
      return { ok: false, skipped: 'not_configured' };
    }

    // 2b. Fast short-circuit when backend v9 confirms nothing changed
    if (pullRes.data.unchanged === true) {
      const unchangedMeta: MetaRecord[] = [
        { key: 'lastSyncedAt', value: new Date().toISOString() },
      ];
      if (typeof pullRes.data.dataVersion === 'string' && pullRes.data.dataVersion.trim()) {
        unchangedMeta.push({ key: 'dataVersion', value: pullRes.data.dataVersion.trim() });
      }
      await applyPulledData({
        entriesToPut: [],
        categoriesToReplace: null,
        recurringToReplace: null,
        metaUpdates: unchangedMeta,
      });

      lastSyncSuccessAt = Date.now();
      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console
        console.debug(`[sync] total ${Math.round(performance.now() - syncStartedAt)}ms (unchanged)`);
      }

      emit({
        isSyncing: false,
        lastError: null,
        lastErrorKind: null,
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
        pulledEntries: 0,
        unchanged: true,
      };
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

    const nowIso = new Date().toISOString();
    const metaUpdates: MetaRecord[] = [
      { key: 'lastServerTime', value: pullRes.serverTime },
      { key: 'lastSyncedAt', value: nowIso },
    ];
    if (typeof pullRes.data.dataVersion === 'string' && pullRes.data.dataVersion.trim()) {
      metaUpdates.push({ key: 'dataVersion', value: pullRes.data.dataVersion.trim() });
      metaUpdates.push({ key: 'dataVersionAt', value: nowIso });
    }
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
      lastErrorKind: null,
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
    const isTimeout = err instanceof ApiError && (err.isTimeout || err.code === 'TIMEOUT');
    const errorKind: SyncErrorKind = isTimeout ? 'timeout' : 'error';
    const message =
      err instanceof ApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Sync failed';

    const failures = snapshot.consecutiveFailures + 1;
    const delayMs = computeBackoffDelayMs(failures);
    const nextRetryAt = isOnline() ? Date.now() + delayMs : null;

    emit({
      isSyncing: false,
      lastError: message,
      lastErrorKind: errorKind,
      consecutiveFailures: failures,
      nextRetryAt,
    });

    if (isOnline() && isStoreUnlocked() && getRuntimeCredentials()) {
      clearRetryTimer();
      retryTimerId = window.setTimeout(() => {
        retryTimerId = null;
        if (
          !inFlightPromise &&
          (typeof document === 'undefined' || document.visibilityState === 'visible')
        ) {
          void sync();
        }
      }, delayMs);
    }

    return { ok: false, error: message, errorKind };
  }
}

export function sync(options?: SyncOptions): Promise<SyncRunResult> {
  if (inFlightPromise) {
    // Only coalesce a follow-up when local outbox writes arrived or manual refresh requested;
    // never pile up duplicate requests behind a slow/timed-out pull.
    if (options?.manual || (isStoreUnlocked() && getAllOutbox().length > 0)) {
      rerunRequested = true;
      if (options?.manual) rerunManual = true;
    }
    return inFlightPromise;
  }

  inFlightPromise = runSyncOnce(options).finally(() => {
    inFlightPromise = null;
    const shouldRerun = rerunRequested;
    const nextManual = rerunManual;
    rerunRequested = false;
    rerunManual = false;
    if (
      shouldRerun &&
      snapshot.lastError === null &&
      isOnline() &&
      isStoreUnlocked() &&
      getRuntimeCredentials()
    ) {
      void sync(nextManual ? { manual: true } : undefined);
    }
  });

  return inFlightPromise;
}
