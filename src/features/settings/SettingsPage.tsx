import { useEffect, useState } from 'react';
import {
  ChevronRight,
  Download,
  FileText,
  Fingerprint,
  Info,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Sun,
  X,
} from 'lucide-react';
import pkg from '../../../package.json';
import { Badge, Button, Card, cn } from '@/components/ui';
import { ExportDialog } from '@/features/export/ExportDialog';
import {
  clearBiometricCredential,
  isBiometricEnabled,
  isPlatformBiometricAvailable,
  registerBiometricPrf,
} from '@/features/lock/biometric';
import { getActiveDataKey } from '@/lib/db';
import { ChangePinModal } from '@/features/lock/ChangePinModal';
import { ConfirmPinModal } from '@/features/lock/ConfirmPinModal';
import { ResetDeviceModal } from '@/features/lock/ResetDeviceModal';
import { useLock } from '@/features/lock/LockContext';
import { useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import {
  getPreSaveSlipsEnabled,
  setPreSaveSlipsEnabled,
} from '@/features/slips/slipFetchQueue';
import { useSync } from '@/features/sync/SyncContext';
import { SyncedAgoText } from '@/features/sync/SyncedAgoText';
import { isDemo } from '@/lib/demo';
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from '@/lib/theme';
import { CategoriesSection } from './CategoriesSection';
import { RecurringSection } from './RecurringSection';

const THEME_OPTIONS: readonly { value: ThemePreference; label: string; icon: typeof Monitor }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

const BIO_NUDGE_DISMISSED_KEY = 'paisa.bioNudgeDismissed';

export function SettingsPage() {
  const { lockNow, resetDevice, unlockedViaPin } = useLock();
  const { showToast } = useQuickAdd();
  const { status, pendingCount, isSyncing, lastSyncedAt, lastError, syncNow } = useSync();

  const [changePinOpen, setChangePinOpen] = useState(false);
  const [confirmBiometricOpen, setConfirmBiometricOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [preSaveSlips, setPreSaveSlips] = useState<boolean>(() => getPreSaveSlipsEnabled());

  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(() => isBiometricEnabled());
  const [bioNudgeDismissed, setBioNudgeDismissed] = useState(() => {
    try {
      return localStorage.getItem(BIO_NUDGE_DISMISSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const handleDismissBioNudge = () => {
    setBioNudgeDismissed(true);
    try {
      localStorage.setItem(BIO_NUDGE_DISMISSED_KEY, 'true');
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    let active = true;
    void isPlatformBiometricAvailable().then((available) => {
      if (active) setBiometricAvailable(available);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleThemeChange = (next: ThemePreference) => {
    setThemePref(next);
    setThemePreference(next);
  };

  const handleBiometricToggle = () => {
    if (biometricEnabled) {
      clearBiometricCredential();
      setBiometricEnabled(false);
      showToast('Fingerprint unlock turned off');
    } else {
      setConfirmBiometricOpen(true);
    }
  };

  const handleConfirmPinForBiometric = async () => {
    await registerBiometricPrf(getActiveDataKey());
    setBiometricEnabled(true);
    setConfirmBiometricOpen(false);
    showToast('Fingerprint unlock enabled');
  };

  const syncBadgeLabel =
    status === 'not_configured'
      ? 'Not set up'
      : status === 'offline'
        ? 'Offline'
        : isSyncing
          ? 'Syncing…'
          : status === 'slow'
            ? 'Sync slow, retrying'
            : status === 'error'
              ? 'Error'
              : status === 'pending'
                ? `${pendingCount} pending`
                : 'Synced';

  const syncBadgeTone =
    status === 'not_configured'
      ? 'neutral'
      : status === 'offline' || (status === 'slow' && !isSyncing)
        ? 'warning'
        : isSyncing || status === 'pending'
          ? 'brand'
          : status === 'error'
            ? 'expense'
            : 'income';

  const activeThemeIdx = Math.max(
    0,
    THEME_OPTIONS.findIndex((o) => o.value === themePref)
  );

  return (
    <div className="paisa-settings flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-ink-primary">Settings</h1>
        <p className="mt-0.5 text-xs text-ink-muted">
          Categories, recurring rules, appearance, sync, and device security.
        </p>
      </div>

      {/* One-time dismissible fingerprint nudge after PIN unlock */}
      {unlockedViaPin && biometricAvailable && !biometricEnabled && !bioNudgeDismissed ? (
        <Card
          data-testid="biometric-nudge-card"
          className="flex items-start gap-3 border border-brand/25 bg-brand-soft/45 p-3.5"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-on">
            <Fingerprint className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-ink-primary">
              Turn on fingerprint for instant, offline unlock
            </p>
            <div className="mt-2 flex items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => setConfirmBiometricOpen(true)}
              >
                Enable fingerprint
              </Button>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismissBioNudge}
            aria-label="Dismiss fingerprint suggestion"
            className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted paisa-hover-muted cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </Card>
      ) : null}

      {/* Appearance Section (System / Light / Dark sliding pill) */}
      <section aria-label="Appearance" className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-ink-primary">Appearance</h2>
          <p className="text-xs text-ink-muted">Stored on this device only</p>
        </div>
        <Card className="p-2">
          <div
            role="radiogroup"
            aria-label="Theme preference"
            className="relative grid grid-cols-3 rounded-xl bg-surface-muted p-1"
          >
            <div
              aria-hidden="true"
              className="paisa-pill-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-surface shadow-sm"
              style={{ transform: `translateX(${activeThemeIdx * 100}%)` }}
            />
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
              const selected = themePref === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`theme-option-${value}`}
                  onClick={() => handleThemeChange(value)}
                  className={cn(
                    'relative z-10 flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-bold paisa-press cursor-pointer whitespace-nowrap',
                    selected ? 'text-ink-primary' : 'text-ink-muted'
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </Card>
      </section>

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
            <SyncedAgoText
              lastSyncedAt={lastSyncedAt}
              data-testid="settings-last-synced"
              className="font-mono text-xs font-semibold text-ink-primary tabular-money whitespace-nowrap"
            />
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
              onClick={() => void syncNow({ manual: true })}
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

      {/* Salary Slips Offline Pre-save */}
      <section aria-label="Salary Slips" className="flex flex-col gap-3">
        <h2 className="text-sm font-bold text-ink-primary">Salary Slips</h2>
        <Card padded={false} className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <FileText className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-primary">
                  Pre-save latest payslips for offline
                </p>
                <p className="truncate text-xs text-ink-muted">
                  Quietly caches the 3 newest slips on this device
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={preSaveSlips}
              aria-label="Pre-save latest payslips for offline"
              data-testid="presave-slips-toggle"
              onClick={() => {
                const next = !preSaveSlips;
                setPreSaveSlips(next);
                setPreSaveSlipsEnabled(next);
              }}
              className="flex h-11 w-14 shrink-0 items-center justify-end cursor-pointer"
            >
              <span
                className={cn(
                  'relative inline-flex h-7 w-12 items-center rounded-full p-1 transition-opacity duration-150',
                  preSaveSlips ? 'bg-brand' : 'bg-border-strong'
                )}
              >
                <span
                  className="paisa-switch-knob h-5 w-5 rounded-full bg-white shadow-sm"
                  style={{
                    transform: preSaveSlips ? 'translateX(20px)' : 'translateX(0px)',
                  }}
                />
              </span>
            </button>
          </div>
        </Card>
      </section>

      {/* Export */}
      <section aria-label="Export" className="flex flex-col gap-3">
        <h2 className="text-sm font-bold text-ink-primary">Export</h2>
        <Card padded={false} className="overflow-hidden">
          <button
            type="button"
            data-testid="settings-export-data"
            onClick={() => setExportOpen(true)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left paisa-hover-muted paisa-press cursor-pointer"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <Download className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-primary">
                  Export data
                </p>
                <p className="truncate text-xs text-ink-muted">
                  Excel workbook or print-ready PDF report
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </button>
        </Card>
      </section>

      {/* Security Section */}
      <section aria-label="Security" className="flex flex-col gap-3">
        <h2 className="text-sm font-bold text-ink-primary">Security</h2>
        <Card padded={false} className="divide-y divide-border-subtle overflow-hidden">
          {biometricAvailable ? (
            <div
              data-testid="biometric-setting-row"
              className="flex items-center justify-between gap-3 px-4 py-2.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Fingerprint className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink-primary">
                    Unlock with fingerprint
                  </p>
                  <p className="truncate text-xs text-ink-muted">
                    PIN always stays available as fallback
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={biometricEnabled}
                aria-label="Unlock with fingerprint"
                data-testid="biometric-toggle"
                onClick={handleBiometricToggle}
                className="flex h-11 w-14 shrink-0 items-center justify-end cursor-pointer"
              >
                <span
                  className={cn(
                    'relative inline-flex h-7 w-12 items-center rounded-full p-1 transition-opacity duration-150',
                    biometricEnabled ? 'bg-brand' : 'bg-border-strong'
                  )}
                >
                  <span
                    className="paisa-switch-knob h-5 w-5 rounded-full bg-white shadow-sm"
                    style={{
                      transform: biometricEnabled ? 'translateX(20px)' : 'translateX(0px)',
                    }}
                  />
                </span>
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setChangePinOpen(true)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left paisa-hover-muted paisa-press cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-ink-secondary">
                <KeyRound className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-primary">Change PIN</p>
                <p className="truncate text-xs text-ink-muted">Update your 4-digit unlock PIN</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={lockNow}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left paisa-hover-muted paisa-press cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-ink-secondary">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-primary">Lock app now</p>
                <p className="truncate text-xs text-ink-muted">Auto-locks after 60 s in background</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </button>

          {isDemo ? null : (
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left paisa-hover-expense paisa-press cursor-pointer"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-expense-soft text-expense">
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-expense">Reset this device</p>
                  <p className="truncate text-xs text-ink-muted">Clears config, PIN, and local data</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-expense/70" aria-hidden="true" />
            </button>
          )}
        </Card>
        <p className="px-1 text-[11px] leading-relaxed text-ink-muted">
          Salary slips are stored in your private Google Drive (same trust level as your Sheet) and encrypted with your data key on this device.
        </p>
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

      <ExportDialog
        open={exportOpen}
        initialPeriod={{ kind: 'all' }}
        onClose={() => setExportOpen(false)}
      />
      <ConfirmPinModal
        open={confirmBiometricOpen}
        title="Confirm your PIN"
        subtitle="Verify your current 4-digit PIN to enable fingerprint unlock"
        onClose={() => setConfirmBiometricOpen(false)}
        onVerified={handleConfirmPinForBiometric}
      />
      <ChangePinModal
        open={changePinOpen}
        onClose={() => setChangePinOpen(false)}
        onPinChanged={() => {
          const wasBio = biometricEnabled;
          setBiometricEnabled(false);
          if (wasBio) {
            showToast('PIN updated — please re-enroll fingerprint unlock.');
          }
        }}
      />
      <ResetDeviceModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirmReset={resetDevice}
      />
    </div>
  );
}

export default SettingsPage;
