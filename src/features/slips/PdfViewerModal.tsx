import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Button, Portal } from '@/components/ui';
import {
  enqueue as enqueueSlipFetch,
  useSlipFetchStates,
} from '@/features/slips/slipFetchQueue';
import { formatMonthYear } from '@/lib/dates';
import {
  isStoreUnlocked,
  readSlipBytesLocal,
  registerLockCleanup,
  useCachedSlipIds,
} from '@/lib/db';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import type { Slip } from '@/lib/types';

export interface PdfViewerModalProps {
  slip: Slip | null;
  onClose: () => void;
  onDownload: (slip: Slip) => void;
  onFallbackNewTab: (slip: Slip) => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const ZOOM_STEP = 0.5;
const MAX_DPR = 2;

// Track active pdfjs loading task globally so app lock destroys document & worker resources immediately
let activePdfTaskForLock: PDFDocumentLoadingTask | null = null;
registerLockCleanup(() => {
  if (activePdfTaskForLock) {
    try {
      void activePdfTaskForLock.destroy();
    } catch {
      // Ignore destroy errors on lock
    }
    activePdfTaskForLock = null;
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('paisa-viewer-open');
  }
});

let cachedPdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!cachedPdfjsPromise) {
    cachedPdfjsPromise = import('pdfjs-dist').then((pdfjs) => {
      // Bundle worker as a same-origin module asset (works under worker-src 'self' and SW runtime cache)
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      return pdfjs;
    });
  }
  try {
    return await cachedPdfjsPromise;
  } catch (err) {
    cachedPdfjsPromise = null;
    throw err;
  }
}

function canSharePdfFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const sample = new File(['%PDF-'], 'slip.pdf', { type: 'application/pdf' });
    return navigator.canShare({ files: [sample] });
  } catch {
    return false;
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector =
    'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null
  );
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  baseWidth: number;
  scale: number;
  scrollRoot: HTMLDivElement | null;
  onBecomeVisible: (pageNumber: number) => void;
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  baseWidth,
  scale,
  scrollRoot,
  onBecomeVisible,
}: PdfPageCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const [inView, setInView] = useState(pageNumber === 1);
  const [aspectRatio, setAspectRatio] = useState(1.414); // A4 fallback until page 1 viewport is read

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (entry.intersectionRatio >= 0.35) {
              onBecomeVisible(pageNumber);
            }
          }
        }
      },
      {
        root: scrollRoot,
        rootMargin: '300px 0px',
        threshold: [0, 0.35],
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [pageNumber, scrollRoot, onBecomeVisible]);

  useEffect(() => {
    if (!inView || baseWidth <= 0) return;
    let cancelled = false;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled || !isStoreUnlocked()) return;

        const unscaled = page.getViewport({ scale: 1 });
        setAspectRatio(unscaled.height / Math.max(1, unscaled.width));

        const fitScale = baseWidth / Math.max(1, unscaled.width);
        const cssScale = fitScale * scale;
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        const cssViewport = page.getViewport({ scale: cssScale });
        const pixelViewport = page.getViewport({ scale: cssScale * dpr });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // Ignore cancellation
          }
          renderTaskRef.current = null;
        }

        canvas.width = Math.max(1, Math.floor(pixelViewport.width));
        canvas.height = Math.max(1, Math.floor(pixelViewport.height));
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const task = page.render({
          canvasContext: ctx,
          viewport: pixelViewport,
          canvas,
        });
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) {
          renderTaskRef.current = null;
        }
      } catch (err) {
        // RenderingCancelledException is expected when zooming or closing quickly
        if (err && typeof err === 'object' && 'name' in err && err.name === 'RenderingCancelledException') {
          return;
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, pageNumber, baseWidth, scale, inView]);

  // Zero out canvas memory on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  const targetWidth = Math.max(1, Math.floor(baseWidth * scale));
  const targetHeight = Math.max(1, Math.floor(targetWidth * aspectRatio));

  return (
    <div
      ref={wrapperRef}
      data-testid={`pdf-page-${pageNumber}`}
      className="mx-auto flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white shadow-md"
      style={{
        width: `${targetWidth}px`,
        minHeight: `${targetHeight}px`,
      }}
    >
      <canvas
        ref={canvasRef}
        data-testid={`pdf-canvas-${pageNumber}`}
        className="block"
      />
    </div>
  );
}

export function PdfViewerModal({
  slip,
  onClose,
  onDownload,
  onFallbackNewTab,
}: PdfViewerModalProps) {
  const open = slip !== null;
  const { mounted, visible } = usePresence(open, 240);
  useBackToClose(open, onClose);

  // Keep latest slip for smooth close animation
  const [renderedSlip, setRenderedSlip] = useState<Slip | null>(slip);
  if (slip && slip !== renderedSlip) {
    setRenderedSlip(slip);
  }

  // Toggle page scale-back class on <html>
  useEffect(() => {
    if (visible && open) {
      document.documentElement.classList.add('paisa-viewer-open');
    } else {
      document.documentElement.classList.remove('paisa-viewer-open');
    }
    return () => {
      document.documentElement.classList.remove('paisa-viewer-open');
    };
  }, [visible, open]);

  if (!mounted || !renderedSlip) return null;

  return (
    <PdfViewerContent
      slip={renderedSlip}
      open={open}
      visible={visible}
      onClose={onClose}
      onDownload={onDownload}
      onFallbackNewTab={onFallbackNewTab}
    />
  );
}

interface PdfViewerContentProps {
  slip: Slip;
  open: boolean;
  visible: boolean;
  onClose: () => void;
  onDownload: (slip: Slip) => void;
  onFallbackNewTab: (slip: Slip) => void;
}

function PdfViewerContent({
  slip,
  open,
  visible,
  onClose,
  onDownload,
  onFallbackNewTab,
}: PdfViewerContentProps) {
  const cachedIds = useCachedSlipIds();
  const fetchStates = useSlipFetchStates();
  const isCached = cachedIds.has(slip.id);
  const fetchState = fetchStates.get(slip.id);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.min(window.innerWidth - 24, 860) : 360
  );

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [parseError, setParseError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [gestureScale, setGestureScale] = useState(1);
  const [sharing, setSharing] = useState(false);
  const shareSupported = canSharePdfFiles();

  // Pinch & double-tap gesture refs
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const lastTapAtRef = useRef(0);

  const setScrollContainerRef = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollEl(el);
    if (el) {
      const w = el.clientWidth - 24;
      if (w > 100) setContainerWidth(Math.min(w, 860));
    }
  }, []);

  // Track container width on resize
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth - 24;
      if (w > 100) setContainerWidth(Math.min(w, 860));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Trigger user-initiated fetch via the existing shared queue if slip is not cached yet
  useEffect(() => {
    if (!open || isCached) return;
    const st = fetchState?.status;
    if (st === 'failed') return;
    enqueueSlipFetch(slip.id, { thenDownload: false, thenOpen: false });
  }, [open, isCached, slip.id, fetchState?.status]);

  // Load verified bytes from local encrypted store into pdf.js once cached
  useEffect(() => {
    if (!open || !isCached) return;
    let cancelled = false;
    let localTask: PDFDocumentLoadingTask | null = null;

    const loadDoc = async () => {
      setParseError(null);
      try {
        const buf = await readSlipBytesLocal(slip.id);
        if (cancelled || !isStoreUnlocked()) return;
        if (!buf || buf.byteLength === 0) {
          setParseError('PDF file could not be read.');
          return;
        }

        let pdfjs: typeof import('pdfjs-dist');
        try {
          pdfjs = await loadPdfJs();
        } catch {
          // Offline on very first open before pdf.js chunk was cached -> fallback to new tab
          if (!cancelled) {
            onFallbackNewTab(slip);
            onClose();
          }
          return;
        }
        if (cancelled || !isStoreUnlocked()) return;

        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
        localTask = loadingTask;
        activePdfTaskForLock = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled || !isStoreUnlocked()) {
          void loadingTask.destroy();
          return;
        }

        if (doc.numPages <= 0) {
          void loadingTask.destroy();
          setParseError('This PDF has no pages.');
          return;
        }

        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCurrentPage(1);
      } catch (err) {
        if (cancelled) return;
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
        if (name === 'PasswordException') {
          setParseError('This PDF is password-protected and cannot be previewed.');
        } else {
          setParseError('Could not render this PDF. Try downloading it instead.');
        }
      }
    };

    void loadDoc();

    return () => {
      cancelled = true;
      if (localTask) {
        if (activePdfTaskForLock === localTask) activePdfTaskForLock = null;
        void localTask.destroy();
        localTask = null;
      }
      setPdfDoc(null);
      setNumPages(0);
    };
  }, [open, isCached, slip, onClose, onFallbackNewTab]);

  // Focus trap + Escape to close
  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Desktop Ctrl+wheel zoom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setScale((prev) => {
        const delta = e.deltaY < 0 ? 0.25 : -0.25;
        return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((prev + delta).toFixed(2))));
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
      const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartScaleRef.current = scale;
      return;
    }
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapAtRef.current < 280) {
        lastTapAtRef.current = 0;
        setScale((prev) => (prev > 1.1 ? 1 : 2));
      } else {
        lastTapAtRef.current = now;
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
      const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / Math.max(1, pinchStartDistRef.current);
      const clampedTarget = Math.min(
        MAX_SCALE,
        Math.max(MIN_SCALE, pinchStartScaleRef.current * ratio)
      );
      setGestureScale(clampedTarget / Math.max(0.01, scale));
    }
  };

  const handleTouchEnd = () => {
    if (pinchStartDistRef.current !== null) {
      const finalScale = Math.min(
        MAX_SCALE,
        Math.max(MIN_SCALE, Number((scale * gestureScale).toFixed(2)))
      );
      pinchStartDistRef.current = null;
      setGestureScale(1);
      setScale(finalScale);
    }
  };

  const handleShare = async () => {
    if (sharing || !shareSupported) return;
    setSharing(true);
    try {
      const buf = await readSlipBytesLocal(slip.id);
      if (!buf) return;
      const file = new File([buf], slip.fileName || 'salary-slip.pdf', {
        type: 'application/pdf',
      });
      await navigator.share({ files: [file], title: formatMonthYear(slip.month) });
    } catch {
      // User cancelled share or share unavailable
    } finally {
      setSharing(false);
    }
  };

  const handlePageVisible = useCallback((pageNum: number) => {
    setCurrentPage(pageNum);
  }, []);

  const isFetchFailed = !isCached && fetchState?.status === 'failed' && !fetchState.background;
  const isLoading = !parseError && !isFetchFailed && !pdfDoc;
  const errorText = parseError || (isFetchFailed ? fetchState?.error || 'Could not load PDF' : null);

  return (
    <Portal lockScroll={open}>
      <div
        ref={dialogRef}
        data-testid="pdf-viewer-backdrop"
        data-state={visible ? 'open' : 'closed'}
        role="dialog"
        aria-modal="true"
        aria-label={`${formatMonthYear(slip.month)} salary slip PDF viewer`}
        className="paisa-pdf-backdrop fixed inset-0 z-[60] flex flex-col bg-slate-950/75"
      >
        <div
          data-testid="pdf-viewer-panel"
          data-state={visible ? 'open' : 'closed'}
          className="paisa-pdf-panel flex h-full w-full flex-col bg-app"
        >
          {/* Top Safe-Area Toolbar */}
          <header
            className="flex shrink-0 items-center justify-between gap-1 border-b border-border-subtle bg-surface px-2"
            style={{
              paddingTop: 'calc(0.5rem + var(--safe-top))',
              paddingBottom: '0.5rem',
              paddingLeft: 'max(0.5rem, var(--safe-left))',
              paddingRight: 'max(0.5rem, var(--safe-right))',
            }}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <button
                ref={closeBtnRef}
                type="button"
                data-testid="pdf-viewer-close"
                aria-label="Close PDF viewer"
                onClick={onClose}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-primary paisa-hover-muted paisa-press cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-ink-primary">
                  {formatMonthYear(slip.month)}
                </p>
                {numPages > 0 ? (
                  <p
                    data-testid="pdf-page-indicator"
                    className="font-mono text-[11px] font-semibold text-ink-muted tabular-money"
                  >
                    {currentPage} / {numPages}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {pdfDoc ? (
                <>
                  <button
                    type="button"
                    aria-label="Zoom out"
                    disabled={scale <= MIN_SCALE}
                    onClick={() =>
                      setScale((s) => Math.max(MIN_SCALE, Number((s - ZOOM_STEP).toFixed(2))))
                    }
                    className="hidden h-11 w-11 items-center justify-center rounded-xl text-ink-secondary paisa-hover-muted paisa-press cursor-pointer disabled:opacity-40 sm:flex"
                  >
                    <Minus className="h-4.5 w-4.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in"
                    disabled={scale >= MAX_SCALE}
                    onClick={() =>
                      setScale((s) => Math.min(MAX_SCALE, Number((s + ZOOM_STEP).toFixed(2))))
                    }
                    className="hidden h-11 w-11 items-center justify-center rounded-xl text-ink-secondary paisa-hover-muted paisa-press cursor-pointer disabled:opacity-40 sm:flex"
                  >
                    <Plus className="h-4.5 w-4.5" aria-hidden="true" />
                  </button>
                </>
              ) : null}

              {shareSupported && isCached ? (
                <button
                  type="button"
                  data-testid="pdf-viewer-share"
                  aria-label="Share slip"
                  disabled={sharing}
                  onClick={() => void handleShare()}
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-secondary paisa-hover-muted paisa-press cursor-pointer disabled:opacity-50"
                >
                  <Share2 className="h-4.5 w-4.5" aria-hidden="true" />
                </button>
              ) : null}

              <button
                type="button"
                data-testid="pdf-viewer-download"
                aria-label="Download slip"
                onClick={() => onDownload(slip)}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-brand paisa-hover-muted paisa-press cursor-pointer"
              >
                <Download className="h-4.5 w-4.5" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Main PDF Scroll Viewport */}
          <div
            ref={setScrollContainerRef}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className="flex-1 overflow-auto px-3 py-4"
            style={{
              paddingBottom: 'calc(1.5rem + var(--safe-bottom))',
            }}
          >
            {isLoading ? (
              <div
                data-testid="pdf-viewer-loading"
                className="mx-auto flex max-w-[440px] flex-col items-center gap-4 pt-6"
              >
                <div className="flex items-center gap-2 rounded-full bg-brand-soft px-3.5 py-1.5 text-xs font-semibold text-brand">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Opening…</span>
                </div>
                <div className="aspect-[1/1.414] w-full rounded-xl border border-border-subtle bg-surface p-6 shadow-sm">
                  <div className="h-4 w-2/5 rounded bg-surface-muted" />
                  <div className="mt-4 h-3 w-3/4 rounded bg-surface-muted" />
                  <div className="mt-2 h-3 w-2/3 rounded bg-surface-muted" />
                  <div className="mt-6 h-24 w-full rounded-lg bg-surface-muted" />
                  <div className="mt-4 h-3 w-1/2 rounded bg-surface-muted" />
                </div>
              </div>
            ) : errorText ? (
              <div
                data-testid="pdf-viewer-error"
                className="mx-auto mt-12 flex max-w-[340px] flex-col items-center rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-sm"
              >
                <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-expense-soft text-expense">
                  <AlertCircle className="h-6 w-6" aria-hidden="true" />
                </span>
                <p className="text-sm font-bold text-ink-primary">Couldn’t open PDF</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">{errorText}</p>
                <div className="mt-5 flex items-center gap-2">
                  {isFetchFailed ? (
                    <Button
                      type="button"
                      variant="primary"
                      data-testid="pdf-viewer-retry"
                      onClick={() =>
                        enqueueSlipFetch(slip.id, { thenDownload: false, thenOpen: false })
                      }
                      className="min-h-[44px]"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Retry</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={onClose}
                    className="min-h-[44px]"
                  >
                    Close
                  </Button>
                </div>
              </div>
            ) : pdfDoc ? (
              <div
                className="flex flex-col gap-4 origin-top"
                style={
                  gestureScale !== 1
                    ? { transform: `scale(${gestureScale})` }
                    : undefined
                }
              >
                {Array.from({ length: numPages }, (_, idx) => (
                  <PdfPageCanvas
                    key={idx + 1}
                    pdfDoc={pdfDoc}
                    pageNumber={idx + 1}
                    baseWidth={containerWidth}
                    scale={scale}
                    scrollRoot={scrollEl}
                    onBecomeVisible={handlePageVisible}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Portal>
  );
}

export default PdfViewerModal;
