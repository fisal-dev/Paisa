import { LockGate } from '@/features/lock/LockGate';
import { LockProvider } from '@/features/lock/LockContext';
import { SyncProvider } from '@/features/sync/SyncContext';
import { AppRoutes } from './routes';

export function App() {
  return (
    <LockProvider>
      <SyncProvider>
        <LockGate>
          <AppRoutes />
        </LockGate>
      </SyncProvider>
    </LockProvider>
  );
}
