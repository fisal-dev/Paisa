import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, CloudOff, RefreshCw } from 'lucide-react';
import { Badge, cn } from '@/components/ui';
import { useOptionalQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { useDirection } from '@/lib/motion';
import { useSync } from './SyncContext';

function formatRetrySuffix(remainingSec: number | null): string {
  if (remainingSec === null) return '';
  return ` Retrying in ${remainingSec} s.`;
}

export function SyncBadge() {
  const { status, pendingCount, isSyncing, lastError, nextRetryAt, syncNow } = useSync();
  const quickAdd = useOptionalQuickAdd();
  const [remainingSec, setRemainingSec] = useState<number | null>(null);

  // Sync countdown immediately when nextRetryAt changes and tick once per second
  useEffect(() => {
    if (!nextRetryAt || isSyncing) {
      const raf = window.requestAnimationFrame(() => setRemainingSec(null));
      return () => window.cancelAnimationFrame(raf);
    }
    const update = () => {
      setRemainingSec(Math.max(1, Math.ceil((nextRetryAt - Date.now()) / 1000)));
    };
    const raf = window.requestAnimationFrame(update);
    const id = window.setInterval(update, 1000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(id);
    };
  }, [nextRetryAt, isSyncing]);

  // Check isSyncing BEFORE error/slow so tapping an error badge immediately shows "Syncing…"
  const syncState =
    status === 'not_configured'
      ? 'not_configured'
      : status === 'offline'
        ? 'offline'
        : isSyncing
          ? 'syncing'
          : status === 'slow'
            ? 'slow'
            : status === 'error'
              ? 'error'
              : status === 'pending'
                ? 'pending'
                : 'synced';

  // Only crossfade on state transitions, never flicker on initial mount
  const { changeKey } = useDirection(syncState);
  const fadeClass = changeKey > 0 ? 'paisa-badge-fade' : undefined;

  const handleManualSyncTap = async () => {
    if (isSyncing) return;
    const result = await syncNow({ manual: true });
    if (!result.ok && !result.skipped) {
      quickAdd?.showToast(
        result.errorKind === 'timeout'
          ? 'Sheet is taking a while. Will retry automatically.'
          : "Still can't reach your Sheet. Will retry automatically."
      );
    }
  };

  if (syncState === 'not_configured') {
    return (
      <Badge tone="neutral" aria-live="polite" className="shrink-0">
        <span key={syncState} className={cn(fadeClass, 'inline-flex items-center gap-1.5')}>
          <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Not set up</span>
        </span>
      </Badge>
    );
  }

  if (syncState === 'offline') {
    return (
      <Badge tone="warning" aria-live="polite" className="shrink-0">
        <span key={syncState} className={cn(fadeClass, 'inline-flex items-center gap-1.5')}>
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="tabular-money whitespace-nowrap">
            {pendingCount > 0 ? `Offline · ${pendingCount}` : 'Offline'}
          </span>
        </span>
      </Badge>
    );
  }

  if (syncState === 'syncing' || syncState === 'pending') {
    return (
      <button
        type="button"
        data-testid="sync-badge-btn"
        onClick={() => void handleManualSyncTap()}
        disabled={isSyncing}
        aria-label={isSyncing ? 'Syncing with Google Sheet' : `${pendingCount} changes pending sync`}
        className="paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer disabled:cursor-default"
      >
        <Badge tone="brand" aria-live="polite">
          <span key={syncState} className={cn(fadeClass, 'inline-flex items-center gap-1.5')}>
            <RefreshCw
              className={cn('h-3.5 w-3.5 shrink-0', isSyncing && 'animate-spin')}
              aria-hidden="true"
            />
            <span className="tabular-money whitespace-nowrap">
              {isSyncing ? 'Syncing…' : `${pendingCount} pending`}
            </span>
          </span>
        </Badge>
      </button>
    );
  }

  if (syncState === 'slow') {
    const retrySuffix = formatRetrySuffix(remainingSec);
    return (
      <button
        type="button"
        data-testid="sync-badge-btn"
        onClick={() => void handleManualSyncTap()}
        title={`Sync slow.${retrySuffix} Tap to retry now.`}
        aria-label={`Sync slow, retrying.${retrySuffix} Tap to retry now.`}
        className="paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer focus-visible:outline-2"
      >
        <Badge tone="warning" aria-live="polite">
          <span key={syncState} className={cn(fadeClass, 'inline-flex items-center gap-1.5')}>
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">Sync slow, retrying</span>
          </span>
        </Badge>
      </button>
    );
  }

  if (syncState === 'error') {
    const retrySuffix = formatRetrySuffix(remainingSec);
    return (
      <button
        type="button"
        data-testid="sync-badge-btn"
        onClick={() => void handleManualSyncTap()}
        title={`${lastError ?? 'Sync failed.'}${retrySuffix} Tap to retry.`}
        aria-label={`Sync error.${retrySuffix} Tap to retry.`}
        className="paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer focus-visible:outline-2"
      >
        <Badge tone="expense" aria-live="polite">
          <span key={syncState} className={cn(fadeClass, 'inline-flex items-center gap-1.5')}>
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Sync error</span>
          </span>
        </Badge>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="sync-badge-btn"
      onClick={() => void handleManualSyncTap()}
      aria-label="Synced with Google Sheet. Tap to sync now."
      className="paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer"
    >
      <Badge tone="income" aria-live="polite">
        <span key={syncState} className={cn(fadeClass, 'inline-flex items-center gap-1.5')}>
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Synced</span>
        </span>
      </Badge>
    </button>
  );
}
