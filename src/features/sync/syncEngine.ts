import { ApiError, getStoredCredentials, post } from '@/lib/api';
import { db } from '@/lib/db';
import type { CategoryUpsertInput, Entry, RecurringRule } from '@/lib/types';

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
let inFlightPromise: Promise<SyncRunResult> | null = null;
let rerunRequested = false;
let retryTimerId: number | null = null;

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

async function runSyncOnce(): Promise<SyncRunResult> {
  if (!getStoredCredentials()) {
    return { ok: false, skipped: 'not_configured' };
  }

  if (!isOnline()) {
    return { ok: false, skipped: 'offline' };
  }

  clearRetryTimer();
  emit({ isSyncing: true, nextRetryAt: null });

  try {
    // 1. Snapshot and push all current outbox rows in one batchUpsert
    const outboxRows = await db.outbox.orderBy('seq').toArray();
    const sentSeqs: number[] = [];
    const entryIdSet = new Set<string>();
    const categoryRenameMap = new Map<string, string | undefined>();
    const recurringIdSet = new Set<string>();

    for (const row of outboxRows) {
      if (typeof row.seq === 'number') {
        sentSeqs.push(row.seq);
      }
      if (row.table === 'entries') {
        entryIdSet.add(row.rowId);
      } else if (row.table === 'categories') {
        // Preserve earliest prevName if a category was renamed then edited again
        if (!categoryRenameMap.has(row.rowId) || row.prevName) {
          categoryRenameMap.set(row.rowId, row.prevName);
        }
      } else if (row.table === 'recurring') {
        recurringIdSet.add(row.rowId);
      }
    }

    const [entryRecords, categoryRecords, recurringRecords] = await Promise.all([
      entryIdSet.size > 0 ? db.entries.bulkGet(Array.from(entryIdSet)) : Promise.resolve([]),
      categoryRenameMap.size > 0
        ? db.categories.bulkGet(Array.from(categoryRenameMap.keys()))
        : Promise.resolve([]),
      recurringIdSet.size > 0
        ? db.recurring.bulkGet(Array.from(recurringIdSet))
        : Promise.resolve([]),
    ]);

    const entriesToPush: Entry[] = [];
    for (const item of entryRecords) {
      if (item !== undefined) entriesToPush.push(item);
    }

    const categoriesToPush: CategoryUpsertInput[] = [];
    for (const cat of categoryRecords) {
      if (cat === undefined) continue;
      const prevName = categoryRenameMap.get(cat.name);
      categoriesToPush.push(prevName ? { ...cat, prevName } : cat);
    }

    const recurringToPush: RecurringRule[] = [];
    for (const item of recurringRecords) {
      if (item !== undefined) recurringToPush.push(item);
    }

    const pushedCount =
      entriesToPush.length + categoriesToPush.length + recurringToPush.length;

    if (pushedCount > 0) {
      await post('batchUpsert', {
        entries: entriesToPush,
        categories: categoriesToPush,
        recurring: recurringToPush,
      });
    }

    if (sentSeqs.length > 0) {
      await db.outbox.bulkDelete(sentSeqs);
    }

    // 2. One-time full resync migration when syncSchemaVersion < 2
    const schemaMeta = await db.meta.get('syncSchemaVersion');
    const currentSchema = Number(schemaMeta?.value ?? '0');
    const needsSchemaResync = !Number.isFinite(currentSchema) || currentSchema < SYNC_SCHEMA_VERSION;
    if (needsSchemaResync) {
      await db.meta.delete('lastServerTime');
    }

    // Pull server updates with a 5-minute overlap window (idempotent LWW merge)
    const lastServerMeta = needsSchemaResync ? undefined : await db.meta.get('lastServerTime');
    const rawLastServerTime = lastServerMeta?.value?.trim() || '';
    let since: string | undefined;
    if (rawLastServerTime) {
      const parsedMs = Date.parse(rawLastServerTime);
      since = Number.isFinite(parsedMs)
        ? new Date(Math.max(0, parsedMs - PULL_OVERLAP_MS)).toISOString()
        : rawLastServerTime;
    }
    const pullRes = await post('pull', since ? { since } : {});

    // 3. Merge pulled records atomically, keeping newer updatedAt for entries
    await db.transaction(
      'rw',
      [db.entries, db.categories, db.recurring, db.outbox, db.meta],
      async () => {
        const remainingOutbox = await db.outbox.toArray();
        const pendingEntryIds = new Set(
          remainingOutbox
            .filter((r) => r.table === 'entries')
            .map((r) => r.rowId)
        );
        const pendingCategoryNames = new Set(
          remainingOutbox
            .filter((r) => r.table === 'categories')
            .map((r) => r.rowId)
        );
        const pendingRecurringIds = new Set(
          remainingOutbox
            .filter((r) => r.table === 'recurring')
            .map((r) => r.rowId)
        );

        const incomingEntries = pullRes.data.entries ?? [];
        if (incomingEntries.length > 0) {
          const existingList = await db.entries.bulkGet(incomingEntries.map((e) => e.id));
          const toPut: Entry[] = [];

          for (let i = 0; i < incomingEntries.length; i++) {
            const incoming = incomingEntries[i];
            if (!incoming) continue;
            const existing = existingList[i];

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
              toPut.push(incoming);
            }
          }

          if (toPut.length > 0) {
            await db.entries.bulkPut(toPut);
          }
        }

        const incomingCategories = (pullRes.data.categories ?? []).filter(
          (cat) => !pendingCategoryNames.has(cat.name)
        );
        if (incomingCategories.length > 0) {
          await db.categories.bulkPut(incomingCategories);
        }

        const incomingRecurring = (pullRes.data.recurring ?? []).filter(
          (rule) => !pendingRecurringIds.has(rule.id)
        );
        if (incomingRecurring.length > 0) {
          await db.recurring.bulkPut(incomingRecurring);
        }

        const metaUpdates = [
          { key: 'lastServerTime', value: pullRes.serverTime },
          { key: 'lastSyncedAt', value: new Date().toISOString() },
        ];
        if (needsSchemaResync) {
          metaUpdates.push({ key: 'syncSchemaVersion', value: String(SYNC_SCHEMA_VERSION) });
        }
        await db.meta.bulkPut(metaUpdates);
      }
    );

    emit({
      isSyncing: false,
      lastError: null,
      consecutiveFailures: 0,
      nextRetryAt: null,
    });

    return {
      ok: true,
      pushedCount,
      pulledEntries: pullRes.data.entries?.length ?? 0,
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

    if (isOnline() && getStoredCredentials()) {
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

/**
 * Single-flight sync: never runs two syncs concurrently.
 * If called while already running, schedules one follow-up pass upon completion.
 */
export function sync(): Promise<SyncRunResult> {
  if (inFlightPromise) {
    rerunRequested = true;
    return inFlightPromise;
  }

  inFlightPromise = runSyncOnce().finally(() => {
    inFlightPromise = null;
    if (rerunRequested && snapshot.lastError === null && isOnline() && getStoredCredentials()) {
      rerunRequested = false;
      void sync();
    } else {
      rerunRequested = false;
    }
  });

  return inFlightPromise;
}
