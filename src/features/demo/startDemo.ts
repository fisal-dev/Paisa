import Dexie from 'dexie';
import { setupEncryptedDevice } from '@/features/lock/authFlow';
import { sync } from '@/features/sync/syncEngine';
import { DEMO_DB_NAME, DEMO_PIN } from '@/lib/demo';

/** Sets up a throwaway device through the app's normal setup, then fills it with sample data. */
export async function startDemo(): Promise<void> {
  await Dexie.delete(DEMO_DB_NAME);
  await setupEncryptedDevice(
    { apiUrl: 'https://demo.invalid', apiKey: 'demo-key-that-opens-nothing-at-all' },
    DEMO_PIN
  );
  const result = await sync();
  if (!result.ok) throw new Error(result.error ?? 'Demo data could not be loaded');
}
