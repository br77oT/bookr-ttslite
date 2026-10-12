import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server proxies stand in for the Express host (server/server.js), so the
// app only ever speaks same-origin paths:
//   /api, /library  -> the library backend ("pojo", :4005)
//   /tts            -> the TTS backend (TTSServer, :4006), path prefix stripped
const LIBRARY = process.env.LIBRARY_URL || 'http://localhost:4005';
const TTS = process.env.TTS_URL || 'http://localhost:4006';

export default defineConfig({
  plugins: [react()],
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
});
