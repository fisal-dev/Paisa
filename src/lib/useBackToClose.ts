import { useEffect, useId, useRef } from 'react';
import { registerLockCleanup } from '@/lib/db';

interface OverlayEntry {
  id: string;
  onCloseRef: { current: () => void };
}

const overlayStack: OverlayEntry[] = [];
const pendingPopTimers = new Map<string, number>();
const closedByPopstate = new Set<string>();
let suppressNextPopCount = 0;
let listenerAttached = false;

function handlePopState(): void {
  if (suppressNextPopCount > 0) {
    suppressNextPopCount -= 1;
    return;
  }

  const top = overlayStack[overlayStack.length - 1];
  if (!top) return;

  const currentOverlayId =
    window.history.state && typeof window.history.state === 'object'
      ? (window.history.state as { paisaOverlay?: unknown }).paisaOverlay
      : undefined;

  // If history moved off the top overlay's entry, close ONLY the top overlay
  if (currentOverlayId !== top.id) {
    overlayStack.pop();
    const pendingTimer = pendingPopTimers.get(top.id);
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
      pendingPopTimers.delete(top.id);
    }
    closedByPopstate.add(top.id);
    top.onCloseRef.current();
  }
}

function ensurePopstateListener(): void {
  if (listenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handlePopState);
  listenerAttached = true;
}

/**
 * Called on app lock: closes all open overlays and pops their history entries
 * in one `history.go(-n)` step without leaving stale overlay entries or leaving the route.
 */
function clearAllOverlaysOnLock(): void {
  for (const timerId of pendingPopTimers.values()) {
    window.clearTimeout(timerId);
  }
  pendingPopTimers.clear();

  const count = overlayStack.length;
  if (count === 0) return;

  const entries = overlayStack.splice(0, count);
  for (const entry of entries) {
    closedByPopstate.add(entry.id);
    try {
      entry.onCloseRef.current();
    } catch {
      // Ignore errors during lock teardown
    }
  }

  if (typeof window !== 'undefined') {
    suppressNextPopCount += 1;
    window.history.go(-count);
  }
}

registerLockCleanup(clearAllOverlaysOnLock);

/**
 * Integrates any dismissible sheet/dialog with the browser / Android back button.
 * - Pushes a same-URL history entry on open (preserving existing router state).
 * - Back closes only the topmost open overlay.
 * - UI close (Close button, backdrop, Escape, Save) pops its own entry once.
 * - StrictMode double-effect safe and overlay-swap safe (reuses slot via replaceState).
 */
export function useBackToClose(open: boolean, onClose: () => void): void {
  const id = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    ensurePopstateListener();
    closedByPopstate.delete(id);

    // 1. StrictMode remount of the same overlay: cancel pending pop and reuse entry
    const ownPending = pendingPopTimers.get(id);
    if (ownPending !== undefined) {
      window.clearTimeout(ownPending);
      pendingPopTimers.delete(id);
      if (!overlayStack.some((e) => e.id === id)) {
        overlayStack.push({ id, onCloseRef });
      }
    } else if (!overlayStack.some((e) => e.id === id)) {
      // 2. Same-tick overlay-to-overlay swap (e.g. Slip actions -> Edit month):
      //    cancel the closing overlay's deferred history.back() and replaceState in place!
      const swapKey = pendingPopTimers.keys().next().value as string | undefined;
      if (swapKey !== undefined) {
        const swapTimer = pendingPopTimers.get(swapKey);
        if (swapTimer !== undefined) window.clearTimeout(swapTimer);
        pendingPopTimers.delete(swapKey);
        const swapIdx = overlayStack.findIndex((e) => e.id === swapKey);
        if (swapIdx !== -1) overlayStack.splice(swapIdx, 1);

        overlayStack.push({ id, onCloseRef });
        const prevState =
          window.history.state && typeof window.history.state === 'object'
            ? (window.history.state as Record<string, unknown>)
            : {};
        window.history.replaceState({ ...prevState, paisaOverlay: id }, '');
      } else {
        // 3. Fresh overlay open (or stacked on top of an existing open overlay)
        overlayStack.push({ id, onCloseRef });
        const prevState =
          window.history.state && typeof window.history.state === 'object'
            ? (window.history.state as Record<string, unknown>)
            : {};
        window.history.pushState({ ...prevState, paisaOverlay: id }, '');
      }
    }

    return () => {
      // If already closed by popstate or lock cleanup, no history.back() needed
      if (closedByPopstate.delete(id)) {
        const idx = overlayStack.findIndex((e) => e.id === id);
        if (idx !== -1) overlayStack.splice(idx, 1);
        return;
      }

      // Defer history.back() by 0 ms so StrictMode remounts or same-tick overlay swaps
      // can cancel/reuse the history slot cleanly with zero race condition.
      const timerId = window.setTimeout(() => {
        pendingPopTimers.delete(id);
        const idx = overlayStack.findIndex((e) => e.id === id);
        if (idx === -1) return;
        overlayStack.splice(idx, 1);
        suppressNextPopCount += 1;
        window.history.back();
      }, 0);
      pendingPopTimers.set(id, timerId);
    };
  }, [open, id]);
}
