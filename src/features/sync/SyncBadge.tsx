import { AlertCircle, AlertTriangle, Check, CloudOff, RefreshCw } from 'lucide-react';
import { Badge, cn } from '@/components/ui';
import { useSync } from './SyncContext';

export function SyncBadge() {
  const { status, pendingCount, isSyncing, lastError, syncNow } = useSync();

  if (status === 'not_configured') {
    return (
      <Badge key="not_configured" tone="neutral" aria-live="polite" className="paisa-badge-fade shrink-0">
        <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Not set up</span>
      </Badge>
    );
  }

  if (status === 'offline') {
    return (
      <Badge key="offline" tone="warning" aria-live="polite" className="paisa-badge-fade shrink-0">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="tabular-money whitespace-nowrap">
          {pendingCount > 0 ? `Offline · ${pendingCount}` : 'Offline'}
        </span>
      </Badge>
    );
  }

  if (status === 'error') {
    return (
      <button
        key="error"
        type="button"
        onClick={() => void syncNow()}
        title={lastError ?? 'Sync failed. Tap to retry.'}
        aria-label="Sync error. Tap to retry."
        className="paisa-badge-fade paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer focus-visible:outline-2"
      >
        <Badge tone="expense" aria-live="polite">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Sync error</span>
        </Badge>
      </button>
    );
  }

  if (status === 'pending' || isSyncing) {
    return (
      <button
        key={isSyncing ? 'syncing' : 'pending'}
        type="button"
        onClick={() => void syncNow()}
        disabled={isSyncing}
        aria-label={isSyncing ? 'Syncing with Google Sheet' : `${pendingCount} changes pending sync`}
        className="paisa-badge-fade paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer disabled:cursor-default"
      >
        <Badge tone="brand" aria-live="polite">
          <RefreshCw
            className={cn('h-3.5 w-3.5 shrink-0', isSyncing && 'animate-spin')}
            aria-hidden="true"
          />
          <span className="tabular-money whitespace-nowrap">
            {pendingCount > 0 ? `${pendingCount} pending` : 'Syncing…'}
          </span>
        </Badge>
      </button>
    );
  }

  return (
    <button
      key="synced"
      type="button"
      onClick={() => void syncNow()}
      aria-label="Synced with Google Sheet. Tap to sync now."
      className="paisa-badge-fade paisa-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-full cursor-pointer"
    >
      <Badge tone="income" aria-live="polite">
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Synced</span>
      </Badge>
    </button>
  );
}
