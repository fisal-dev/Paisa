import { LockGate, LockProvider } from '@/features/lock';
import { SyncProvider } from '@/features/sync';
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
