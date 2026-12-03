import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { AlertTriangle, BarChart3, FileText, Home, Plus, Settings } from 'lucide-react';
import { BrandMark, cn } from '@/components/ui';
import { useLock } from '@/features/lock/LockContext';
import { QuickAddProvider, useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { UndoToast } from '@/features/quickAdd/UndoToast';
import { getNewPayslipBannerItems } from '@/features/slips/slipSalaryHelpers';
import { SyncBadge } from '@/features/sync/SyncBadge';
import { useDismissedSlipIds, useEntries, useSlips } from '@/lib/db';
import { useDirection } from '@/lib/motion';

const QuickAddSheet = lazy(() => import('@/features/quickAdd/QuickAddSheet'));

interface NavTab {
  to: string;
  label: string;
  end?: boolean;
  icon: typeof Home;
}

const NAV_TABS: readonly NavTab[] = [
  { to: '/', label: 'Home', end: true, icon: Home },
  { to: '/year', label: 'Year', icon: BarChart3 },
  { to: '/slips', label: 'Slips', icon: FileText },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function getActiveTabIndex(pathname: string): number {
  if (pathname.startsWith('/year')) return 1;
  if (pathname.startsWith('/slips')) return 2;
  if (pathname.startsWith('/settings')) return 3;
  return 0;
}

function AnimatedOutlet({ tabIndex }: { tabIndex: number }) {
  const location = useLocation();
  const { direction, changeKey } = useDirection(tabIndex);

  // Start each tab at top on switch without jumping during initial mount
  useEffect(() => {
    if (changeKey > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [changeKey]);

  const animClass =
    direction === 'forward'
      ? 'paisa-tab-forward'
      : direction === 'backward'
        ? 'paisa-tab-backward'
        : undefined;

  return (
    <div
      key={location.pathname}
      data-testid="animated-route-view"
      className={cn('flex flex-1 flex-col min-h-0', animClass)}
    >
      <Outlet />
    </div>
  );
}

function AppShell() {
  const { open, openQuickAdd } = useQuickAdd();
  const { weakKey } = useLock();
  const location = useLocation();
  const [sheetLoaded, setSheetLoaded] = useState(false);

  const allSlips = useSlips();
  const allEntries = useEntries();
  const dismissedSlipIds = useDismissedSlipIds();
  const hasNewSlips = useMemo(
    () => getNewPayslipBannerItems(allSlips, allEntries, dismissedSlipIds).length > 0,
    [allSlips, allEntries, dismissedSlipIds]
  );

  // Keep QuickAddSheet mounted after first open so rapid open/close is interruptible
  if (open && !sheetLoaded) {
    setSheetLoaded(true);
  }

  // Warm the QuickAddSheet chunk gently after first paint so tapping '+' is instant
  useEffect(() => {
    const id = window.setTimeout(() => {
      void import('@/features/quickAdd/QuickAddSheet');
    }, 800);
    return () => window.clearTimeout(id);
  }, []);

  const activeTabIndex = getActiveTabIndex(location.pathname);
  const isHomeRoute = activeTabIndex === 0;

  return (
    <div className="min-h-[100dvh] w-full bg-canvas">
      {/* Centered 480px mobile-first column */}
      <div
        className="paisa-app-shell relative mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col bg-app sm:border-x sm:border-border-subtle"
        style={{ boxShadow: 'var(--shadow-shell)' }}
      >
        {/* Solid Opaque Top Header — never animates */}
        <header
          data-testid="app-top-header"
          className="sticky top-0 z-30 border-b border-border-subtle bg-surface"
          style={{
            boxShadow: 'var(--shadow-header)',
            paddingTop: 'var(--safe-top)',
            paddingLeft: 'var(--safe-left)',
            paddingRight: 'var(--safe-right)',
          }}
        >
          <div className="flex min-h-[56px] items-center justify-between gap-2 px-3 min-[360px]:px-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark size={32} className="rounded-xl shadow-sm" />
              <span className="truncate text-base font-extrabold tracking-tight text-ink-primary">
                Paisa
              </span>
            </div>

            <SyncBadge />
          </div>
        </header>

        {weakKey ? (
          <div
            data-testid="weak-key-banner"
            role="alert"
            className="flex items-start gap-2 border-b border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs font-semibold text-warning"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Your secret key is short. Set a longer one with setupKey() in Apps Script, then re-enter it on each device.
            </span>
          </div>
        ) : null}

        {/* Main Content — overflow-x: clip prevents horizontal overflow during slides */}
        <main
          className="flex flex-1 flex-col overflow-x-clip px-3 pt-4 min-[360px]:px-4"
          style={{
            paddingBottom: isHomeRoute
              ? 'calc(var(--tabbar-height) + var(--safe-bottom))'
              : 'calc(var(--tabbar-height) + var(--safe-bottom) + 6.5rem)',
            paddingLeft: 'max(0.75rem, var(--safe-left))',
            paddingRight: 'max(0.75rem, var(--safe-right))',
          }}
        >
          <AnimatedOutlet tabIndex={activeTabIndex} />
        </main>

        {/* Floating + Action Button anchored bottom-right inside the 480px column */}
        <div
          className="pointer-events-none fixed inset-x-0 z-40 mx-auto w-full max-w-[480px] px-4"
          style={{
            bottom: 'calc(var(--tabbar-height) + var(--safe-bottom) + 1rem)',
          }}
        >
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openQuickAdd}
              aria-label="Quick add entry"
              className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-brand-on paisa-press paisa-hover-brand paisa-hover-lift cursor-pointer"
              style={{ boxShadow: 'var(--shadow-fab)' }}
            >
              <Plus className="h-7 w-7 stroke-[2.5]" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Solid Opaque Fixed Bottom Tab Bar — never animates; active pill slides via transform */}
        <nav
          data-testid="app-bottom-tabbar"
          aria-label="Primary navigation"
          className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[480px] border-t border-border-subtle bg-surface sm:border-x"
          style={{
            boxShadow: 'var(--shadow-tabbar)',
            paddingBottom: 'var(--safe-bottom)',
          }}
        >
          <div className="relative grid h-16 grid-cols-4 items-center px-1.5 min-[360px]:px-2">
            {/* Sliding active pill indicator (--dur-base ease-out) */}
            <div
              aria-hidden="true"
              className="paisa-tab-pill pointer-events-none absolute top-[10px] left-1.5 flex w-[calc((100%-0.75rem)/4)] justify-center min-[360px]:left-2 min-[360px]:w-[calc((100%-1rem)/4)]"
              style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
            >
              <span className="h-7 w-11 rounded-full bg-brand-soft min-[360px]:w-12" />
            </div>

            {NAV_TABS.map(({ to, label, end, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'relative z-10 flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold paisa-press cursor-pointer',
                    isActive ? 'text-brand' : 'text-ink-muted'
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      key={isActive ? 'active' : 'idle'}
                      className={cn(
                        'relative flex h-7 w-11 items-center justify-center min-[360px]:w-12',
                        isActive && 'paisa-tab-icon-pop'
                      )}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      {to === '/slips' && hasNewSlips ? (
                        <span
                          data-testid="slips-tab-dot"
                          aria-label="New payslip received"
                          className="absolute top-0.5 right-2.5 h-2 w-2 rounded-full bg-brand ring-2 ring-surface"
                        />
                      ) : null}
                    </span>
                    <span className="leading-none">{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </nav>

        {sheetLoaded ? (
          <Suspense fallback={null}>
            <QuickAddSheet />
          </Suspense>
        ) : null}
        <UndoToast />
      </div>
    </div>
  );
}

export function AppLayout() {
  return (
    <QuickAddProvider>
      <AppShell />
    </QuickAddProvider>
  );
}
