import {
  base64ToBytes,
  bytesToBase64,
  deriveBioKek,
  exportAndWrapDataKey,
  randomBytes,
  unwrapDataKey,
  zeroBytes,
  type DataKeyBundle,
} from '@/lib/crypto';
import { unlockEncryptedStore } from '@/lib/db';
import { isDemo } from '@/lib/demo';

export const BIOMETRIC_STORAGE_KEY = 'paisa.biometric';

export interface StoredBiometricV2 {
  version: 2;
  credentialId: string; // base64url
  prfSalt: string; // base64 (32 random bytes)
  wrappedDKBio: string; // base64
  wrappedDKBioIv: string; // base64 (12 bytes)
}

export type BiometricAuthResult =
  | { ok: true }
  | { ok: false; reason: 'cancelled' | 'not_found' | 'failed' | 'unsupported' };

export class PrfUnsupportedError extends Error {
  constructor(message = "Fingerprint unlock isn't supported on this browser.") {
    super(message);
    this.name = 'PrfUnsupportedError';
  }
}

interface PrfExtensionOutput {
  prf?: {
    enabled?: boolean;
    results?: {
      first?: ArrayBuffer | ArrayBufferView;
    };
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function extractPrfFirstBytes(credential: PublicKeyCredential): Uint8Array<ArrayBuffer> | null {
  if (typeof credential.getClientExtensionResults !== 'function') return null;
  const ext = credential.getClientExtensionResults() as unknown as PrfExtensionOutput | undefined;
  const first = ext?.prf?.results?.first;
  if (!first) return null;

  if (first instanceof ArrayBuffer) {
    return new Uint8Array(first.slice(0));
  }
  if (ArrayBuffer.isView(first)) {
    const copy = new ArrayBuffer(first.byteLength);
    const out = new Uint8Array(copy);
    out.set(new Uint8Array(first.buffer, first.byteOffset, first.byteLength));
    return out;
  }
  return null;
}

export function getStoredBiometric(): StoredBiometricV2 | null {
  if (isDemo) return null;
  try {
    const raw = localStorage.getItem(BIOMETRIC_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    if (rec.version !== 2) return null;
    const credentialId = typeof rec.credentialId === 'string' ? rec.credentialId.trim() : '';
    const prfSalt = typeof rec.prfSalt === 'string' ? rec.prfSalt : '';
    const wrappedDKBio = typeof rec.wrappedDKBio === 'string' ? rec.wrappedDKBio : '';
    const wrappedDKBioIv = typeof rec.wrappedDKBioIv === 'string' ? rec.wrappedDKBioIv : '';
    if (!credentialId || !prfSalt || !wrappedDKBio || !wrappedDKBioIv) {
      return null;
    }
    return {
      version: 2,
      credentialId,
      prfSalt,
      wrappedDKBio,
      wrappedDKBioIv,
    };
  } catch {
    return null;
  }
}

export function isBiometricEnabled(): boolean {
  return getStoredBiometric() !== null;
}

export function clearBiometricCredential(): void {
  if (isDemo) return;
  try {
    localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function isPlatformBiometricAvailable(): Promise<boolean> {
  if (
    isDemo ||
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !navigator.credentials ||
    typeof PublicKeyCredential === 'undefined' ||
    typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
  ) {
    return false;
  }

  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function isAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}

/**
 * Enrolls a WebAuthn PRF-backed platform credential while unlocked.
 * Wraps `DK` with `HKDF(prfOutput, info="paisa-bio-v1")` and stores `wrappedDKBio`.
 * Refuses to enable if PRF is unsupported (never falls back to a UI-only gate).
 */
export async function registerBiometricPrf(dk: DataKeyBundle): Promise<StoredBiometricV2> {
  const prfSalt = randomBytes(32);

  const publicKey = {
    challenge: randomBytes(32),
    rp: {
      id: window.location.hostname,
      name: 'Paisa',
    },
    user: {
      id: randomBytes(16),
      name: 'Paisa',
      displayName: 'Paisa',
    },
    pubKeyCredParams: [
      { type: 'public-key' as const, alg: -7 }, // ES256
      { type: 'public-key' as const, alg: -257 }, // RS256
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform' as const,
      userVerification: 'required' as const,
      residentKey: 'preferred' as const,
    },
    timeout: 60_000,
    attestation: 'none' as const,
    extensions: {
      prf: {
        eval: {
          first: prfSalt,
        },
      },
    },
  } as PublicKeyCredentialCreationOptions;

  const credential = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential || !credential.rawId) {
    throw new Error('Could not create biometric credential.');
  }

  const ext = credential.getClientExtensionResults?.() as unknown as PrfExtensionOutput | undefined;
  let prfOutput = extractPrfFirstBytes(credential);

  // Some authenticators report `prf.enabled: true` on create and return `results.first` on get
  if (!prfOutput && ext?.prf?.enabled) {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        rpId: window.location.hostname,
        allowCredentials: [
          {
            type: 'public-key',
            id: credential.rawId,
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
        extensions: {
          prf: {
            eval: {
              first: prfSalt,
            },
          },
        },
      } as PublicKeyCredentialRequestOptions,
    })) as PublicKeyCredential | null;

    if (assertion) {
      prfOutput = extractPrfFirstBytes(assertion);
    }
  }

  if (!prfOutput || prfOutput.byteLength === 0) {
    throw new PrfUnsupportedError("Fingerprint unlock isn't supported on this browser.");
  }

  let bioKek: CryptoKey;
  try {
    bioKek = await deriveBioKek(prfOutput);
  } finally {
    zeroBytes(prfOutput);
  }

  const wrapped = await exportAndWrapDataKey(dk, bioKek);
  const stored: StoredBiometricV2 = {
    version: 2,
    credentialId: bytesToBase64Url(new Uint8Array(credential.rawId)),
    prfSalt: bytesToBase64(prfSalt),
    wrappedDKBio: wrapped.wrapped,
    wrappedDKBioIv: wrapped.iv,
  };

  localStorage.setItem(BIOMETRIC_STORAGE_KEY, JSON.stringify(stored));
  return stored;
}

/**
 * Unlocks Paisa offline using WebAuthn PRF -> unwraps `wrappedDKBio` -> unlocks encrypted store.
 */
export async function unlockWithBiometricPrf(): Promise<BiometricAuthResult> {
  const stored = getStoredBiometric();
  if (!stored) {
    clearBiometricCredential();
    return { ok: false, reason: 'not_found' };
  }

  let credentialIdBytes: Uint8Array<ArrayBuffer>;
  let prfSaltBytes: Uint8Array<ArrayBuffer>;
  try {
    credentialIdBytes = base64UrlToBytes(stored.credentialId);
    prfSaltBytes = base64ToBytes(stored.prfSalt);
  } catch {
    clearBiometricCredential();
    return { ok: false, reason: 'not_found' };
  }

  const startedAt = performance.now();

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        rpId: window.location.hostname,
        allowCredentials: [
          {
            type: 'public-key',
            id: credentialIdBytes,
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
        extensions: {
          prf: {
            eval: {
              first: prfSaltBytes,
            },
          },
        },
      } as PublicKeyCredentialRequestOptions,
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return { ok: false, reason: 'cancelled' };
    }

    const prfOutput = extractPrfFirstBytes(assertion);
    if (!prfOutput || prfOutput.byteLength === 0) {
      return { ok: false, reason: 'unsupported' };
    }

    let dk: DataKeyBundle;
    try {
      const bioKek = await deriveBioKek(prfOutput);
      dk = await unwrapDataKey(stored.wrappedDKBio, stored.wrappedDKBioIv, bioKek);
    } finally {
      zeroBytes(prfOutput);
    }

    await unlockEncryptedStore(dk);
    return { ok: true };
  } catch (err) {
    const elapsedMs = performance.now() - startedAt;
    const name = err instanceof DOMException || err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : '';

    if (
      name === 'InvalidStateError' ||
      name === 'NotFoundError' ||
      name === 'UnknownError' ||
      /no\s+credential|not\s+found|not\s+recognized|unknown\s+credential|does\s+not\s+exist/i.test(
        message
      )
    ) {
      clearBiometricCredential();
      return { ok: false, reason: 'not_found' };
    }

    if (name === 'NotAllowedError') {
      if (elapsedMs < 150 && !/cancel|abort|timeout/i.test(message)) {
        clearBiometricCredential();
        return { ok: false, reason: 'not_found' };
      }
      return { ok: false, reason: 'cancelled' };
    }

    if (name === 'AbortError') {
      return { ok: false, reason: 'cancelled' };
    }

    return { ok: false, reason: 'failed' };
  }
}
