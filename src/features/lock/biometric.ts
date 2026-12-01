export const BIOMETRIC_STORAGE_KEY = 'paisa.biometric';

export interface StoredBiometric {
  credentialId: string;
  enabledAt: string;
}

export type BiometricAuthResult =
  | { ok: true }
  | { ok: false; reason: 'cancelled' | 'not_found' | 'failed' };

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

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function getStoredBiometric(): StoredBiometric | null {
  try {
    const raw = localStorage.getItem(BIOMETRIC_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    const credentialId = typeof rec.credentialId === 'string' ? rec.credentialId.trim() : '';
    const enabledAt = typeof rec.enabledAt === 'string' ? rec.enabledAt : '';
    if (!credentialId || !enabledAt) return null;
    return { credentialId, enabledAt };
  } catch {
    return null;
  }
}

export function isBiometricEnabled(): boolean {
  return getStoredBiometric() !== null;
}

export function clearBiometricCredential(): void {
  try {
    localStorage.removeItem(BIOMETRIC_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function isPlatformBiometricAvailable(): Promise<boolean> {
  if (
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
 * Registers a local platform WebAuthn credential (fingerprint / Face ID / Windows Hello).
 * Stores only `{ credentialId, enabledAt }` in `localStorage['paisa.biometric']`.
 * Nothing is ever sent to the server or Google Sheet.
 */
export async function registerBiometricCredential(): Promise<StoredBiometric> {
  const publicKey: PublicKeyCredentialCreationOptions = {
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
      { type: 'public-key', alg: -7 }, // ES256
      { type: 'public-key', alg: -257 }, // RS256
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    },
    timeout: 60_000,
    attestation: 'none',
  };

  const credential = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential || !credential.rawId) {
    throw new Error('Could not create biometric credential.');
  }

  const stored: StoredBiometric = {
    credentialId: bytesToBase64Url(new Uint8Array(credential.rawId)),
    enabledAt: new Date().toISOString(),
  };

  localStorage.setItem(BIOMETRIC_STORAGE_KEY, JSON.stringify(stored));
  return stored;
}

/**
 * Verifies the user via the stored platform WebAuthn credential.
 * Distinguishes cancel vs missing/deleted credential so the Lock screen can auto-disable
 * cleanly when the OS credential is removed.
 */
export async function verifyBiometricCredential(): Promise<BiometricAuthResult> {
  const stored = getStoredBiometric();
  if (!stored) {
    return { ok: false, reason: 'not_found' };
  }

  let credentialIdBytes: Uint8Array<ArrayBuffer>;
  try {
    credentialIdBytes = base64UrlToBytes(stored.credentialId);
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
      },
    })) as PublicKeyCredential | null;

    if (assertion) {
      return { ok: true };
    }
    return { ok: false, reason: 'cancelled' };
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
      // On Chromium / Android / iOS, an immediate rejection (<150ms) when an
      // allowCredentials entry is missing from the platform authenticator also
      // surfaces as NotAllowedError without user interaction.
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
