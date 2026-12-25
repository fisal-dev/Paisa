import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Cloud,
  Download,
  ExternalLink,
  FileText,
  HardDrive,
  Loader2,
  Mail,
  MoreVertical,
  Plus,
  RotateCcw,
  Share2,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { Badge, Button, Card, cn, Portal } from '@/components/ui';
import { useLock } from '@/features/lock/LockContext';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { consumeSharedSlips } from '@/features/slips/shareTarget';
import {
  cancel as cancelSlipFetch,
  clearRowState as clearSlipFetchRowState,
  enqueue as enqueueSlipFetch,
  useSlipFetchStates,
} from '@/features/slips/slipFetchQueue';
import {
  buildSlipEntryNote,
  computeSlipDefaultEntryDate,
  findLinkedEntryForSlip,
  findSalaryCategoryName,
} from '@/features/slips/slipSalaryHelpers';
import {
  detectSlipMonth,
  findDuplicateSlip,
  formatFileSize,
  validatePdfFile,
} from '@/features/slips/slipUtils';
import { useSync } from '@/features/sync/SyncContext';
import { api, ApiError } from '@/lib/api';
import { formatMonthYear, getMonthShortName, isValidMonthKey } from '@/lib/dates';
import {
  createSlipId,
  deleteSlipLocal,
  evictSlipBytesLocal,
  saveSlipLocal,
  updateSlipEntryLinkLocal,
  updateSlipMonthLocal,
  useCachedSlipIds,
  useCategories,
  useEntries,
  useSlips,
} from '@/lib/db';
import { isDemo } from '@/lib/demo';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import type { Slip, SlipSource } from '@/lib/types';

const PdfViewerModal = lazy(() => import('@/features/slips/PdfViewerModal'));

interface PendingSlipItem {
  key: string;
  fileName: string;
  size: number;
  sha256: string;
  month: string;
  source: SlipSource;
  buffer: ArrayBuffer;
}

const PERSIST_ASKED_KEY = 'paisa.storagePersistAsked';
const TAP_MOVE_THRESHOLD_PX = 10;
const TAP_MAX_DURATION_MS = 500;
const SCROLL_COOLDOWN_MS = 250;
const OPEN_DEBOUNCE_MS = 1000;
const PRESS_VISUAL_DELAY_MS = 80;

function nowMs(): number {
  return Date.now();
}

interface RowPointerGesture {
  slipId: string;
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  cancelled: boolean;
}

function formatShortMonthYear(monthKey: string): string {
  const [year] = monthKey.split('-');
  return `${getMonthShortName(monthKey)} ${year ?? ''}`.trim();
}

function sourceLabel(source: SlipSource): string {
  if (source === 'share') return 'Shared';
  if (source === 'email') return 'Email';
  return 'Manual';
}

function requestPersistentStorageOnce(): void {
  if (isDemo) return;
  try {
    if (localStorage.getItem(PERSIST_ASKED_KEY) === '1') return;
    localStorage.setItem(PERSIST_ASKED_KEY, '1');
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist();
    }
  } catch {
    // Ignore storage API errors
  }
}

export function SlipsPage() {
  const slips = useSlips();
  const cachedIds = useCachedSlipIds();
  const fetchStates = useSlipFetchStates();
  const allEntries = useEntries();
  const allCategories = useCategories();
  const { status: lockStatus } = useLock();
  const { status: syncStatus, syncNow } = useSync();
  const { open: quickAddOpen, showToast, openQuickAddPrefilled, openEditEntry } = useQuickAdd();
  const [searchParams, setSearchParams] = useSearchParams();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const shareConsumedRef = useRef(false);
  const lastScrollAtRef = useRef(0);
  const lastOpenTriggeredAtRef = useRef(0);
  const pointerGestureRef = useRef<RowPointerGesture | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const viewerTriggerRef = useRef<HTMLElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [pressedSlipId, setPressedSlipId] = useState<string | null>(null);
  const [pendingQueue, setPendingQueue] = useState<PendingSlipItem[]>([]);
  const [savingQueue, setSavingQueue] = useState(false);
  const [checkingEmail, setCheckingEmail] = useState(false);

  const [menuSlip, setMenuSlip] = useState<Slip | null>(null);
  const [editMonthSlip, setEditMonthSlip] = useState<Slip | null>(null);
  const [editMonthValue, setEditMonthValue] = useState('');
  const [deleteSlipTarget, setDeleteSlipTarget] = useState<Slip | null>(null);
  const [viewingSlip, setViewingSlip] = useState<Slip | null>(null);
  const [viewerLoaded, setViewerLoaded] = useState(false);

  if (viewingSlip && !viewerLoaded) {
    setViewerLoaded(true);
  }

  const isOnline = syncStatus !== 'offline' && (typeof navigator === 'undefined' || navigator.onLine);
  const isConfigured = syncStatus !== 'not_configured';

  const confirmPresence = usePresence(pendingQueue.length > 0, 280);
  const menuPresence = usePresence(menuSlip !== null, 220);
  const editMonthPresence = usePresence(editMonthSlip !== null, 220);
  const deletePresence = usePresence(deleteSlipTarget !== null, 220);

  // Keep latest slip references for smooth exit animations (set on open)
  const [renderedMenuSlip, setRenderedMenuSlip] = useState<Slip | null>(null);
  const [renderedEditSlip, setRenderedEditSlip] = useState<Slip | null>(null);
  const [renderedDeleteSlip, setRenderedDeleteSlip] = useState<Slip | null>(null);

  // Group slips by year (newest first), sorted by month desc then receivedAt desc
  const groupedByYear = useMemo(() => {
    const groups = new Map<string, Slip[]>();
    for (const slip of slips) {
      const year = slip.month.slice(0, 4) || 'Other';
      const arr = groups.get(year);
      if (arr) {
        arr.push(slip);
      } else {
        groups.set(year, [slip]);
      }
    }
    return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [slips]);

  const handleIncomingBuffers = useCallback(
    async (
      items: readonly { fileName: string; mimeType: string; buffer: ArrayBuffer }[],
      source: SlipSource
    ) => {
      if (items.length === 0) return;

      const accepted: PendingSlipItem[] = [];
      const seenHashes = new Set<string>();
      const errors: string[] = [];
      const duplicates: string[] = [];

      for (const item of items) {
        const result = await validatePdfFile(item.fileName, item.mimeType, item.buffer);
        if (!result.ok) {
          errors.push(result.error);
          continue;
        }

        const existing = findDuplicateSlip(slips, result.sha256);
        if (existing) {
          duplicates.push(`Already saved (${formatShortMonthYear(existing.month)})`);
          continue;
        }

        if (seenHashes.has(result.sha256)) {
          continue;
        }
        seenHashes.add(result.sha256);

        accepted.push({
          key: `${result.sha256}-${Date.now()}-${accepted.length}`,
          fileName: item.fileName,
          size: result.size,
          sha256: result.sha256,
          month: detectSlipMonth(item.fileName),
          source,
          buffer: item.buffer,
        });
      }

      if (accepted.length > 0) {
        setPendingQueue((prev) => [...prev, ...accepted]);
      }

      if (duplicates.length > 0) {
        showToast(duplicates[0]!);
      } else if (errors.length > 0 && accepted.length === 0) {
        showToast(errors[0]!);
      } else if (errors.length > 0) {
        showToast(`${errors.length} file(s) skipped: ${errors[0]}`);
      }
    },
    [slips, showToast]
  );

  const handleFileList = useCallback(
    async (files: FileList | File[], source: SlipSource) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      const items = await Promise.all(
        list.map(async (f) => ({
          fileName: f.name || 'salary-slip.pdf',
          mimeType: f.type || 'application/pdf',
          buffer: await f.arrayBuffer(),
        }))
      );
      await handleIncomingBuffers(items, source);
    },
    [handleIncomingBuffers]
  );

  // Handle Share Target arrival (?shared=1)
  useEffect(() => {
    if (shareConsumedRef.current || searchParams.get('shared') !== '1') return;
    shareConsumedRef.current = true;
    void (async () => {
      const sharedFiles = await consumeSharedSlips();
      setSearchParams({}, { replace: true });
      if (sharedFiles.length > 0) {
        await handleIncomingBuffers(sharedFiles, 'share');
      }
    })();
  }, [searchParams, setSearchParams, handleIncomingBuffers]);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void handleFileList(files, 'manual');
    }
    e.target.value = '';
  };

  // Desktop drag-and-drop handlers
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      void handleFileList(files, 'manual');
    }
  };

  const handleUpdatePendingMonth = (key: string, month: string) => {
    setPendingQueue((prev) =>
      prev.map((item) => (item.key === key ? { ...item, month } : item))
    );
  };

  const handleRemovePendingItem = (key: string) => {
    setPendingQueue((prev) => prev.filter((item) => item.key !== key));
  };

  const handleSaveQueue = async () => {
    if (pendingQueue.length === 0 || savingQueue) return;

    const invalidMonth = pendingQueue.find((item) => !isValidMonthKey(item.month));
    if (invalidMonth) {
      showToast('Please select a valid month (YYYY-MM).');
      return;
    }

    setSavingQueue(true);
    try {
      const nowIso = new Date().toISOString();
      let savedCount = 0;

      for (const item of pendingQueue) {
        const slip: Slip = {
          id: createSlipId(),
          month: item.month,
          fileName: item.fileName,
          driveFileId: '',
          size: item.size,
          sha256: item.sha256,
          source: item.source,
          receivedAt: nowIso,
          updatedAt: nowIso,
          deleted: false,
        };
        await saveSlipLocal(slip, item.buffer);
        savedCount += 1;
      }

      setPendingQueue([]);
      requestPersistentStorageOnce();
      showToast(savedCount === 1 ? 'Salary slip saved' : `Saved ${savedCount} salary slips`);
    } catch {
      showToast('Could not save slip. Please try again.');
    } finally {
      setSavingQueue(false);
    }
  };

  const handleAddSalaryEntry = (slip: Slip) => {
    setMenuSlip(null);
    const linked = findLinkedEntryForSlip(slip, allEntries);
    if (linked) {
      openEditEntry(linked);
      return;
    }
    if (slip.entryId) {
      void updateSlipEntryLinkLocal(slip.id, '');
    }
    const salaryCategory = findSalaryCategoryName(allCategories);
    openQuickAddPrefilled({
      type: 'income',
      category: salaryCategory,
      date: computeSlipDefaultEntryDate(slip),
      note: buildSlipEntryNote(slip.month),
      sourceSlipId: slip.id,
    });
  };

  const closeMenuSheet = useCallback((restoreFocus = true) => {
    setMenuSlip(null);
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        menuTriggerRef.current?.focus();
      });
    }
  }, []);

  const closeConfirmSheet = useCallback(() => {
    if (!savingQueue) setPendingQueue([]);
  }, [savingQueue]);

  const closeEditMonthModal = useCallback(() => {
    setEditMonthSlip(null);
  }, []);

  const closeDeleteModal = useCallback(() => {
    setDeleteSlipTarget(null);
  }, []);

  const closeViewer = useCallback(() => {
    setViewingSlip(null);
    window.requestAnimationFrame(() => {
      viewerTriggerRef.current?.focus();
    });
  }, []);

  useBackToClose(pendingQueue.length > 0, closeConfirmSheet);
  useBackToClose(menuSlip !== null, () => closeMenuSheet(true));
  useBackToClose(editMonthSlip !== null, closeEditMonthModal);
  useBackToClose(deleteSlipTarget !== null, closeDeleteModal);

  // Close active Slips dialog on Escape
  useEffect(() => {
    const anyOpen =
      deleteSlipTarget !== null ||
      editMonthSlip !== null ||
      menuSlip !== null ||
      pendingQueue.length > 0;
    if (!anyOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (deleteSlipTarget !== null) {
        setDeleteSlipTarget(null);
      } else if (editMonthSlip !== null) {
        setEditMonthSlip(null);
      } else if (menuSlip !== null) {
        closeMenuSheet(true);
      } else if (pendingQueue.length > 0 && !savingQueue) {
        setPendingQueue([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteSlipTarget, editMonthSlip, menuSlip, pendingQueue.length, savingQueue, closeMenuSheet]);

  // Track recent scroll / touchmove timestamps for accidental-touch cooldown
  useEffect(() => {
    const markScrolled = () => {
      lastScrollAtRef.current = Date.now();
      if (pointerGestureRef.current) {
        pointerGestureRef.current.cancelled = true;
      }
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      setPressedSlipId(null);
    };

    window.addEventListener('scroll', markScrolled, { passive: true, capture: true });
    window.addEventListener('touchmove', markScrolled, { passive: true });
    return () => {
      window.removeEventListener('scroll', markScrolled, { capture: true });
      window.removeEventListener('touchmove', markScrolled);
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    };
  }, []);

  const isRowTapBlocked = useCallback((): boolean => {
    return (
      lockStatus !== 'unlocked' ||
      quickAddOpen ||
      viewingSlip !== null ||
      pendingQueue.length > 0 ||
      menuSlip !== null ||
      editMonthSlip !== null ||
      deleteSlipTarget !== null
    );
  }, [
    lockStatus,
    quickAddOpen,
    viewingSlip,
    pendingQueue.length,
    menuSlip,
    editMonthSlip,
    deleteSlipTarget,
  ]);

  const clearPressVisual = useCallback(() => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    setPressedSlipId(null);
  }, []);

  const handleRowPointerDown = (e: React.PointerEvent<HTMLButtonElement>, slipId: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearPressVisual();

    if (isRowTapBlocked() || nowMs() - lastScrollAtRef.current < SCROLL_COOLDOWN_MS) {
      pointerGestureRef.current = {
        slipId,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: nowMs(),
        cancelled: true,
      };
      return;
    }

    pointerGestureRef.current = {
      slipId,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: nowMs(),
      cancelled: false,
    };

    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      const g = pointerGestureRef.current;
      if (g && !g.cancelled && g.slipId === slipId) {
        setPressedSlipId(slipId);
      }
    }, PRESS_VISUAL_DELAY_MS);
  };

  const handleRowPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = pointerGestureRef.current;
    if (!g || g.cancelled || g.pointerId !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - g.startX, e.clientY - g.startY);
    if (dist >= TAP_MOVE_THRESHOLD_PX) {
      g.cancelled = true;
      clearPressVisual();
    }
  };

  const handleRowPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    clearPressVisual();
    const g = pointerGestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - g.startX, e.clientY - g.startY);
    const elapsed = nowMs() - g.startTime;
    if (dist >= TAP_MOVE_THRESHOLD_PX || elapsed >= TAP_MAX_DURATION_MS) {
      g.cancelled = true;
    }
  };

  const handleRowPointerCancel = () => {
    if (pointerGestureRef.current) {
      pointerGestureRef.current.cancelled = true;
    }
    clearPressVisual();
  };

  const handleRowMainClick = (e: React.MouseEvent<HTMLButtonElement>, slip: Slip) => {
    clearPressVisual();
    const gesture = pointerGestureRef.current;
    pointerGestureRef.current = null;

    if (isRowTapBlocked()) return;

    const state = fetchStates.get(slip.id);
    if (
      state &&
      !state.background &&
      (state.status === 'queued' || state.status === 'downloading')
    ) {
      return;
    }

    const now = nowMs();
    if (now - lastOpenTriggeredAtRef.current < OPEN_DEBOUNCE_MS) return;

    // Pointer activation (e.detail > 0): enforce scroll cooldown & tap-vs-scroll gesture guard.
    // Keyboard activation (Enter/Space, e.detail === 0) skips pointer movement checks.
    if (e.detail !== 0) {
      if (now - lastScrollAtRef.current < SCROLL_COOLDOWN_MS) return;
      if (gesture && (gesture.cancelled || gesture.slipId !== slip.id)) return;
    }

    lastOpenTriggeredAtRef.current = now;
    handleOpenSlip(slip, e.currentTarget);
  };

  const handleDownloadTap = (slip: Slip) => {
    const state = fetchStates.get(slip.id);
    if (state?.status === 'queued' && !state.background) {
      if (state.thenDownload) {
        cancelSlipFetch(slip.id);
      } else {
        // Queued for offline-cache only -> upgrade to "download when ready"
        enqueueSlipFetch(slip.id, { thenDownload: true });
      }
      return;
    }
    if (state?.status === 'downloading' && !state.background) {
      if (!state.thenDownload) {
        enqueueSlipFetch(slip.id, { thenDownload: true });
      }
      return;
    }
    enqueueSlipFetch(slip.id, { thenDownload: true });
  };

  const handleOpenSlip = (slip: Slip, triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      viewerTriggerRef.current = triggerEl;
    } else if (menuSlip !== null && menuTriggerRef.current) {
      viewerTriggerRef.current = menuTriggerRef.current;
    } else if (document.activeElement instanceof HTMLElement) {
      viewerTriggerRef.current = document.activeElement;
    }
    setMenuSlip(null);
    setViewingSlip(slip);
  };

  const handleFallbackNewTab = useCallback(
    (slip: Slip) => {
      enqueueSlipFetch(slip.id, { thenOpen: true });
      showToast('Opened in a new tab');
    },
    [showToast]
  );

  const handleToggleOffline = async (slip: Slip) => {
    setMenuSlip(null);
    if (cachedIds.has(slip.id)) {
      await evictSlipBytesLocal(slip.id);
      clearSlipFetchRowState(slip.id);
      showToast('Removed offline copy');
      return;
    }
    const state = fetchStates.get(slip.id);
    if (state?.status === 'queued' && !state.background) {
      cancelSlipFetch(slip.id);
      return;
    }
    if (state?.status === 'downloading' && !state.background) {
      return;
    }
    enqueueSlipFetch(slip.id, { thenDownload: false });
  };

  const handleConfirmEditMonth = async () => {
    if (!editMonthSlip) return;
    if (!isValidMonthKey(editMonthValue)) {
      showToast('Please select a valid month.');
      return;
    }
    try {
      await updateSlipMonthLocal(editMonthSlip.id, editMonthValue);
      setEditMonthSlip(null);
      showToast('Month updated');
    } catch {
      showToast('Could not update month.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteSlipTarget) return;
    try {
      clearSlipFetchRowState(deleteSlipTarget.id);
      await deleteSlipLocal(deleteSlipTarget.id);
      setDeleteSlipTarget(null);
      showToast('Salary slip deleted');
    } catch {
      showToast('Could not delete slip.');
    }
  };

  const handleCheckEmailNow = async () => {
    if (checkingEmail || !isOnline || !isConfigured) return;
    setCheckingEmail(true);
    try {
      const res = await api.importSlipsNow();
      await syncNow();
      const imported = res.data.imported;
      if (imported > 0) {
        showToast(
          imported === 1
            ? 'Imported 1 salary slip'
            : `Imported ${imported} salary slips`
        );
      } else {
        showToast('No new slips found');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
        showToast('Please wait a minute before checking again.');
      } else {
        showToast('Could not check email right now.');
      }
    } finally {
      setCheckingEmail(false);
    }
  };

  return (
    <div
      data-testid="slips-page"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex flex-col gap-5 pb-4"
    >
      {/* Hidden PDF file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        onChange={handleFileInputChange}
        data-testid="slip-file-input"
        className="sr-only"
        aria-label="Choose salary slip PDF files"
      />

      {/* Desktop drag-and-drop overlay */}
      {isDragging ? (
        <Portal lockScroll={false}>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-6 backdrop-blur-[2px]"
          >
            <div className="flex w-full max-w-[380px] flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-brand bg-surface px-6 py-10 text-center shadow-lg">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <Upload className="h-6 w-6" />
              </span>
              <p className="text-base font-bold text-ink-primary">Drop PDF salary slips</p>
              <p className="text-xs text-ink-muted">Original bytes preserved · up to 10 MB each</p>
            </div>
          </div>
        </Portal>
      ) : null}

      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-extrabold tracking-tight text-ink-primary">
              Salary Slips
            </h1>
            <p className="text-xs text-ink-muted">
              {slips.length === 0
                ? 'Original PDFs, synced & encrypted'
                : `${slips.length} ${slips.length === 1 ? 'slip' : 'slips'} saved`}
            </p>
          </div>

          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="add-slip-btn"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] shrink-0 px-3.5"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add slip</span>
          </Button>
        </div>

        {isOnline && isConfigured ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs text-ink-secondary">
              <Mail className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              <span className="truncate">Auto-imports payroll PDFs from Gmail</span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="check-email-btn"
              disabled={checkingEmail}
              onClick={() => void handleCheckEmailNow()}
              className="min-h-[36px] shrink-0 px-3 text-xs"
            >
              {checkingEmail ? 'Checking…' : 'Check email now'}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Empty State */}
      {slips.length === 0 ? (
        <Card data-testid="slips-empty-state" className="flex flex-col gap-4 py-6">
          <div className="flex flex-col items-center text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <FileText className="h-6 w-6" aria-hidden="true" />
            </span>
            <h2 className="text-base font-bold text-ink-primary">No salary slips yet</h2>
            <p className="mt-1 max-w-[300px] text-xs leading-relaxed text-ink-muted">
              Every PDF is stored byte-for-byte with SHA-256 verification and encrypted on this device.
            </p>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-border-subtle pt-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-secondary">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink-primary">Upload or drag & drop</p>
                <p className="text-[11px] text-ink-muted">
                  Tap Add slip or drop PDFs anywhere on this page.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-secondary">
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink-primary">Share from your phone</p>
                <p className="text-[11px] text-ink-muted">
                  Share a PDF directly to Paisa from WhatsApp, Gmail, or Files.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-secondary">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink-primary">Auto-import from Gmail</p>
                <p className="text-[11px] text-ink-muted">
                  Payroll emails are imported automatically once set up in Apps Script.
                </p>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        /* Year-grouped slip list */
        <div className="flex flex-col gap-5">
          {groupedByYear.map(([year, yearSlips]) => (
            <section key={year} aria-label={`Slips from ${year}`} className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1">
                <h2 className="font-mono text-xs font-bold tracking-wide text-ink-secondary">
                  {year}
                </h2>
                <span className="text-[11px] font-semibold text-ink-muted">
                  {yearSlips.length} {yearSlips.length === 1 ? 'slip' : 'slips'}
                </span>
              </div>

              <Card padded={false} className="paisa-slip-list divide-y divide-border-subtle overflow-hidden">
                {yearSlips.map((slip) => {
                  const isCached = cachedIds.has(slip.id);
                  const linkedEntry = findLinkedEntryForSlip(slip, allEntries);
                  const fetchState = fetchStates.get(slip.id);
                  const isBackground = Boolean(fetchState?.background);
                  const fetchStatus = isBackground
                    ? isCached
                      ? 'done'
                      : 'idle'
                    : (fetchState?.status ?? (isCached ? 'done' : 'idle'));
                  const isQueued = fetchStatus === 'queued';
                  const isDownloading = fetchStatus === 'downloading';
                  const isOpening = isDownloading && Boolean(fetchState?.thenOpen);
                  const isBgDownloading =
                    isBackground && fetchState?.status === 'downloading' && !isCached;
                  const isFailed = fetchStatus === 'failed';
                  const downloadDisabled = isDownloading && Boolean(fetchState?.thenDownload);

                  return (
                    <div
                      key={slip.id}
                      data-testid={`slip-row-${slip.id}`}
                      data-fetch-status={fetchStatus}
                      className="flex flex-col gap-2 px-3.5 py-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          data-testid={`slip-open-btn-${slip.id}`}
                          aria-label={`Open ${formatMonthYear(slip.month)} slip PDF`}
                          onPointerDown={(e) => handleRowPointerDown(e, slip.id)}
                          onPointerMove={handleRowPointerMove}
                          onPointerUp={handleRowPointerUp}
                          onPointerCancel={handleRowPointerCancel}
                          onPointerLeave={clearPressVisual}
                          onClick={(e) => handleRowMainClick(e, slip)}
                          className={cn(
                            'flex min-w-0 flex-1 items-center gap-3 overflow-hidden rounded-xl text-left transition-[transform,opacity] duration-[150ms] ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 cursor-pointer',
                            pressedSlipId === slip.id && 'opacity-80 motion-safe:scale-[0.985]'
                          )}
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                            <FileText className="h-4.5 w-4.5" aria-hidden="true" />
                          </span>

                          <span className="block min-w-0 flex-1 overflow-hidden">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-bold text-ink-primary">
                                {formatMonthYear(slip.month)}
                              </span>
                              <Badge tone="neutral" className="text-[11px]">
                                {sourceLabel(slip.source)}
                              </Badge>
                            </span>

                            <span className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-muted">
                              <span className="min-w-0 truncate">{slip.fileName}</span>
                              <span aria-hidden="true">·</span>
                              <span className="shrink-0 font-mono tabular-money">
                                {formatFileSize(slip.size)}
                              </span>
                            </span>

                            {isFailed && fetchState?.error ? (
                              <span
                                data-testid={`slip-error-${slip.id}`}
                                className="mt-0.5 block truncate text-[11px] font-semibold text-expense"
                              >
                                {fetchState.error} · Tap to retry
                              </span>
                            ) : null}
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={downloadDisabled}
                            aria-busy={isDownloading}
                            data-testid={`slip-download-${slip.id}`}
                            onClick={() => handleDownloadTap(slip)}
                            aria-label={
                              isDownloading
                                ? `Downloading ${formatMonthYear(slip.month)} slip`
                                : isQueued
                                  ? fetchState?.thenDownload
                                    ? `Cancel queued download for ${formatMonthYear(slip.month)} slip`
                                    : `Download ${formatMonthYear(slip.month)} slip when ready`
                                  : isFailed
                                    ? `Retry download for ${formatMonthYear(slip.month)} slip`
                                    : `Download ${formatMonthYear(slip.month)} slip`
                            }
                            className="flex h-11 w-11 items-center justify-center rounded-xl text-brand paisa-hover-muted paisa-press cursor-pointer disabled:opacity-50"
                          >
                            {isDownloading ? (
                              <Loader2
                                data-testid={`slip-download-spinner-${slip.id}`}
                                className="h-4.5 w-4.5 motion-safe:animate-spin"
                                aria-hidden="true"
                              />
                            ) : isQueued ? (
                              <Clock
                                data-testid={`slip-download-queued-${slip.id}`}
                                className="h-4.5 w-4.5 text-ink-secondary"
                                aria-hidden="true"
                              />
                            ) : isFailed ? (
                              <RotateCcw
                                data-testid={`slip-download-retry-${slip.id}`}
                                className="h-4.5 w-4.5 text-expense"
                                aria-hidden="true"
                              />
                            ) : (
                              <Download className="h-4.5 w-4.5" aria-hidden="true" />
                            )}
                          </button>

                          <button
                            type="button"
                            data-testid={`slip-menu-${slip.id}`}
                            onClick={(e) => {
                              menuTriggerRef.current = e.currentTarget;
                              setRenderedMenuSlip(slip);
                              setMenuSlip(slip);
                            }}
                            aria-label={`More actions for ${formatMonthYear(slip.month)} slip`}
                            className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted paisa-press cursor-pointer"
                          >
                            <MoreVertical className="h-4.5 w-4.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {/* Salary entry link / add button + offline/queued status indicators */}
                      <div className="flex flex-wrap items-center gap-2 pl-[52px]">
                        {linkedEntry ? (
                          <button
                            type="button"
                            data-testid={`slip-entry-added-${slip.id}`}
                            onClick={() => openEditEntry(linkedEntry)}
                            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-income-soft px-2.5 py-1 text-[11px] font-bold text-income paisa-press cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Entry added · Open</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            data-testid={`slip-add-entry-${slip.id}`}
                            onClick={() => handleAddSalaryEntry(slip)}
                            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-brand-soft px-2.5 py-1 text-[11px] font-bold text-brand paisa-press cursor-pointer"
                          >
                            <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Add salary entry</span>
                          </button>
                        )}

                        {isQueued ? (
                          <button
                            type="button"
                            data-testid={`slip-queued-badge-${slip.id}`}
                            onClick={() => cancelSlipFetch(slip.id)}
                            title="Tap to cancel queued download"
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink-secondary paisa-press cursor-pointer"
                          >
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            <span>Queued</span>
                          </button>
                        ) : isOpening ? (
                          <span
                            data-testid={`slip-opening-${slip.id}`}
                            className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-brand"
                          >
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                            <span>Opening…</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 text-[11px] text-ink-muted"
                            title={
                              isCached
                                ? 'Cached offline on this device'
                                : isDownloading
                                  ? 'Downloading'
                                  : isFailed
                                    ? fetchState?.error || 'Download failed'
                                    : 'Stored in Google Drive'
                            }
                          >
                            {isCached ? (
                              <CheckCircle2
                                className="h-3.5 w-3.5 text-income"
                                aria-label="Available offline"
                              />
                            ) : isDownloading ? (
                              <Loader2
                                className="h-3.5 w-3.5 text-brand animate-spin"
                                aria-label="Downloading"
                              />
                            ) : isFailed ? (
                              <RotateCcw
                                className="h-3.5 w-3.5 text-expense"
                                aria-label="Download failed"
                              />
                            ) : (
                              <Cloud
                                className={cn(
                                  'h-3.5 w-3.5',
                                  isBgDownloading
                                    ? 'text-brand/70 motion-safe:animate-pulse'
                                    : 'text-ink-muted'
                                )}
                                aria-label="In cloud"
                              />
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </Card>
            </section>
          ))}
        </div>
      )}

      {/* Confirm Add Sheet */}
      {confirmPresence.mounted ? (
        <Portal lockScroll={pendingQueue.length > 0}>
          <div
            data-testid="slip-confirm-sheet"
            data-state={confirmPresence.visible ? 'open' : 'closed'}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm salary slip"
            onClick={() => {
              if (!savingQueue) setPendingQueue([]);
            }}
            className="paisa-dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          >
            <div
              data-state={confirmPresence.visible ? 'open' : 'closed'}
              onClick={(e) => e.stopPropagation()}
              style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
              className="paisa-responsive-dialog flex max-h-[85dvh] w-full max-w-[440px] flex-col rounded-t-2xl border border-border-subtle bg-surface p-5 shadow-xl sm:rounded-2xl"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-ink-primary">
                    {pendingQueue.length === 1
                      ? 'Save salary slip'
                      : `Save ${pendingQueue.length} salary slips`}
                  </h2>
                  <p className="text-xs text-ink-muted">
                    Confirm the pay month before saving
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Cancel"
                  onClick={() => setPendingQueue([])}
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted paisa-press cursor-pointer"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-1 flex-col gap-3 overflow-y-auto py-1">
                {pendingQueue.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-app p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-ink-primary">
                          {item.fileName}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-ink-muted tabular-money">
                          {formatFileSize(item.size)} · {sourceLabel(item.source)}
                        </p>
                      </div>
                      {pendingQueue.length > 1 ? (
                        <button
                          type="button"
                          aria-label="Remove file"
                          onClick={() => handleRemovePendingItem(item.key)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted paisa-hover-muted cursor-pointer"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>

                    <label className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink-secondary">Pay month</span>
                      <input
                        type="month"
                        value={item.month}
                        data-testid="slip-confirm-month"
                        onChange={(e) => handleUpdatePendingMonth(item.key, e.target.value)}
                        className="min-h-[40px] rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 font-mono text-xs font-semibold text-ink-primary focus:border-brand focus:outline-none"
                      />
                    </label>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setPendingQueue([])}
                  disabled={savingQueue}
                  className="min-h-[44px]"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  data-testid="slip-confirm-save"
                  onClick={() => void handleSaveQueue()}
                  disabled={savingQueue || pendingQueue.length === 0}
                  className="min-h-[44px]"
                >
                  {savingQueue
                    ? 'Saving…'
                    : pendingQueue.length === 1
                      ? 'Save slip'
                      : `Save ${pendingQueue.length} slips`}
                </Button>
              </div>
            </div>
          </div>
        </Portal>
      ) : null}

      {/* Overflow Actions Sheet */}
      {menuPresence.mounted && renderedMenuSlip ? (
        <Portal lockScroll={menuSlip !== null}>
          <div
            data-testid="slip-actions-backdrop"
            data-state={menuPresence.visible ? 'open' : 'closed'}
            role="dialog"
            aria-modal="true"
            aria-label="Slip actions"
            onClick={() => closeMenuSheet(true)}
            className="paisa-dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          >
            <div
              data-testid="slip-actions-sheet"
              data-state={menuPresence.visible ? 'open' : 'closed'}
              onClick={(e) => e.stopPropagation()}
              style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}
              className="paisa-responsive-dialog w-full max-w-[400px] rounded-t-2xl border border-border-subtle bg-surface p-4 shadow-xl sm:rounded-2xl"
            >
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink-primary">
                    {formatMonthYear(renderedMenuSlip.month)}
                  </p>
                  <p className="truncate text-[11px] text-ink-muted">
                    {renderedMenuSlip.fileName}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => closeMenuSheet(true)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted cursor-pointer"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-col gap-1">
                {(() => {
                  const menuLinked = findLinkedEntryForSlip(renderedMenuSlip, allEntries);
                  return menuLinked ? (
                    <button
                      type="button"
                      data-testid="slip-action-open-entry"
                      onClick={() => {
                        closeMenuSheet(false);
                        openEditEntry(menuLinked);
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-income paisa-hover-muted paisa-press cursor-pointer"
                    >
                      <span className="flex items-center gap-3">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Entry already added</span>
                      </span>
                      <span className="text-xs font-bold">Open</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="slip-action-add-entry"
                      onClick={() => handleAddSalaryEntry(renderedMenuSlip)}
                      className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-brand paisa-hover-muted paisa-press cursor-pointer"
                    >
                      <Wallet className="h-4 w-4" aria-hidden="true" />
                      <span>Add salary entry</span>
                    </button>
                  );
                })()}

                <button
                  type="button"
                  data-testid="slip-action-open"
                  onClick={() => handleOpenSlip(renderedMenuSlip)}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-ink-primary paisa-hover-muted paisa-press cursor-pointer"
                >
                  <ExternalLink className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                  <span>Open PDF</span>
                </button>

                <button
                  type="button"
                  data-testid="slip-action-month"
                  onClick={() => {
                    const target = renderedMenuSlip;
                    closeMenuSheet(false);
                    setEditMonthValue(target.month);
                    setRenderedEditSlip(target);
                    setEditMonthSlip(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-ink-primary paisa-hover-muted paisa-press cursor-pointer"
                >
                  <Calendar className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                  <span>Change month</span>
                </button>

                <button
                  type="button"
                  data-testid="slip-action-offline"
                  onClick={() => void handleToggleOffline(renderedMenuSlip)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-ink-primary paisa-hover-muted paisa-press cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <HardDrive className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                    <span>Available offline</span>
                  </span>
                  <span className="text-xs font-semibold text-ink-muted">
                    {cachedIds.has(renderedMenuSlip.id)
                      ? 'On'
                      : fetchStates.get(renderedMenuSlip.id)?.status === 'queued' &&
                          !fetchStates.get(renderedMenuSlip.id)?.background
                        ? 'Queued (tap to cancel)'
                        : fetchStates.get(renderedMenuSlip.id)?.status === 'downloading' &&
                            !fetchStates.get(renderedMenuSlip.id)?.background
                          ? 'Downloading…'
                          : 'Off'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="slip-action-delete"
                  onClick={() => {
                    const target = renderedMenuSlip;
                    closeMenuSheet(false);
                    setRenderedDeleteSlip(target);
                    setDeleteSlipTarget(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-expense paisa-hover-expense paisa-press cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        </Portal>
      ) : null}

      {/* Change Month Modal */}
      {editMonthPresence.mounted && renderedEditSlip ? (
        <Portal lockScroll={editMonthSlip !== null}>
          <div
            data-testid="slip-edit-month-backdrop"
            data-state={editMonthPresence.visible ? 'open' : 'closed'}
            role="dialog"
            aria-modal="true"
            aria-label="Change slip month"
            onClick={() => setEditMonthSlip(null)}
            className="paisa-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div
              data-testid="slip-edit-month-dialog"
              data-state={editMonthPresence.visible ? 'open' : 'closed'}
              onClick={(e) => e.stopPropagation()}
              className="paisa-responsive-dialog w-full max-w-[360px] rounded-2xl border border-border-subtle bg-surface p-5 shadow-xl"
            >
              <h2 className="text-base font-bold text-ink-primary">Change pay month</h2>
              <p className="mt-1 truncate text-xs text-ink-muted">
                {renderedEditSlip.fileName}
              </p>

              <input
                type="month"
                value={editMonthValue}
                data-testid="slip-edit-month-input"
                onChange={(e) => setEditMonthValue(e.target.value)}
                className="mt-4 min-h-[44px] w-full rounded-xl border border-border-subtle bg-app px-3 py-2 font-mono text-sm font-semibold text-ink-primary focus:border-brand focus:outline-none"
              />

              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditMonthSlip(null)}
                  className="min-h-[44px]"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  data-testid="slip-edit-month-save"
                  onClick={() => void handleConfirmEditMonth()}
                  className="min-h-[44px]"
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
        </Portal>
      ) : null}

      {/* Delete Confirm Modal */}
      {deletePresence.mounted && renderedDeleteSlip ? (
        <Portal lockScroll={deleteSlipTarget !== null}>
          <div
            data-testid="slip-delete-backdrop"
            data-state={deletePresence.visible ? 'open' : 'closed'}
            role="dialog"
            aria-modal="true"
            aria-label="Delete salary slip"
            onClick={() => setDeleteSlipTarget(null)}
            className="paisa-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div
              data-testid="slip-delete-dialog"
              data-state={deletePresence.visible ? 'open' : 'closed'}
              onClick={(e) => e.stopPropagation()}
              className="paisa-responsive-dialog w-full max-w-[360px] rounded-2xl border border-border-subtle bg-surface p-5 shadow-xl"
            >
              <h2 className="text-base font-bold text-ink-primary">Delete salary slip?</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                Removes it from this app and Google Drive.
              </p>
              <p className="mt-2 truncate rounded-lg bg-app px-2.5 py-2 text-xs font-semibold text-ink-primary">
                {formatMonthYear(renderedDeleteSlip.month)} · {renderedDeleteSlip.fileName}
              </p>

              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setDeleteSlipTarget(null)}
                  className="min-h-[44px]"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  data-testid="slip-delete-confirm"
                  onClick={() => void handleConfirmDelete()}
                  className="min-h-[44px]"
                >
                  Delete
                </Button>
              </div>
            </div>
          </div>
        </Portal>
      ) : null}

      {/* Lazy In-App PDF Viewer */}
      {viewerLoaded ? (
        <Suspense fallback={null}>
          <PdfViewerModal
            slip={viewingSlip}
            onClose={closeViewer}
            onDownload={handleDownloadTap}
            onFallbackNewTab={handleFallbackNewTab}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

export default SlipsPage;
