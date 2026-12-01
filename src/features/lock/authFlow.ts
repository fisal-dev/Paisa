import {
  api,
  getRuntimeCredentials,
  type ApiCredentials,
} from '@/lib/api';
import {
  base64ToBytes,
  bytesToBase64,
  deriveKek,
  derivePbkdf2Bits,
  derivePinVerifier,
  exportAndWrapDataKey,
  generateDeviceId,
  importDataKeyBundle,
  randomBytes,
  unwrapDataKey,
  wrapDataKey,
  zeroBytes,
} from '@/lib/crypto';
import {
  getActiveDataKey,
  storeEncryptedApiKey,
  unlockEncryptedStore,
} from '@/lib/db';
import {
  getDeviceRecord,
  saveDeviceRecord,
  type DeviceRecordV1,
} from '@/lib/deviceRecord';
import { clearBiometricCredential } from './biometric';

export class CorruptLocalStateError extends Error {
  constructor(message = 'Encrypted local data could not be decrypted. Reset this device to recover.') {
    super(message);
    this.name = 'CorruptLocalStateError';
  }
}

export class OfflineAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OfflineAuthError';
  }
}

/**
 * §1 + §9: Generates DK, S, salts, deviceId, registers the device on Apps Script,
 * stores the encrypted secret key + non-secret DeviceRecordV1, and unlocks the store.
 */
export async function setupEncryptedDevice(
  credentials: ApiCredentials,
  pin: string,
  knownWeakKey?: boolean
): Promise<{ weakKey: boolean }> {
  const dkRaw = randomBytes(32);
  const sBytes = randomBytes(32);
  const kdfSalt = randomBytes(16);
  const pinSalt = randomBytes(16);
  const deviceId = generateDeviceId();
  let pBytes: Uint8Array<ArrayBuffer> | null = null;

  try {
    pBytes = await derivePbkdf2Bits(pin, kdfSalt);
    const verifier = await derivePinVerifier(pin, pinSalt);
    const kek = await deriveKek(pBytes, sBytes);
    const wrapped = await wrapDataKey(dkRaw, kek);
    const shareB64 = bytesToBase64(sBytes);

    const res = await api.registerDevice(
      { deviceId, verifier, share: shareB64 },
      credentials
    );

    const dk = await importDataKeyBundle(dkRaw);
    const weakKey = Boolean(res.data.weakKey ?? knownWeakKey);

    const record: DeviceRecordV1 = {
      version: 1,
      deviceId,
      apiUrl: credentials.apiUrl.trim(),
      kdfSalt: bytesToBase64(kdfSalt),
      pinSalt: bytesToBase64(pinSalt),
      wrappedDK: wrapped.wrapped,
      wrappedDKIv: wrapped.iv,
      ...(weakKey ? { weakKey: true } : {}),
    };

    await storeEncryptedApiKey(dk, credentials.apiUrl, credentials.apiKey);
    saveDeviceRecord(record);
    await unlockEncryptedStore(dk);

    return { weakKey };
  } finally {
    zeroBytes(dkRaw);
    zeroBytes(sBytes);
    zeroBytes(pBytes);
  }
}

/**
 * §4: Server-checked PIN unlock.
 * Derives V -> calls unlockDevice -> receives S -> derives KEK -> unwraps DK -> unlocks store.
 */
export async function unlockWithPin(pin: string): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new OfflineAuthError('Connect to the internet to unlock with PIN');
  }

  const record = getDeviceRecord();
  if (!record) {
    throw new CorruptLocalStateError();
  }

  const pinSalt = base64ToBytes(record.pinSalt);
  const kdfSalt = base64ToBytes(record.kdfSalt);
  const verifier = await derivePinVerifier(pin, pinSalt);

  const res = await api.unlockDevice(
    { deviceId: record.deviceId, verifier },
    record.apiUrl
  );

  const sBytes = base64ToBytes(res.data.share);
  let pBytes: Uint8Array<ArrayBuffer> | null = null;

  try {
    pBytes = await derivePbkdf2Bits(pin, kdfSalt);
    const kek = await deriveKek(pBytes, sBytes);
    let dk;
    try {
      dk = await unwrapDataKey(record.wrappedDK, record.wrappedDKIv, kek);
    } catch {
      throw new CorruptLocalStateError();
    }
    await unlockEncryptedStore(dk);
  } finally {
    zeroBytes(sBytes);
    zeroBytes(pBytes);
  }
}

/**
 * §7: Change PIN while unlocked and online.
 * Verifies current PIN on server, generates new S + salts, re-wraps DK, calls changeDevicePin,
 * swaps local record only after server confirms ok, and clears biometric wrap.
 */
export async function verifyCurrentPinOnline(currentPin: string): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new OfflineAuthError('Connect to the internet to verify your PIN.');
  }
  const record = getDeviceRecord();
  if (!record) throw new CorruptLocalStateError();

  const verifier = await derivePinVerifier(currentPin, base64ToBytes(record.pinSalt));
  const res = await api.unlockDevice({ deviceId: record.deviceId, verifier }, record.apiUrl);
  // Immediately zero returned share since DK is already in memory
  const sBytes = base64ToBytes(res.data.share);
  zeroBytes(sBytes);
}

export async function commitChangeDevicePin(newPin: string): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new OfflineAuthError('Connect to the internet to change your PIN.');
  }
  const record = getDeviceRecord();
  const creds = getRuntimeCredentials();
  if (!record || !creds) {
    throw new CorruptLocalStateError();
  }

  const dk = getActiveDataKey();
  const newS = randomBytes(32);
  const newKdfSalt = randomBytes(16);
  const newPinSalt = randomBytes(16);
  let newP: Uint8Array<ArrayBuffer> | null = null;

  try {
    newP = await derivePbkdf2Bits(newPin, newKdfSalt);
    const newVerifier = await derivePinVerifier(newPin, newPinSalt);
    const newKek = await deriveKek(newP, newS);
    const wrapped = await exportAndWrapDataKey(dk, newKek);

    await api.changeDevicePin(
      {
        deviceId: record.deviceId,
        verifier: newVerifier,
        share: bytesToBase64(newS),
      },
      creds
    );

    // Swap local values ONLY after server confirms ok
    saveDeviceRecord({
      ...record,
      kdfSalt: bytesToBase64(newKdfSalt),
      pinSalt: bytesToBase64(newPinSalt),
      wrappedDK: wrapped.wrapped,
      wrappedDKIv: wrapped.iv,
    });

    // Clear biometric wrap — user must re-enroll
    clearBiometricCredential();
  } finally {
    zeroBytes(newS);
    zeroBytes(newP);
  }
}
