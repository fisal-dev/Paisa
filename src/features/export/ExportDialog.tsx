import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Share2,
  X,
} from 'lucide-react';
import { Button, Portal, cn } from '@/components/ui';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import {
  currentMonthKeyIST,
  currentYearIST,
  formatMonthYear,
  shiftMonthKey,
} from '@/lib/dates';
import { useEntries } from '@/lib/db';
import { formatINR } from '@/lib/money';
import { usePresence } from '@/lib/motion';
import { useBackToClose } from '@/lib/useBackToClose';
import {
  triggerBlobDownload,
  type ExportFormat,
  type ExportPeriod,
} from './exportData';

export interface ExportDialogProps {
  open: boolean;
  initialPeriod: ExportPeriod;
  onClose: () => void;
}

type PeriodKind = ExportPeriod['kind'];

const PERIOD_TABS: readonly { kind: PeriodKind; label: string }[] = [
  { kind: 'month', label: 'This month' },
  { kind: 'year', label: 'This year' },
  { kind: 'all', label: 'All years' },
];

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null
  );
}

function canShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const sample = new File([''], 'test.pdf', { type: 'application/pdf' });
    return navigator.canShare({ files: [sample] });
  } catch {
    return false;
  }
}

export function ExportDialog(props: ExportDialogProps) {
  const { mounted, visible, animating } = usePresence(props.open, 196);
  useBackToClose(props.open, props.onClose);
  if (!mounted) return null;
  const key =
    props.initialPeriod.kind === 'month'
      ? `m:${props.initialPeriod.monthKey}`
      : props.initialPeriod.kind === 'year'
        ? `y:${props.initialPeriod.year}`
        : 'all';
  return (
    <ExportDialogContent
      key={key}
      {...props}
      visible={visible}
      animating={animating}
    />
  );
}

interface ExportDialogContentProps extends ExportDialogProps {
  visible: boolean;
  animating: boolean;
}

function ExportDialogContent({
  open,
  initialPeriod,
  onClose,
  visible,
  animating,
}: ExportDialogContentProps) {
  const { showToast } = useQuickAdd();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const [periodKind, setPeriodKind] = useState<PeriodKind>(initialPeriod.kind);
  const [monthKey, setMonthKey] = useState<string>(() =>
    initialPeriod.kind === 'month' ? initialPeriod.monthKey : currentMonthKeyIST()
  );
  const [year, setYear] = useState<number>(() =>
    initialPeriod.kind === 'year'
      ? initialPeriod.year
      : initialPeriod.kind === 'month'
        ? Number(initialPeriod.monthKey.slice(0, 4)) || currentYearIST()
        : currentYearIST()
  );
  const [format, setFormat] = useState<ExportFormat>('excel');
  const [exporting, setExporting] = useState(false);

  const shareSupported = useMemo(() => canShareFiles(), []);
  const allEntries = useEntries();

  const activePeriod: ExportPeriod = useMemo(() => {
    if (periodKind === 'month') return { kind: 'month', monthKey };
    if (periodKind === 'year') return { kind: 'year', year };
    return { kind: 'all' };
  }, [periodKind, monthKey, year]);

  // Live preview of entries & total spent for the chosen period (in-memory, zero DB queries)
  const previewStats = useMemo(() => {
    let count = 0;
    let spent = 0;
    const start =
      periodKind === 'month'
        ? `${monthKey}-01`
        : periodKind === 'year'
          ? `${year}-01-01`
          : '';
    const end =
      periodKind === 'month'
        ? `${monthKey}-31`
        : periodKind === 'year'
          ? `${year}-12-31`
          : '';

    for (const e of allEntries) {
      if (e.deleted) continue;
      if (start && (e.date < start || e.date > end)) continue;
      count += 1;
      if (e.type === 'expense') spent += Math.round(Math.abs(e.amount));
    }
    return {
      loading: false,
      count,
      spent,
    };
  }, [allEntries, periodKind, monthKey, year]);

  // Focus trap + Escape to close + restore previous focus
  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const container = dialogRef.current;
    if (container) {
      const focusables = getFocusableElements(container);
      focusables[0]?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!exporting) onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
          event.preventDefault();
          last?.focus();
        }
      } else if (document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus?.();
    };
  }, [open, exporting, onClose]);

  const generateExport = async (): Promise<{ blob: Blob; filename: string; mime: string }> => {
    if (format === 'excel') {
      const { generateExcelBlob } = await import('./exportExcel');
      const { blob, filename } = await generateExcelBlob(activePeriod);
      return {
        blob,
        filename,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    const { generatePdfBlob } = await import('./exportPdf');
    const { blob, filename } = await generatePdfBlob(activePeriod);
    return { blob, filename, mime: 'application/pdf' };
  };

  const handleExport = async () => {
    if (exporting || previewStats.count === 0) return;
    setExporting(true);
    try {
      const { blob, filename } = await generateExport();
      triggerBlobDownload(blob, filename);
      showToast(`Saved ${filename}`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed. Please try again.';
      showToast(`Export error: ${msg}`);
    } finally {
      setExporting(false);
    }
  };

  const handleShare = async () => {
    if (exporting || previewStats.count === 0 || typeof navigator.share !== 'function') return;
    setExporting(true);
    try {
      const { blob, filename, mime } = await generateExport();
      const file = new File([blob], filename, { type: mime });
      await navigator.share({ title: filename, files: [file] });
      onClose();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      showToast('Could not share file on this device.');
    } finally {
      setExporting(false);
    }
  };

  const activeTabIdx = PERIOD_TABS.findIndex((t) => t.kind === periodKind);
  const isEmpty = !previewStats.loading && previewStats.count === 0;

  return (
    <Portal>
      <div
        data-state={visible ? 'open' : 'closed'}
        className={cn(
          'paisa-dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4',
          !visible && 'pointer-events-none'
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        onClick={() => {
          if (!exporting) onClose();
        }}
      >
        <div
          ref={dialogRef}
          data-state={visible ? 'open' : 'closed'}
          data-animating={animating ? 'true' : undefined}
          className="paisa-responsive-dialog max-h-[calc(100dvh-var(--safe-top)-1rem)] w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-t-3xl border border-border-subtle bg-surface px-4 pt-3 shadow-2xl min-[360px]:px-5 sm:max-w-[420px] sm:rounded-3xl"
          style={{ paddingBottom: 'max(1.25rem, calc(1rem + var(--safe-bottom)))' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border-strong sm:hidden" />

          {/* Header */}
          <div className="flex items-center justify-between pb-3">
            <h2 id="export-dialog-title" className="text-base font-bold text-ink-primary">
              Export report
            </h2>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              disabled={exporting}
              aria-label="Close export dialog"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>

          <div className="flex flex-col gap-4">
            {/* Period Segmented Control */}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-ink-secondary">Period</p>
              <div
                role="tablist"
                aria-label="Export period"
                className="relative grid grid-cols-3 rounded-xl border border-border-subtle bg-surface-muted p-0.5"
              >
                <div
                  aria-hidden="true"
                  className="paisa-pill-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/3)] rounded-lg bg-surface shadow-xs"
                  style={{ transform: `translateX(${Math.max(0, activeTabIdx) * 100}%)` }}
                />
                {PERIOD_TABS.map(({ kind, label }) => {
                  const selected = periodKind === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-testid={`export-period-${kind}`}
                      onClick={() => {
                        setPeriodKind(kind);
                      }}
                      className={cn(
                        'relative z-10 min-h-[44px] rounded-lg px-2 text-xs font-bold paisa-press cursor-pointer whitespace-nowrap',
                        selected ? 'text-ink-primary' : 'text-ink-muted'
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Sub-picker for Month / Year */}
              {periodKind === 'month' ? (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-app px-2 py-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setMonthKey((m) => shiftMonthKey(m, -1));
                    }}
                    aria-label="Previous export month"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <span
                    data-testid="export-selected-period"
                    className="truncate text-sm font-bold text-ink-primary"
                  >
                    {formatMonthYear(monthKey)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setMonthKey((m) => shiftMonthKey(m, 1));
                    }}
                    aria-label="Next export month"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </Button>
                </div>
              ) : periodKind === 'year' ? (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-app px-2 py-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setYear((y) => Math.max(2000, y - 1));
                    }}
                    aria-label="Previous export year"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <span
                    data-testid="export-selected-period"
                    className="font-mono text-sm font-bold text-ink-primary tabular-money"
                  >
                    {year}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setYear((y) => Math.min(2100, y + 1));
                    }}
                    aria-label="Next export year"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </Button>
                </div>
              ) : null}

              {/* Live Preview Line */}
              <p
                data-testid="export-preview-line"
                className={cn(
                  'mt-2 text-center text-xs font-semibold tabular-money',
                  isEmpty ? 'text-expense' : 'text-ink-muted'
                )}
              >
                {previewStats.loading
                  ? 'Checking entries…'
                  : isEmpty
                    ? 'Nothing to export for this period'
                    : `${previewStats.count} ${previewStats.count === 1 ? 'entry' : 'entries'} · Spent ${formatINR(previewStats.spent)}`}
              </p>
            </div>

            {/* Format Cards */}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-ink-secondary">Format</p>
              <div
                role="radiogroup"
                aria-label="Export format"
                className="grid grid-cols-2 gap-2.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={format === 'excel'}
                  data-testid="export-format-excel"
                  onClick={() => {
                    setFormat('excel');
                  }}
                  className={cn(
                    'flex flex-col items-start gap-1.5 rounded-2xl border p-3.5 text-left paisa-press cursor-pointer',
                    format === 'excel'
                      ? 'border-brand bg-brand-soft/60 shadow-xs'
                      : 'border-border-subtle bg-app paisa-hover-muted'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-9 w-9 items-center justify-center rounded-xl',
                      format === 'excel'
                        ? 'bg-brand text-brand-on'
                        : 'bg-surface-muted text-ink-secondary'
                    )}
                  >
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-bold text-ink-primary">Excel</span>
                  <span className="text-[11px] leading-snug text-ink-muted">
                    Styled workbook, easy to filter
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={format === 'pdf'}
                  data-testid="export-format-pdf"
                  onClick={() => {
                    setFormat('pdf');
                  }}
                  className={cn(
                    'flex flex-col items-start gap-1.5 rounded-2xl border p-3.5 text-left paisa-press cursor-pointer',
                    format === 'pdf'
                      ? 'border-brand bg-brand-soft/60 shadow-xs'
                      : 'border-border-subtle bg-app paisa-hover-muted'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-9 w-9 items-center justify-center rounded-xl',
                      format === 'pdf'
                        ? 'bg-brand text-brand-on'
                        : 'bg-surface-muted text-ink-secondary'
                    )}
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-bold text-ink-primary">PDF</span>
                  <span className="text-[11px] leading-snug text-ink-muted">
                    Print-ready report
                  </span>
                </button>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2.5 pt-1">
              <Button
                type="button"
                variant="primary"
                size="lg"
                data-testid="export-submit-btn"
                disabled={exporting || previewStats.loading || isEmpty}
                onClick={() => void handleExport()}
                className="flex-1"
              >
                {exporting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>{format === 'pdf' ? 'Preparing PDF…' : 'Preparing Excel…'}</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Export</span>
                  </>
                )}
              </Button>

              {shareSupported ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={exporting || previewStats.loading || isEmpty}
                  onClick={() => void handleShare()}
                  aria-label="Share exported file"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  <span>Share</span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}

export default ExportDialog;
