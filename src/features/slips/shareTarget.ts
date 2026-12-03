/**
 * Temporary Share Target cache helpers (`paisa-share-tmp-v1`).
 * Used ONLY to bridge Android `POST /share-target` -> unlock -> Slips confirm sheet.
 * Every entry is deleted immediately after reading, on lock, and if older than 10 minutes.
 */

export const SHARE_TMP_CACHE_NAME = 'paisa-share-tmp-v1';
export const SHARE_TMP_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

export interface SharedTempSlip {
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
}

/**
 * Reads all non-expired files from the temporary Share Target cache and deletes them immediately.
 */
export async function consumeSharedSlips(): Promise<SharedTempSlip[]> {
  if (typeof caches === 'undefined') return [];
  try {
    const cache = await caches.open(SHARE_TMP_CACHE_NAME);
    const keys = await cache.keys();
    if (keys.length === 0) return [];

    const now = Date.now();
    const results: SharedTempSlip[] = [];

    for (const req of keys) {
      try {
        const res = await cache.match(req);
        await cache.delete(req);
        if (!res) continue;

        const ts = Number(res.headers.get('x-paisa-shared-at') || '0');
        if (ts > 0 && now - ts > SHARE_TMP_MAX_AGE_MS) {
          continue;
        }

        const encodedName = res.headers.get('x-paisa-filename') || '';
        let fileName = 'salary-slip.pdf';
        if (encodedName) {
          try {
            fileName = decodeURIComponent(encodedName);
          } catch {
            fileName = encodedName;
          }
        }
        const mimeType = res.headers.get('content-type') || 'application/pdf';
        const buffer = await res.arrayBuffer();
        results.push({ fileName, mimeType, buffer });
      } catch {
        await cache.delete(req).catch(() => undefined);
      }
    }

    await caches.delete(SHARE_TMP_CACHE_NAME).catch(() => undefined);
    return results;
  } catch {
    return [];
  }
}

/**
 * Purges expired (>10 min) or all temporary Share Target cache entries.
 * Called on app start (preserve fresh entries when landing on `/slips?shared=1`, purge all others)
 * and unconditionally on lock.
 */
export async function purgeSharedSlipsCache(options?: { onlyExpired?: boolean }): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const onlyExpired = Boolean(options?.onlyExpired);
    if (!onlyExpired) {
      await caches.delete(SHARE_TMP_CACHE_NAME);
      return;
    }

    const exists = await caches.has(SHARE_TMP_CACHE_NAME);
    if (!exists) return;

    const cache = await caches.open(SHARE_TMP_CACHE_NAME);
    const keys = await cache.keys();
    const now = Date.now();
    let remaining = 0;

    for (const req of keys) {
      const res = await cache.match(req);
      const ts = Number(res?.headers.get('x-paisa-shared-at') || '0');
      if (!res || !ts || now - ts > SHARE_TMP_MAX_AGE_MS) {
        await cache.delete(req);
      } else {
        remaining++;
      }
    }

    if (remaining === 0) {
      await caches.delete(SHARE_TMP_CACHE_NAME);
    }
  } catch {
    // Ignore cache errors
  }
}
