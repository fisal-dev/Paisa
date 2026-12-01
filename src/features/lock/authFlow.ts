import Dexie from 'dexie';
import {
  api,
  ApiError,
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
  API_KEY_META_KEY,
  ENCRYPTED_DB_NAME,
  getActiveDataKey,
  LEGACY_DB_NAME,
  storeEncryptedApiKey,
  unlockEncryptedStore,
  writeEncryptedMigrationSnapshot,
} from '@/lib/db';
import {
  getDeviceRecord,
  getLegacyApiCredentials,
  saveDeviceRecord,
  type DeviceRecordV1,
} from '@/lib/deviceRecord';
import type { Category, Entry, MetaRecord, OutboxRow, RecurringRule } from '@/lib/types';
import { clearBiometricCredential } from './biometric';
import { clearLegacyAuthStorage, verifyLegacyPin } from './storage';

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
    clearLegacyAuthStorage();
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
 * §6: One-time migration for existing plaintext v0 installs.
 * Verifies PIN against the old local hash, registers the device on the backend,
 * re-encrypts all Dexie tables atomically, and deletes all old plaintext data.
 * If anything fails midway, leaves legacy data 100% untouched.
 */
export async function migrateLegacyDevice(pin: string): Promise<{ migrated: true; weakKey: boolean }> {
  const validOldPin = await verifyLegacyPin(pin);
  if (!validOldPin) {
    throw new ApiError('Wrong PIN.', { code: 'WRONG_PIN' });
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new OfflineAuthError('Connect to the internet to finish the security upgrade.');
  }

  const legacyCreds = getLegacyApiCredentials();
  if (!legacyCreds) {
    throw new CorruptLocalStateError();
  }

  const dkRaw = randomBytes(32);
  const sBytes = randomBytes(32);
  const kdfSalt = randomBytes(16);
  const pinSalt = randomBytes(16);
  const deviceId = generateDeviceId();
  let pBytes: Uint8Array<ArrayBuffer> | null = null;
  let wroteEncDb = false;

  try {
    pBytes = await derivePbkdf2Bits(pin, kdfSalt);
    const verifier = await derivePinVerifier(pin, pinSalt);
    const kek = await deriveKek(pBytes, sBytes);
    const wrapped = await wrapDataKey(dkRaw, kek);

    const regRes = await api.registerDevice(
      { deviceId, verifier, share: bytesToBase64(sBytes) },
      legacyCreds
    );

    // Read all existing plaintext tables from legacy `paisa` DB (if it exists)
    const snapshot = await readLegacyPlaintextDatabase();
    const metaWithoutApiKey = snapshot.meta.filter((m) => m.key !== API_KEY_META_KEY);
    metaWithoutApiKey.push({ key: API_KEY_META_KEY, value: legacyCreds.apiKey });

    const dk = await importDataKeyBundle(dkRaw);
    await writeEncryptedMigrationSnapshot(dk, {
      entries: snapshot.entries,
      categories: snapshot.categories,
      recurring: snapshot.recurring,
      outbox: snapshot.outbox,
      meta: metaWithoutApiKey,
    });
    wroteEncDb = true;

    const weakKey = Boolean(regRes.data.weakKey);
    saveDeviceRecord({
      version: 1,
      deviceId,
      apiUrl: legacyCreds.apiUrl,
      kdfSalt: bytesToBase64(kdfSalt),
      pinSalt: bytesToBase64(pinSalt),
      wrappedDK: wrapped.wrapped,
      wrappedDKIv: wrapped.iv,
      ...(weakKey ? { weakKey: true } : {}),
    });

    // Delete old plaintext data only AFTER encrypted DB + device record are safely committed
    await Dexie.delete(LEGACY_DB_NAME).catch(() => undefined);
    clearLegacyAuthStorage();
    clearBiometricCredential();

    await unlockEncryptedStore(dk);
    return { migrated: true, weakKey };
  } catch (err) {
    if (wroteEncDb) {
      await Dexie.delete(ENCRYPTED_DB_NAME).catch(() => undefined);
    }
    throw err;
  } finally {
    zeroBytes(dkRaw);
    zeroBytes(sBytes);
    zeroBytes(pBytes);
  }
}

async function readLegacyPlaintextDatabase(): Promise<{
  entries: Entry[];
  categories: Category[];
  recurring: RecurringRule[];
  outbox: OutboxRow[];
  meta: MetaRecord[];
}> {
  const exists = await Dexie.exists(LEGACY_DB_NAME);
  if (!exists) {
    return { entries: [], categories: [], recurring: [], outbox: [], meta: [] };
  }

  const legacyDb = new Dexie(LEGACY_DB_NAME);
  legacyDb.version(1).stores({
    entries: 'id, date, type, category, [date+type], updatedAt, deleted',
    categories: 'name, type, order, archived',
    recurring: 'id, active, dayOfMonth',
    outbox: '++seq, table, rowId',
    meta: 'key',
  });

  try {
    await legacyDb.open();
    const [entries, categories, recurring, outbox, meta] = await Promise.all([
      legacyDb.table<Entry>('entries').toArray(),
      legacyDb.table<Category>('categories').toArray(),
      legacyDb.table<RecurringRule>('recurring').toArray(),
      legacyDb.table<OutboxRow>('outbox').toArray(),
      legacyDb.table<MetaRecord>('meta').toArray(),
    ]);
    return { entries, categories, recurring, outbox, meta };
  } finally {
    legacyDb.close();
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
