import { lazy, Suspense, useEffect } from 'react';
import { NavLink, Outlet } from 'react-router';
import { BarChart3, Home, Plus, Settings } from 'lucide-react';
import { cn } from '@/components/ui';
import { QuickAddProvider, useQuickAdd } from '@/features/quickAdd/QuickAddContext';
import { UndoToast } from '@/features/quickAdd/UndoToast';
import { SyncBadge } from '@/features/sync/SyncBadge';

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
  { to: '/settings', label: 'Settings', icon: Settings },
];

function AppShell() {
  const { open, openQuickAdd } = useQuickAdd();

  // Warm the QuickAddSheet chunk gently after first paint so tapping '+' is instant
  useEffect(() => {
    const id = window.setTimeout(() => {
      void import('@/features/quickAdd/QuickAddSheet');
    }, 800);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <div className="min-h-[100dvh] w-full bg-canvas">
      {/* Centered 480px mobile-first column */}
      <div
        className="relative mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col bg-app sm:border-x sm:border-border-subtle"
        style={{ boxShadow: 'var(--shadow-shell)' }}
      >
        {/* Top Bar with safe-area top/horizontal padding */}
        <header
          className="paisa-glass sticky top-0 z-30 border-b border-border-subtle"
          style={{
            paddingTop: 'var(--safe-top)',
            paddingLeft: 'var(--safe-left)',
            paddingRight: 'var(--safe-right)',
          }}
        >
          <div className="flex min-h-[56px] items-center justify-between gap-2 px-3 min-[360px]:px-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white shadow-sm"
                style={{ backgroundColor: 'var(--brand-navy)' }}
                aria-hidden="true"
              >
                ₹
              </span>
              <span className="truncate text-base font-extrabold tracking-tight text-ink-primary">
                Paisa
              </span>
            </div>

            <SyncBadge />
          </div>
        </header>

        {/* Main Content — clears bottom tab bar + 56px FAB + 16px gap + breathing room + safe-area */}
        <main
          className="flex-1 px-3 pt-4 min-[360px]:px-4"
          style={{
            paddingBottom: 'calc(var(--tabbar-height) + var(--safe-bottom) + 6.5rem)',
            paddingLeft: 'max(0.75rem, var(--safe-left))',
            paddingRight: 'max(0.75rem, var(--safe-right))',
          }}
        >
          <Outlet />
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
              className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-brand-on transition-transform duration-150 hover:bg-brand-hover active:scale-95 cursor-pointer"
              style={{ boxShadow: 'var(--shadow-fab)' }}
            >
              <Plus className="h-7 w-7 stroke-[2.5]" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Fixed Bottom Tab Bar */}
        <nav
          aria-label="Primary navigation"
          className="paisa-glass fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[480px] border-t border-border-subtle sm:border-x"
          style={{ paddingBottom: 'var(--safe-bottom)' }}
        >
          <div className="grid h-16 grid-cols-3 items-center px-2">
            {NAV_TABS.map(({ to, label, end, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold',
                    isActive
                      ? 'text-brand'
                      : 'text-ink-muted hover:text-ink-primary'
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={cn(
                        'flex h-7 w-12 items-center justify-center rounded-full',
                        isActive && 'bg-brand-soft'
                      )}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span>{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </nav>

        {open ? (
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
