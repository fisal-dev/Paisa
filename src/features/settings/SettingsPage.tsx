import { useState } from 'react';
import {
  ChevronRight,
  Download,
  Info,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import pkg from '../../../package.json';
import { Badge, Button, Card, cn } from '@/components/ui';
import { exportAllToExcel } from '@/features/export';
import { ChangePinModal } from '@/features/lock/ChangePinModal';
import { ResetDeviceModal } from '@/features/lock/ResetDeviceModal';
import { useLock } from '@/features/lock/LockContext';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { useSync } from '@/features/sync/SyncContext';
import { CategoriesSection } from './CategoriesSection';
import { RecurringSection } from './RecurringSection';

function formatLastSynced(iso: string | null): string {
  if (!iso) return 'Never synced';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Recently';
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function SettingsPage() {
  const { lockNow, resetDevice } = useLock();
  const { showToast } = useQuickAdd();
  const { status, pendingCount, isSyncing, lastSyncedAt, lastError, syncNow } = useSync();

  const [changePinOpen, setChangePinOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [exportingAll, setExportingAll] = useState(false);

  const handleExportAll = async () => {
    if (exportingAll) return;
    setExportingAll(true);
    try {
      const filename = await exportAllToExcel();
      showToast(`Exported ${filename}`);
    } finally {
      setExportingAll(false);
    }
  };

  const syncBadgeLabel =
    status === 'not_configured'
      ? 'Not set up'
      : status === 'offline'
        ? 'Offline'
        : status === 'error'
          ? 'Error'
          : isSyncing
            ? 'Syncing…'
            : status === 'pending'
              ? `${pendingCount} pending`
              : 'Synced';

  const syncBadgeTone =
    status === 'not_configured'
      ? 'neutral'
      : status === 'offline'
        ? 'warning'
        : status === 'error'
          ? 'expense'
          : status === 'pending' || isSyncing
            ? 'brand'
            : 'income';

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-ink-primary">Settings</h1>
        <p className="mt-0.5 text-xs text-ink-muted">
          Categories, recurring rules, sync, and device security.
        </p>
      </div>

      {/* Categories CRUD, drag reorder, archive */}
      <CategoriesSection />

      {/* Recurring Rules + Generate now */}
      <RecurringSection />

      {/* Sync Section */}
      <section aria-label="Sync" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-ink-primary">Sync</h2>
            <p className="text-xs text-ink-muted">Local-first Dexie outbox to Google Sheets</p>
          </div>
          <Badge tone={syncBadgeTone} data-testid="settings-sync-status">
            {syncBadgeLabel}
          </Badge>
        </div>

        <Card padded={false} className="divide-y divide-border-subtle overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-xs font-medium text-ink-muted">Last synced</span>
            <span
              data-testid="settings-last-synced"
              className="font-mono text-xs font-semibold text-ink-primary tabular-money"
            >
              {formatLastSynced(lastSyncedAt)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-xs font-medium text-ink-muted">Pending changes</span>
            <span
              data-testid="settings-pending-count"
              className="font-mono text-xs font-semibold text-ink-primary tabular-money"
            >
              {pendingCount}
            </span>
          </div>

          {lastError ? (
            <div className="bg-expense-soft/60 px-4 py-2.5 text-xs font-semibold text-expense">
              {lastError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3">
            <span className="min-w-0 flex-1 text-xs text-ink-muted">
              Auto-syncs on unlock, online, 60s, and 1s after save
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void syncNow()}
              disabled={isSyncing || status === 'offline' || status === 'not_configured'}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', isSyncing && 'animate-spin')}
                aria-hidden="true"
              />
              <span>{isSyncing ? 'Syncing…' : 'Sync now'}</span>
            </Button>
          </div>
        </Card>
      </section>

      {/* Export */}
      <section aria-label="Export" className="flex flex-col gap-3">
        <h2 className="text-sm font-bold text-ink-primary">Export</h2>
        <Card padded={false} className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <Download className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-primary">
                  Export all years (.xlsx)
                </p>
                <p className="truncate text-xs text-ink-muted">
                  Entries, summaries, categories & years
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={exportingAll}
              onClick={() => void handleExportAll()}
            >
              {exportingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              <span>{exportingAll ? 'Exporting…' : 'Export all'}</span>
            </Button>
          </div>
        </Card>
      </section>

      {/* Security Section */}
      <section aria-label="Security" className="flex flex-col gap-3">
        <h2 className="text-sm font-bold text-ink-primary">Security</h2>
        <Card padded={false} className="divide-y divide-border-subtle overflow-hidden">
          <button
            type="button"
            onClick={() => setChangePinOpen(true)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-surface-muted cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-muted text-ink-secondary">
                <KeyRound className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink-primary">Change PIN</p>
                <p className="text-xs text-ink-muted">Update your 4-digit unlock PIN</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={lockNow}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-surface-muted cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-muted text-ink-secondary">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink-primary">Lock app now</p>
                <p className="text-xs text-ink-muted">Auto-locks after 5 min in background</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-expense-soft/60 cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-expense-soft text-expense">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-expense">Reset this device</p>
                <p className="text-xs text-ink-muted">Clears config, PIN, and local data</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-expense/70" aria-hidden="true" />
          </button>
        </Card>
      </section>

      {/* About Section */}
      <section aria-label="About" className="flex flex-col gap-3">
        <h2 className="text-sm font-bold text-ink-primary">About</h2>
        <Card padded={false} className="divide-y divide-border-subtle overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Info className="h-4 w-4 text-ink-muted" aria-hidden="true" />
              <span className="text-xs font-medium text-ink-muted">App version</span>
            </div>
            <span
              data-testid="about-app-version"
              className="font-mono text-xs font-bold text-ink-primary tabular-money"
            >
              v{pkg.version}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-xs font-medium text-ink-muted">Currency & Timezone</span>
            <span className="font-mono text-xs font-semibold text-ink-secondary">
              INR (₹) · Asia/Kolkata
            </span>
          </div>
        </Card>
      </section>

      <ChangePinModal open={changePinOpen} onClose={() => setChangePinOpen(false)} />
      <ResetDeviceModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirmReset={resetDevice}
      />
    </div>
  );
}

export default SettingsPage;
