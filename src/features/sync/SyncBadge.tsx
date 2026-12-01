import { AlertCircle, AlertTriangle, Check, CloudOff, RefreshCw } from 'lucide-react';
import { Badge, cn } from '@/components/ui';
import { useDirection } from '@/lib/motion';
import { useSync } from './SyncContext';

export function SyncBadge() {
  const { status, pendingCount, isSyncing, lastError, syncNow } = useSync();

  const syncState =
    status === 'not_configured'
      ? 'not_configured'
      : status === 'offline'
        ? 'offline'
        : status === 'error'
          ? 'error'
          : isSyncing
            ? 'syncing'
            : status === 'pending'
              ? 'pending'
              : 'synced';

  // Only crossfade on state transitions, never flicker on initial mount
  const { changeKey } = useDirection(syncState);
  const fadeClass = changeKey > 0 ? 'paisa-badge-fade' : undefined;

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

  if (syncState === 'error') {
    return (
      <button
        type="button"
        onClick={() => void syncNow()}
        title={lastError ?? 'Sync failed. Tap to retry.'}
        aria-label="Sync error. Tap to retry."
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

  if (syncState === 'pending' || syncState === 'syncing') {
    return (
      <button
        type="button"
        onClick={() => void syncNow()}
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
              {pendingCount > 0 ? `${pendingCount} pending` : 'Syncing…'}
            </span>
          </span>
        </Badge>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void syncNow()}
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
