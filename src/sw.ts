/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null } | string>;
};

const SHARE_TMP_CACHE_NAME = 'paisa-share-tmp-v1';
const MAX_SHARE_FILE_BYTES = 10 * 1024 * 1024;

self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA navigation fallback
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));

// Never cache Apps Script API responses
registerRoute(
  /^https:\/\/(?:script\.google\.com|script\.googleusercontent\.com)\//,
  new NetworkOnly()
);

// Cache heavy on-click export libraries & PDF fonts on first use
registerRoute(
  /\/assets\/(?:exceljs|jspdf|pdf-fonts)-.*\.js$|\/assets\/NotoSans-.*\.ttf$/,
  new CacheFirst({
    cacheName: 'paisa-export-libs',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 6,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
);

// Cache lazy-loaded in-app PDF viewer (pdf.js + worker + modal chunk) on first open for offline use
registerRoute(
  /\/assets\/(?:pdfjs|PdfViewerModal|pdf\.worker).*\.m?js$/,
  new CacheFirst({
    cacheName: 'paisa-pdf-viewer-v1',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 6,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
);

/**
 * Handles Android Web Share Target (`POST /share-target` multipart/form-data).
 * Saves received PDF file(s) into temporary Cache Storage (`paisa-share-tmp-v1`)
 * and responds with a 303 redirect to `/slips?shared=1`.
 */
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target') {
    return;
  }

  event.respondWith(
    (async () => {
      try {
        const formData = await event.request.formData();
        const rawFiles = formData.getAll('slip');
        const cache = await caches.open(SHARE_TMP_CACHE_NAME);
        const now = Date.now();
        let idx = 0;

        for (const item of rawFiles) {
          if (!(item instanceof File)) continue;
          if (item.size === 0 || item.size > MAX_SHARE_FILE_BYTES) continue;

          const buf = await item.arrayBuffer();
          const key = `/__paisa_shared/${now}_${idx++}`;
          const headers = new Headers({
            'content-type': item.type || 'application/pdf',
            'x-paisa-filename': encodeURIComponent(item.name || 'salary-slip.pdf'),
            'x-paisa-shared-at': String(now),
          });
          await cache.put(key, new Response(buf, { headers }));
        }
      } catch {
        // Ignore malformed share payloads and still redirect to /slips
      }

      return Response.redirect('/slips?shared=1', 303);
    })()
  );
});
