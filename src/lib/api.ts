import type {
  ApiAction,
  ApiActionMap,
  ApiResponse,
  BatchUpsertPayload,
  BatchUpsertResult,
  GenerateRecurringResult,
  PingData,
  PullData,
} from './types';

export const CONFIG_STORAGE_KEY = 'paisa.config';
export const API_TIMEOUT_MS = 15_000;

export interface ApiCredentials {
  apiUrl: string;
  apiKey: string;
}

export class ApiError extends Error {
  readonly isTimeout: boolean;

  constructor(message: string, options?: { isTimeout?: boolean }) {
    super(message);
    this.name = 'ApiError';
    this.isTimeout = options?.isTimeout ?? false;
  }
}

export function getStoredCredentials(): ApiCredentials | null {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const candidate = parsed as Record<string, unknown>;
    const apiUrl = typeof candidate.apiUrl === 'string' ? candidate.apiUrl.trim() : '';
    const apiKey = typeof candidate.apiKey === 'string' ? candidate.apiKey.trim() : '';
    if (!apiUrl || !apiKey) return null;

    return { apiUrl, apiKey };
  } catch {
    return null;
  }
}

export function saveStoredCredentials(credentials: ApiCredentials): void {
  const normalized: ApiCredentials = {
    apiUrl: credentials.apiUrl.trim(),
    apiKey: credentials.apiKey.trim(),
  };
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
}

export function clearStoredCredentials(): void {
  localStorage.removeItem(CONFIG_STORAGE_KEY);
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
  const creds = overrideCredentials ?? getStoredCredentials();
  if (!creds) {
    throw new ApiError('Device is not configured. Add API URL and key in Setup.');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(creds.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        key: creds.apiKey,
        action,
        payload: payload ?? {},
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request timed out after 15 seconds.', { isTimeout: true });
    }
    throw new ApiError('Network error — check your API URL and internet connection.');
  } finally {
    window.clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new ApiError(`HTTP ${response.status}: ${response.statusText || 'Request failed'}`);
  }

  let parsed: ApiResponse<ApiActionMap[TAction]['response']>;
  try {
    parsed = (await response.json()) as ApiResponse<ApiActionMap[TAction]['response']>;
  } catch {
    throw new ApiError('Invalid response from server. Verify the Web App deployment URL.');
  }

  if (!parsed || typeof parsed !== 'object' || !('ok' in parsed)) {
    throw new ApiError('Unexpected response format from server.');
  }

  if (!parsed.ok) {
    throw new ApiError(parsed.error || 'Unknown API error');
  }

  return { data: parsed.data, serverTime: parsed.serverTime };
}

export const api = {
  ping(credentials?: ApiCredentials): Promise<{ data: PingData; serverTime: string }> {
    return post('ping', {}, credentials);
  },

  pull(
    since?: string,
    credentials?: ApiCredentials
  ): Promise<{ data: PullData; serverTime: string }> {
    return post('pull', since ? { since } : {}, credentials);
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
};
