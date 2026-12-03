import { useSyncExternalStore } from 'react';
import { api, ApiError } from '@/lib/api';
import { sha256HexBytes } from '@/lib/crypto';
import {
  cacheSlipBytesLocal,
  evictSlipBytesLocal,
  getSlipById,
  isSlipCachedLocal,
  isStoreUnlocked,
  readSlipBytesLocal,
  registerLockCleanup,
} from '@/lib/db';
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
  error?: string;
}

export interface EnqueueOptions {
  thenDownload?: boolean;
  thenOpen?: boolean;
}

const IDLE_STATE: SlipFetchRowState = Object.freeze({
  status: 'idle',
  thenDownload: false,
  thenOpen: false,
});

interface QueueItem {
  slipId: string;
  thenDownload: boolean;
  thenOpen: boolean;
}

type QueueListener = () => void;

const listeners = new Set<QueueListener>();
const queue: QueueItem[] = [];
const rowStates = new Map<string, SlipFetchRowState>();
let activeItem: QueueItem | null = null;
let processing = false;
let generation = 0; // Incremented on lock/clear so stale in-flight fetches are ignored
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

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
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
  rowStates.set(slip.id, { status: 'done', thenDownload: false, thenOpen: false });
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

      const item = queue.shift()!;
      activeItem = item;
      rowStates.set(item.slipId, {
        status: 'downloading',
        thenDownload: item.thenDownload,
        thenOpen: item.thenOpen,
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
          // Went offline before fetch: put back at front to resume on online
          queue.unshift(item);
          activeItem = null;
          rowStates.set(item.slipId, {
            status: 'queued',
            thenDownload: item.thenDownload,
            thenOpen: item.thenOpen,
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
        if (typeof res.data.size === 'number' && res.data.size > 0 && res.data.size !== buf.byteLength) {
          throw new Error('File size mismatch');
        }

        const hash = await sha256HexBytes(buf);
        if (myGen !== generation || !isStoreUnlocked()) break;

        if (hash !== slip.sha256.toLowerCase()) {
          throw new Error('Integrity check failed');
        }

        await cacheSlipBytesLocal(slip.id, buf);
        if (myGen !== generation || !isStoreUnlocked()) break;

        // Check flags from activeItem (may have been upgraded to thenDownload/thenOpen while in flight)
        const shouldDownload = item.thenDownload;
        const shouldOpen = item.thenOpen;
        activeItem = null;

        rowStates.set(slip.id, {
          status: 'done',
          thenDownload: false,
          thenOpen: false,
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

        // If connection dropped mid-flight, re-queue at front so it auto-resumes when online
        if (!isOnline() && err instanceof ApiError && err.code === 'NETWORK_ERROR') {
          queue.unshift(item);
          activeItem = null;
          rowStates.set(item.slipId, {
            status: 'queued',
            thenDownload: item.thenDownload,
            thenOpen: item.thenOpen,
          });
          emit();
          break;
        }

        activeItem = null;
        rowStates.set(item.slipId, {
          status: 'failed',
          thenDownload: false,
          thenOpen: false,
          error: shortErrorMessage(err),
        });
        emit();
        // Continue with next queued item — a single failure never blocks the queue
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
 * Enqueues a slip fetch (offline-cache, download, or open).
 * - Deduplicates by slipId (at most once in the queue).
 * - If already cached locally and `thenDownload`/`thenOpen` is requested, serves instantly with no network call.
 * - If already queued or downloading, upgrades `thenDownload`/`thenOpen` ("download when ready") without duplicating.
 * - If offline, keeps the item queued and resumes automatically when the `online` event fires.
 */
export function enqueue(slipId: string, options: EnqueueOptions = {}): void {
  if (!isStoreUnlocked()) return;
  const thenDownload = Boolean(options.thenDownload);
  const thenOpen = Boolean(options.thenOpen);

  // 1. Already downloading -> upgrade "download/open when ready" flags, no duplicate fetch
  if (activeItem && activeItem.slipId === slipId) {
    const changed =
      (thenDownload && !activeItem.thenDownload) ||
      (thenOpen && !activeItem.thenOpen);
    if (changed) {
      activeItem.thenDownload = activeItem.thenDownload || thenDownload;
      activeItem.thenOpen = activeItem.thenOpen || thenOpen;
      rowStates.set(slipId, {
        status: 'downloading',
        thenDownload: activeItem.thenDownload,
        thenOpen: activeItem.thenOpen,
      });
      emit();
    }
    return;
  }

  // 2. Already queued -> upgrade flags if needed, no duplicate entry
  const existingQueued = queue.find((q) => q.slipId === slipId);
  if (existingQueued) {
    const changed =
      (thenDownload && !existingQueued.thenDownload) ||
      (thenOpen && !existingQueued.thenOpen);
    if (changed) {
      existingQueued.thenDownload = existingQueued.thenDownload || thenDownload;
      existingQueued.thenOpen = existingQueued.thenOpen || thenOpen;
      rowStates.set(slipId, {
        status: 'queued',
        thenDownload: existingQueued.thenDownload,
        thenOpen: existingQueued.thenOpen,
      });
      emit();
    }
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
      queue.push({ slipId, thenDownload, thenOpen });
      rowStates.set(slipId, { status: 'queued', thenDownload, thenOpen });
      emit();
      void processQueue();
    })();
    return;
  }

  // 4. Synchronous FIFO enqueue for uncached slips (preserves strict tap order even on rapid taps)
  queue.push({ slipId, thenDownload, thenOpen });
  rowStates.set(slipId, {
    status: 'queued',
    thenDownload,
    thenOpen,
  });
  emit();

  void processQueue();
}

/**
 * Cancels a queued slip (no-op if currently downloading or not queued).
 */
export function cancel(slipId: string): boolean {
  const idx = queue.findIndex((q) => q.slipId === slipId);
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
