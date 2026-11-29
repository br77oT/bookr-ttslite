import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

// Dev server proxies stand in for the Express host (server/server.js), so the
// app only ever speaks same-origin paths:
//   /api, /library  -> the library backend ("pojo", :4005)
//   /tts            -> the TTS backend (TTSServer, :4006), path prefix stripped
const LIBRARY = process.env.LIBRARY_URL || 'http://localhost:4005';
const TTS = process.env.TTS_URL || 'http://localhost:4006';

// One id per build. It busts the browser cache on the unhashed /css/*.css
// links (pojo serves them with max-age=3600), and lands in /build.json so
// open tabs notice the new build and reload (src/lib/liveReload.ts).
const BUILD_ID = process.env.VITEST ? '' : Date.now().toString(36);

function buildStamp(): Plugin {
  return {
    name: 'build-stamp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace(/href="(\/css\/[^"?]+\.css)"/g, `href="$1?v=${BUILD_ID}"`),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ id: BUILD_ID }) });
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [react(), buildStamp()],
  // Empty under the dev server, which has HMR and needs no reload poll
  define: { __BUILD_ID__: JSON.stringify(command === 'build' ? BUILD_ID : '') },
  server: {
    port: Number(process.env.PORT) || 5173,
    host: true, // reachable over the LAN, so a phone can read against this laptop
    proxy: {
      // Trailing slashes matter: the SPA owns the bare route `/library`
      // (the bookshelf), the backend owns `/library/<bookId>/…` (a book's
      // own files). See the same note in server/server.js.
      '^/api/.+': { target: LIBRARY, changeOrigin: true },
      '^/library/.+': { target: LIBRARY, changeOrigin: true },
      '^/store-static/.+': { target: LIBRARY, changeOrigin: true },
      '^/export/.+': { target: LIBRARY, changeOrigin: true },
      // The few routes that are server actions, not pages: invite links,
      // the demo sign-in (sets a cookie and redirects), the store, and the
      // phone-app APK files. Every page, login included, is a React route.
      // Same list as server/server.js.
      '^/(connect|store|mobile)/.+': { target: LIBRARY, changeOrigin: true },
      '^/(demo|store)(\\?.*)?$': { target: LIBRARY, changeOrigin: true },
      '^/tts/.+': {
        target: TTS,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/tts/, ''),
      },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
  test: {
    // Each test file picks its own environment with a @vitest-environment
    // pragma; only the jsdom ones need this setup.
    setupFiles: ['./src/test-setup.ts'],
  },
}));
