#!/usr/bin/env node
// Express host for the Bkr2 React app.
//
// It owns no data. Its whole job is to serve the built SPA and to put both
// backends on this origin, so the browser never makes a cross-origin request
// and neither backend needs a CORS change:
//
//   /api/*, /library/*, /export/*  ->  library backend ("pojo", :4005)
//   /tts/*                         ->  TTS backend (TTSServer, :4006), prefix stripped
//   anything else                  ->  index.html (SPA fallback)
//
// Same-origin also means the session cookie pojo sets (bkr_session / bkr_uid)
// is sent automatically, so accounts keep working.

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createProxyMiddleware } from 'http-proxy-middleware';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT) || 4010;
const HOST = process.env.HOST || '0.0.0.0';
const LIBRARY_URL = process.env.LIBRARY_URL || 'http://localhost:4005';
const TTS_URL = process.env.TTS_URL || 'http://localhost:4006';
const DIST = process.env.DIST_DIR || path.join(ROOT, 'dist');

const app = express();
app.disable('x-powered-by');

// --- Backend proxies -------------------------------------------------------
// onProxyReq/onError are left at the defaults except for a readable 502: a
// dead backend is the single most likely failure here, and the default is an
// unhelpful socket hang-up in the browser console.
const onError = (label, target) => (err, _req, res) => {
    console.error(`[proxy:${label}] ${err.code || err.message}`);
    if (res.headersSent || !res.writeHead) return;
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
        error: `${label} backend at ${target} is not reachable (${err.code || err.message})`,
    }));
};

// Both proxies are mounted at the root with a path filter rather than with
// app.use('/api', …): mounting on a prefix makes Express strip it before the
// proxy sees the URL, so /api/library would arrive at the backend as /library.
//
// The trailing slashes matter. The SPA owns the bare route `/library` (the
// bookshelf page) while the backend owns `/library/<bookId>/…` (a book's own
// files) — proxying the bare path too would hand the old vanilla library.html
// to anyone who loaded /library directly instead of navigating to it.
const LIBRARY_PREFIXES = ['/api/', '/library/', '/export/', '/store-static/'];

// The few routes that are server actions rather than pages: invite links,
// the demo sign-in (sets a cookie and redirects), the store, and the
// phone-app APK files (under /mobile/). Bare routes are matched exactly so
// the SPA keeps everything else — every page, /login, /browse, /paste and
// /status included, is a React route.
const LIBRARY_PAGE_PREFIXES = ['/connect/', '/store/', '/mobile/'];
const LIBRARY_PAGES = ['/demo', '/store'];

const isLibraryPath = (pathname) =>
    LIBRARY_PREFIXES.some((p) => pathname.startsWith(p) && pathname.length > p.length) ||
    LIBRARY_PAGE_PREFIXES.some((p) => pathname.startsWith(p)) ||
    LIBRARY_PAGES.includes(pathname);

const libraryProxy = createProxyMiddleware({
    target: LIBRARY_URL,
    changeOrigin: true,
    ws: false,
    pathFilter: (pathname) => isLibraryPath(pathname),
    // Uploads and audio generation can be large and slow; don't cut them off.
    proxyTimeout: 0,
    timeout: 0,
    on: { error: onError('library', LIBRARY_URL) },
});

const ttsProxy = createProxyMiddleware({
    target: TTS_URL,
    changeOrigin: true,
    pathFilter: (pathname) => pathname === '/tts' || pathname.startsWith('/tts/'),
    pathRewrite: { '^/tts': '' },
    proxyTimeout: 0,
    timeout: 0,
    on: { error: onError('tts', TTS_URL) },
});

app.use(libraryProxy);
app.use(ttsProxy);

// Where the frontend should point its two backends. The app reads this at
// boot so a deploy can move either backend without a rebuild.
app.get('/__config', (_req, res) => {
    res.json({ libraryBase: '', ttsBase: '/tts' });
});

// --- Static SPA ------------------------------------------------------------
if (!fs.existsSync(DIST)) {
    console.error(`No build found at ${DIST}. Run "npm run build" first (or use "npm run dev" for the Vite dev server).`);
    process.exit(1);
}

// Hashed asset filenames are safe to cache hard; index.html never is.
app.use('/assets', express.static(path.join(DIST, 'assets'), {
    immutable: true,
    maxAge: '1y',
}));
app.use(express.static(DIST, { index: false, maxAge: '1h' }));

app.get('*', (_req, res) => {
    res.sendFile(path.join(DIST, 'index.html'));
});

app.listen(PORT, HOST, () => {
    console.log(`Bkr2 (React)  http://localhost:${PORT}`);
    console.log(`  library backend -> ${LIBRARY_URL}  (/api, /library, /export)`);
    console.log(`  TTS backend     -> ${TTS_URL}  (/tts)`);
});
