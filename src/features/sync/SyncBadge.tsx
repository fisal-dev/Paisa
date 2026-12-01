import { AlertCircle, AlertTriangle, Check, CloudOff, RefreshCw } from 'lucide-react';
import { Badge, cn } from '@/components/ui';
import { useSync } from './SyncContext';

export function SyncBadge() {
  const { status, pendingCount, isSyncing, lastError, syncNow } = useSync();

  if (status === 'not_configured') {
    return (
      <Badge tone="neutral" aria-live="polite">
        <CloudOff className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Not set up</span>
      </Badge>
    );
  }

  if (status === 'offline') {
    return (
      <Badge tone="warning" aria-live="polite">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="tabular-money">
          {pendingCount > 0 ? `Offline · ${pendingCount}` : 'Offline'}
        </span>
      </Badge>
    );
  }

  if (status === 'error') {
    return (
      <button
        type="button"
        onClick={() => void syncNow()}
        title={lastError ?? 'Sync failed. Tap to retry.'}
        aria-label="Sync error. Tap to retry."
        className="cursor-pointer rounded-full focus-visible:outline-2"
      >
        <Badge tone="expense" aria-live="polite">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sync error</span>
        </Badge>
      </button>
    );
  }

  if (status === 'pending' || isSyncing) {
    return (
      <button
        type="button"
        onClick={() => void syncNow()}
        disabled={isSyncing}
        aria-label={isSyncing ? 'Syncing with Google Sheet' : `${pendingCount} changes pending sync`}
        className="cursor-pointer rounded-full disabled:cursor-default"
      >
        <Badge tone="brand" aria-live="polite">
          <RefreshCw
            className={cn('h-3.5 w-3.5', isSyncing && 'animate-spin')}
            aria-hidden="true"
          />
          <span className="tabular-money">
            {pendingCount > 0 ? `${pendingCount} pending` : 'Syncing…'}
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
      className="cursor-pointer rounded-full"
    >
      <Badge tone="income" aria-live="polite">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Synced</span>
      </Badge>
    </button>
  );
}
