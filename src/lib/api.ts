import { isDemo } from './demo';
import { getKnownApiUrl } from './deviceRecord';
import type {
  ApiAction,
  ApiActionMap,
  ApiResponse,
  BatchUpsertPayload,
  BatchUpsertResult,
  ChangeDevicePinData,
  ChangeDevicePinPayload,
  DeleteSlipPayload,
  DeleteSlipResult,
  GenerateRecurringResult,
  GetSlipPayload,
  GetSlipResult,
  ImportSlipsNowResult,
  ListSlipsPayload,
  ListSlipsResult,
  PingData,
  PullData,
  PullPayload,
  RegisterDeviceData,
  RegisterDevicePayload,
  RevokeDeviceData,
  RevokeDevicePayload,
  UnlockDeviceData,
  UnlockDevicePayload,
  UpdateSlipPayload,
  UpdateSlipResult,
  UploadSlipPayload,
  UploadSlipResult,
  VerifyKeyData,
} from './types';

export const API_TIMEOUT_MS = 15_000;
export const SYNC_PULL_TIMEOUT_MS = 30_000;
export const SLIP_TRANSFER_TIMEOUT_MS = 60_000;
export const WARM_SKIP_AFTER_KEYED_MS = 5 * 60 * 1000; // Skip warm if a keyed call succeeded within 5 min

export interface ApiCredentials {
  apiUrl: string;
  apiKey: string;
}

// Decrypted credentials live ONLY in memory while unlocked and are wiped on lock.
let runtimeCredentials: ApiCredentials | null = null;
let lastKeyedSuccessAt = 0;

export function hasRecentKeyedCall(): boolean {
  return lastKeyedSuccessAt > 0 && Date.now() - lastKeyedSuccessAt < WARM_SKIP_AFTER_KEYED_MS;
}

export function resetApiWarmState(): void {
  lastKeyedSuccessAt = 0;
}

export function setRuntimeCredentials(creds: ApiCredentials): void {
  runtimeCredentials = {
    apiUrl: creds.apiUrl.trim(),
    apiKey: creds.apiKey.trim(),
  };
}

export function getRuntimeCredentials(): ApiCredentials | null {
  return runtimeCredentials;
}

export function clearRuntimeCredentials(): void {
  runtimeCredentials = null;
}

export class ApiError extends Error {
  readonly isTimeout: boolean;
  readonly code: string;
  readonly data?: Record<string, unknown>;

  constructor(
    message: string,
    options?: { isTimeout?: boolean; code?: string; data?: Record<string, unknown> }
  ) {
    super(message);
    this.name = 'ApiError';
    this.isTimeout = options?.isTimeout ?? false;
    this.code = options?.code ?? message;
    this.data = options?.data;
  }
}

function friendlyErrorMessage(code: string): string {
  switch (code) {
    case 'UNAUTHORIZED':
      return 'Secret key is incorrect.';
    case 'RATE_LIMITED':
      return 'Too many failed attempts. Please wait 15 minutes and try again.';
    case 'DEVICE_LOCKED':
      return 'Too many wrong tries. Reset this device with your secret key.';
    case 'WRONG_PIN':
      return 'Wrong PIN.';
    case 'RETRY_AFTER':
      return 'Please wait a moment before trying again.';
    case 'PAYLOAD_TOO_LARGE':
      return 'Request payload is too large.';
    case 'NOT_CONFIGURED':
      return 'Server secret key is not configured. Run setupKey() in Apps Script.';
    case 'SERVER_BUSY':
      return 'Server is busy. Please try again in a moment.';
    default:
      return code || 'Unknown API error';
  }
}

/**
 * Typed POST helper for the Google Apps Script Web App.
 * Uses `Content-Type: text/plain;charset=utf-8` to avoid CORS preflight
 * and enforces a 15-second request timeout.
 */
export async function post<TAction extends ApiAction>(
  action: TAction,
  payload?: ApiActionMap[TAction]['payload'],
  overrideCredentials?: ApiCredentials
): Promise<{ data: ApiActionMap[TAction]['response']; serverTime: string }> {
  if (isDemo) {
    const { demoPost } = await import('@/features/demo/demoServer');
    return demoPost(action, payload ?? ({} as ApiActionMap[TAction]['payload']));
  }

  const isUnkeyed = action === 'unlockDevice' || action === 'warm';
  let apiUrl: string;
  let apiKey = '';

  if (isUnkeyed) {
    apiUrl = overrideCredentials?.apiUrl?.trim() || getKnownApiUrl() || '';
    if (!apiUrl) {
      throw new ApiError('Device is not configured.', { code: 'NOT_CONFIGURED' });
    }
  } else {
    const creds = overrideCredentials ?? runtimeCredentials;
    if (!creds || !creds.apiUrl || !creds.apiKey) {
      throw new ApiError('Device is locked or not configured.', { code: 'NOT_CONFIGURED' });
    }
    apiUrl = creds.apiUrl.trim();
    apiKey = creds.apiKey.trim();
  }

  const controller = new AbortController();
  const timeoutMs =
    action === 'uploadSlip' || action === 'getSlip'
      ? SLIP_TRANSFER_TIMEOUT_MS
      : action === 'pull' || action === 'batchUpsert' || action === 'listSlips'
        ? SYNC_PULL_TIMEOUT_MS
        : API_TIMEOUT_MS;
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = import.meta.env.DEV ? performance.now() : 0;

  let response: Response;
  try {
    response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(
        isUnkeyed
          ? { action, payload: payload ?? {} }
          : { key: apiKey, action, payload: payload ?? {} }
      ),
      signal: controller.signal,
    });
  } catch (err) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.debug(`[api] ${action} ${Math.round(performance.now() - startedAt)}ms (err)`);
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(`Request timed out after ${Math.round(timeoutMs / 1000)} seconds.`, {
        isTimeout: true,
        code: 'TIMEOUT',
      });
    }
    throw new ApiError('Network error — check your internet connection.', {
      code: 'NETWORK_ERROR',
    });
  } finally {
    window.clearTimeout(timeoutId);
  }

  if (!response.ok) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.debug(`[api] ${action} ${Math.round(performance.now() - startedAt)}ms (http ${response.status})`);
    }
    throw new ApiError(`HTTP ${response.status}: ${response.statusText || 'Request failed'}`, {
      code: `HTTP_${response.status}`,
    });
  }

  let parsed: ApiResponse<ApiActionMap[TAction]['response']>;
  try {
    parsed = (await response.json()) as ApiResponse<ApiActionMap[TAction]['response']>;
  } catch {
    throw new ApiError('Invalid response from server. Verify the Web App deployment URL.', {
      code: 'INVALID_RESPONSE',
    });
  }

  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.debug(`[api] ${action} ${Math.round(performance.now() - startedAt)}ms`);
  }

  if (!parsed || typeof parsed !== 'object' || !('ok' in parsed)) {
    throw new ApiError('Unexpected response format from server.', {
      code: 'INVALID_RESPONSE',
    });
  }

  if (!parsed.ok) {
    const code = parsed.error || 'SERVER_ERROR';
    throw new ApiError(friendlyErrorMessage(code), {
      code,
      data: parsed.data,
    });
  }

  if (!isUnkeyed) {
    lastKeyedSuccessAt = Date.now();
  }

  return { data: parsed.data, serverTime: parsed.serverTime };
}

/**
 * Fire-and-forget warm ping. Never awaited before a pull/push, and skipped if
 * any keyed API call succeeded in the last 5 minutes.
 */
export function warmFireAndForget(apiUrl?: string): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (hasRecentKeyedCall()) return;
  void post('warm', {}, apiUrl ? { apiUrl, apiKey: '' } : undefined).catch(() => undefined);
}

export const api = {
  warm(apiUrl?: string): Promise<{ data: Record<string, never>; serverTime: string }> {
    if (hasRecentKeyedCall()) {
      return Promise.resolve({ data: {}, serverTime: new Date().toISOString() });
    }
    return post('warm', {}, apiUrl ? { apiUrl, apiKey: '' } : undefined);
  },

  verifyKey(credentials: ApiCredentials): Promise<{ data: VerifyKeyData; serverTime: string }> {
    return post('verifyKey', {}, credentials);
  },

  registerDevice(
    payload: RegisterDevicePayload,
    credentials?: ApiCredentials
  ): Promise<{ data: RegisterDeviceData; serverTime: string }> {
    return post('registerDevice', payload, credentials);
  },

  unlockDevice(
    payload: UnlockDevicePayload,
    apiUrl?: string
  ): Promise<{ data: UnlockDeviceData; serverTime: string }> {
    return post(
      'unlockDevice',
      payload,
      apiUrl ? { apiUrl, apiKey: '' } : undefined
    );
  },

  changeDevicePin(
    payload: ChangeDevicePinPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: ChangeDevicePinData; serverTime: string }> {
    return post('changeDevicePin', payload, credentials);
  },

  revokeDevice(
    payload: RevokeDevicePayload,
    credentials?: ApiCredentials
  ): Promise<{ data: RevokeDeviceData; serverTime: string }> {
    return post('revokeDevice', payload, credentials);
  },

  ping(credentials?: ApiCredentials): Promise<{ data: PingData; serverTime: string }> {
    return post('ping', {}, credentials);
  },

  pull(
    sinceOrPayload?: string | PullPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: PullData; serverTime: string }> {
    const payload: PullPayload =
      typeof sinceOrPayload === 'string'
        ? { since: sinceOrPayload }
        : (sinceOrPayload ?? {});
    return post('pull', payload, credentials);
  },

  batchUpsert(
    payload: BatchUpsertPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: BatchUpsertResult; serverTime: string }> {
    return post('batchUpsert', payload, credentials);
  },

  generateRecurring(
    credentials?: ApiCredentials
  ): Promise<{ data: GenerateRecurringResult; serverTime: string }> {
    return post('generateRecurring', {}, credentials);
  },

  uploadSlip(
    payload: UploadSlipPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: UploadSlipResult; serverTime: string }> {
    return post('uploadSlip', payload, credentials);
  },

  listSlips(
    payload?: ListSlipsPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: ListSlipsResult; serverTime: string }> {
    return post('listSlips', payload ?? {}, credentials);
  },

  getSlip(
    payload: GetSlipPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: GetSlipResult; serverTime: string }> {
    return post('getSlip', payload, credentials);
  },

  updateSlip(
    payload: UpdateSlipPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: UpdateSlipResult; serverTime: string }> {
    return post('updateSlip', payload, credentials);
  },

  deleteSlip(
    payload: DeleteSlipPayload,
    credentials?: ApiCredentials
  ): Promise<{ data: DeleteSlipResult; serverTime: string }> {
    return post('deleteSlip', payload, credentials);
  },

  importSlipsNow(
    credentials?: ApiCredentials
  ): Promise<{ data: ImportSlipsNowResult; serverTime: string }> {
    return post('importSlipsNow', {}, credentials);
  },
};
