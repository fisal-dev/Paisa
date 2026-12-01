import { clearRuntimeCredentials } from '@/lib/api';
import { deleteAllLocalDatabases } from '@/lib/db';
import {
  clearDeviceRecord,
  clearLegacyApiCredentials,
  getDeviceRecord,
  getLegacyApiCredentials,
} from '@/lib/deviceRecord';
import { clearThemePreference } from '@/lib/theme';

export const LEGACY_PIN_STORAGE_KEY = 'paisa.pin';
export const LEGACY_LOCKOUT_STORAGE_KEY = 'paisa.lockout';
const BIOMETRIC_STORAGE_KEY = 'paisa.biometric';

export const LOCK_IDLE_TIMEOUT_MS = 60 * 1000; // 60 seconds in background

interface LegacyStoredPin {
  salt: string;
  hash: string;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export function getLegacyStoredPin(): LegacyStoredPin | null {
  try {
    const raw = localStorage.getItem(LEGACY_PIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    const salt = typeof record.salt === 'string' ? record.salt : '';
    const hash = typeof record.hash === 'string' ? record.hash : '';
    if (!salt || !hash) return null;
    return { salt, hash };
  } catch {
    return null;
  }
}

/** Used ONE LAST TIME during v0 -> v1 migration, then deleted. */
export async function verifyLegacyPin(pin: string): Promise<boolean> {
  if (!isValidPinFormat(pin)) return false;
  const stored = getLegacyStoredPin();
  if (!stored) return false;
  const candidateHash = await sha256Hex(`${stored.salt}:${pin}`);
  return constantTimeEquals(candidateHash, stored.hash);
}

export function clearLegacyAuthStorage(): void {
  localStorage.removeItem(LEGACY_PIN_STORAGE_KEY);
  localStorage.removeItem(LEGACY_LOCKOUT_STORAGE_KEY);
  clearLegacyApiCredentials();
}

export function isLegacyV0Device(): boolean {
  if (getDeviceRecord() !== null) return false;
  return getLegacyApiCredentials() !== null && getLegacyStoredPin() !== null;
}

export function isDeviceConfigured(): boolean {
  return getDeviceRecord() !== null || isLegacyV0Device();
}

/**
 * Wipes all local Paisa data (encrypted & legacy IndexedDB, Paisa localStorage keys,
 * in-memory credentials & keys) so the app returns cleanly to Setup.
 */
export async function resetDeviceData(): Promise<void> {
  clearRuntimeCredentials();
  clearDeviceRecord();
  clearLegacyAuthStorage();
  localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
  localStorage.removeItem('paisa.bioNudgeDismissed');
  clearThemePreference();
  await deleteAllLocalDatabases();
}
