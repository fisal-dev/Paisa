/**
 * Pure WebCrypto helpers for Paisa encrypted local storage & server-checked PIN auth.
 * Zero external dependencies. All raw key/secret buffers are zeroed immediately after use.
 */

export const PBKDF2_ITERATIONS = 310_000;
const KEK_INFO = 'paisa-kek-v1';
const BIO_INFO = 'paisa-bio-v1';
const AES_GCM_IV_BYTES = 12;

export interface DataKeyBundle {
  aesKey: CryptoKey;
  hmacKey: CryptoKey;
}

export interface WrappedKey {
  wrapped: string; // base64
  iv: string; // base64 (12 bytes)
}

export interface EncryptedBlob {
  iv: string; // base64 (12 bytes)
  ct: string; // base64
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function zeroBytes(bytes: Uint8Array | null | undefined): void {
  if (bytes) {
    bytes.fill(0);
  }
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(length);
  const bytes = new Uint8Array(buf);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function generateDeviceId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = randomBytes(16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] ?? 0;
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function derivePbkdf2Bits(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number = PBKDF2_ITERATIONS
): Promise<Uint8Array<ArrayBuffer>> {
  const pinBytes = textEncoder.encode(pin);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    pinBytes,
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  zeroBytes(pinBytes);

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );

  return new Uint8Array(bits);
}

/**
 * Computes `V = PBKDF2-SHA256(PIN, pinSalt, 310000, 256 bits)` as a hex string.
 * Sent to the server only and never persisted on the device.
 */
export async function derivePinVerifier(
  pin: string,
  pinSalt: Uint8Array<ArrayBuffer>
): Promise<string> {
  const bits = await derivePbkdf2Bits(pin, pinSalt, PBKDF2_ITERATIONS);
  try {
    return bytesToHex(bits);
  } finally {
    zeroBytes(bits);
  }
}

/**
 * Derives `KEK = HKDF-SHA256(ikm = P || S, info = "paisa-kek-v1")` as a 256-bit AES-GCM key.
 */
export async function deriveKek(
  pBytes: Uint8Array<ArrayBuffer>,
  sBytes: Uint8Array<ArrayBuffer>
): Promise<CryptoKey> {
  const ikmBuf = new ArrayBuffer(pBytes.length + sBytes.length);
  const ikm = new Uint8Array(ikmBuf);
  ikm.set(pBytes, 0);
  ikm.set(sBytes, pBytes.length);

  try {
    const hkdfKey = await crypto.subtle.importKey('raw', ikm, { name: 'HKDF' }, false, [
      'deriveKey',
    ]);
    return await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new Uint8Array(new ArrayBuffer(32)),
        info: textEncoder.encode(KEK_INFO),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    zeroBytes(ikm);
  }
}

/**
 * Derives biometric wrapping key `HKDF-SHA256(ikm = prfOutput, info = "paisa-bio-v1")`.
 */
export async function deriveBioKek(prfOutput: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const hkdfKey = await crypto.subtle.importKey('raw', prfOutput, { name: 'HKDF' }, false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(new ArrayBuffer(32)),
      info: textEncoder.encode(BIO_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function importDataKeyBundle(
  dkRaw: Uint8Array<ArrayBuffer>
): Promise<DataKeyBundle> {
  const [aesKey, hmacKey] = await Promise.all([
    crypto.subtle.importKey('raw', dkRaw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', dkRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  ]);
  return { aesKey, hmacKey };
}

export async function wrapDataKey(
  dkRaw: Uint8Array<ArrayBuffer>,
  kek: CryptoKey
): Promise<WrappedKey> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, dkRaw);
  return {
    wrapped: bytesToBase64(new Uint8Array(cipherBuf)),
    iv: bytesToBase64(iv),
  };
}

export async function unwrapDataKey(
  wrappedB64: string,
  ivB64: string,
  kek: CryptoKey
): Promise<DataKeyBundle> {
  const iv = base64ToBytes(ivB64);
  const cipher = base64ToBytes(wrappedB64);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, kek, cipher);
  const dkRaw = new Uint8Array(plainBuf);
  try {
    return await importDataKeyBundle(dkRaw);
  } finally {
    zeroBytes(dkRaw);
  }
}

export async function exportAndWrapDataKey(
  bundle: DataKeyBundle,
  kek: CryptoKey
): Promise<WrappedKey> {
  const rawBuf = await crypto.subtle.exportKey('raw', bundle.aesKey);
  const rawBytes = new Uint8Array(rawBuf);
  try {
    return await wrapDataKey(rawBytes, kek);
  } finally {
    zeroBytes(rawBytes);
  }
}

export async function hmacRowKeyHex(hmacKey: CryptoKey, name: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', hmacKey, textEncoder.encode(name));
  return bytesToHex(new Uint8Array(sig));
}

export async function encryptJson(
  aesKey: CryptoKey,
  value: unknown
): Promise<EncryptedBlob> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const plaintext = textEncoder.encode(JSON.stringify(value));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);
  zeroBytes(plaintext);
  return {
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptJson<T>(
  aesKey: CryptoKey,
  ivB64: string,
  ctB64: string
): Promise<T> {
  const iv = base64ToBytes(ivB64);
  const ct = base64ToBytes(ctB64);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
  const plainBytes = new Uint8Array(plainBuf);
  try {
    return JSON.parse(textDecoder.decode(plainBytes)) as T;
  } finally {
    zeroBytes(plainBytes);
  }
}

export async function sha256HexBytes(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return bytesToHex(new Uint8Array(digest));
}

export async function encryptBytes(
  aesKey: CryptoKey,
  buffer: ArrayBuffer
): Promise<{ iv: string; ct: ArrayBuffer }> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, buffer);
  return {
    iv: bytesToBase64(iv),
    ct,
  };
}

export async function decryptBytes(
  aesKey: CryptoKey,
  ivB64: string,
  ct: ArrayBuffer
): Promise<ArrayBuffer> {
  const iv = base64ToBytes(ivB64);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
}
