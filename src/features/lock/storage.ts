import { clearStoredCredentials, getStoredCredentials } from '@/lib/api';
import { db } from '@/lib/db';
import { clearWarmHomeCache } from '@/lib/homeCache';
import { clearThemePreference } from '@/lib/theme';
import { clearBiometricCredential } from './biometric';

export const PIN_STORAGE_KEY = 'paisa.pin';
export const LOCKOUT_STORAGE_KEY = 'paisa.lockout';

export const LOCK_IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
export const LOCK_MAX_ATTEMPTS = 5;
export const LOCK_COOLDOWN_MS = 60 * 1000; // 60 seconds

export interface StoredPin {
  salt: string;
  hash: string;
}

export interface LockoutState {
  failedAttempts: number;
  lockedUntil: number | null;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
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

export function getStoredPin(): StoredPin | null {
  try {
    const raw = localStorage.getItem(PIN_STORAGE_KEY);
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

export async function savePin(pin: string): Promise<void> {
  if (!isValidPinFormat(pin)) {
    throw new Error('PIN must be exactly 4 digits.');
  }
  const salt = generateSaltHex(16);
  const hash = await sha256Hex(`${salt}:${pin}`);
  const payload: StoredPin = { salt, hash };
  localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(payload));
}

export async function verifyPin(pin: string): Promise<boolean> {
  if (!isValidPinFormat(pin)) return false;
  const stored = getStoredPin();
  if (!stored) return false;
  const candidateHash = await sha256Hex(`${stored.salt}:${pin}`);
  return constantTimeEquals(candidateHash, stored.hash);
}

export function clearStoredPin(): void {
  localStorage.removeItem(PIN_STORAGE_KEY);
}

export function isDeviceConfigured(): boolean {
  return getStoredCredentials() !== null && getStoredPin() !== null;
}

export function getLockoutState(): LockoutState {
  try {
    const raw = localStorage.getItem(LOCKOUT_STORAGE_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntil: null };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { failedAttempts: 0, lockedUntil: null };
    }
    const rec = parsed as Record<string, unknown>;
    const failedAttempts =
      typeof rec.failedAttempts === 'number' && Number.isFinite(rec.failedAttempts)
        ? Math.max(0, Math.floor(rec.failedAttempts))
        : 0;
    const lockedUntil =
      typeof rec.lockedUntil === 'number' && Number.isFinite(rec.lockedUntil)
        ? rec.lockedUntil
        : null;

    // Auto-clear expired lockout
    if (lockedUntil !== null && lockedUntil <= Date.now()) {
      clearLockoutState();
      return { failedAttempts: 0, lockedUntil: null };
    }

    return { failedAttempts, lockedUntil };
  } catch {
    return { failedAttempts: 0, lockedUntil: null };
  }
}

export function recordFailedPinAttempt(): LockoutState {
  const current = getLockoutState();
  const nextAttempts = current.failedAttempts + 1;
  const nextState: LockoutState =
    nextAttempts >= LOCK_MAX_ATTEMPTS
      ? { failedAttempts: nextAttempts, lockedUntil: Date.now() + LOCK_COOLDOWN_MS }
      : { failedAttempts: nextAttempts, lockedUntil: null };
  localStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify(nextState));
  return nextState;
}

export function clearLockoutState(): void {
  localStorage.removeItem(LOCKOUT_STORAGE_KEY);
}

/**
 * Clears API config, PIN hash, lockout state, and all local IndexedDB tables.
 * Remote Google Sheet data is never deleted.
 */
export async function resetDeviceData(): Promise<void> {
  clearStoredCredentials();
  clearStoredPin();
  clearLockoutState();
  clearBiometricCredential();
  clearThemePreference();
  clearWarmHomeCache();
  await db.transaction(
    'rw',
    [db.entries, db.categories, db.recurring, db.outbox, db.meta],
    async () => {
      await Promise.all([
        db.entries.clear(),
        db.categories.clear(),
        db.recurring.clear(),
        db.outbox.clear(),
        db.meta.clear(),
      ]);
    }
  );
}
