/**
 * Non-secret device metadata stored in `localStorage['paisa.device']`.
 * Contains ONLY: deviceId, apiUrl, kdfSalt, pinSalt, wrappedDK, wrappedDKIv, version, weakKey.
 * Never stores the secret key, PIN verifier, server share, or any financial data.
 */

import { isDemo } from './demo';

export const DEVICE_RECORD_KEY = 'paisa.device';

export interface DeviceRecordV1 {
  version: 1;
  deviceId: string;
  apiUrl: string;
  kdfSalt: string; // base64 (16 bytes)
  pinSalt: string; // base64 (16 bytes)
  wrappedDK: string; // base64
  wrappedDKIv: string; // base64 (12 bytes)
  weakKey?: boolean;
}

let demoRecord: DeviceRecordV1 | null = null;

export function getDeviceRecord(): DeviceRecordV1 | null {
  if (isDemo) return demoRecord;
  try {
    const raw = localStorage.getItem(DEVICE_RECORD_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const r = parsed as Record<string, unknown>;
    if (r.version !== 1) return null;
    const deviceId = typeof r.deviceId === 'string' ? r.deviceId.trim() : '';
    const apiUrl = typeof r.apiUrl === 'string' ? r.apiUrl.trim() : '';
    const kdfSalt = typeof r.kdfSalt === 'string' ? r.kdfSalt : '';
    const pinSalt = typeof r.pinSalt === 'string' ? r.pinSalt : '';
    const wrappedDK = typeof r.wrappedDK === 'string' ? r.wrappedDK : '';
    const wrappedDKIv = typeof r.wrappedDKIv === 'string' ? r.wrappedDKIv : '';
    if (!deviceId || !apiUrl || !kdfSalt || !pinSalt || !wrappedDK || !wrappedDKIv) {
      return null;
    }
    return {
      version: 1,
      deviceId,
      apiUrl,
      kdfSalt,
      pinSalt,
      wrappedDK,
      wrappedDKIv,
      ...(typeof r.weakKey === 'boolean' ? { weakKey: r.weakKey } : {}),
    };
  } catch {
    return null;
  }
}

export function saveDeviceRecord(record: DeviceRecordV1): void {
  if (isDemo) {
    demoRecord = record;
    return;
  }
  localStorage.setItem(DEVICE_RECORD_KEY, JSON.stringify(record));
}

export function clearDeviceRecord(): void {
  if (isDemo) {
    demoRecord = null;
    return;
  }
  localStorage.removeItem(DEVICE_RECORD_KEY);
}

export function getKnownApiUrl(): string | null {
  return getDeviceRecord()?.apiUrl || null;
}
