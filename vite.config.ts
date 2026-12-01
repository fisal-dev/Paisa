import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { visualizer } from 'rollup-plugin-visualizer';

/**
 * Injects `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the
 * two used Latin variable fonts (Plus Jakarta Sans + JetBrains Mono) so both start
 * downloading immediately without layout shift.
 */
function preloadPrimaryFontPlugin(): Plugin {
  return {
    name: 'paisa-preload-primary-font',
    enforce: 'post',
    transformIndexHtml(html, ctx) {
      const bundle = ctx.bundle;
      if (!bundle) return html;

      const preloadFonts = Object.keys(bundle).filter(
        (fileName) =>
          fileName.endsWith('.woff2') &&
          (fileName.includes('plus-jakarta-sans-latin-wght-normal') ||
            fileName.includes('jetbrains-mono-latin-wght-normal'))
      );

      if (preloadFonts.length === 0) return html;

      return {
        html,
        tags: preloadFonts.map((fileName) => ({
          tag: 'link',
          attrs: {
            rel: 'preload',
            as: 'font',
            type: 'font/woff2',
            href: `/${fileName}`,
            crossorigin: '',
          },
          injectTo: 'head' as const,
        })),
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
          'theme-init.js',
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
          // Keep heavy on-click export libraries & PDF fonts out of initial precache; cache on first use
          globIgnores: [
            '**/exceljs-*.js',
            '**/jspdf-*.js',
            '**/pdf-fonts-*.js',
            '**/NotoSans-*.ttf',
            '**/html2canvas*.js',
            '**/purify*.js',
            '**/index.es-*.js',
          ],
          navigateFallback: '/index.html',
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/(?:script\.google\.com|script\.googleusercontent\.com)\//,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/assets\/(?:exceljs|jspdf|pdf-fonts)-.*\.js$|\/assets\/NotoSans-.*\.ttf$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'paisa-export-libs',
                expiration: {
                  maxEntries: 6,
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
    optimizeDeps: {
      include: ['exceljs', 'jspdf', 'jspdf-autotable'],
    },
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
      chunkSizeWarningLimit: 1100,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/exceljs') || id.includes('node_modules\\exceljs')) {
              return 'exceljs';
            }
            if (
              id.includes('node_modules/jspdf') ||
              id.includes('node_modules\\jspdf') ||
              id.includes('node_modules/fflate') ||
              id.includes('node_modules\\fflate')
            ) {
              return 'jspdf';
            }
            if (id.includes('features/export/fonts') || id.includes('features\\export\\fonts')) {
              return 'pdf-fonts';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': '/src',
      },
    },
  };
});
