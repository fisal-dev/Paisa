import { LockGate } from '@/features/lock/LockGate';
import { LockProvider } from '@/features/lock/LockContext';
import { SyncProvider } from '@/features/sync/SyncContext';
import { AppErrorBoundary } from './AppErrorBoundary';
import { AppRoutes } from './routes';

export function App() {
  return (
    <LockProvider>
      <AppErrorBoundary>
        <SyncProvider>
          <LockGate>
            <AppRoutes />
          </LockGate>
        </SyncProvider>
      </AppErrorBoundary>
    </LockProvider>
  );
}
