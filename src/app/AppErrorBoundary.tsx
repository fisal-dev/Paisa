import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui';
import { useLock } from '@/features/lock/LockContext';
import { LockedError, lockEncryptedStore } from '@/lib/db';

interface InnerProps {
  children: ReactNode;
  onLockedError: () => void;
}

interface InnerState {
  error: Error | null;
  recoveringLock: boolean;
}

class AppErrorBoundaryInner extends Component<InnerProps, InnerState> {
  state: InnerState = { error: null, recoveringLock: false };

  static getDerivedStateFromError(error: Error): InnerState {
    if (error instanceof LockedError) {
      return { error: null, recoveringLock: true };
    }
    return { error, recoveringLock: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error('AppErrorBoundary caught error:', error, info);
    if (error instanceof LockedError) {
      this.props.onLockedError();
      lockEncryptedStore();
      this.setState({ error: null, recoveringLock: false });
    }
  }

  render() {
    const { error, recoveringLock } = this.state;
    if (recoveringLock) {
      return null;
    }
    if (!error) {
      return this.props.children;
    }

    return (
      <div className="min-h-[100dvh] w-full bg-canvas">
        <div
          className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col items-center justify-center bg-app px-6 text-center sm:border-x sm:border-border-subtle"
          style={{
            boxShadow: 'var(--shadow-shell)',
            paddingTop: 'calc(2rem + var(--safe-top))',
            paddingBottom: 'calc(2rem + var(--safe-bottom))',
          }}
        >
          <div
            className="flex h-14 w-14 items-center justify-center rounded-2xl text-2xl font-extrabold text-white shadow-md"
            style={{
              background: 'linear-gradient(145deg, #27457B 0%, #1F3864 60%, #132444 100%)',
            }}
            aria-hidden="true"
          >
            ₹
          </div>

          <h1 className="mt-5 text-xl font-extrabold tracking-tight text-ink-primary">
            Something went wrong
          </h1>
          <p className="mt-2 max-w-[300px] text-xs leading-relaxed text-ink-muted">
            {error.message || 'An unexpected error occurred.'}
          </p>

          <Button
            variant="primary"
            size="lg"
            onClick={() => window.location.reload()}
            className="mt-6"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Reload</span>
          </Button>
        </div>
      </div>
    );
  }
}

export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const { lockNow } = useLock();
  return (
    <AppErrorBoundaryInner onLockedError={lockNow}>
      {children}
    </AppErrorBoundaryInner>
  );
}
