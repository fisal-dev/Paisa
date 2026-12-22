import { useSyncExternalStore } from 'react';
import { api, ApiError } from '@/lib/api';
import { sha256HexBytes } from '@/lib/crypto';
import {
  cacheSlipBytesLocal,
  evictSlipBytesLocal,
  getAllSlips,
  getSlipById,
  isSlipCachedLocal,
  isStoreUnlocked,
  readSlipBytesLocal,
  registerLockCleanup,
} from '@/lib/db';
import { isDemo } from '@/lib/demo';
import type { Slip } from '@/lib/types';
import {
  base64ToArrayBuffer,
  createTrackedSlipBlobUrl,
  MAX_SLIP_SIZE_BYTES,
  revokeTrackedSlipBlobUrl,
} from './slipUtils';

export type SlipFetchStatus = 'idle' | 'queued' | 'downloading' | 'done' | 'failed';

export interface SlipFetchRowState {
  status: SlipFetchStatus;
  thenDownload: boolean;
  thenOpen: boolean;
  background: boolean;
  error?: string;
}

export interface EnqueueOptions {
  thenDownload?: boolean;
  thenOpen?: boolean;
  background?: boolean;
}

const PRE_SAVE_STORAGE_KEY = 'paisa.preSaveSlips';
const BG_START_DELAY_MS = 1_500;
const BG_LATEST_COUNT = 3;

const IDLE_STATE: SlipFetchRowState = Object.freeze({
  status: 'idle',
  thenDownload: false,
  thenOpen: false,
  background: false,
});

interface QueueItem {
  slipId: string;
  thenDownload: boolean;
  thenOpen: boolean;
  background: boolean;
}

type QueueListener = () => void;

const listeners = new Set<QueueListener>();
const queue: QueueItem[] = [];
const rowStates = new Map<string, SlipFetchRowState>();
const backgroundFailedSession = new Set<string>();
let activeItem: QueueItem | null = null;
let processing = false;
let generation = 0; // Incremented on lock/clear so stale in-flight fetches are ignored
let bgDelayTimerId: number | null = null;
let snapshot: ReadonlyMap<string, SlipFetchRowState> = new Map();

function emit(): void {
  snapshot = new Map(rowStates);
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSlipFetchQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSlipFetchStatesSnapshot(): ReadonlyMap<string, SlipFetchRowState> {
  return snapshot;
}

export function getState(slipId: string): SlipFetchRowState {
  return snapshot.get(slipId) ?? IDLE_STATE;
}

export function useSlipFetchStates(): ReadonlyMap<string, SlipFetchRowState> {
  return useSyncExternalStore(
    subscribeSlipFetchQueue,
    getSlipFetchStatesSnapshot,
    getSlipFetchStatesSnapshot
  );
}

export function useSlipFetchState(slipId: string): SlipFetchRowState {
  const states = useSlipFetchStates();
  return states.get(slipId) ?? IDLE_STATE;
}

let demoPreSave = true;

/** Device-local preference (not synced to Sheet). Default ON. */
export function getPreSaveSlipsEnabled(): boolean {
  if (isDemo) return demoPreSave;
  try {
    return localStorage.getItem(PRE_SAVE_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setPreSaveSlipsEnabled(enabled: boolean): void {
  try {
    if (isDemo) demoPreSave = enabled;
    else localStorage.setItem(PRE_SAVE_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
  if (!enabled) {
    dropPendingBackgroundItems();
  }
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

function canRunBackground(): boolean {
  return isStoreUnlocked() && isOnline() && getPreSaveSlipsEnabled() && !isSaveDataEnabled();
}

function clearBgDelayTimer(): void {
  if (bgDelayTimerId !== null) {
    window.clearTimeout(bgDelayTimerId);
    bgDelayTimerId = null;
  }
}

function dropPendingBackgroundItems(): void {
  clearBgDelayTimer();
  let changed = false;
  for (let i = queue.length - 1; i >= 0; i--) {
    const item = queue[i]!;
    if (item.background) {
      queue.splice(i, 1);
      if (rowStates.get(item.slipId)?.background) {
        rowStates.delete(item.slipId);
      }
      changed = true;
    }
  }
  if (changed) emit();
}

/** Inserts a user-initiated item ahead of all pending background items, preserving FIFO among user items. */
function insertUserItem(item: QueueItem): void {
  const firstBgIdx = queue.findIndex((q) => q.background);
  if (firstBgIdx === -1) {
    queue.push(item);
  } else {
    queue.splice(firstBgIdx, 0, item);
  }
}

function triggerBrowserDownload(buffer: ArrayBuffer, fileName: string): void {
  const url = createTrackedSlipBlobUrl(buffer);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'salary-slip.pdf';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    revokeTrackedSlipBlobUrl(url);
  }, 1500);
}

function triggerBrowserOpen(buffer: ArrayBuffer): void {
  const url = createTrackedSlipBlobUrl(buffer);
  window.open(url, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => {
    revokeTrackedSlipBlobUrl(url);
  }, 60_000);
}

function shortErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'NOT_FOUND') return 'File not found on Drive';
    if (err.code === 'TIMEOUT') return 'Request timed out';
    if (err.code === 'NETWORK_ERROR') return 'Network error';
    return err.message || 'Download failed';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Download failed';
}

async function tryServeFromLocalCache(
  slip: Slip,
  options: EnqueueOptions,
  myGen: number
): Promise<boolean> {
  if (!isStoreUnlocked() || myGen !== generation) return false;
  const cached = await readSlipBytesLocal(slip.id);
  if (!cached || !isStoreUnlocked() || myGen !== generation) return false;

  const hash = await sha256HexBytes(cached);
  if (hash !== slip.sha256.toLowerCase()) {
    await evictSlipBytesLocal(slip.id);
    return false;
  }

  if (options.thenDownload) {
    triggerBrowserDownload(cached, slip.fileName);
  }
  if (options.thenOpen) {
    triggerBrowserOpen(cached);
  }
  rowStates.set(slip.id, {
    status: 'done',
    thenDownload: false,
    thenOpen: false,
    background: false,
  });
  emit();
  return true;
}

async function processQueue(): Promise<void> {
  if (processing) return;
  if (!isOnline() || !isStoreUnlocked()) return;

  processing = true;
  const myGen = generation;

  try {
    while (queue.length > 0) {
      if (myGen !== generation || !isStoreUnlocked()) break;
      if (!isOnline()) break;

      const nextPeek = queue[0]!;
      if (nextPeek.background && !canRunBackground()) {
        dropPendingBackgroundItems();
        break;
      }

      const item = queue.shift()!;
      activeItem = item;
      rowStates.set(item.slipId, {
        status: 'downloading',
        thenDownload: item.thenDownload,
        thenOpen: item.thenOpen,
        background: item.background,
      });
      emit();

      try {
        const slip = getSlipById(item.slipId);
        if (!slip || slip.deleted) {
          throw new Error('Slip not found');
        }

        // Fast path: if already cached & valid, serve immediately without network
        const servedLocally = await tryServeFromLocalCache(
          slip,
          { thenDownload: item.thenDownload, thenOpen: item.thenOpen },
          myGen
        );
        if (servedLocally) {
          activeItem = null;
          continue;
        }

        if (!isOnline()) {
          if (item.background) {
            rowStates.delete(item.slipId);
            activeItem = null;
            emit();
            break;
          }
          insertUserItem(item);
          activeItem = null;
          rowStates.set(item.slipId, {
            status: 'queued',
            thenDownload: item.thenDownload,
            thenOpen: item.thenOpen,
            background: false,
          });
          emit();
          break;
        }

        const res = await api.getSlip({ id: slip.id });
        if (myGen !== generation || !isStoreUnlocked()) break;

        const buf = base64ToArrayBuffer(res.data.dataBase64);
        if (buf.byteLength === 0 || buf.byteLength > MAX_SLIP_SIZE_BYTES) {
          throw new Error('Invalid PDF size');
        }
        if (
          typeof res.data.size === 'number' &&
          res.data.size > 0 &&
          res.data.size !== buf.byteLength
        ) {
          throw new Error('File size mismatch');
        }

        const hash = await sha256HexBytes(buf);
        if (myGen !== generation || !isStoreUnlocked()) break;

        if (hash !== slip.sha256.toLowerCase()) {
          throw new Error('Integrity check failed');
        }

        await cacheSlipBytesLocal(slip.id, buf);
        if (myGen !== generation || !isStoreUnlocked()) break;

        // Read flags from item (may have been promoted from background to thenDownload/thenOpen while in flight)
        const shouldDownload = item.thenDownload;
        const shouldOpen = item.thenOpen;
        activeItem = null;

        rowStates.set(slip.id, {
          status: 'done',
          thenDownload: false,
          thenOpen: false,
          background: false,
        });
        emit();

        if (shouldDownload) {
          triggerBrowserDownload(buf, slip.fileName);
        }
        if (shouldOpen) {
          triggerBrowserOpen(buf);
        }
      } catch (err) {
        if (myGen !== generation || !isStoreUnlocked()) break;

        if (item.background) {
          // Background failure: silent, never retried again this session, never blocks user items
          backgroundFailedSession.add(item.slipId);
          activeItem = null;
          rowStates.delete(item.slipId);
          emit();
          continue;
        }

        // If connection dropped mid-flight for a user item, re-queue at front to auto-resume on online
        if (!isOnline() && err instanceof ApiError && err.code === 'NETWORK_ERROR') {
          queue.unshift(item);
          activeItem = null;
          rowStates.set(item.slipId, {
            status: 'queued',
            thenDownload: item.thenDownload,
            thenOpen: item.thenOpen,
            background: false,
          });
          emit();
          break;
        }

        activeItem = null;
        rowStates.set(item.slipId, {
          status: 'failed',
          thenDownload: false,
          thenOpen: false,
          background: false,
          error: shortErrorMessage(err),
        });
        emit();
      }
    }
  } finally {
    if (myGen === generation) {
      activeItem = null;
      processing = false;
    }
  }
}

/**
 * Enqueues a slip fetch (offline-cache, download, open, or low-priority background pre-save).
 * - Deduplicates by slipId (at most once in the queue).
 * - User-initiated items always jump ahead of pending background items.
 * - If a background fetch for the same slip is already in flight, upgrades it in place (no duplicate fetch).
 * - If already cached locally and `thenDownload`/`thenOpen` is requested, serves instantly with no network call.
 */
export function enqueue(slipId: string, options: EnqueueOptions = {}): void {
  if (!isStoreUnlocked()) return;
  const isBg = Boolean(options.background);
  const thenDownload = isBg ? false : Boolean(options.thenDownload);
  const thenOpen = isBg ? false : Boolean(options.thenOpen);

  if (isBg) {
    if (!canRunBackground()) return;
    if (backgroundFailedSession.has(slipId)) return;
    if (isSlipCachedLocal(slipId)) return;
    if (activeItem?.slipId === slipId || queue.some((q) => q.slipId === slipId)) return;
    const slip = getSlipById(slipId);
    if (!slip || slip.deleted) return;

    queue.push({ slipId, thenDownload: false, thenOpen: false, background: true });
    rowStates.set(slipId, {
      status: 'queued',
      thenDownload: false,
      thenOpen: false,
      background: true,
    });
    emit();
    void processQueue();
    return;
  }

  // User-initiated tap:
  // 1. Already downloading -> promote from background if needed & upgrade flags in place (no duplicate fetch)
  if (activeItem && activeItem.slipId === slipId) {
    const changed =
      activeItem.background ||
      (thenDownload && !activeItem.thenDownload) ||
      (thenOpen && !activeItem.thenOpen);
    if (changed) {
      activeItem.background = false;
      activeItem.thenDownload = activeItem.thenDownload || thenDownload;
      activeItem.thenOpen = activeItem.thenOpen || thenOpen;
      rowStates.set(slipId, {
        status: 'downloading',
        thenDownload: activeItem.thenDownload,
        thenOpen: activeItem.thenOpen,
        background: false,
      });
      emit();
    }
    return;
  }

  // 2. Already queued -> promote ahead of background items if it was a background entry, upgrade flags
  const existingIdx = queue.findIndex((q) => q.slipId === slipId);
  if (existingIdx !== -1) {
    const existing = queue[existingIdx]!;
    const wasBg = existing.background;
    existing.background = false;
    existing.thenDownload = existing.thenDownload || thenDownload;
    existing.thenOpen = existing.thenOpen || thenOpen;
    if (wasBg) {
      queue.splice(existingIdx, 1);
      insertUserItem(existing);
    }
    rowStates.set(slipId, {
      status: 'queued',
      thenDownload: existing.thenDownload,
      thenOpen: existing.thenOpen,
      background: false,
    });
    emit();
    void processQueue();
    return;
  }

  // 3. Instant local cache path when already cached (no network, no waiting behind other queued items)
  const slip = getSlipById(slipId);
  if (!slip || slip.deleted) return;

  if (isSlipCachedLocal(slipId)) {
    const myGen = generation;
    void (async () => {
      const served = await tryServeFromLocalCache(slip, { thenDownload, thenOpen }, myGen);
      if (served || myGen !== generation || !isStoreUnlocked()) return;
      if (activeItem?.slipId === slipId || queue.some((q) => q.slipId === slipId)) return;
      insertUserItem({ slipId, thenDownload, thenOpen, background: false });
      rowStates.set(slipId, { status: 'queued', thenDownload, thenOpen, background: false });
      emit();
      void processQueue();
    })();
    return;
  }

  // 4. Synchronous priority insert ahead of pending background items
  insertUserItem({ slipId, thenDownload, thenOpen, background: false });
  rowStates.set(slipId, {
    status: 'queued',
    thenDownload,
    thenOpen,
    background: false,
  });
  emit();

  void processQueue();
}

function compareSlipRecency(a: Slip, b: Slip): number {
  const m = a.month.localeCompare(b.month);
  if (m !== 0) return m;
  return a.receivedAt.localeCompare(b.receivedAt);
}

/**
 * Schedules background pre-save of the 3 newest active slips (by month desc, ties by receivedAt)
 * plus any email/share slip newer than the newest already-cached slip.
 * Waits 1.5 s after sync finishes and never starts while a user-initiated fetch is queued.
 */
export function scheduleBackgroundPreSave(): void {
  clearBgDelayTimer();
  if (!canRunBackground()) return;

  const myGen = generation;
  bgDelayTimerId = window.setTimeout(() => {
    bgDelayTimerId = null;
    if (myGen !== generation || !canRunBackground()) return;
    // Never start background pre-save while a user-initiated fetch is queued or active
    if (queue.some((q) => !q.background) || (activeItem && !activeItem.background)) {
      return;
    }

    const activeSlips = getAllSlips(); // already sorted newest-first & !deleted
    if (activeSlips.length === 0) return;

    const newestCached = activeSlips.find((s) => isSlipCachedLocal(s.id));
    const candidates: Slip[] = [];
    const seen = new Set<string>();

    // 1. Top 3 newest active slips
    for (const s of activeSlips.slice(0, BG_LATEST_COUNT)) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        candidates.push(s);
      }
    }

    // 2. Plus any email/share slip newer than the newest already-cached slip
    if (newestCached) {
      for (const s of activeSlips) {
        if (
          (s.source === 'email' || s.source === 'share') &&
          compareSlipRecency(s, newestCached) > 0 &&
          !seen.has(s.id)
        ) {
          seen.add(s.id);
          candidates.push(s);
        }
      }
    }

    for (const slip of candidates) {
      if (!isSlipCachedLocal(slip.id)) {
        enqueue(slip.id, { background: true });
      }
    }
  }, BG_START_DELAY_MS);
}

/**
 * Cancels a user-queued slip (no-op if currently downloading, background, or not queued).
 */
export function cancel(slipId: string): boolean {
  const idx = queue.findIndex((q) => q.slipId === slipId && !q.background);
  if (idx === -1) return false;
  queue.splice(idx, 1);
  rowStates.delete(slipId);
  emit();
  return true;
}

/**
 * Resets a row's queue state back to idle (e.g. when the user evicts the offline copy or deletes the slip).
 */
export function clearRowState(slipId: string): void {
  const idx = queue.findIndex((q) => q.slipId === slipId);
  if (idx !== -1) queue.splice(idx, 1);
  if (rowStates.delete(slipId)) {
    emit();
  }
}

/**
 * Clears the entire in-memory queue and resets all row states (called automatically on lock).
 */
export function clearSlipFetchQueue(): void {
  clearBgDelayTimer();
  generation += 1;
  queue.length = 0;
  activeItem = null;
  processing = false;
  if (rowStates.size > 0) {
    rowStates.clear();
    emit();
  }
}

registerLockCleanup(clearSlipFetchQueue);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (queue.length > 0 && isStoreUnlocked()) {
      void processQueue();
    }
  });
}
