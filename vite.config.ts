import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { visualizer } from 'rollup-plugin-visualizer';

/**
 * Injects `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the
 * primary Plus Jakarta Sans Latin variable font so it starts downloading immediately.
 */
function preloadPrimaryFontPlugin(): Plugin {
  return {
    name: 'paisa-preload-primary-font',
    enforce: 'post',
    transformIndexHtml(html, ctx) {
      const bundle = ctx.bundle;
      if (!bundle) return html;

      const primaryFont = Object.keys(bundle).find(
        (fileName) =>
          fileName.includes('plus-jakarta-sans-latin-wght-normal') &&
          fileName.endsWith('.woff2')
      );

      if (!primaryFont) return html;

      return {
        html,
        tags: [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              as: 'font',
              type: 'font/woff2',
              href: `/${primaryFont}`,
              crossorigin: '',
            },
            injectTo: 'head',
          },
        ],
      };
    },
  };
}

export default defineConfig(({ mode }) => {
  const isReport = mode === 'report';

  return {
    plugins: [
      react(),
      tailwindcss(),
      preloadPrimaryFontPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.svg',
          'icons/apple-touch-icon.png',
          'icons/icon-192.png',
          'icons/icon-512.png',
          'icons/maskable-192.png',
          'icons/maskable-512.png',
        ],
        manifest: {
          name: 'Paisa',
          short_name: 'Paisa',
          description: 'Personal salary and expense tracker in Indian Rupees',
          theme_color: '#1F3864',
          background_color: '#1F3864',
          display: 'standalone',
          orientation: 'portrait',
          scope: '/',
          start_url: '/',
          icons: [
            {
              src: '/icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icons/maskable-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: '/icons/maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          // Keep heavy on-click SheetJS chunk out of initial precache; cache on first use instead
          globIgnores: ['**/xlsx-*.js'],
          navigateFallback: '/index.html',
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: /\/assets\/xlsx-.*\.js$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'paisa-export-xlsx',
                expiration: {
                  maxEntries: 2,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
          ],
        },
      }),
      ...(isReport
        ? [
            visualizer({
              filename: 'bundle-report.html',
              gzipSize: true,
              brotliSize: true,
              template: 'treemap',
            }),
            visualizer({
              filename: 'bundle-report.json',
              gzipSize: true,
              template: 'raw-data',
            }),
          ]
        : []),
    ],
    server: {
      port: 8080,
      strictPort: true,
    },
    preview: {
      port: 8080,
      strictPort: true,
    },
    build: {
      sourcemap: false,
      chunkSizeWarningLimit: 550,
    },
    resolve: {
      alias: {
        '@': '/src',
      },
    },
  };
});
