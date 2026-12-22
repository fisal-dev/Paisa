import { clearRuntimeCredentials } from '@/lib/api';
import { deleteAllLocalDatabases } from '@/lib/db';
import { exitDemo, isDemo } from '@/lib/demo';
import { clearDeviceRecord, getDeviceRecord } from '@/lib/deviceRecord';
import { clearThemePreference } from '@/lib/theme';

const BIOMETRIC_STORAGE_KEY = 'paisa.biometric';

export const LOCK_IDLE_TIMEOUT_MS = 60 * 1000; // 60 seconds in background

export function isDeviceConfigured(): boolean {
  return getDeviceRecord() !== null;
}

/**
 * Wipes all local Paisa data (encrypted IndexedDB, Paisa localStorage keys,
 * in-memory credentials & keys) so the app returns cleanly to Setup.
 */
export async function resetDeviceData(): Promise<void> {
  if (isDemo) {
    exitDemo();
    return;
  }
  clearRuntimeCredentials();
  clearDeviceRecord();
  localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
  localStorage.removeItem('paisa.bioNudgeDismissed');
  clearThemePreference();
  await deleteAllLocalDatabases();
}
