const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cheerio = require('cheerio');
const sanitize = require('sanitize-filename');
const { stripLibraryTags } = require('./utils/clean-filename');
const { parseBookFilename } = require('./utils/book-title');
const { topLevelToc } = require('./utils/toc-summary');
const { buildSpine } = require('./utils/spine');
const summaries = require('./utils/summaries');
const { lookupRatings } = require('./utils/ratings');
const reports = require('./utils/reports');
const learn = require('./utils/learn');
const ask = require('./utils/ask');
const claudeSocket = require('./utils/claude-socket');
const importQueue = require('./utils/importQueue');
const coverThumbs = require('./utils/coverThumbs');
const bookStructure = require('./utils/book-structure');
const { execSync, spawn } = require('child_process');



// Kill any existing process on the port before starting
// 4005 is this app's assigned port; PORT= overrides it for a throwaway
// instance (testing a change without disturbing the one you are using).
const PORT = Number(process.env.PORT) || 4005;

// The UI is the React app in ../web, served from its
// build. The vanilla frontend that used to live in pojo/public/ is archived
// in ~/trash/ttslite-2026-11-29/Mini-TTSLite-vanilla-frontend/ and is not served by anything. UI_DIST
// overrides where the built SPA lives; startup-ui.sh builds it when stale.
const UI_DIST = process.env.UI_DIST || path.join(__dirname, '..', 'web', 'dist');
const UI_INDEX = path.join(UI_DIST, 'index.html');
function sendSpa(req, res) {
    if (!fs.existsSync(UI_INDEX)) {
        return res.status(503).type('text/plain')
            .send(`No UI build at ${UI_DIST}.\nRun "npm run build" in web/ (startup-ui.sh does this when the build is stale).`);
    }
    res.set('Cache-Control', 'no-cache');
    res.sendFile(UI_INDEX);
}

function killExistingServer() {
    try {
        // Try fuser first (Linux)
        execSync(`fuser -k ${PORT}/tcp 2>/dev/null`, { stdio: 'ignore' });
        console.log(`Killed existing process on port ${PORT}`);
    } catch {
        try {
            // Fallback to lsof (macOS/Linux)
            const pid = execSync(`lsof -t -i:${PORT} 2>/dev/null`, { encoding: 'utf-8' }).trim();
            if (pid) {
                execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
                console.log(`Killed existing process (PID ${pid}) on port ${PORT}`);
            }
        } catch {
            // No process found or failed - that's fine
        }
    }
}

// Ask an already-running instance on this port to bow out gracefully, by
// POSTing to its localhost-only /api/admin/shutdown. Returns when the request
// finishes (or fails, e.g. nothing is listening — which is also fine).
const http = require('http');
function requestPreviousShutdown() {
    return new Promise((resolve) => {
        const req = http.request(
            { host: '127.0.0.1', port: PORT, path: '/api/admin/shutdown', method: 'POST', timeout: 1500 },
            (res) => { res.resume(); res.on('end', resolve); res.on('error', resolve); }
        );
        req.on('error', resolve);   // connection refused = no old instance, nothing to do
        req.on('timeout', () => { req.destroy(); resolve(); });
        req.end();
    });
}

// Resolve once nothing is listening on PORT, or after timeoutMs (whichever first).
function waitForPortFree(timeoutMs = 4000) {
    const net = require('net');
    const start = Date.now();
    return new Promise((resolve) => {
        const attempt = () => {
            const sock = net.connect(PORT, '127.0.0.1');
            sock.once('connect', () => {
                sock.destroy();
                if (Date.now() - start > timeoutMs) return resolve(false);
                setTimeout(attempt, 200);
            });
            sock.once('error', () => { sock.destroy(); resolve(true); }); // refused = free
        };
        attempt();
    });
}

// Converters
const txtConverter = require('./utils/converters/txt');
const epubConverter = require('./utils/converters/epub');
const pdfConverter = require('./utils/converters/pdf');
const pdf2htmlexConverter = require('./utils/converters/pdf2htmlex');
const rtfConverter = require('./utils/converters/rtf');
const mobiConverter = require('./utils/converters/mobi');
const mdConverter = require('./utils/converters/md');
const sentenceProcessor = require('./utils/post-processing/sentenceProcessor');

// Audio generation (lazy loaded to avoid startup delay)
let audioGenerator = null;
function getAudioGenerator() {
    if (!audioGenerator) {
        try {
            audioGenerator = require('./utils/audio/generateChapterAudio');
        } catch (err) {
            console.error('Audio generator not available:', err.message);
        }
    }
    return audioGenerator;
}

const app = express();

// Paths
const LIBRARY_PATH = path.join(__dirname, 'library');
const TRASH_PATH = path.join(LIBRARY_PATH, '.trash');
const METADATA_FILE = path.join(LIBRARY_PATH, 'metadata.json');

// Audio generation queue and status
const audioGenerationStatus = {};

// Generate audio for all chapters in background
// Does chapter `i` already have audio for this mode/voice? Used to skip
// already-rendered chapters when "only missing" is requested.
function chapterHasAudioForMode(bookId, i, mode, voiceId, quoteVoiceId) {
    const dir = path.join(LIBRARY_PATH, bookId, 'chapters');
    const suffix = mode === 'multivoice' ? '_multivoice' : '';
    const mp3 = path.join(dir, `audio_${i}${suffix}.mp3`);
    const ts = path.join(dir, `audio_${i}${suffix}_timestamps.json`);
    if (!fs.existsSync(mp3) || !fs.existsSync(ts)) return false;
    if (mode === 'multivoice') return true; // any multivoice render counts
    try {
        const d = JSON.parse(fs.readFileSync(ts, 'utf-8'));
        const storedMode = d.audioMode || (d.multiVoice ? 'multivoice' : 'single');
        if (storedMode !== mode) return false;
        if (voiceId && d.voiceId !== voiceId) return false;
        if (mode === 'quote' && quoteVoiceId && d.quoteVoiceId !== quoteVoiceId) return false;
        return true;
    } catch { return false; }
}

// @param opts {voiceId, mode:'single'|'quote'|'multivoice', quoteVoiceId, onlyMissing}
// A bare string is accepted as voiceId for backward compatibility.
async function generateBookAudio(bookId, opts = {}) {
    if (typeof opts === 'string' || opts === null) opts = { voiceId: opts };
    const { voiceId = null, mode = 'single', quoteVoiceId = null, onlyMissing = false } = opts;

    const gen = getAudioGenerator();
    if (!gen) {
        console.log(`[Audio] Generator not available for book ${bookId}`);
        return;
    }

    // Piper is only required for Piper voices; Kokoro voices go through the TTS
    // server. Warn if Piper is missing, but let generation proceed (per-chapter
    // errors will surface if a Piper voice is actually requested without Piper).
    if (!gen.isPiperAvailable()) {
        console.log(`[Audio] Piper TTS not available (only non-Piper/Kokoro voices will work) for ${bookId}`);
    }

    const bookPath = path.join(LIBRARY_PATH, bookId);
    const chaptersFile = path.join(bookPath, 'chapters.json');

    if (!fs.existsSync(chaptersFile)) {
        console.log(`[Audio] No chapters.json for book ${bookId}`);
        return;
    }

    const chapters = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8'));

    // When only filling gaps, decide up front which chapters still need audio
    // so progress is reported against the real work, not the whole book.
    const todo = [];
    for (let i = 0; i < chapters.length; i++) {
        if (onlyMissing && chapterHasAudioForMode(bookId, i, mode, voiceId, quoteVoiceId)) continue;
        todo.push(i);
    }
    console.log(`[Audio] Generation for ${bookId}: mode=${mode}, ${todo.length}/${chapters.length} chapter(s) to render`);

    audioGenerationStatus[bookId] = {
        status: 'generating',
        mode,
        totalChapters: todo.length,
        completedChapters: 0,
        currentChapter: todo[0] ?? 0,
        startedAt: new Date().toISOString(),
        errors: []
    };

    const audioChapters = [];
    const chOpts = { mode, quoteVoiceId };
    let done = 0;

    for (const i of todo) {
        audioGenerationStatus[bookId].currentChapter = i;

        try {
            console.log(`[Audio] Book ${bookId} - Chapter ${i} (${mode})`);
            // 4th arg (voiceAssignments) kept truthy for multivoice back-compat;
            // the mode in opts is what actually drives voice selection now.
            const result = await gen.generateChapterAudio(
                bookId, i, voiceId, mode === 'multivoice' ? true : null, chOpts);
            if (result?.wavFile && result?.mp3File && fs.existsSync(result.wavFile)) {
                gen.convertWavToMp3(result.wavFile, result.mp3File);
            }
            const suffix = mode === 'multivoice' ? '_multivoice' : '';
            if (fs.existsSync(path.join(LIBRARY_PATH, bookId, 'chapters', `audio_${i}${suffix}.mp3`))) {
                audioChapters.push(i);
            }
        } catch (err) {
            console.error(`[Audio] Error on chapter ${i}:`, err.message);
            audioGenerationStatus[bookId].errors.push({ chapter: i, error: err.message });
        }
        audioGenerationStatus[bookId].completedChapters = ++done;
    }

    // Single/quote audio lives in the slot the book's hasAudio flag tracks
    if (audioChapters.length > 0 && mode !== 'multivoice') {
        gen.updateBookMetadata(bookId, audioChapters);
    }

    audioGenerationStatus[bookId].status = 'completed';
    audioGenerationStatus[bookId].completedAt = new Date().toISOString();
    audioGenerationStatus[bookId].audioChapters = audioChapters;

    console.log(`[Audio] Completed book ${bookId}: ${audioChapters.length}/${todo.length} chapters (${mode})`);
}

// Ensure library and trash directories exist
if (!fs.existsSync(LIBRARY_PATH)) {
    fs.mkdirSync(LIBRARY_PATH, { recursive: true });
}
if (!fs.existsSync(TRASH_PATH)) {
    fs.mkdirSync(TRASH_PATH, { recursive: true });
}

// Initialize metadata
function getMetadata() {
    if (!fs.existsSync(METADATA_FILE)) {
        return { books: [] };
    }
    try {
        return JSON.parse(fs.readFileSync(METADATA_FILE, 'utf-8'));
    } catch {
        return { books: [] };
    }
}

function saveMetadata(metadata) {
    fs.writeFileSync(METADATA_FILE, JSON.stringify(metadata, null, 2));
}

// Create URL-friendly slug from any string
function createSlug(str) {
    return str
        .replace(/\s+/g, '_')                    // spaces → underscores
        .replace(/[^\w\-]/g, '-')                // special chars → hyphens
        .replace(/[-_]{2,}/g, '-')               // collapse multiple -/_
        .substring(0, 100)                       // limit length
        .replace(/^[-_]+|[-_]+$/g, '');          // trim leading/trailing (must run after truncation so createSlug(slug) === slug)
}

// Generate unique book directory name with clean URL-friendly ID
function generateBookDir(filename) {
    const baseName = stripLibraryTags(path.basename(filename, path.extname(filename)));
    // Keep slug + "_" + 13-digit timestamp within createSlug's 100-char limit,
    // so the timestamp survives in URL slugs and IDs stay unique.
    const slug = createSlug(baseName).substring(0, 86).replace(/[-_]+$/, '');
    const timestamp = Date.now();
    return `${slug}_${timestamp}`;
}

// Find book by ID or slug
function findBook(idOrSlug) {
    const metadata = getMetadata();
    // Try exact match first
    let book = metadata.books.find(b => b.id === idOrSlug);
    if (book) return book;

    // Try matching by slug
    const searchSlug = createSlug(idOrSlug);
    book = metadata.books.find(b => createSlug(b.id) === searchSlug);
    return book;
}

// Multer configuration
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const bookDir = generateBookDir(file.originalname);
        const fullPath = path.join(LIBRARY_PATH, bookDir);
        fs.mkdirSync(fullPath, { recursive: true });
        req.bookDir = bookDir;
        req.bookPath = fullPath;
        cb(null, fullPath);
    },
    filename: (req, file, cb) => {
        cb(null, file.originalname);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
    fileFilter: (req, file, cb) => {
        const allowed = ['.pdf', '.epub', '.mobi', '.azw3', '.txt', '.rtf', '.html', '.htm', '.md', '.markdown'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error(`Unsupported file type: ${ext}`));
        }
    }
});

// Middleware
app.use(express.json({ limit: '50mb' }));

// ==================== AUTH ====================
// Everything except /login and /api/auth/* requires a session.
const auth = require('./utils/auth');
// SQLite data layer (shared with the storefront) — also stores reading activity:
// book-open events and per-hour listen time.
const storeDb = require('./store/db');
// Connections between accounts, per-book share levels, public pages
const sharing = require('./utils/sharing');

// Accounts as sharing sees them: users.json plus the built-in Local account
// (the machine owner, who never registers but is the obvious person to
// connect a phone to).
function shareUserById(id) {
    if (String(id) === auth.LOCAL_USER.id) return auth.LOCAL_USER;
    return auth.getUsers().users.find(u => String(u.id) === String(id)) || null;
}
function shareUserByName(name) {
    const q = String(name || '').trim().toLowerCase();
    if (!q) return null;
    if (q === auth.LOCAL_USER.username.toLowerCase() || q === auth.LOCAL_USER.id) return auth.LOCAL_USER;
    return auth.findUserByName(q);
}
function shareUserInfo(u) {
    return u ? { id: String(u.id), username: u.username } : null;
}

// ==================== PEER SHARING ====================
// Other bookr instances can list and download this instance's (public) books.
// These two routes sit BEFORE the auth gate: peers aren't logged-in users,
// they authenticate with this instance's peer key (data/peers.json, generated
// on first use — read it via GET /api/peer/key while logged in).

const PEER_FILE = path.join(__dirname, 'data', 'peers.json');

function loadPeerConfig() {
    try { return JSON.parse(fs.readFileSync(PEER_FILE, 'utf-8')); } catch { return {}; }
}
function savePeerConfig(cfg) {
    fs.mkdirSync(path.dirname(PEER_FILE), { recursive: true });
    fs.writeFileSync(PEER_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}
function myPeerKey() {
    const cfg = loadPeerConfig();
    if (!cfg.key) {
        cfg.key = require('crypto').randomBytes(24).toString('hex');
        savePeerConfig(cfg);
    }
    return cfg.key;
}
function peerKeyFor(base) {
    return loadPeerConfig().peers?.[base]?.key || '';
}
function savePeerKey(base, key) {
    const cfg = loadPeerConfig();
    cfg.peers = cfg.peers || {};
    cfg.peers[base] = { key };
    savePeerConfig(cfg);
}
function checkPeerKey(req, res) {
    if (req.headers['x-peer-key'] === myPeerKey()) return true;
    res.status(401).json({ error: 'Bad peer key' });
    return false;
}

// Public books only (no owner), with their original source file still present
app.get('/api/peer/library', (req, res) => {
    if (!checkPeerKey(req, res)) return;
    const books = getMetadata().books
        .filter(b => !b.trashedAt && !b.ownerId && b.originalFilename)
        .map(b => {
            let size = 0;
            try { size = fs.statSync(path.join(LIBRARY_PATH, b.id, b.originalFilename)).size; } catch {}
            return { id: b.id, title: b.title, originalFilename: b.originalFilename, dateAdded: b.dateAdded, size };
        })
        .filter(b => b.size > 0);
    res.json({ books });
});

// Cover image for a public book, so a peer's browse page can show covers
// without downloading the whole book
app.get('/api/peer/cover/:id', (req, res) => {
    if (!checkPeerKey(req, res)) return;
    const book = getMetadata().books.find(b =>
        b.id === req.params.id && !b.trashedAt && !b.ownerId);
    if (!book) return res.status(404).json({ error: 'No such book' });
    const thumb = path.join(LIBRARY_PATH, book.id, 'cover-360.jpg');
    const cover = path.join(LIBRARY_PATH, book.id, 'cover.jpg');
    const file = fs.existsSync(thumb) ? thumb : cover;
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'No cover' });
    res.sendFile(file);
});

app.get('/api/peer/original/:id', (req, res) => {
    if (!checkPeerKey(req, res)) return;
    const book = getMetadata().books.find(b =>
        b.id === req.params.id && !b.trashedAt && !b.ownerId && b.originalFilename);
    if (!book) return res.status(404).json({ error: 'No such book' });
    const file = path.join(LIBRARY_PATH, book.id, book.originalFilename);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Original file missing' });
    res.download(file, book.originalFilename);
});

// ==================== PUBLIC PAGES ====================
// /u/<username> is a user's public shelf: the books they share at level
// 'public', once they have switched the page on. No login — it is meant to be
// handed to people (and to the phone app) as a plain link. Everything it
// needs is served from /api/public/*, listed in auth's OPEN_PREFIXES.

function publicShelfOwner(req, res) {
    const user = shareUserByName(req.params.username);
    if (!user || auth.isDemo(user) || !sharing.pageOf(user.id).enabled) {
        res.status(404).json({ error: 'No public page here' });
        return null;
    }
    return user;
}

function publicBooksOf(user) {
    const shares = sharing.sharesOf(user.id);
    return getMetadata().books.filter(b => !b.trashedAt && shares[b.id] === 'public');
}

function publicBookOf(req, res) {
    const user = publicShelfOwner(req, res);
    if (!user) return null;
    const book = publicBooksOf(user).find(b => b.id === req.params.id);
    if (!book) { res.status(404).json({ error: 'Not shared' }); return null; }
    return book;
}

app.get('/api/public/:username', (req, res) => {
    const user = publicShelfOwner(req, res);
    if (!user) return;
    const ud = auth.getUserData(user.id);
    const base = `/api/public/${encodeURIComponent(user.username)}`;
    const books = publicBooksOf(user).map(b => {
        let size = 0;
        if (b.originalFilename) {
            try { size = fs.statSync(path.join(LIBRARY_PATH, b.id, b.originalFilename)).size; } catch {}
        }
        return {
            id: b.id,
            slug: addSlugToBook(b).slug,
            title: b.title,
            author: b.author || '',
            type: b.type,
            totalWords: b.totalWords || null,
            dateAdded: b.dateAdded,
            tags: effectiveTags(ud, b),
            coverUrl: getCoverUrl(b.id) ? `${base}/cover/${encodeURIComponent(b.id)}` : null,
            originalFilename: size ? b.originalFilename : null,
            originalSize: size,
            downloadUrl: size ? `${base}/download/${encodeURIComponent(b.id)}` : null,
            syncZipUrl: `${base}/sync-zip/${encodeURIComponent(b.id)}`,
            readerUrl: `/reader/${addSlugToBook(b).slug || encodeURIComponent(b.id)}`
        };
    });
    res.json({
        user: shareUserInfo(user),
        blurb: sharing.pageOf(user.id).blurb,
        books,
        collections: collections.publicFor(user.id, new Set(books.map(b => b.id)))
    });
});

app.get('/api/public/:username/cover/:id', (req, res) => {
    const book = publicBookOf(req, res);
    if (!book) return;
    const thumb = path.join(LIBRARY_PATH, book.id, 'cover-360.jpg');
    const cover = path.join(LIBRARY_PATH, book.id, 'cover.jpg');
    const file = fs.existsSync(thumb) ? thumb : cover;
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'No cover' });
    res.sendFile(file);
});

// The source file as uploaded (EPUB/PDF/…)
app.get('/api/public/:username/download/:id', (req, res) => {
    const book = publicBookOf(req, res);
    if (!book) return;
    if (!book.originalFilename) return res.status(404).json({ error: 'No original file' });
    const file = path.join(LIBRARY_PATH, book.id, book.originalFilename);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Original file missing' });
    res.download(file, book.originalFilename);
});

// The processed book for the phone app / another bookr — same zip as the
// session-gated /api/books/:id/sync-zip
app.get('/api/public/:username/sync-zip/:id', (req, res) => {
    const book = publicBookOf(req, res);
    if (!book) return;
    sendSyncZip(book, req.query.audio === '1', res);
});

app.get('/u/:username', (req, res) => {
    sendSpa(req, res);
});

app.use(auth.middleware);
auth.attachAuthRoutes(app, sendSpa);

// Publisher storefront (rent/buy, cart, admin). Mounted right after auth so it
// sees req.user; its store-mode middleware runs for every request and its /store
// routes take precedence over the SPA. Self-contained in the store/ directory.
app.use(require('./store/router'));

// Shareable demo link. Hitting /demo signs the visitor into the built-in demo
// account and drops them in the library — no password to pass around. The
// account is read-only and only sees the curated shelf, so the link is safe to
// put in an email. /demo?next=/reader/<slug> opens straight into a book, and
// /demo?reset=1 wipes the demo account's progress first.
app.get('/demo', (req, res) => {
    if (req.query.reset === '1') {
        auth.saveUserData(auth.DEMO_USER.id, { positions: {}, tags: {}, tagList: [], pins: {}, bookmarks: {} });
    }
    const token = auth.createSession(auth.DEMO_USER.id);
    res.setHeader('Set-Cookie', auth.sessionCookies(token, auth.DEMO_USER.id));
    // Single leading slash only, so "//evil.com" cannot be used as an open redirect
    const next = typeof req.query.next === 'string' && /^\/[^/\\]/.test(req.query.next)
        ? req.query.next
        : '/library';
    res.redirect(next);
});

// The demo account is a showcase, not an editor. It may change its own overlay
// — reading position, tags, pins, bookmarks — but nothing shared, destructive
// or expensive (uploads, trash, audio generation). Playback is unaffected:
// speech is a GET to the TTS server and pre-made audio is a static file.
const DEMO_WRITE_ALLOW = [
    /^\/api\/auth\/logout$/,
    /^\/api\/me\/position\/[^/]+$/,
    /^\/api\/me\/bookmarks\/[^/]+$/,
    /^\/api\/me\/noread\/[^/]+$/,
    /^\/api\/me\/arrange(\/|$)/,
    /^\/api\/me\/wishes$/,
    /^\/api\/books\/[^/]+\/tags$/,
    /^\/api\/fs\/tags$/,
    /^\/api\/fs\/tags\/bulk$/,
    /^\/api\/books\/[^/]+\/pin$/,
    /^\/api\/books\/[^/]+\/board$/,
    /^\/api\/books\/[^/]+\/board-note$/,
    /^\/api\/tags$/,
    /^\/api\/tags\/delete$/,
    /^\/api\/library\/tags\/bulk$/,
    /^\/api\/collections(\/|$)/
];

app.use((req, res, next) => {
    if (!auth.isDemo(req.user)) return next();
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (DEMO_WRITE_ALLOW.some(re => re.test(req.path))) return next();
    res.status(403).json({ error: 'The demo account is read-only' });
});

// The built React app: hashed bundles under /assets cache hard, the rest
// (css, fonts, icons copied from TTSLiteReact/public) for an hour; index.html
// is only ever sent by sendSpa, never cached.
app.use('/assets', express.static(path.join(UI_DIST, 'assets'), { immutable: true, maxAge: '1y' }));
app.use(express.static(UI_DIST, { index: false, maxAge: '1h' }));

// /tts/* -> TTSServer. The React app reaches speech synthesis through this
// origin (TTSLiteReact/src/lib/config.ts: TTS_BASE = '/tts'), the way the
// old :4010 host did, so the browser never makes a cross-origin request.
// Mounted after auth.middleware: synthesis needs a session.
const TTS_URL = new URL(process.env.TTS_URL || 'http://127.0.0.1:4006');
app.use('/tts', (req, res) => {
    const headers = { ...req.headers, host: TTS_URL.host };
    const upstream = http.request(
        { host: TTS_URL.hostname, port: TTS_URL.port || 80, method: req.method, path: req.url, headers },
        (up) => {
            res.writeHead(up.statusCode, up.headers);
            up.pipe(res);
        }
    );
    upstream.on('error', (err) => {
        if (res.headersSent) return res.destroy();
        res.status(502).json({ error: `TTS backend at ${TTS_URL.origin} is not reachable (${err.code || err.message})` });
    });
    req.on('aborted', () => upstream.destroy());
    if (req._body) {
        // express.json() already drained the stream; forward the parsed body
        const body = Buffer.from(JSON.stringify(req.body));
        upstream.setHeader('content-length', body.length);
        upstream.removeHeader('transfer-encoding');
        upstream.end(body);
    } else {
        req.pipe(upstream);
    }
});

// Serve library files (for images, etc.) — private books only for their owner
app.use('/library', (req, res, next) => {
    const bookId = decodeURIComponent(req.path.split('/')[1] || '');
    if (bookId) {
        const book = getMetadata().books.find(b => b.id === bookId);
        // Same rule as the API, so covers, page images and audio cannot be
        // reached for a book the requester is not allowed to list
        if (book && !canSeeBook(book, req)) {
            return res.status(403).json({ error: 'This book is private' });
        }
    }
    next();
}, (req, res, next) => {
    // cover-<w>.jpg beside a cover.jpg: the import made 120/360/720; any
    // other width the browse page asks for is resampled on first request and
    // kept, then the static handler below serves it like the rest.
    const m = /^\/([^/]+)\/cover-(\d+)\.jpg$/.exec(req.path);
    if (!m) return next();
    const dir = decodeURIComponent(m[1]);
    if (dir === '..' || dir.includes('/') || dir.includes('\\')) return next();
    const src = path.join(LIBRARY_PATH, dir, 'cover.jpg');
    if (!fs.existsSync(src)) return next();
    const w = coverThumbs.canonicalWidth(m[2]);
    if (w !== parseInt(m[2], 10)) return res.redirect(302, `/library/${m[1]}/cover-${w}.jpg`);
    coverThumbs.ensureVariant(src, coverThumbs.thumbPath(path.join(LIBRARY_PATH, dir), w), w)
        .then((file) => file === src ? res.sendFile(src) : next())
        .catch(next);
}, express.static(LIBRARY_PATH));

// API Routes

// Convert a source file that is already inside its book directory and
// register the resulting book in library metadata. Shared by /api/upload
// (multer puts the file in place) and /api/fs/import (file browser copies
// it in). `sourcePath` records where a file-browser import came from so
// re-opening the same file finds the existing book.
// Pre-resampled 360px cover thumb beside cover.jpg — the shelf and grid load
// it instead of letting the browser downscale a full-size cover (which leaves
// moiré). Fire-and-forget: a missing ImageMagick or a bad cover must not fail
// an import, and the front-end falls back to cover.jpg while the thumb doesn't
// exist. scripts/generate-cover-thumbs.sh does the same for the whole library.
function generateCoverThumb(bookPath) {
    const cover = path.join(bookPath, 'cover.jpg');
    if (!fs.existsSync(cover)) return;
    const thumb = path.join(bookPath, 'cover-360.jpg');
    spawn('convert', [cover, '-strip', '-filter', 'Lanczos', '-resize', '360x', '-quality', '85', thumb],
          { stdio: 'ignore' })
        .on('error', () => { /* no ImageMagick — thumbs stay optional */ });
}

// Build the library record for a book whose files are already on disk, and
// save it. Runs in the server process only: the import worker never touches
// metadata.json, so two imports finishing at once cannot interleave a
// read-modify-write and lose one of them.
// opts.processing: register the book as still-processing ("fast open") — the
//   conversion's slow tail is still running and will re-register when done.
// opts.existingId: this is that re-registration — update the record in place
//   (fresh counts, pageImageMode, TOC) instead of pushing a duplicate.
function registerConvertedBook({ originalName, bookDir, bookPath, pdfConverterChoice = 'pdf2htmlex', sourcePath = null, ownerId = null }, result, { processing = false, existingId = null } = {}) {
    const ext = path.extname(originalName).toLowerCase();

    // A title that is just the filename (PDFs without metadata; the pdf
    // converter falls back to the basename) is parsed for the title and
    // author that download sites bake into the name — see utils/book-title.js.
    const base = path.basename(originalName, ext);
    const fromFile = parseBookFilename(base);
    const metaTitle = result.title ? stripLibraryTags(result.title) : '';
    const titleIsFilename = !metaTitle || metaTitle === stripLibraryTags(base);

    // Create book record
    const book = {
        id: bookDir,
        title: titleIsFilename ? fromFile.title : metaTitle,
        author: result.author || (titleIsFilename ? fromFile.author : ''),
        isbn: result.isbn || null,
        publishDate: result.publishDate || null,
        publisher: result.publisher || null,
        // Publisher blurb, when the source carried one (EPUB dc:description).
        // Shown in the library's hover preview.
        description: result.description || null,
        fileCreated: result.fileCreated || null,
        fileModified: result.fileModified || null,
        type: ext.substring(1), // Remove the dot
        converter: ext === '.pdf' ? pdfConverterChoice : null,
        // Fixed-layout PDFs whose page backgrounds were re-rendered by pdftoppm
        // are shown as page images (HTML text hidden) — see rasterize-bg.js.
        // pageImageMode covers the whole book (older imports, or a PDF where
        // every page had to be redone); pageImagePages lists the individual
        // pages re-rendered by a current import, which are marked in the
        // chapter HTML itself. fixedLayout is true for any pdf2htmlEX book,
        // page images or not — it is what rules out reflow features.
        pageImageMode: !!result.pageImageMode,
        pageImagePages: result.pageImagePages || [],
        fixedLayout: !!result.fixedLayout,
        originalFilename: originalName,
        sourcePath,
        ownerId, // null = shared library; a user id = private to that user
        dateAdded: new Date().toISOString(),
        lastOpened: new Date().toISOString(),
        tocAvailable: result.toc && result.toc.length > 0,
        // First few top-level TOC entries, for a quick sense of what the
        // book covers without reading toc.json
        tocTop: topLevelToc(result.toc),
        // Shelf view's fake spine (colour, width, cached markup) — see utils/spine.js
        spine: null,
        pageCount: result.pageCount || 0,
        totalSentences: result.totalSentences || 0,
        totalWords: result.totalWords || 0,
        // Where the contents page is, where the body starts, and (in
        // structure.json beside chapters.json) the page of every chapter.
        // Null for formats with no addressable structure — see
        // utils/book-structure.js.
        structure: bookStructure.summarize(result.structure)
    };

    if (processing) book.processing = true;

    // Built here, not on the first shelf render, so the width can use the page
    // and word counts this record was just given
    book.spine = buildSpine(book);

    // The converter (or its fallbacks) put a cover.jpg in place by now
    generateCoverThumb(bookPath);

    // Save to metadata
    const metadata = getMetadata();
    const existing = existingId ? metadata.books.find(b => b.id === existingId) : null;
    if (existing) {
        // Finishing a fast-open import: refresh the record with the final
        // result but keep its identity and history fields.
        const { id, dateAdded, ownerId: keepOwner } = existing;
        Object.assign(existing, book, { id, dateAdded, ownerId: keepOwner });
        delete existing.processing;
        saveMetadata(metadata);
        return { book: existing, toc: result.toc || [] };
    }
    metadata.books.push(book);
    saveMetadata(metadata);

    return { book, toc: result.toc || [] };
}

// A fast-open import failed (or was cancelled / timed out) after the book was
// already registered readable. Keep the book — it works — just clear the flag
// so the reader stops saying "further processing".
function clearBookProcessing(bookId) {
    try {
        const metadata = getMetadata();
        const book = metadata.books.find(b => b.id === bookId);
        if (book && book.processing) {
            delete book.processing;
            saveMetadata(metadata);
        }
    } catch (e) {
        console.error('clearBookProcessing:', e.message);
    }
}

// Queue an import. The conversion itself runs in a forked worker (see
// utils/importQueue.js) because it blocks hard — execSync'd pdftoppm renders,
// big synchronous cheerio passes — and used to take the whole server down with
// it. Returns the job immediately: callers either await `job.promise` or hand
// `job.id` to the client to poll.
function startImport(spec) {
    const { filePath, originalName, bookPath, pdfConverterChoice = 'pdf2htmlex' } = spec;
    let partialBook = null;   // set once the book is registered early (fast open)
    return importQueue.enqueue({
        label: originalName,
        // Two imports of the same source file at once is what wedged the
        // server before; refuse the second rather than racing it.
        dedupeKey: spec.sourcePath || filePath,
        payload: { filePath, originalName, bookPath, pdfConverterChoice },
        // "Fast open": the converter says the book is readable before the slow
        // tail finishes. Register it now (flagged processing) so pollers get a
        // book id to open; finalize below re-registers with the final result.
        onPartial: (result) => {
            const reg = registerConvertedBook(spec, result, { processing: true });
            partialBook = reg.book;
            return reg;
        },
        finalize: (result) => registerConvertedBook(spec, result, { existingId: partialBook?.id }),
        cleanup: () => {
            if (partialBook) {
                // Already registered and readable — keep it, just stop
                // claiming more processing is coming.
                clearBookProcessing(partialBook.id);
            } else {
                try { fs.rmSync(bookPath, { recursive: true, force: true }); } catch {}
            }
        }
    });
}

// Enqueue and wait — for callers that still answer their request synchronously
// (disk import, reflow). No longer blocks the event loop; it just waits.
async function convertAndRegisterBook(spec) {
    return startImport(spec).promise;
}

// Upload and convert file.
//
// Returns 202 with a job id as soon as the file is on disk — the conversion
// runs in a forked worker and can take minutes for a large scan. Poll
// GET /api/jobs/:id for the finished book.
// Query params:
//   pdfConverter: 'pdftohtml' or 'pdf2htmlex' (default)
app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }

    const pdfConverterChoice = req.query.pdfConverter || req.body?.pdfConverter || 'pdf2htmlex';

    let job;
    try {
        job = startImport({
            filePath: path.join(req.bookPath, req.file.originalname),
            originalName: req.file.originalname,
            bookDir: req.bookDir,
            bookPath: req.bookPath,
            pdfConverterChoice,
            ownerId: (req.query.private === '1' || req.body?.private === 'true' || req.body?.private === true) ? req.user.id : null
        });
    } catch (err) {
        try { fs.rmSync(req.bookPath, { recursive: true, force: true }); } catch {}
        if (err.code === 'DUPLICATE_IMPORT') {
            return res.status(409).json({ error: err.message, jobId: err.jobId });
        }
        return res.status(500).json({ error: err.message });
    }

    res.status(202).json({
        success: true,
        jobId: job.id,
        status: job.status,
        poll: `/api/jobs/${job.id}`
    });

    // Audio generation is still manual - use POST /api/books/:id/generate-audio
    // Or use import-books.js --with-audio for batch imports
});

// ---- Import jobs ----
// Status for the out-of-process imports queued by /api/upload. A job ends as
// done / failed / timeout / cancelled; `log` carries the tail of the worker's
// output, which is what explains a failure.

app.get('/api/jobs', (req, res) => {
    res.json({
        concurrency: importQueue.CONCURRENCY,
        timeoutMs: importQueue.TIMEOUT_MS,
        jobs: importQueue.list()
    });
});

app.get('/api/jobs/:id', (req, res) => {
    const job = importQueue.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'No such job (it may have been pruned)' });
    const view = importQueue.publicView(job);
    if (view.book) view.book = addSlugToBook(view.book);
    res.json(view);
});

// Cancel a queued or running import. Kills the worker's whole process group,
// so the converters underneath it go too.
app.delete('/api/jobs/:id', (req, res) => {
    const job = importQueue.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'No such job' });
    if (!importQueue.cancel(req.params.id)) {
        return res.status(409).json({ error: `Job already ${job.status}` });
    }
    res.json({ success: true });
});

// ---- Internal file browser ----
// Browse the server's filesystem (rooted at the home directory) and import
// files straight from disk without going through an upload.

const BROWSE_ROOT = require('os').homedir();
const IMPORTABLE_EXTS = ['.pdf', '.epub', '.mobi', '.azw3', '.txt', '.rtf', '.html', '.htm', '.md', '.markdown'];

// Resolve a requested path and confine it to BROWSE_ROOT (blocks ../ escapes)
function resolveBrowsePath(p) {
    const resolved = path.resolve(p || BROWSE_ROOT);
    if (resolved !== BROWSE_ROOT && !resolved.startsWith(BROWSE_ROOT + path.sep)) return null;
    return resolved;
}

// Find a non-trashed book that came from this file (by recorded source path,
// falling back to the original filename for books imported via upload)
function findBookForFile(filePath, fileName) {
    return getMetadata().books.find(b =>
        !b.trashedAt && (b.sourcePath === filePath || b.originalFilename === fileName));
}

// List a Dropbox folder straight from its cached index — no API calls.
// Dropbox paths are case-insensitive and path_display casing varies between
// entries, so all parent/child matching here is on lowercased paths.
function listDropboxDir(req, res) {
    const dir = String(req.query.path);
    const root = dropboxOwningRoot(dir);
    if (!root) return res.status(400).json({ error: 'Not inside an indexed Dropbox folder' });
    const idx = loadFsIndexFor(root);
    if (!idx) return res.status(400).json({ error: 'Dropbox index not built yet — re-index and try again' });

    const dirLower = dir.toLowerCase();
    const ud = auth.getUserData(req.user.id);
    const seen = new Set();   // Dropbox listings can repeat a folder with different casing
    const dirs = [];
    for (const d of idx.dirs) {
        const parent = 'dropbox:' + path.posix.dirname(dropboxApiPath(d.path));
        if (parent.toLowerCase() !== dirLower) continue;
        const key = d.path.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        dirs.push({ name: d.name, path: d.path });
    }
    const files = idx.files
        .filter(f => f.dir.toLowerCase() === dirLower)
        .map(f => {
            const book = findBookForFile(f.path, f.name);
            return {
                name: f.name,
                path: f.path,
                ext: path.extname(f.name).toLowerCase().substring(1),
                size: f.size || 0,
                modified: f.modified || null,
                created: f.modified || null,
                tags: book ? effectiveTags(ud, book) : fileTags(ud, f.path),
                imported: book ? { id: book.id, title: book.title, coverUrl: getCoverUrl(book.id) } : null,
                coverUrl: book ? null : cachedVirtualCoverUrl(f)
            };
        });
    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    res.json({
        root,
        path: dir,
        parent: dirLower === root.toLowerCase()
            ? null
            : 'dropbox:' + path.posix.dirname(dropboxApiPath(dir)),
        dirs,
        files,
        vocab: knownTagVocab(ud)
    });
}

// List a directory: subdirectories plus importable files, with a flag for
// files that are already in the library
app.get('/api/fs/list', (req, res) => {
    if (isDropboxPath(req.query.path)) return listDropboxDir(req, res);
    const dir = resolveBrowsePath(req.query.path);
    if (!dir) return res.status(400).json({ error: 'Path is outside the browsable root' });

    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
        return res.status(400).json({ error: `Cannot read directory: ${err.message}` });
    }

    const ud = auth.getUserData(req.user.id);
    const dirs = [];
    const files = [];
    for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            dirs.push({ name: entry.name, path: full });
        } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (!IMPORTABLE_EXTS.includes(ext)) continue;
            let stat;
            try { stat = fs.statSync(full); } catch { continue; }
            const book = findBookForFile(full, entry.name);
            // Imported books carry their real (per-user) tags; un-imported files
            // carry path-keyed sidecar tags that migrate onto the book on import.
            const tags = book ? effectiveTags(ud, book) : fileTags(ud, full);
            files.push({
                name: entry.name,
                path: full,
                ext: ext.substring(1),
                size: stat.size,
                modified: stat.mtime.toISOString(),
                created: stat.birthtime.toISOString(),
                tags,
                imported: book ? { id: book.id, title: book.title, coverUrl: getCoverUrl(book.id) } : null,
                coverUrl: book ? null : cachedBrowseCoverUrl(full, stat)
            });
        }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    res.json({
        root: BROWSE_ROOT,
        path: dir,
        parent: dir === BROWSE_ROOT ? null : path.dirname(dir),
        dirs,
        files,
        vocab: knownTagVocab(ud)
    });
});

// Breadth-first walk of a directory tree under BROWSE_ROOT. Skips hidden
// entries and node_modules; symlinked dirs are not followed (readdir dirents
// report them as symlinks, not directories). Bounded by maxDirs so a huge
// tree can't hang the request.
async function walkBrowseTree(rootDir, { maxDirs = 5000 } = {}) {
    const queue = [rootDir];
    const dirs = [];      // absolute paths of subdirectories found
    const files = [];     // { full, name, dir }
    let truncated = false;
    let visited = 0;
    while (queue.length) {
        if (visited >= maxDirs) { truncated = true; break; }
        visited++;
        const dir = queue.shift();
        let entries;
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
        catch { continue; }
        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                dirs.push(full);
                queue.push(full);
            } else if (entry.isFile()) {
                files.push({ full, name: entry.name, dir });
            }
        }
    }
    return { dirs, files, truncated };
}

// ---- Filesystem name indexes ----
// The user maintains a list of indexed directories ("book folders"). Each has
// its own name index — every subfolder and importable file under it — built
// by an explicit walk and persisted to disk (cache/fs-indexes/) so it
// survives restarts. Search runs across ALL indexed directories at once,
// reading the indexes instead of walking, then stats only the (few) hits — a
// stale entry whose file is gone is just dropped from the results.

const FS_INDEX_DIR = path.join(__dirname, 'cache', 'fs-indexes');
const FS_INDEX_ROOTS_FILE = path.join(FS_INDEX_DIR, 'roots.json');
const fsIndexes = new Map();       // root path -> loaded index
const fsIndexBuilds = new Map();   // root path -> in-flight build promise

// Dropbox roots live in the same list as local ones, as "dropbox:/Some/Folder"
// pseudo-paths. Their indexes are built from the Dropbox API instead of a
// filesystem walk, and their files are downloaded on import.
const dropbox = require('./utils/dropbox');
const isDropboxPath = (p) => typeof p === 'string' && p.startsWith('dropbox:');
const dropboxApiPath = (p) => p.slice('dropbox:'.length);

// The indexed Dropbox root a pseudo-path lives under (case-insensitive)
function dropboxOwningRoot(p) {
    const pl = p.toLowerCase();
    return loadIndexRoots().find(r => isDropboxPath(r) &&
        (pl === r.toLowerCase() || pl.startsWith(r.toLowerCase() + '/')));
}

// Peer bookr instances are roots too: "remote:http://host:port". Their index
// is that instance's public library ("remote:<base>#<bookId>" per book), and
// import downloads the original file via the peer endpoints above.
const isRemotePath = (p) => typeof p === 'string' && p.startsWith('remote:');
const remoteBase = (p) => p.slice('remote:'.length).replace(/#.*$/, '').replace(/\/+$/, '');
const splitRemotePath = (p) => {   // "remote:<base>#<id>" -> [base, id]
    const raw = p.slice('remote:'.length);
    const hash = raw.indexOf('#');
    return [raw.slice(0, hash).replace(/\/+$/, ''), raw.slice(hash + 1)];
};
async function peerFetchLibrary(base) {
    const resp = await fetch(base + '/api/peer/library', { headers: { 'X-Peer-Key': peerKeyFor(base) } });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Peer answered HTTP ${resp.status}`);
    return data.books || [];
}

// A local path confined to BROWSE_ROOT, or a dropbox:/remote: pseudo-path as-is
const resolveIndexablePath = (p) =>
    (isDropboxPath(p) || isRemotePath(p)) ? p : resolveBrowsePath(p);

// This instance's own peer key (session-gated; a friend pastes it into their
// instance to index this one's books)
app.get('/api/peer/key', (req, res) => res.json({ key: myPeerKey() }));

app.get('/api/dropbox/status', (req, res) => res.json(dropbox.status()));

// One-time: exchange the code from Dropbox's authorize page for a refresh token
app.post('/api/dropbox/auth', async (req, res) => {
    try {
        res.json(await dropbox.exchangeCode(String(req.body?.code || '')));
    } catch (err) {
        res.status(400).json({ error: `Dropbox auth failed: ${err.message}` });
    }
});

function fsIndexFileFor(root) {
    const key = crypto.createHash('sha1').update(root).digest('hex');
    return path.join(FS_INDEX_DIR, key + '.json');
}

function loadIndexRoots() {
    try {
        const roots = JSON.parse(fs.readFileSync(FS_INDEX_ROOTS_FILE, 'utf-8'));
        return Array.isArray(roots) ? roots : [];
    } catch { return []; }
}

function saveIndexRoots(roots) {
    fs.mkdirSync(FS_INDEX_DIR, { recursive: true });
    fs.writeFileSync(FS_INDEX_ROOTS_FILE, JSON.stringify(roots, null, 2));
}

function loadFsIndexFor(root) {
    if (fsIndexes.has(root)) return fsIndexes.get(root);
    try {
        const idx = JSON.parse(fs.readFileSync(fsIndexFileFor(root), 'utf-8'));
        if (idx.root === root) { fsIndexes.set(root, idx); return idx; }
    } catch { /* not built yet */ }
    return null;
}

function buildFsIndexFor(root) {
    if (fsIndexBuilds.has(root)) return fsIndexBuilds.get(root);
    const build = (async () => {
        let idx;
        if (isDropboxPath(root)) {
            // Dropbox files can't be stat'd at search time, so size/modified
            // are captured into the index here.
            const entries = await dropbox.listFolderRecursive(dropboxApiPath(root));
            idx = {
                builtAt: new Date().toISOString(),
                root,
                truncated: false,
                dirs: entries
                    .filter(e => e['.tag'] === 'folder')
                    .map(e => ({ name: e.name, path: 'dropbox:' + e.path_display })),
                files: entries
                    .filter(e => e['.tag'] === 'file' && IMPORTABLE_EXTS.includes(path.extname(e.name).toLowerCase()))
                    .map(e => ({
                        name: e.name,
                        path: 'dropbox:' + e.path_display,
                        dir: 'dropbox:' + path.posix.dirname(e.path_display),
                        size: e.size,
                        modified: e.server_modified
                    }))
            };
        } else if (isRemotePath(root)) {
            const base = remoteBase(root);
            const books = await peerFetchLibrary(base);
            idx = {
                builtAt: new Date().toISOString(),
                root,
                truncated: false,
                dirs: [],
                files: books
                    .filter(b => IMPORTABLE_EXTS.includes(path.extname(b.originalFilename).toLowerCase()))
                    .map(b => ({
                        name: b.originalFilename,
                        title: b.title,
                        path: `remote:${base}#${b.id}`,
                        dir: root,
                        size: b.size,
                        modified: b.dateAdded
                    }))
            };
        } else {
            const { dirs, files, truncated } = await walkBrowseTree(root, { maxDirs: 100000 });
            idx = {
                builtAt: new Date().toISOString(),
                root,
                truncated,
                dirs: dirs.map(d => ({ name: path.basename(d), path: d })),
                files: files
                    .filter(f => IMPORTABLE_EXTS.includes(path.extname(f.name).toLowerCase()))
                    .map(f => ({ name: f.name, path: f.full, dir: f.dir }))
            };
        }
        fs.mkdirSync(FS_INDEX_DIR, { recursive: true });
        fs.writeFileSync(fsIndexFileFor(root), JSON.stringify(idx));
        fsIndexes.set(root, idx);
        return idx;
    })().finally(() => fsIndexBuilds.delete(root));
    fsIndexBuilds.set(root, build);
    return build;
}

// Local roots are watched, so a file dropped into (or moved within) an
// indexed folder re-indexes it by itself — no "Re-index" click needed.
// Events are debounced: a Dropbox sync or a bulk copy lands many files in a
// burst, and one rebuild once the burst settles covers them all. Dropbox and
// peer roots have no filesystem to watch; those still need a manual re-index.
const fsIndexWatchers = new Map();   // root -> fs.FSWatcher
const FS_WATCH_SETTLE_MS = 5000;
function watchIndexRoot(root) {
    if (isDropboxPath(root) || isRemotePath(root) || fsIndexWatchers.has(root)) return;
    let timer = null;
    const rebuild = () => {
        // A build already running may have walked past the changed folder —
        // wait for it and go again.
        if (fsIndexBuilds.has(root)) { timer = setTimeout(rebuild, FS_WATCH_SETTLE_MS); return; }
        buildFsIndexFor(root)
            .then(idx => console.log(`[fs-index] ${root}: re-indexed after a change (${idx.files.length} files)`))
            .catch(err => console.error(`[fs-index] ${root}: auto re-index failed: ${err.message}`));
    };
    let watcher;
    try {
        watcher = fs.watch(root, { recursive: true }, (event, filename) => {
            const name = filename ? path.basename(String(filename)) : '';
            // Only book files and directories matter. Sync/editor temp files
            // (.dropbox.cache, .~lock…) would otherwise churn the index.
            if (name.startsWith('.')) return;
            const ext = path.extname(name).toLowerCase();
            if (ext && !IMPORTABLE_EXTS.includes(ext)) return;
            clearTimeout(timer);
            timer = setTimeout(rebuild, FS_WATCH_SETTLE_MS);
        });
    } catch (err) {
        console.error(`[fs-index] cannot watch ${root}: ${err.message}`);
        return;
    }
    watcher.on('error', (err) => {
        console.error(`[fs-index] watcher for ${root} stopped: ${err.message}`);
        unwatchIndexRoot(root);
    });
    fsIndexWatchers.set(root, watcher);
}
function unwatchIndexRoot(root) {
    const w = fsIndexWatchers.get(root);
    if (!w) return;
    w.close();
    fsIndexWatchers.delete(root);
}
loadIndexRoots().forEach(watchIndexRoot);

function fsIndexStats(root) {
    const idx = loadFsIndexFor(root);
    return {
        path: root,
        name: path.basename(root),
        dropbox: isDropboxPath(root),
        remote: isRemotePath(root),
        watched: fsIndexWatchers.has(root),
        building: fsIndexBuilds.has(root),
        builtAt: idx ? idx.builtAt : null,
        dirs: idx ? idx.dirs.length : 0,
        files: idx ? idx.files.length : 0,
        truncated: idx ? idx.truncated : false
    };
}

// List the indexed directories with their stats
app.get('/api/fs/indexes', (req, res) => {
    res.json({ roots: loadIndexRoots().map(fsIndexStats) });
});

// Add a directory (local, "dropbox:/Folder", or "remote:http://host:port")
// to the indexed list and build its index
app.post('/api/fs/indexes', async (req, res) => {
    let dir;
    if (isRemotePath(req.body?.path)) {
        const base = remoteBase(req.body.path);
        if (!/^https?:\/\//.test(base)) return res.status(400).json({ error: 'Peer URL must start with http:// or https://' });
        if (req.body?.peerKey) savePeerKey(base, String(req.body.peerKey).trim());
        try {
            await peerFetchLibrary(base);   // validates URL + key in one go
        } catch (err) {
            return res.status(400).json({ error: `Cannot reach peer: ${err.message}` });
        }
        dir = 'remote:' + base;
    } else if (isDropboxPath(req.body?.path)) {
        try {
            const meta = await dropbox.getMetadata(dropboxApiPath(req.body.path));
            if (meta['.tag'] !== 'folder') throw new Error('not a folder');
            dir = 'dropbox:' + meta.path_display;
        } catch (err) {
            return res.status(400).json({ error: `Cannot read Dropbox folder: ${err.message}` });
        }
    } else {
        dir = resolveBrowsePath(req.body?.path);
        if (!dir) return res.status(400).json({ error: 'Path is outside the browsable root' });
        try {
            if (!fs.statSync(dir).isDirectory()) throw new Error('not a directory');
        } catch (err) {
            return res.status(400).json({ error: `Cannot read directory: ${err.message}` });
        }
    }
    const roots = loadIndexRoots();
    if (!roots.includes(dir)) {
        roots.push(dir);
        roots.sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { sensitivity: 'base' }));
        saveIndexRoots(roots);
    }
    watchIndexRoot(dir);
    try {
        await buildFsIndexFor(dir);
        res.json(fsIndexStats(dir));
    } catch (err) {
        res.status(500).json({ error: `Indexing failed: ${err.message}` });
    }
});

// Remove a directory from the indexed list (and drop its index file)
app.delete('/api/fs/indexes', (req, res) => {
    const dir = resolveIndexablePath(req.body?.path || req.query.path);
    if (!dir) return res.status(400).json({ error: 'Path is outside the browsable root' });
    saveIndexRoots(loadIndexRoots().filter(r => r !== dir));
    unwatchIndexRoot(dir);
    fsIndexes.delete(dir);
    try { fs.unlinkSync(fsIndexFileFor(dir)); } catch {}
    res.json({ success: true });
});

// Rebuild one index (body.path) or all of them
app.post('/api/fs/reindex', async (req, res) => {
    let roots = loadIndexRoots();
    if (req.body?.path) {
        const dir = resolveIndexablePath(req.body.path);
        if (!dir || !roots.includes(dir)) return res.status(400).json({ error: 'Not an indexed directory' });
        roots = [dir];
    }
    try {
        for (const root of roots) await buildFsIndexFor(root);
        res.json({ roots: loadIndexRoots().map(fsIndexStats) });
    } catch (err) {
        res.status(500).json({ error: `Indexing failed: ${err.message}` });
    }
});

// Every file in every indexed folder, in one cheap pass — the Arrange page's
// file list. Unlike /api/fs/search this reads the metadata once and never
// stats or copies anything: a cover is reported only when it is already in
// the browse-cover cache (local files are keyed by mtime/size from the index).
app.get('/api/fs/all', (req, res) => {
    const roots = loadIndexRoots();
    const ud = auth.getUserData(req.user.id);
    const MAX = 25000;
    const byPath = new Map(), byName = new Map();
    for (const b of getMetadata().books) {
        if (b.trashedAt) continue;
        if (b.sourcePath && !byPath.has(b.sourcePath)) byPath.set(b.sourcePath, b);
        if (b.originalFilename && !byName.has(b.originalFilename)) byName.set(b.originalFilename, b);
    }
    const files = [];
    let truncated = false;
    for (const root of roots) {
        const idx = loadFsIndexFor(root);
        if (!idx) continue;
        truncated = truncated || !!idx.truncated;
        const rootName = path.basename(root);
        const fromDropbox = isDropboxPath(root);
        const virtual = fromDropbox || isRemotePath(root);
        for (const f of idx.files) {
            if (files.length >= MAX) { truncated = true; break; }
            const book = byPath.get(f.path) || byName.get(f.name) || null;
            // Local index entries carry no size/modified; a stat (cheap for
            // the ~1k local files) gives those and the cover-cache key, and
            // drops a file that has gone since the index was built.
            let size = f.size || 0, modified = f.modified || null, coverUrl = null;
            let stat = null;
            if (!virtual) {
                try { stat = fs.statSync(f.path); } catch { continue; }
                size = stat.size;
                modified = stat.mtime.toISOString();
            }
            if (book) {
                coverUrl = getCoverUrl(book.id);
            } else if (virtual) {
                const key = virtualCoverKey(f);
                if (fs.existsSync(path.join(BROWSE_COVER_CACHE, key + '.jpg'))) coverUrl = `/api/fs/cover/${key}`;
            } else {
                coverUrl = cachedBrowseCoverUrl(f.path, stat);
            }
            files.push({
                name: f.name, path: f.path, rootName,
                rel: fromDropbox ? path.posix.relative(dropboxApiPath(root), dropboxApiPath(f.dir))
                    : virtual ? '' : path.relative(root, f.dir),
                title: f.title || null,
                ext: path.extname(f.name).toLowerCase().substring(1),
                size, modified,
                tags: book ? effectiveTags(ud, book) : fileTags(ud, f.path),
                imported: book ? { id: book.id, title: book.title } : null,
                coverUrl
            });
        }
    }
    res.json({ files, truncated, noIndexes: !roots.length });
});

// Search file and folder names across ALL indexed directories at once.
// Files come back with the same shape as /api/fs/list entries plus `root`,
// `rootName`, and `rel` (containing folder relative to its indexed root).
app.get('/api/fs/search', async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) return res.status(400).json({ error: 'Missing search query' });

    const roots = loadIndexRoots();
    if (!roots.length) return res.json({ query: String(req.query.q), noIndexes: true, dirs: [], files: [], truncated: false });

    const MAX_RESULTS = 200;
    const ud = auth.getUserData(req.user.id);
    const dirHits = [];
    const fileHits = [];
    let anyTruncated = false;

    for (const root of roots) {
        const idx = loadFsIndexFor(root);
        if (!idx) continue;                    // added but never built
        anyTruncated = anyTruncated || idx.truncated;
        const rootName = path.basename(root);

        for (const d of idx.dirs) {
            if (dirHits.length >= MAX_RESULTS) break;
            if (!d.name.toLowerCase().includes(q)) continue;
            dirHits.push({
                name: d.name, path: d.path,
                root, rootName,
                rel: isDropboxPath(root)
                    ? path.posix.relative(dropboxApiPath(root), path.posix.dirname(dropboxApiPath(d.path)))
                    : path.relative(root, path.dirname(d.path))
            });
        }

        const fromDropbox = isDropboxPath(root);
        const virtual = fromDropbox || isRemotePath(root);
        for (const f of idx.files) {
            if (fileHits.length >= MAX_RESULTS) break;
            if (!f.name.toLowerCase().includes(q) &&
                !(f.title && f.title.toLowerCase().includes(q))) continue;
            // Local hits are stat'd live (drops stale entries); Dropbox and
            // peer hits use the size/modified captured at index time.
            let size, modified, created, stat = null;
            if (virtual) {
                size = f.size || 0;
                modified = created = f.modified || null;
            } else {
                try { stat = fs.statSync(f.path); } catch { continue; }   // stale index entry
                size = stat.size;
                modified = stat.mtime.toISOString();
                created = stat.birthtime.toISOString();
            }
            const book = findBookForFile(f.path, f.name);
            const tags = book ? effectiveTags(ud, book) : fileTags(ud, f.path);
            fileHits.push({
                name: f.name,
                path: f.path,
                root, rootName,
                rel: fromDropbox
                    ? path.posix.relative(dropboxApiPath(root), dropboxApiPath(f.dir))
                    : virtual ? '' : path.relative(root, f.dir),
                title: f.title || null,
                ext: path.extname(f.name).toLowerCase().substring(1),
                size, modified, created,
                tags,
                imported: book ? { id: book.id, title: book.title, coverUrl: getCoverUrl(book.id) } : null,
                coverUrl: book ? null
                    : virtual ? cachedVirtualCoverUrl(f)
                    : stat ? cachedBrowseCoverUrl(f.path, stat) : null
            });
        }
    }

    res.json({
        query: String(req.query.q),
        dirs: dirHits,
        files: fileHits,
        truncated: anyTruncated || dirHits.length >= MAX_RESULTS || fileHits.length >= MAX_RESULTS
    });
});

// Open a browsed folder in the OS file manager (localhost only). Path is
// validated against the browsable root, same as /api/fs/list.
app.post('/api/fs/open-folder', (req, res) => {
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        return res.status(403).json({ error: 'Only available on localhost' });
    }
    const dir = resolveBrowsePath(req.body?.path);
    if (!dir) return res.status(400).json({ error: 'Path is outside the browsable root' });
    let stat;
    try { stat = fs.statSync(dir); } catch { return res.status(404).json({ error: 'Folder not found' }); }
    if (!stat.isDirectory()) return res.status(400).json({ error: 'Not a folder' });

    // Platform-appropriate file manager
    const opener = process.platform === 'darwin' ? 'open'
        : process.platform === 'win32' ? 'explorer'
        : 'xdg-open';
    try {
        spawn(opener, [dir], { detached: true, stdio: 'ignore' }).unref();
    } catch (err) {
        return res.status(500).json({ error: `Could not open file manager: ${err.message}` });
    }
    res.json({ success: true });
});

// Copy a browsed file into ~/Downloads/Bkr2 (right-click ▸ Download on the
// browse page). Localhost only: it writes to this machine's home folder.
// Names that already exist there get a " (2)" style suffix rather than
// overwriting.
const DOWNLOADS_DIR = path.join(os.homedir(), 'Downloads', 'Bkr2');
// Copy one browsed file into DOWNLOADS_DIR; returns the destination path or
// throws an Error with a user-facing message.
function copyToDownloads(p) {
    if (isDropboxPath(p) || isRemotePath(p)) throw new Error('Only files on this machine can be downloaded');
    const filePath = resolveBrowsePath(p);
    if (!filePath) throw new Error('Path is outside the browsable root');
    let stat;
    try { stat = fs.statSync(filePath); } catch { throw new Error('File not found'); }
    if (!stat.isFile()) throw new Error('Not a file');
    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
    const ext = path.extname(filePath);
    const stem = path.basename(filePath, ext);
    let dest = path.join(DOWNLOADS_DIR, stem + ext);
    for (let n = 2; fs.existsSync(dest); n++) {
        dest = path.join(DOWNLOADS_DIR, `${stem} (${n})${ext}`);
    }
    fs.copyFileSync(filePath, dest);
    return dest;
}
// Body: { path } for one file, or { paths: [...] } for a batch (the tag
// cart's "Download all"). A batch reports per-file failures rather than
// stopping at the first one.
app.post('/api/fs/download', (req, res) => {
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        return res.status(403).json({ error: 'Only available on localhost' });
    }
    if (Array.isArray(req.body?.paths)) {
        const copied = [];
        const errors = [];
        for (const p of req.body.paths) {
            try { copied.push(copyToDownloads(p)); }
            catch (err) { errors.push({ path: p, error: err.message }); }
        }
        return res.json({ success: true, dir: DOWNLOADS_DIR, copied, errors });
    }
    try {
        const dest = copyToDownloads(req.body?.path);
        res.json({ success: true, dest });
    } catch (err) {
        const code = /outside|Only files|Not a file/.test(err.message) ? 400
            : err.message === 'File not found' ? 404 : 500;
        res.status(code).json({ error: err.message });
    }
});

// ---- Move a browsed file to a "_trash" subfolder of its own directory ----
// A soft delete: nothing is unlinked, the file just moves out of the listing
// (and out of the importable set, since _trash is a plain subfolder the user
// can open and empty by hand). Dropbox/peer files aren't on this disk, so
// they're rejected.
app.post('/api/fs/trash', (req, res) => {
    const raw = req.body?.path;
    if (typeof raw !== 'string' || !raw) return res.status(400).json({ error: 'path is required' });
    if (/^(dropbox|remote):/.test(raw)) {
        return res.status(400).json({ error: 'Only files on this machine can be moved to _trash' });
    }
    const filePath = resolveBrowsePath(raw);
    if (!filePath) return res.status(400).json({ error: 'Path is outside the browsable root' });
    let stat;
    try { stat = fs.statSync(filePath); } catch { return res.status(404).json({ error: 'File not found' }); }
    if (!stat.isFile()) return res.status(400).json({ error: 'Not a file' });

    const trashDir = path.join(path.dirname(filePath), '_trash');
    try {
        fs.mkdirSync(trashDir, { recursive: true });
        const name = path.basename(filePath);
        const ext = path.extname(name);
        const stem = path.basename(name, ext);
        let dest = path.join(trashDir, name);
        for (let n = 2; fs.existsSync(dest); n++) {
            dest = path.join(trashDir, `${stem} (${n})${ext}`);
        }
        fs.renameSync(filePath, dest);
        res.json({ success: true, dest, trashDir });
    } catch (err) {
        res.status(500).json({ error: `Could not move to _trash: ${err.message}` });
    }
});

// ---- Browse cover scanning ----
// Manually triggered from the browse page: extract cover thumbnails for
// un-imported pdf/epub files in a directory, without importing them.
// Thumbnails are cached on disk keyed by path+mtime+size, so a rescan only
// touches new or changed files, and /api/fs/list picks cached ones up.

const BROWSE_COVER_CACHE = path.join(__dirname, 'cache', 'browse-covers');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { execFile } = require('child_process');

function browseCoverKey(filePath, stat) {
    return crypto.createHash('sha1')
        .update(`${filePath}|${stat.mtimeMs}|${stat.size}`)
        .digest('hex');
}

function cachedBrowseCoverUrl(filePath, stat) {
    const key = browseCoverKey(filePath, stat);
    return fs.existsSync(path.join(BROWSE_COVER_CACHE, key + '.jpg'))
        ? `/api/fs/cover/${key}` : null;
}

// Dropbox/peer files can't be stat'd, so their cached covers are keyed by
// the size/modified captured in the index instead.
function virtualCoverKey(f) {
    return crypto.createHash('sha1')
        .update(`${f.path}|${f.modified || ''}|${f.size || 0}`)
        .digest('hex');
}

// Covers prefetched by scripts/fetch-dropbox-covers.js, mirrored under the
// lowercased Dropbox path. A sibling Calibre cover.jpg counts for any book
// beside it (that's how Books2/3 store theirs).
const DBX_COVER_MIRROR = path.join(__dirname, 'cache', 'dropbox-covers');

function mirrorCoverFor(f) {
    const rel = dropboxApiPath(f.path).toLowerCase().replace(/^\//, '');
    const candidates = [
        path.join(DBX_COVER_MIRROR, rel + '.jpg'),
        path.join(DBX_COVER_MIRROR, path.posix.dirname(rel), 'cover.jpg')
    ];
    for (const cand of candidates) {
        try { if (fs.statSync(cand).size > 0) return cand; } catch {}
    }
    return null;
}

function cachedVirtualCoverUrl(f) {
    const key = virtualCoverKey(f);
    const dest = path.join(BROWSE_COVER_CACHE, key + '.jpg');
    if (fs.existsSync(dest)) return `/api/fs/cover/${key}`;
    if (isDropboxPath(f.path)) {
        const mirror = mirrorCoverFor(f);
        if (mirror) {
            fs.mkdirSync(BROWSE_COVER_CACHE, { recursive: true });
            fs.copyFileSync(mirror, dest);
            return `/api/fs/cover/${key}`;
        }
    }
    return null;
}

// Same cover heuristics as the epub converter, but reads straight from the
// zip instead of extracting the whole book
function extractEpubCoverToFile(filePath, destPath) {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries().filter(e => !e.isDirectory);
    const byName = new Map(entries.map(e => [e.entryName, e]));

    let opfName = null;
    const container = byName.get('META-INF/container.xml');
    if (container) {
        const $c = cheerio.load(container.getData().toString('utf-8'), { xmlMode: true });
        opfName = $c('rootfile').attr('full-path') || null;
    }
    if (!opfName || !byName.has(opfName)) {
        opfName = entries.find(e => e.entryName.endsWith('.opf'))?.entryName || null;
    }

    let coverEntry = null;
    if (opfName && byName.has(opfName)) {
        const opfDir = path.posix.dirname(opfName);
        const $opf = cheerio.load(byName.get(opfName).getData().toString('utf-8'), { xmlMode: true });
        const manifest = {};
        $opf('manifest item').each((i, el) => {
            const id = $opf(el).attr('id');
            const href = $opf(el).attr('href');
            if (id && href) {
                manifest[id] = {
                    href,
                    mediaType: $opf(el).attr('media-type') || '',
                    properties: $opf(el).attr('properties') || ''
                };
            }
        });

        const coverMeta = $opf('meta[name="cover"]').attr('content');
        let href = coverMeta && manifest[coverMeta] ? manifest[coverMeta].href : null;
        if (!href) {
            href = Object.values(manifest).find(m => m.properties.includes('cover-image'))?.href || null;
        }
        if (!href) {
            href = Object.entries(manifest).find(([id, m]) =>
                id.toLowerCase().includes('cover') && m.mediaType.startsWith('image/'))?.[1].href || null;
        }
        if (href) {
            const full = path.posix.normalize(opfDir === '.' ? href : `${opfDir}/${href}`);
            coverEntry = byName.get(full) || byName.get(decodeURIComponent(full));
        }
    }

    if (!coverEntry) {
        coverEntry = entries.find(e => {
            const lower = e.entryName.toLowerCase();
            return /\.(jpe?g|png)$/.test(lower) && /cover|title/.test(lower);
        });
    }
    if (!coverEntry) return false;
    fs.writeFileSync(destPath, coverEntry.getData());
    return true;
}

// First page of the PDF, same recipe as the pdf converter
function extractPdfCoverToFile(filePath, destPath) {
    return new Promise((resolve) => {
        const prefix = destPath.replace(/\.jpg$/, '-tmp');
        execFile('pdftoppm', ['-jpeg', '-f', '1', '-l', '1', '-scale-to', '400', filePath, prefix],
            { timeout: 30000 }, (err) => {
                if (err) return resolve(false);
                const dir = path.dirname(prefix);
                const base = path.basename(prefix);
                const made = fs.readdirSync(dir).find(f => f.startsWith(base) && f.endsWith('.jpg'));
                if (!made) return resolve(false);
                fs.renameSync(path.join(dir, made), destPath);
                resolve(true);
            });
    });
}

// Covers for an indexed Dropbox or peer root. Peer covers are fetched
// straight from the other instance (it extracted them at import time).
// Dropbox has no thumbnail API for pdf/epub, so each book is downloaded to a
// temp file and mined like a local one — that's slow, so downloads are
// capped low per request and `skipped` says how many remain.
const MAX_PEER_COVERS = 500;
const MAX_DROPBOX_COVER_DOWNLOADS = 15;
const MAX_DROPBOX_COVER_BYTES = 300 * 1024 * 1024;

async function downloadPeerCover(base, id, destPath) {
    const resp = await fetch(`${base}/api/peer/cover/${encodeURIComponent(id)}`,
        { headers: { 'X-Peer-Key': peerKeyFor(base) } });
    if (resp.status === 404) return false;   // book simply has no cover
    if (!resp.ok) throw new Error(`Peer answered HTTP ${resp.status}`);
    fs.writeFileSync(destPath, Buffer.from(await resp.arrayBuffer()));
    return true;
}

async function scanVirtualCovers(res, target) {
    // target may be a subfolder of an indexed Dropbox root (the browse view
    // scans the folder being looked at); scope the scan to that subtree.
    const root = isDropboxPath(target) ? (dropboxOwningRoot(target) || target) : target;
    let idx = loadFsIndexFor(root);
    if (!idx) { try { idx = await buildFsIndexFor(root); } catch { idx = null; } }
    if (!idx) return res.status(400).json({ error: 'Not an indexed folder' });
    fs.mkdirSync(BROWSE_COVER_CACHE, { recursive: true });

    const fromDropbox = isDropboxPath(root);
    const targetLower = target.toLowerCase();
    const inScope = (f) => target === root ||
        f.dir.toLowerCase() === targetLower ||
        f.dir.toLowerCase().startsWith(targetLower + '/');
    const maxNew = fromDropbox ? MAX_DROPBOX_COVER_DOWNLOADS : MAX_PEER_COVERS;
    const covers = {};   // pseudo-path -> cover URL
    let scanned = 0, failed = 0, skipped = 0;
    for (const f of idx.files) {
        if (!inScope(f)) continue;
        if (findBookForFile(f.path, f.name)) continue; // library cover already shown
        const key = virtualCoverKey(f);
        const dest = path.join(BROWSE_COVER_CACHE, key + '.jpg');
        if (fs.existsSync(dest)) {
            covers[f.path] = `/api/fs/cover/${key}`;
            continue;
        }
        // Prefetched mirror covers (fetch-dropbox-covers.js) need no download
        if (fromDropbox) {
            const mirror = mirrorCoverFor(f);
            if (mirror) {
                fs.copyFileSync(mirror, dest);
                covers[f.path] = `/api/fs/cover/${key}`;
                continue;
            }
        }
        const ext = path.extname(f.name).toLowerCase();
        if (fromDropbox && ext !== '.pdf' && ext !== '.epub') continue;
        if (scanned >= maxNew || (fromDropbox && (f.size || 0) > MAX_DROPBOX_COVER_BYTES)) {
            skipped++;
            continue;
        }
        scanned++;
        try {
            let ok;
            if (fromDropbox) {
                const tmp = path.join(BROWSE_COVER_CACHE, key + '.download');
                try {
                    await dropbox.download(dropboxApiPath(f.path), tmp);
                    ok = ext === '.pdf'
                        ? await extractPdfCoverToFile(tmp, dest)
                        : extractEpubCoverToFile(tmp, dest);
                } finally {
                    try { fs.unlinkSync(tmp); } catch {}
                }
            } else {
                const [base, id] = splitRemotePath(f.path);
                ok = await downloadPeerCover(base, id, dest);
            }
            if (ok) covers[f.path] = `/api/fs/cover/${key}`;
            else failed++;
        } catch (err) {
            console.error(`Cover scan failed for ${f.name}:`, err.message);
            failed++;
        }
    }
    res.json({ scanned, failed, skipped, truncated: false, covers });
}

app.post('/api/fs/scan-covers', async (req, res) => {
    if (isDropboxPath(req.body?.path) || isRemotePath(req.body?.path)) {
        return scanVirtualCovers(res, req.body.path);
    }
    const dir = resolveBrowsePath(req.body?.path);
    if (!dir) return res.status(400).json({ error: 'Path is outside the browsable root' });
    try {
        if (!fs.statSync(dir).isDirectory()) throw new Error('not a directory');
    } catch (err) {
        return res.status(400).json({ error: `Cannot read directory: ${err.message}` });
    }

    fs.mkdirSync(BROWSE_COVER_CACHE, { recursive: true });

    // Walks the whole subtree; extraction is the slow part, so new covers are
    // capped per request — `skipped` says how many are left for another run.
    const MAX_NEW_COVERS = 500;
    const { files: allFiles, truncated } = await walkBrowseTree(dir);

    const covers = {};   // absolute file path -> cover URL
    let scanned = 0, failed = 0, skipped = 0;
    for (const f of allFiles) {
        const ext = path.extname(f.name).toLowerCase();
        if (ext !== '.pdf' && ext !== '.epub') continue;
        if (findBookForFile(f.full, f.name)) continue; // library cover already shown
        let stat;
        try { stat = fs.statSync(f.full); } catch { continue; }
        const key = browseCoverKey(f.full, stat);
        const dest = path.join(BROWSE_COVER_CACHE, key + '.jpg');
        if (fs.existsSync(dest)) {
            covers[f.full] = `/api/fs/cover/${key}`;
            continue;
        }
        if (scanned >= MAX_NEW_COVERS) { skipped++; continue; }
        scanned++;
        try {
            const ok = ext === '.pdf'
                ? await extractPdfCoverToFile(f.full, dest)
                : extractEpubCoverToFile(f.full, dest);
            if (ok) covers[f.full] = `/api/fs/cover/${key}`;
            else failed++;
        } catch (err) {
            console.error(`Cover scan failed for ${f.name}:`, err.message);
            failed++;
        }
    }
    res.json({ scanned, failed, skipped, truncated, covers });
});

// Cached browse covers are whatever the book carried — an epub's embedded
// cover is often 1600px, and letting the browser squeeze that into a 30px
// list row leaves moiré. ?w=<size> serves a Lanczos-resampled copy beside
// the cached original, generated on first request and kept (the cache key
// already includes mtime+size, so a variant never goes stale). Any width is
// accepted and rounded to coverThumbs' 30px step. Without ImageMagick the
// full cover is served instead, so covers never disappear.
function browseCoverVariant(key, size) {
    const src = path.join(BROWSE_COVER_CACHE, key + '.jpg');
    return coverThumbs.ensureVariant(src, path.join(BROWSE_COVER_CACHE, `${key}-${size}.jpg`), size);
}

app.get('/api/fs/cover/:key', async (req, res) => {
    if (!/^[a-f0-9]{40}$/.test(req.params.key)) return res.status(400).end();
    const file = path.join(BROWSE_COVER_CACHE, req.params.key + '.jpg');
    if (!fs.existsSync(file)) return res.status(404).end();
    const w = coverThumbs.canonicalWidth(req.query.w);
    res.sendFile(w ? await browseCoverVariant(req.params.key, w) : file);
});

// Import a file from disk into the library. If the file was already
// imported, returns the existing book instead of creating a duplicate.
app.post('/api/fs/import', async (req, res) => {
    if (isDropboxPath(req.body?.path)) return importFromDropbox(req, res, req.body.path);
    if (isRemotePath(req.body?.path)) return importFromPeer(req, res, req.body.path);
    const filePath = resolveBrowsePath(req.body?.path);
    if (!filePath) return res.status(400).json({ error: 'Path is outside the browsable root' });
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return res.status(404).json({ error: 'File not found' });
    }

    const originalName = path.basename(filePath);
    const ext = path.extname(originalName).toLowerCase();
    if (!IMPORTABLE_EXTS.includes(ext)) {
        return res.status(400).json({ error: `Unsupported file type: ${ext}` });
    }

    const existing = findBookForFile(filePath, originalName);
    if (existing) {
        migrateFileTags(req.user.id, filePath, existing.id);
        return res.json({ success: true, alreadyImported: true, book: addSlugToBook(existing) });
    }

    const bookDir = generateBookDir(originalName);
    const bookPath = path.join(LIBRARY_PATH, bookDir);
    let job = null;
    try {
        fs.mkdirSync(bookPath, { recursive: true });
        fs.copyFileSync(filePath, path.join(bookPath, originalName));
        job = startImport({
            filePath: path.join(bookPath, originalName),
            originalName,
            bookDir,
            bookPath,
            pdfConverterChoice: req.body?.pdfConverter || 'pdf2htmlex',
            sourcePath: filePath,
            ownerId: req.body?.private === true ? req.user.id : null
        });
        job.promise
            .then(({ book }) => migrateFileTags(req.user.id, filePath, book.id))
            .catch(() => {});
        // async mode: hand back the job id right away so the client can queue
        // several imports and follow them via /api/jobs
        if (req.body?.async) {
            return res.status(202).json({ success: true, jobId: job.id, poll: `/api/jobs/${job.id}` });
        }
        const { book, toc } = await job.promise;
        res.json({ success: true, alreadyImported: false, book: addSlugToBook(book), toc });
    } catch (error) {
        console.error('Import error:', error);
        // The queue's cleanup owns bookPath once a job exists; before that,
        // remove the half-made directory ourselves.
        if (!job) { try { fs.rmSync(bookPath, { recursive: true }); } catch {} }
        if (error.code === 'DUPLICATE_IMPORT') {
            return res.status(409).json({ error: error.message, jobId: error.jobId });
        }
        res.status(500).json({ error: error.message });
    }
});

// Import a Dropbox file ("dropbox:/path/to/book.epub"): download it into the
// book's library folder, then run the same conversion pipeline as a local
// import. sourcePath keeps the dropbox: prefix so dedup works on re-search.
async function importFromDropbox(req, res, rawPath) {
    const dbxPath = dropboxApiPath(rawPath);
    const originalName = path.posix.basename(dbxPath);
    const ext = path.extname(originalName).toLowerCase();
    if (!IMPORTABLE_EXTS.includes(ext)) {
        return res.status(400).json({ error: `Unsupported file type: ${ext}` });
    }

    const existing = findBookForFile(rawPath, originalName);
    if (existing) {
        migrateFileTags(req.user.id, rawPath, existing.id);
        return res.json({ success: true, alreadyImported: true, book: addSlugToBook(existing) });
    }

    const bookDir = generateBookDir(originalName);
    const bookPath = path.join(LIBRARY_PATH, bookDir);
    let job = null;
    try {
        fs.mkdirSync(bookPath, { recursive: true });
        await dropbox.download(dbxPath, path.join(bookPath, originalName));
        job = startImport({
            filePath: path.join(bookPath, originalName),
            originalName,
            bookDir,
            bookPath,
            pdfConverterChoice: req.body?.pdfConverter || 'pdf2htmlex',
            sourcePath: rawPath,
            ownerId: req.body?.private === true ? req.user.id : null
        });
        job.promise
            .then(({ book }) => migrateFileTags(req.user.id, rawPath, book.id))
            .catch(() => {});
        if (req.body?.async) {
            return res.status(202).json({ success: true, jobId: job.id, poll: `/api/jobs/${job.id}` });
        }
        const { book, toc } = await job.promise;
        res.json({ success: true, alreadyImported: false, book: addSlugToBook(book), toc });
    } catch (error) {
        console.error('Dropbox import error:', error);
        if (!job) { try { fs.rmSync(bookPath, { recursive: true }); } catch {} }
        if (error.code === 'DUPLICATE_IMPORT') {
            return res.status(409).json({ error: error.message, jobId: error.jobId });
        }
        res.status(500).json({ error: error.message });
    }
}

// Import a book from a peer bookr instance ("remote:<base>#<bookId>"):
// download its original file into the library, then run the normal import
// pipeline. sourcePath keeps the remote: pseudo-path so dedup works.
async function importFromPeer(req, res, rawPath) {
    const [base, id] = splitRemotePath(rawPath);
    let bookPath = null;
    try {
        const peerBook = (await peerFetchLibrary(base)).find(b => b.id === id);
        if (!peerBook) return res.status(404).json({ error: 'Book not found on the peer instance' });
        const originalName = peerBook.originalFilename;
        const ext = path.extname(originalName).toLowerCase();
        if (!IMPORTABLE_EXTS.includes(ext)) {
            return res.status(400).json({ error: `Unsupported file type: ${ext}` });
        }

        const existing = findBookForFile(rawPath, originalName);
        if (existing) {
            migrateFileTags(req.user.id, rawPath, existing.id);
            return res.json({ success: true, alreadyImported: true, book: addSlugToBook(existing) });
        }

        const bookDir = generateBookDir(originalName);
        bookPath = path.join(LIBRARY_PATH, bookDir);
        fs.mkdirSync(bookPath, { recursive: true });
        const fresp = await fetch(`${base}/api/peer/original/${encodeURIComponent(id)}`,
            { headers: { 'X-Peer-Key': peerKeyFor(base) } });
        if (!fresp.ok) throw new Error(`Peer download failed: HTTP ${fresp.status}`);
        fs.writeFileSync(path.join(bookPath, originalName), Buffer.from(await fresp.arrayBuffer()));

        const job = startImport({
            filePath: path.join(bookPath, originalName),
            originalName,
            bookDir,
            bookPath,
            pdfConverterChoice: req.body?.pdfConverter || 'pdf2htmlex',
            sourcePath: rawPath,
            ownerId: req.body?.private === true ? req.user.id : null
        });
        bookPath = null;   // the queue's cleanup owns the directory from here
        job.promise
            .then(({ book }) => migrateFileTags(req.user.id, rawPath, book.id))
            .catch(() => {});
        if (req.body?.async) {
            return res.status(202).json({ success: true, jobId: job.id, poll: `/api/jobs/${job.id}` });
        }
        const { book, toc } = await job.promise;
        res.json({ success: true, alreadyImported: false, book: addSlugToBook(book), toc });
    } catch (error) {
        console.error('Peer import error:', error);
        if (bookPath) { try { fs.rmSync(bookPath, { recursive: true }); } catch {} }
        if (error.code === 'DUPLICATE_IMPORT') {
            return res.status(409).json({ error: error.message, jobId: error.jobId });
        }
        res.status(500).json({ error: error.message });
    }
}

// Add slug to book object
function addSlugToBook(book) {
    return { ...book, slug: createSlug(book.id) };
}

// Title-case an ALL-CAPS heading for display ("CHAPTER ONE" -> "Chapter One").
function prettifyHeading(s) {
    if (!s) return s;
    const letters = s.replace(/[^A-Za-z]/g, '');
    const upperRatio = letters ? (s.replace(/[^A-Z]/g, '').length / letters.length) : 0;
    if (upperRatio > 0.7) {
        return s.toLowerCase().replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
    }
    return s;
}

// Synthesize a 2-level TOC from chapter headings (each chapter's first sentence).
// Section headers (PART/PROLOGUE/…) become top-level; CHAPTER items nest under
// the current section. Returns null if the book lacks this structure (so the
// original TOC is kept). Used when a book's real TOC is flat but under-covers
// the chapters (common in EPUBs whose NCX only lists parts).
function buildNestedTocFromHeadings(chapters, firstSentences) {
    const SECTION = /^\s*(PART\s+[\dIVXLC]+\b.*|PROLOGUE|EPILOGUE|ACKNOWLEDGE?MENTS?|APPENDIX\b.*|FOREWORD|INTRODUCTION|PREFACE|AFTERWORD|DEDICATION|CONTENTS)/i;
    const CHAPTER = /^\s*CHAPTER\b/i;

    const result = [];
    let parent = null;
    let chapterCount = 0;

    chapters.forEach((ch, idx) => {
        const raw = String(firstSentences[idx] || ch.title || '').trim().replace(/\s+/g, ' ');
        const heading = raw.slice(0, 70);
        const isSection = SECTION.test(raw);
        const isChapter = !isSection && CHAPTER.test(raw);

        let title = prettifyHeading(heading);
        if (!isSection && !isChapter) {
            // Unlabeled: prefer a real heading-looking snippet, else a generic label
            const looksLikeHeading = raw.length <= 40 && /[A-Za-z]/.test(raw);
            title = looksLikeHeading ? prettifyHeading(heading) : `Chapter ${idx + 1}`;
        }

        const node = { id: `toc-${idx}`, title, href: ch.href || '', level: 0, chapterIndex: idx };

        if (isSection) {
            node.children = [];
            result.push(node);
            parent = node;
        } else {
            if (isChapter) chapterCount++;
            if (parent) {
                node.level = 1;
                parent.children.push(node);
            } else {
                result.push(node);
            }
        }
    });

    result.forEach(n => { if (n.children && !n.children.length) delete n.children; });

    const hasNesting = result.some(n => n.children && n.children.length);
    // Only use it if it's actually a richer, structured TOC
    if (!hasNesting || chapterCount < 2) return null;
    return result;
}

// Summarize offline audio coverage for a book (for the library badge).
// status: 'none' | 'partial' | 'full'. A chapter with no sentences never gets
// an MP3, so "full" means every non-empty chapter has audio.
function getAudioSummary(bookId) {
    const bookDir = path.join(LIBRARY_PATH, bookId);
    const chaptersFile = path.join(bookDir, 'chapters.json');
    if (!fs.existsSync(chaptersFile)) return { status: 'none', total: 0, withAudio: 0 };

    let total = 0;
    try { total = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8')).length; }
    catch { return { status: 'none', total: 0, withAudio: 0 }; }

    const chDir = path.join(bookDir, 'chapters');
    const files = fs.existsSync(chDir) ? fs.readdirSync(chDir) : [];
    const withAudio = files.filter(f => /^audio_\d+\.mp3$/.test(f)).length;
    const multivoice = files.some(f => /_multivoice\.mp3$/.test(f));

    if (withAudio === 0) return { status: 'none', total, withAudio: 0, multivoice };
    if (withAudio >= total) return { status: 'full', total, withAudio, needed: total, multivoice };

    // Some chapters missing — check whether the missing ones are just empty
    // (empty chapters never produce audio, so they don't count against "full").
    let needed = 0;
    for (let i = 0; i < total; i++) {
        try {
            const s = JSON.parse(fs.readFileSync(path.join(chDir, `sentences_${i}.json`), 'utf-8'));
            if (Array.isArray(s) && s.length > 0) needed++;
        } catch { /* missing/empty sentences file => treat as empty */ }
    }
    const complete = needed > 0 && withAudio >= needed;
    return { status: complete ? 'full' : 'partial', total, withAudio, needed, multivoice };
}

// Get all books (excludes trashed)
// Cover image URL for a book, or null if none was extracted at import time
function getCoverUrl(bookId) {
    const coverPath = path.join(LIBRARY_PATH, bookId, 'cover.jpg');
    return fs.existsSync(coverPath) ? `/library/${encodeURIComponent(bookId)}/cover.jpg` : null;
}

// The demo account's shelf. Edited by hand in data/demo-books.json; if that is
// missing or lists nothing that still exists, it falls back to the newest few
// books so the demo is never an empty page.
const DEMO_CONFIG_FILE = path.join(__dirname, 'data', 'demo-books.json');
const DEMO_FALLBACK_COUNT = 4;

function demoBookIds() {
    let ids = [];
    try {
        const cfg = JSON.parse(fs.readFileSync(DEMO_CONFIG_FILE, 'utf8'));
        if (Array.isArray(cfg.bookIds)) ids = cfg.bookIds.filter(id => typeof id === 'string');
    } catch {
        // no config yet — fall through to the default shelf
    }
    const books = getMetadata().books.filter(b => !b.trashedAt && !b.ownerId);
    const live = ids.filter(id => books.some(b => b.id === id));
    if (live.length) return new Set(live);

    return new Set(books
        .slice()
        .sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded))
        .slice(0, DEMO_FALLBACK_COUNT)
        .map(b => b.id));
}

// A book is visible if it's shared (no owner), owned by the requester, or its
// owner shares it at a level that reaches the requester (publicly, or to
// connections the requester is one of — see utils/sharing.js).
// The demo account additionally only ever sees its curated shelf.
function canSeeBook(book, req) {
    const viewerId = req.user ? req.user.id : null;
    const visible = !book.ownerId || (viewerId != null && book.ownerId === viewerId)
        || !!sharing.accessVia(book, viewerId);
    if (!visible) return false;
    if (auth.isDemo(req.user)) return demoBookIds().has(book.id);
    return true;
}

// Can the requester change this book itself (not just their own view of it)?
// Owned books belong to their owner alone; someone a book is merely shared
// with reads it and keeps per-user state (tags, pins, position) but cannot
// edit, regenerate or trash it.
function canEditBook(book, req) {
    return !book.ownerId || (req.user && book.ownerId === req.user.id);
}

// Per-user routes under /api/books/:id that only touch the requester's own
// userdata, so they stay writable on a book that was shared with them.
const PER_USER_BOOK_ROUTES = /^\/(tags|pin|board|board-note|share|review)$/;

// One gate for every /api/books/:id/* endpoint: other users' private books 403,
// and books shared with you are read-only apart from your own per-user state.
app.use('/api/books/:id', (req, res, next) => {
    const book = findBook(req.params.id);
    if (book && !canSeeBook(book, req)) {
        return res.status(403).json({ error: 'This book is private' });
    }
    if (book && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
        && !canEditBook(book, req) && !PER_USER_BOOK_ROUTES.test(req.path)) {
        return res.status(403).json({ error: 'This book was shared with you and is read-only' });
    }
    next();
});

app.get('/api/library', (req, res) => {
    const metadata = getMetadata();
    const ud = auth.getUserData(req.user.id);
    // Shelf view needs every book to have a spine. Generating them here, once,
    // means a book keeps its colour and width for good — including the books
    // that were imported before spines existed.
    let spinesAdded = 0;
    for (const b of metadata.books) {
        const spine = buildSpine(b);
        if (spine) { b.spine = spine; spinesAdded++; }
    }
    if (spinesAdded) saveMetadata(metadata);
    // Filter out trashed and other users' private books; sort newest first.
    // Per-user state (lastOpened, progress, tags) overlays the shared metadata.
    const pins = ud.pins || {};
    const board = ud.board || {};
    const boardNotes = ud.boardNotes || {};
    const bottomShelf = ud.bottomShelf || {};
    const companions = ud.companions || {};
    const reviews = ud.reviews || {};   // my star rating per book (Book panel)
    const localReq = req.hostname === 'localhost' || req.hostname === '127.0.0.1';
    // Sharing overlay: what I share, and what my connections share with me.
    // A connection's book carries their tags until I set my own — that is how
    // tags travel with a share. Someone else's public book is reachable by
    // link but only listed here when they are a connection.
    const myShares = sharing.sharesOf(req.user.id);
    const incomingShares = sharing.sharedToViewer(req.user.id);
    const sharerCache = new Map();   // sharerId -> { user, ud }
    const sharerOf = (id) => {
        if (!sharerCache.has(id)) {
            sharerCache.set(id, { user: shareUserInfo(shareUserById(id)), ud: auth.getUserData(id) });
        }
        return sharerCache.get(id);
    };
    const books = metadata.books
        .filter(b => !b.trashedAt && canSeeBook(b, req))
        .filter(b => !b.ownerId || b.ownerId === req.user.id || incomingShares.has(b.id))
        // Pinned books first (most recently pinned on top), then newest added
        .sort((a, b) =>
            (pins[b.id] ? 1 : 0) - (pins[a.id] ? 1 : 0) ||
            new Date(pins[b.id] || 0) - new Date(pins[a.id] || 0) ||
            new Date(b.dateAdded) - new Date(a.dateAdded))
        .map(b => {
            const pos = ud.positions[b.id];
            const incoming = incomingShares.get(b.id);
            const sharer = incoming ? sharerOf(incoming.by) : null;
            const sharedTags = sharer ? effectiveTags(sharer.ud, b) : [];
            const ownTags = ud.tags && ud.tags[b.id];
            return {
                ...addSlugToBook(b),
                audio: getAudioSummary(b.id),
                coverUrl: getCoverUrl(b.id),
                lastOpened: (pos && pos.lastOpened) || null,
                progressPercent: pos && typeof pos.percent === 'number' ? pos.percent : null,
                tags: ownTags || (sharer ? sharedTags : effectiveTags(ud, b)),
                pinnedAt: pins[b.id] || null,
                boardAt: board[b.id] || null,
                boardNote: boardNotes[b.id] || null,
                bottomShelfAt: bottomShelf[b.id] || null,
                rating: (reviews[b.id] && reviews[b.id].rating) || 0,
                hasCompanion: localReq && !!(companions[b.id] && companions[b.id].script),
                isPrivate: !!b.ownerId,
                // How I share it (null = only me / the usual library rule)
                share: myShares[b.id] || null,
                // Set when a connection shared it with me: who, and their tags
                sharedBy: sharer ? sharer.user : null,
                sharedTags: sharer ? sharedTags : undefined,
                canEdit: canEditBook(b, req)
            };
        });
    res.json(books);
});

// Per-user preferences (small key/value bag that follows the account across
// browsers). Holds `importConverter` — the default PDF converter used by
// drag-and-drop import in the reader ('pdftohtml' reflow or 'pdf2htmlex' fixed)
// — `theme`, and `liteBooks` (borderless, gapless library/Recent Books grid).
app.get('/api/me/preferences', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    res.json(ud.preferences || {});
});

app.put('/api/me/preferences', (req, res) => {
    const patch = req.body || {};
    if (typeof patch !== 'object' || Array.isArray(patch)) {
        return res.status(400).json({ error: 'preferences object required' });
    }
    const ud = auth.getUserData(req.user.id);
    ud.preferences = { ...(ud.preferences || {}), ...patch };
    auth.saveUserData(req.user.id, ud);
    res.json(ud.preferences);
});

// The Arrange boards (/arrange?layout=<name>): named layouts, each a set of
// groups placed on a free canvas holding book cards with a note on why the
// book sits there. Stored per user as ud.arrangeLayouts[name] =
// { groups: [{ id, title, desc, x, y, w, h, tint, items: [{ bookId, note }] }], updatedAt }.
const ARRANGE_DEFAULT = 'Default';
function arrangeLayouts(ud) {
    if (!ud.arrangeLayouts) ud.arrangeLayouts = {};
    // The first version kept one unnamed board at ud.arrange
    if (ud.arrange && Array.isArray(ud.arrange.groups)) {
        if (ud.arrange.groups.length && !ud.arrangeLayouts[ARRANGE_DEFAULT]) ud.arrangeLayouts[ARRANGE_DEFAULT] = ud.arrange;
        delete ud.arrange;
    }
    return ud.arrangeLayouts;
}
function arrangeName(raw) {
    const name = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    return name || null;
}
function arrangeSummary(name, lay) {
    const groups = lay.groups || [];
    return {
        name, updatedAt: lay.updatedAt || null, groups: groups.length,
        books: groups.reduce((n, g) => n + (g.items ? g.items.length : 0), 0)
    };
}

app.get('/api/me/arrange', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    const layouts = arrangeLayouts(ud);
    res.json({ layouts: Object.keys(layouts).sort((a, b) => a.localeCompare(b)).map(n => arrangeSummary(n, layouts[n])) });
});

app.get('/api/me/arrange/:name', (req, res) => {
    const name = arrangeName(req.params.name);
    const layouts = arrangeLayouts(auth.getUserData(req.user.id));
    const lay = name && layouts[name];
    if (!lay) return res.status(404).json({ error: 'No such layout' });
    res.json({ name, ...lay });
});

app.put('/api/me/arrange/:name', (req, res) => {
    const name = arrangeName(req.params.name);
    const body = req.body;
    if (!name) return res.status(400).json({ error: 'layout name required' });
    if (!body || typeof body !== 'object' || !Array.isArray(body.groups)) {
        return res.status(400).json({ error: '{ groups: [] } required' });
    }
    const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
    const num = (v, lo) => Math.max(lo, Number.isFinite(+v) ? Math.round(+v) : lo);
    const groups = body.groups.map(g => ({
        id: str(g.id, 40) || `g${Date.now().toString(36)}`,
        title: str(g.title, 200),
        desc: str(g.desc, 4000),
        tint: ['panel2', 'ac', 'ok', 'warn', 'bad'].includes(g.tint) ? g.tint : '',
        // Background opacity 0.1–1 (absent = solid)
        alpha: Number.isFinite(+g.alpha) ? Math.min(1, Math.max(0.1, Math.round(+g.alpha * 100) / 100)) : 1,
        x: num(g.x, 0), y: num(g.y, 0), w: num(g.w, 160), h: num(g.h, 90),
        // A card is a library book ({ bookId }), a not-yet-imported file
        // from the browse index ({ path, name }), or a wishlist entry ({ wishId })
        items: (Array.isArray(g.items) ? g.items : [])
            .filter(it => it && (typeof it.bookId === 'string' || typeof it.path === 'string' || typeof it.wishId === 'string'))
            .map(it => typeof it.bookId === 'string'
                ? { bookId: it.bookId, note: str(it.note, 4000) }
                : typeof it.wishId === 'string'
                    ? { wishId: str(it.wishId, 40), note: str(it.note, 4000) }
                    : { path: str(it.path, 2000), name: str(it.name, 400), note: str(it.note, 4000) })
    }));
    const ud = auth.getUserData(req.user.id);
    const layouts = arrangeLayouts(ud);
    layouts[name] = { groups, updatedAt: new Date().toISOString() };
    auth.saveUserData(req.user.id, ud);
    res.json({ name, ...layouts[name] });
});

// The wishlist: books not in the library yet (ones to buy), shown on the
// Arrange shelf and placeable on any board. Stored per user as
// ud.wishes = [{ id, title, author, addedAt }]; PUT replaces the whole list.
app.get('/api/me/wishes', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    res.json({ wishes: Array.isArray(ud.wishes) ? ud.wishes : [] });
});

app.put('/api/me/wishes', (req, res) => {
    const list = req.body && req.body.wishes;
    if (!Array.isArray(list)) return res.status(400).json({ error: '{ wishes: [] } required' });
    const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
    const seen = new Set();
    const wishes = [];
    for (const w of list.slice(0, 5000)) {
        const id = w && str(w.id, 40);
        const title = w && str(w.title, 300);
        if (!id || !title || seen.has(id)) continue;
        seen.add(id);
        wishes.push({ id, title, author: str(w.author, 200), addedAt: str(w.addedAt, 40) || new Date().toISOString() });
    }
    const ud = auth.getUserData(req.user.id);
    ud.wishes = wishes;
    auth.saveUserData(req.user.id, ud);
    res.json({ wishes });
});

// Rename: { name: 'New name' } — refuses to overwrite another layout
app.post('/api/me/arrange/:name/rename', (req, res) => {
    const from = arrangeName(req.params.name);
    const to = arrangeName(req.body && req.body.name);
    if (!from || !to) return res.status(400).json({ error: 'name required' });
    const ud = auth.getUserData(req.user.id);
    const layouts = arrangeLayouts(ud);
    if (!layouts[from]) return res.status(404).json({ error: 'No such layout' });
    if (to !== from) {
        if (layouts[to]) return res.status(409).json({ error: `A layout called "${to}" already exists` });
        layouts[to] = layouts[from];
        delete layouts[from];
        auth.saveUserData(req.user.id, ud);
    }
    res.json({ name: to, ...layouts[to] });
});

app.delete('/api/me/arrange/:name', (req, res) => {
    const name = arrangeName(req.params.name);
    const ud = auth.getUserData(req.user.id);
    const layouts = arrangeLayouts(ud);
    if (!name || !layouts[name]) return res.status(404).json({ error: 'No such layout' });
    delete layouts[name];
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true });
});

// The notes board ("Arrange notes" in the reader): one per book, the book's
// notes copied onto a free canvas as cards, pictures beside them, lines
// between cards and freehand strokes. A card only names the note it copies
// (noteId), so the notes themselves stay in ud.bookmarks. Stored per user as
// ud.notesBoards[bookId] = { items, links, strokes, updatedAt }.
app.get('/api/me/notes-board/:bookId', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    // null (not {}) tells the client nothing is stored yet, so a board kept
    // only in that browser is pushed up rather than wiped
    res.json((ud.notesBoards || {})[req.params.bookId] || null);
});

app.put('/api/me/notes-board/:bookId', (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || !Array.isArray(body.items) || !Array.isArray(body.links) || !Array.isArray(body.strokes)) {
        return res.status(400).json({ error: '{ items: [], links: [], strokes: [] } required' });
    }
    if (body.items.length > 2000 || body.links.length > 5000 || body.strokes.length > 3000) {
        return res.status(413).json({ error: 'Too many cards, lines or strokes' });
    }
    const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
    const num = (v, lo) => Math.max(lo, Number.isFinite(+v) ? Math.round(+v) : lo);
    const items = [];
    for (const it of body.items) {
        if (!it || typeof it !== 'object') continue;
        const id = str(it.id, 40);
        if (!id) continue;
        const base = { id, x: num(it.x, 0), y: num(it.y, 0), w: num(it.w, 150), h: it.h === null || it.h === undefined ? null : num(it.h, 60) };
        if (it.kind === 'image') {
            // A picture is the account's own saved copy, one of the book's
            // files, or an https address — never inline bytes
            const src = str(it.src, 2000);
            if (!/^(\/api\/me\/note-images\/|\/library\/|\/|https:\/\/)/.test(src) || src.startsWith('data:')) continue;
            items.push({ ...base, kind: 'image', src, caption: str(it.caption, 400) || undefined });
        } else if (typeof it.noteId === 'string') {
            items.push({ ...base, kind: 'note', noteId: str(it.noteId, 80) });
        }
    }
    const ids = new Set(items.map(i => i.id));
    const links = [];
    for (const l of body.links) {
        if (!l || typeof l !== 'object') continue;
        const from = str(l.from, 40), to = str(l.to, 40);
        if (!ids.has(from) || !ids.has(to) || from === to) continue;
        links.push({ id: str(l.id, 40) || `l${Date.now().toString(36)}${links.length}`, from, to, label: str(l.label, 200) || undefined });
    }
    const strokes = [];
    for (const st of body.strokes) {
        if (!st || typeof st !== 'object' || !Array.isArray(st.points)) continue;
        const points = [];
        for (const pt of st.points) {
            if (!Array.isArray(pt) || !Number.isFinite(+pt[0]) || !Number.isFinite(+pt[1])) continue;
            points.push([Math.round(+pt[0] * 10) / 10, Math.round(+pt[1] * 10) / 10]);
            if (points.length >= 4000) break;
        }
        if (!points.length) continue;
        strokes.push({
            id: str(st.id, 40) || `s${Date.now().toString(36)}${strokes.length}`,
            color: /^#[0-9a-f]{3,8}$/i.test(st.color) ? st.color : '#e5484d',
            width: Math.min(32, Math.max(1, num(st.width, 3))),
            points
        });
    }
    const ud = auth.getUserData(req.user.id);
    ud.notesBoards = ud.notesBoards || {};
    const updatedAt = new Date().toISOString();
    ud.notesBoards[req.params.bookId] = { items, links, strokes, updatedAt };
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, updatedAt, items: items.length, links: links.length, strokes: strokes.length });
});

// Where the reader is in a book, per user. The client also mirrors this in
// localStorage; the server copy makes progress follow the account.
app.get('/api/me/position/:bookId', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    res.json(ud.positions[req.params.bookId] || null);
});

app.put('/api/me/position/:bookId', (req, res) => {
    const { chapterIndex, sentenceIndex, percent } = req.body || {};
    if (typeof chapterIndex !== 'number') return res.status(400).json({ error: 'chapterIndex required' });
    const ud = auth.getUserData(req.user.id);
    ud.positions[req.params.bookId] = {
        chapterIndex,
        sentenceIndex: sentenceIndex || 0,
        percent: typeof percent === 'number' ? Math.min(100, Math.max(0, Math.round(percent))) : null,
        lastOpened: new Date().toISOString()
    };
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true });
});

// Where the reader last double-clicked in a book, per user: one spot per
// book, drawn as a rule above that sentence. sentenceIndex is the DOM
// data-sentence value (what bookmarks store), not the player's index.
app.get('/api/me/lastclick/:bookId', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    res.json((ud.lastClicks || {})[req.params.bookId] || null);
});

app.put('/api/me/lastclick/:bookId', (req, res) => {
    const { chapterIndex, sentenceIndex } = req.body || {};
    if (!Number.isInteger(chapterIndex) || !Number.isInteger(sentenceIndex)) {
        return res.status(400).json({ error: 'chapterIndex and sentenceIndex required' });
    }
    const ud = auth.getUserData(req.user.id);
    ud.lastClicks = ud.lastClicks || {};
    ud.lastClicks[req.params.bookId] = { chapterIndex, sentenceIndex, at: new Date().toISOString() };
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true });
});

// ---- Chapters overview ---------------------------------------------------
// The level-1 chapters of the books opened most recently, each with where the
// reader stands in it. Backs the reader's Chapters flyout, where every chapter
// of every recent book is one searchable card. A book's chapter outline is
// cached on its chapters.json mtime; the position part is worked out per
// request, since positions move between opens.
const chapterOutlineCache = new Map();   // bookId -> { mtimeMs, outline }

// Sentence spans of a book's top-level chapters, in reading order. Sources,
// best first: toc.json's top level (each entry resolved to a chapter the way
// the reader's TOC click does — by href for EPUBs, by page range for PDFs),
// structure.json's detected chapters, and finally chapters.json itself. A
// sparse flat TOC gets the same heading-based rebuild the book route does,
// so the flyout lists what the reader's own TOC shows.
function bookChapterOutline(bookId) {
    const bookDir = path.join(LIBRARY_PATH, bookId);
    const chaptersPath = path.join(bookDir, 'chapters.json');
    let mtimeMs;
    try { mtimeMs = fs.statSync(chaptersPath).mtimeMs; } catch { return null; }
    const cached = chapterOutlineCache.get(bookId);
    if (cached && cached.mtimeMs === mtimeMs) return cached.outline;

    let chapters;
    try { chapters = JSON.parse(fs.readFileSync(chaptersPath, 'utf-8')); } catch { return null; }
    if (!Array.isArray(chapters) || !chapters.length) return null;

    const readSentences = (idx) => {
        try { return JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters', `sentences_${idx}.json`), 'utf-8')); }
        catch { return null; }
    };

    // Cumulative sentence offsets; a chapter without a count is measured from
    // its sentences file.
    let total = 0;
    chapters = chapters.map((ch, idx) => {
        let sentenceCount = ch.sentenceCount;
        if (typeof sentenceCount !== 'number') {
            const sentences = readSentences(idx);
            sentenceCount = sentences ? sentences.length : 0;
        }
        const startSentence = total;
        total += sentenceCount;
        return { ...ch, index: idx, sentenceCount, startSentence };
    });

    let toc = [];
    try { toc = JSON.parse(fs.readFileSync(path.join(bookDir, 'toc.json'), 'utf-8')); } catch {}
    if (!Array.isArray(toc)) toc = [];
    const tocIsFlat = !toc.some(t => t.children && t.children.length);
    const tocIsSparse = toc.length === 0 || chapters.length > toc.length * 1.5;
    if (tocIsFlat && tocIsSparse) {
        const firstSentences = chapters.map((ch, idx) => {
            const sentences = readSentences(idx);
            return sentences && sentences[0] && sentences[0].text ? sentences[0].text : '';
        });
        const nested = buildNestedTocFromHeadings(chapters, firstSentences);
        if (nested) toc = nested;
    }

    // A TOC entry -> the chapter (and, for page books, the page) it points at
    const resolve = (item) => {
        if (typeof item.chapterIndex === 'number' && chapters[item.chapterIndex]) {
            return { chapterIndex: item.chapterIndex, page: null };
        }
        const href = String(item.href || '');
        const file = href.split('#')[0];
        const anchor = href.includes('#') ? href.split('#')[1] : '';
        if (file) {
            const i = chapters.findIndex(ch => ch.href && (ch.href === href || ch.href === file ||
                ch.href.endsWith('/' + file) || file.endsWith('/' + ch.href)));
            if (i !== -1) return { chapterIndex: i, page: null };
        }
        const pm = anchor.match(/^page-(\d+)$/);
        if (pm) {
            const page = parseInt(pm[1], 10);
            const i = chapters.findIndex(ch => ch.startPage && ch.endPage && page >= ch.startPage && page <= ch.endPage);
            if (i !== -1) return { chapterIndex: i, page };
        }
        return null;
    };

    let entries = [];
    const topLevel = toc.filter(t => !t.level).length ? toc.filter(t => !t.level) : toc;
    for (const item of topLevel) {
        const target = resolve(item);
        if (target && item.title) entries.push({ title: String(item.title).trim(), ...target });
    }
    if (!entries.length) {
        const structure = readStructure(bookId);
        for (const c of (structure && structure.chapters) || []) {
            if (c.level || !c.title) continue;
            if (structure.unit === 'section' && chapters[c.at]) {
                entries.push({ title: c.title, chapterIndex: c.at, page: null });
            } else if (structure.unit === 'page') {
                const i = chapters.findIndex(ch => ch.startPage && ch.endPage && c.at >= ch.startPage && c.at <= ch.endPage);
                if (i !== -1) entries.push({ title: c.title, chapterIndex: i, page: c.at });
            }
        }
    }
    if (!entries.length) {
        entries = chapters.map(ch => ({ title: ch.title || `Chapter ${ch.index + 1}`, chapterIndex: ch.index, page: null }));
    }

    // Where each entry starts, in book sentences. A page inside a PDF chunk
    // is placed proportionally through the chunk's sentences.
    for (const e of entries) {
        const ch = chapters[e.chapterIndex];
        let start = ch.startSentence;
        if (e.page && ch.startPage && ch.endPage && ch.endPage >= ch.startPage) {
            start += Math.round(ch.sentenceCount * (e.page - ch.startPage) / (ch.endPage - ch.startPage + 1));
        }
        e.startSentence = Math.min(start, total);
        e.sentenceIndex = e.startSentence - ch.startSentence;
    }
    entries.sort((a, b) => a.startSentence - b.startSentence);
    // Two entries at the same place (an EPUB's title page and its cover, say)
    // are one chapter: keep the later title, which is the one the reader lands on.
    entries = entries.filter((e, i) => i === entries.length - 1 || entries[i + 1].startSentence > e.startSentence);
    entries.forEach((e, i) => {
        e.ordinal = i + 1;
        e.endSentence = i + 1 < entries.length ? entries[i + 1].startSentence : total;
        e.sentenceCount = e.endSentence - e.startSentence;
    });

    const outline = { chapters, total, entries };
    chapterOutlineCache.set(bookId, { mtimeMs, outline });
    return outline;
}

app.get('/api/me/chapters', (req, res) => {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const metadata = getMetadata();
    const ud = auth.getUserData(req.user.id);
    const positions = ud.positions || {};
    const books = metadata.books
        .filter(b => !b.trashedAt && positions[b.id] && positions[b.id].lastOpened && canSeeBook(b, req))
        .sort((a, b) => new Date(positions[b.id].lastOpened) - new Date(positions[a.id].lastOpened))
        .slice(0, limit)
        .map(b => {
            const outline = bookChapterOutline(b.id);
            if (!outline || !outline.entries.length) return null;
            const pos = positions[b.id];
            const ch = outline.chapters[pos.chapterIndex];
            const abs = ch ? Math.min(outline.total, ch.startSentence + (pos.sentenceIndex || 0)) : 0;
            const bookPercent = typeof pos.percent === 'number' ? pos.percent
                : (outline.total ? Math.round(abs / outline.total * 100) : 0);
            // The chapter the reader is in: the last one that starts at or
            // before the position. Before the first: none.
            let cur = -1;
            outline.entries.forEach((e, i) => { if (e.startSentence <= abs) cur = i; });
            const chapters = outline.entries.map((e, i) => {
                let state = 'ahead', percent = 0;
                if (i < cur) { state = 'done'; percent = 100; }
                else if (i === cur) {
                    state = 'current';
                    percent = e.sentenceCount > 0
                        ? Math.min(100, Math.round((abs - e.startSentence) / e.sentenceCount * 100)) : 0;
                }
                return {
                    ordinal: e.ordinal, title: e.title, chapterIndex: e.chapterIndex,
                    sentenceIndex: e.sentenceIndex, page: e.page,
                    sentenceCount: e.sentenceCount, percent, state
                };
            });
            return {
                id: b.id,
                slug: createSlug(b.id),
                title: b.title,
                author: b.author || '',
                type: b.type || '',
                coverUrl: getCoverUrl(b.id),
                lastOpened: pos.lastOpened,
                bookPercent,
                currentOrdinal: cur + 1,
                chapterCount: outline.entries.length,
                chapters
            };
        })
        .filter(Boolean);
    res.json({ books });
});

// ---- To-read chapters ---------------------------------------------------
// Chapters bookmarked from the reader's TOC (right-click an entry ▸ "Add to
// to-read chapters") to come back to later, across every book. One flat
// per-user list, newest first in the flyout: ud.toread = [{ id, bookId,
// href, title, chapterIndex, addedAt }]. An entry is keyed by its book and
// TOC href, so adding the same chapter twice is a no-op (`changed` says so).
function toreadList(ud) {
    if (!Array.isArray(ud.toread)) ud.toread = [];
    return ud.toread;
}
function toreadView(item, req) {
    const book = findBook(item.bookId);
    return {
        ...item,
        bookTitle: book ? book.title : item.bookTitle || item.bookId,
        bookAuthor: book ? (book.author || '') : '',
        slug: book ? createSlug(book.id) : null,
        coverUrl: book ? getCoverUrl(book.id) : null,
        missing: !book || !!book.trashedAt || !canSeeBook(book, req)
    };
}

app.get('/api/me/toread', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    const items = toreadList(ud)
        .slice()
        .sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt))
        .map(i => toreadView(i, req));
    res.json({ items });
});

app.post('/api/me/toread', (req, res) => {
    const body = req.body || {};
    const ref = findBook(String(body.bookId || ''));
    if (!ref) return res.status(404).json({ error: 'Book not found' });
    const href = typeof body.href === 'string' ? body.href.slice(0, 1000) : '';
    const title = String(body.title || '').trim().slice(0, 300) || 'Untitled chapter';
    const chapterIndex = Number.isInteger(body.chapterIndex) ? body.chapterIndex : null;

    const ud = auth.getUserData(req.user.id);
    const list = toreadList(ud);
    let item = list.find(i => i.bookId === ref.id && i.href === href);
    const changed = !item;
    if (!item) {
        item = {
            id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            bookId: ref.id, bookTitle: ref.title || null,
            href, title, chapterIndex,
            addedAt: new Date().toISOString()
        };
        list.push(item);
        auth.saveUserData(req.user.id, ud);
    }
    res.json({ success: true, changed, item: toreadView(item, req), count: list.length });
});

app.delete('/api/me/toread/:id', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    const list = toreadList(ud);
    const idx = list.findIndex(i => i.id === req.params.id);
    const changed = idx !== -1;
    if (changed) {
        list.splice(idx, 1);
        auth.saveUserData(req.user.id, ud);
    }
    res.json({ success: true, changed, count: list.length });
});

// ---- Listen time --------------------------------------------------------
// The reader posts small heartbeats of actual playback time; we fold them into
// per-hour buckets in SQLite (store/db.js). GET returns the running total plus
// the per-hour breakdown for the current book.
app.post('/api/me/listen/:bookId', (req, res) => {
    const { seconds, hour } = req.body || {};
    const added = storeDb.addListenTime(req.user.id, req.params.bookId, seconds, hour);
    res.json({ success: true, added, totalSeconds: storeDb.totalListenSeconds(req.user.id, req.params.bookId) });
});

app.get('/api/me/listen/:bookId', (req, res) => {
    res.json({
        totalSeconds: storeDb.totalListenSeconds(req.user.id, req.params.bookId),
        byHour: storeDb.listenByHour(req.user.id, req.params.bookId),
        opens: storeDb.bookOpenStats(req.user.id, req.params.bookId),
    });
});

// "How long today?" — everything logged since an hour bucket the client picks
// (it owns the timezone). Whole library plus this book's share.
app.get('/api/me/listen/:bookId/recent', (req, res) => {
    const since = String(req.query.since || '');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(since)) {
        return res.status(400).json({ error: 'since must be YYYY-MM-DDTHH' });
    }
    res.json({ since, ...storeDb.listenSince(req.user.id, since, req.params.bookId) });
});

// The books opened or listened to most over a window — the Books flyout's
// "this week" column. Opens are ISO-stamped, listening is in local hour
// buckets, so the client hands over both boundaries (it owns the timezone).
app.get('/api/me/activity/top', (req, res) => {
    const sinceHour = String(req.query.sinceHour || '');
    const since = String(req.query.since || '');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(sinceHour) || Number.isNaN(Date.parse(since))) {
        return res.status(400).json({ error: 'since must be an ISO date and sinceHour YYYY-MM-DDTHH' });
    }
    res.json({ since, sinceHour, books: storeDb.activitySince(req.user.id, since, sinceHour) });
});

// Bookmarks and sentence notes for one book, per user. They were localStorage
// only, so they never followed the account to another browser. Stored as one
// record per book because the reader saves both together.
// Every bookmark the user has, across the whole library, grouped by book —
// feeds the /bookmarks page. Books that were trashed or deleted since still
// show (the bookmark text is the user's), just without a link into the reader.
app.get('/api/me/bookmarks', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    const all = ud.bookmarks || {};
    const byId = new Map(getMetadata().books.map(b => [b.id, b]));
    const out = [];
    for (const [bookId, rec] of Object.entries(all)) {
        const bookmarks = Array.isArray(rec.bookmarks) ? rec.bookmarks : [];
        const notes = Array.isArray(rec.notes) ? rec.notes : [];
        const remember = Array.isArray(rec.remember) ? rec.remember : [];
        if (!bookmarks.length && !notes.length && !remember.length) continue;
        const meta = byId.get(bookId);
        const readable = !!meta && !meta.trashedAt && canSeeBook(meta, req);
        out.push({
            book: meta ? {
                id: meta.id,
                slug: addSlugToBook(meta).slug,
                title: meta.title || bookId,
                author: meta.author || '',
                type: meta.type || '',
                coverUrl: getCoverUrl(meta.id),
                readable
            } : { id: bookId, slug: null, title: 'Removed book', author: '', type: '', coverUrl: null, readable: false },
            bookmarks,
            notes,
            remember,
            updatedAt: rec.updatedAt || null
        });
    }
    res.json(out);
});

app.get('/api/me/bookmarks/:bookId', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    const rec = (ud.bookmarks || {})[req.params.bookId];
    // null (not {}) tells the client nothing is stored yet, which is what
    // triggers the one-time migration of whatever is in localStorage
    res.json(rec || null);
});

app.put('/api/me/bookmarks/:bookId', (req, res) => {
    const body = req.body || {};
    if (!Array.isArray(body.bookmarks) || !Array.isArray(body.notes)) {
        return res.status(400).json({ error: 'bookmarks and notes arrays required' });
    }
    // "Things to remember" arrived after bookmarks and notes, so an older
    // client may not send it; treat a missing array as an empty one rather
    // than rejecting the whole save.
    const remember = Array.isArray(body.remember) ? body.remember : [];
    // Deleted entries, kept until the reader empties the trash. Same story as
    // `remember`: an older client does not send the key at all.
    const trash = Array.isArray(body.trash) ? body.trash : [];
    // Guard against a runaway client filling the user's file
    if (body.bookmarks.length > 5000 || body.notes.length > 5000
        || remember.length > 5000 || trash.length > 5000) {
        return res.status(413).json({ error: 'Too many bookmarks, notes, remembered or deleted items' });
    }

    const ud = auth.getUserData(req.user.id);
    ud.bookmarks = ud.bookmarks || {};
    const prev = ud.bookmarks[req.params.bookId] || {};
    ud.bookmarks[req.params.bookId] = {
        bookmarks: body.bookmarks,
        notes: body.notes,
        // An old client that never sends `remember` must not silently delete a
        // list built in a newer one, so keep what is already stored.
        remember: Array.isArray(body.remember) ? remember : (prev.remember || []),
        trash: Array.isArray(body.trash) ? trash : (prev.trash || []),
        updatedAt: new Date().toISOString()
    };
    auth.saveUserData(req.user.id, ud);
    res.json({
        success: true,
        bookmarks: body.bookmarks.length,
        notes: body.notes.length,
        remember: (ud.bookmarks[req.params.bookId].remember || []).length,
        trash: (ud.bookmarks[req.params.bookId].trash || []).length
    });
});


// ==================== PICTURES ATTACHED TO NOTES ====================
// "Find a picture" in the reader's right-click menu writes a note and then
// searches the web for images of the selected words; picking one lands here.
// The bytes are copied into the user's own userdata rather than hotlinked, so
// a note keeps its picture when the source page disappears or starts refusing
// hotlinked requests. The note record only carries the local path, which keeps
// the bookmarks file small enough to sync as before.
const NOTE_IMAGE_DIR = path.join(__dirname, 'data', 'userdata', 'note-images');
const NOTE_IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const NOTE_IMAGE_MAX = 5 * 1024 * 1024;

function noteImageDir(userId) {
    const dir = path.join(NOTE_IMAGE_DIR, sanitize(String(userId)) || 'unknown');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

// Deleting a picture note does not delete its picture: the file moves to
// `trash/` beside it and comes back if the note is restored, and is unlinked
// only when the reader empties the trash. Same bargain as the note itself.
function noteImageTrashDir(userId) {
    const dir = path.join(noteImageDir(userId), 'trash');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

// The file name out of a request, or null when it is anything but a plain
// name — no directory may be reached through this.
function noteImageName(raw) {
    const name = sanitize(String(raw || ''));
    return name && name === raw ? name : null;
}

// Body: { url, fallback } — https image URLs, normally a result from
// /api/imagesearch: its full-size `image` first and its `thumbnail` as the
// fallback. Search results routinely point the full size at a page that serves
// HTML to anything but a browser (or has gone away), and the thumbnail is the
// one already proven fetchable by the results grid, so a picture is saved
// either way rather than the click failing.
// Replies { image } — the path the note stores and the reader draws.
async function fetchNoteImage(url) {
    const r = await fetch(url, { headers: { 'User-Agent': DDG_UA, 'Referer': 'https://duckduckgo.com/' } });
    if (!r.ok) return { error: `Could not fetch image (${r.status})` };
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    const ext = NOTE_IMAGE_EXT[type];
    if (!ext) return { error: `Unsupported image type${type ? ' (' + type + ')' : ''}` };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > NOTE_IMAGE_MAX) return { error: 'Image is larger than 5 MB' };
    return { ext, buf };
}

// A picture pasted or dropped onto the notes board arrives as { data } — a
// data: URL of the file — rather than an address to fetch. Same store, same
// size cap, same reply.
function decodeNoteImageData(data) {
    const m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(data || ''));
    if (!m) return { error: 'That is not an image' };
    const ext = NOTE_IMAGE_EXT[m[1].toLowerCase()];
    if (!ext) return { error: `Unsupported image type (${m[1]})` };
    const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (!buf.length) return { error: 'That is not an image' };
    if (buf.length > NOTE_IMAGE_MAX) return { error: 'Image is larger than 5 MB' };
    return { ext, buf };
}

app.post('/api/me/note-images', async (req, res) => {
    if (req.body && typeof req.body.data === 'string') {
        const got = decodeNoteImageData(req.body.data);
        if (got.error) return res.status(400).json({ error: got.error });
        try {
            const name = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}${got.ext}`;
            fs.writeFileSync(path.join(noteImageDir(req.user.id), name), got.buf);
            return res.json({ success: true, image: `/api/me/note-images/${name}`, bytes: got.buf.length });
        } catch (err) {
            console.error('Note image save error:', err.message);
            return res.status(500).json({ error: 'Could not write that image' });
        }
    }
    const urls = [req.body?.url, req.body?.fallback]
        .map(u => (u || '').toString())
        .filter(u => /^https:\/\//i.test(u));
    if (!urls.length) {
        return res.status(400).json({ error: 'Image URL must be https' });
    }
    let last = 'Could not save that image';
    for (const url of urls) {
        let got;
        try {
            got = await fetchNoteImage(url);
        } catch (err) {
            last = `Could not fetch image (${err.message})`;
            continue;
        }
        if (got.error) { last = got.error; continue; }
        try {
            const name = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}${got.ext}`;
            fs.writeFileSync(path.join(noteImageDir(req.user.id), name), got.buf);
            return res.json({
                success: true,
                image: `/api/me/note-images/${name}`,
                source: url,
                bytes: got.buf.length
            });
        } catch (err) {
            console.error('Note image save error:', err.message);
            return res.status(500).json({ error: 'Could not write that image' });
        }
    }
    res.status(502).json({ error: last });
});

// One saved picture. Served out of the requester's own directory, so a path
// guessed from someone else's note resolves to nothing.
app.get('/api/me/note-images/:file', (req, res) => {
    const name = noteImageName(req.params.file);
    if (!name) {
        return res.status(400).send('Bad file name');
    }
    // The trash is searched too: the Deleted panel lists what it is offering
    // to restore, pictures and all.
    const live = path.join(noteImageDir(req.user.id), name);
    const trashed = path.join(noteImageTrashDir(req.user.id), name);
    const file = fs.existsSync(live) ? live : trashed;
    if (!fs.existsSync(file)) {
        return res.status(404).send('Not found');
    }
    res.set('Cache-Control', 'private, max-age=86400');
    res.sendFile(file);
});

// Delete a picture: to the trash, or — with ?purge=1, which is what emptying
// the trash sends — off the disk for good. Both are quietly happy when the
// file has already gone, so a retry or a double click is not an error.
app.delete('/api/me/note-images/:file', (req, res) => {
    const name = noteImageName(req.params.file);
    if (!name) {
        return res.status(400).json({ error: 'Bad file name' });
    }
    const live = path.join(noteImageDir(req.user.id), name);
    const trashed = path.join(noteImageTrashDir(req.user.id), name);
    const purge = req.query.purge === '1' || req.query.purge === 'true';
    try {
        if (purge) {
            for (const f of [live, trashed]) if (fs.existsSync(f)) fs.unlinkSync(f);
            return res.json({ success: true, purged: true });
        }
        if (fs.existsSync(live)) fs.renameSync(live, trashed);
        res.json({ success: true, trashed: true });
    } catch (err) {
        console.error('Note image delete error:', err.message);
        res.status(500).json({ error: 'Could not delete that image' });
    }
});

// Bring one back out of the trash, with its note.
app.post('/api/me/note-images/:file/restore', (req, res) => {
    const name = noteImageName(req.params.file);
    if (!name) {
        return res.status(400).json({ error: 'Bad file name' });
    }
    const live = path.join(noteImageDir(req.user.id), name);
    const trashed = path.join(noteImageTrashDir(req.user.id), name);
    try {
        if (fs.existsSync(trashed) && !fs.existsSync(live)) fs.renameSync(trashed, live);
        res.json({ success: true, restored: fs.existsSync(live) });
    } catch (err) {
        console.error('Note image restore error:', err.message);
        res.status(500).json({ error: 'Could not restore that image' });
    }
});


// ==================== DO NOT READ ====================
// Lines the user never wants spoken. Two halves, saved together because the
// panel edits both:
//   marks — one sentence, pinned by chapter + data-sentence index
//   rules — "skip any line that begins with …", which is what a book's
//           repeated preamble (running heads, "Licensed to …", figure
//           captions) actually needs: one rule kills every recurrence.
// A rule is either this book's (`scope: 'book'`) or the whole library's
// (`scope: 'all'`); the client sends one list and the server files each rule
// by its scope, so global rules follow the account into the next book.
const NOREAD_MAX_MARKS = 5000;
const NOREAD_MAX_RULES = 500;

/** The stored shape, created on demand. */
function noReadStore(ud) {
    ud.noread = ud.noread || {};
    ud.noread.books = ud.noread.books || {};
    ud.noread.globalRules = Array.isArray(ud.noread.globalRules) ? ud.noread.globalRules : [];
    return ud.noread;
}

app.get('/api/me/noread/:bookId', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    const store = (ud.noread && typeof ud.noread === 'object') ? ud.noread : {};
    const rec = (store.books || {})[req.params.bookId] || {};
    const bookRules = (Array.isArray(rec.rules) ? rec.rules : []).map(r => ({ ...r, scope: 'book' }));
    const globalRules = (Array.isArray(store.globalRules) ? store.globalRules : []).map(r => ({ ...r, scope: 'all' }));
    res.json({
        // null vs [] matters to the client: nothing stored yet is what triggers
        // the one-time migration of whatever this browser has in localStorage
        marks: Array.isArray(rec.marks) ? rec.marks : null,
        rules: [...bookRules, ...globalRules],
        updatedAt: rec.updatedAt || null
    });
});

app.put('/api/me/noread/:bookId', (req, res) => {
    const body = req.body || {};
    if (!Array.isArray(body.marks) || !Array.isArray(body.rules)) {
        return res.status(400).json({ error: 'marks and rules arrays required' });
    }
    if (body.marks.length > NOREAD_MAX_MARKS || body.rules.length > NOREAD_MAX_RULES) {
        return res.status(413).json({ error: 'Too many do-not-read marks or rules' });
    }

    const ud = auth.getUserData(req.user.id);
    const store = noReadStore(ud);
    store.books[req.params.bookId] = {
        marks: body.marks,
        rules: body.rules.filter(r => r && r.scope !== 'all'),
        updatedAt: new Date().toISOString()
    };
    // The client holds the whole global list too, so this is a straight replace.
    store.globalRules = body.rules.filter(r => r && r.scope === 'all');
    auth.saveUserData(req.user.id, ud);
    res.json({
        success: true,
        marks: body.marks.length,
        rules: store.books[req.params.bookId].rules.length,
        globalRules: store.globalRules.length
    });
});


// ==================== PHOTOREADING SESSIONS ====================
// One JSON file per session under data/userdata/photoread/<userId>/, so a
// session can be inspected, copied or deleted on its own. A session is one
// pass through the five PhotoReading steps for one book: purpose, previewed
// highlights, activation questions, postview notes. Highlights and notes
// taken inside a session are also mirrored into the user's global bookmarks
// / notes by the client; the session keeps its own copy for review.
const PHOTOREAD_DIR = path.join(__dirname, 'data', 'userdata', 'photoread');

function photoreadDir(userId) {
    const dir = path.join(PHOTOREAD_DIR, sanitize(String(userId)) || 'unknown');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function photoreadFile(userId, sessionId) {
    const safe = sanitize(String(sessionId));
    if (!safe || safe !== sessionId) return null;
    return path.join(photoreadDir(userId), `${safe}.json`);
}

function readPhotoreadSessions(userId, bookId) {
    const dir = photoreadDir(userId);
    const out = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        try {
            const s = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
            if (s && s.bookId === bookId) out.push(s);
        } catch { /* a half-written file is skipped, not fatal */ }
    }
    out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return out;
}

const PR_STEPS = ['prepare', 'preview', 'photoread', 'activate', 'postview'];
const PR_TEXT_MAX = 20000;
const PR_LIST_MAX = 2000;

function clipText(v) {
    return typeof v === 'string' ? v.slice(0, PR_TEXT_MAX) : '';
}

// Whitelist the shape so a buggy client can't grow a file without bound
function normalizePhotoreadSession(raw, existing) {
    const s = raw || {};
    const fields = {};
    for (const [k, v] of Object.entries(s.fields || {})) {
        if (typeof k === 'string' && k.length <= 40) fields[k] = clipText(v);
    }
    const stepNotes = {};
    for (const k of PR_STEPS) stepNotes[k] = clipText((s.stepNotes || {})[k]);
    const list = (arr) => (Array.isArray(arr) ? arr : []).slice(0, PR_LIST_MAX).map(e => ({
        id: String(e.id || '').slice(0, 40),
        step: PR_STEPS.includes(e.step) ? e.step : 'preview',
        chapterIndex: Number.isInteger(e.chapterIndex) ? e.chapterIndex : null,
        sentenceIndex: Number.isInteger(e.sentenceIndex) ? e.sentenceIndex : null,
        sentenceEndIndex: Number.isInteger(e.sentenceEndIndex) ? e.sentenceEndIndex : null,
        chapterTitle: typeof e.chapterTitle === 'string' ? e.chapterTitle.slice(0, 200) : '',
        text: typeof e.text === 'string' ? e.text.slice(0, 1000) : '',
        note: typeof e.note === 'string' ? e.note.slice(0, 5000) : undefined,
        globalId: typeof e.globalId === 'string' ? e.globalId.slice(0, 40) : undefined,
        createdAt: typeof e.createdAt === 'string' ? e.createdAt : new Date().toISOString()
    }));
    return {
        id: existing.id,
        bookId: existing.bookId,
        title: (typeof s.title === 'string' && s.title.trim()) ? s.title.trim().slice(0, 120) : existing.title,
        step: PR_STEPS.includes(s.step) ? s.step : (existing.step || 'prepare'),
        fields,
        stepNotes,
        highlights: list(s.highlights),
        notes: list(s.notes),
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString()
    };
}

app.get('/api/me/photoread/:bookId', (req, res) => {
    res.json({ sessions: readPhotoreadSessions(req.user.id, req.params.bookId) });
});

app.post('/api/me/photoread/:bookId', (req, res) => {
    const now = new Date().toISOString();
    const id = 'pr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const title = (typeof req.body?.title === 'string' && req.body.title.trim())
        ? req.body.title.trim().slice(0, 120)
        : `Session ${new Date().toLocaleDateString()}`;
    const session = normalizePhotoreadSession(req.body, {
        id, bookId: req.params.bookId, title, step: 'prepare', createdAt: now
    });
    fs.writeFileSync(photoreadFile(req.user.id, id), JSON.stringify(session, null, 2));
    res.json(session);
});

app.put('/api/me/photoread/:bookId/:sessionId', (req, res) => {
    const file = photoreadFile(req.user.id, req.params.sessionId);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'No such session' });
    let existing;
    try { existing = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return res.status(500).json({ error: 'Session file unreadable' }); }
    if (existing.bookId !== req.params.bookId) return res.status(404).json({ error: 'No such session' });
    const session = normalizePhotoreadSession(req.body, existing);
    fs.writeFileSync(file, JSON.stringify(session, null, 2));
    res.json(session);
});

app.delete('/api/me/photoread/:bookId/:sessionId', (req, res) => {
    const file = photoreadFile(req.user.id, req.params.sessionId);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'No such session' });
    try {
        const existing = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (existing.bookId !== req.params.bookId) return res.status(404).json({ error: 'No such session' });
    } catch { /* unreadable: deleting it is the right outcome */ }
    fs.unlinkSync(file);
    res.json({ success: true });
});
// Tags are free-form labels for organizing the library page. One tag:
// trimmed, inner whitespace collapsed, capped at 40 chars.
function normalizeTag(t) {
    return typeof t === 'string' ? t.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
}

// A list of tags: empties dropped, deduped case-insensitively (first spelling wins)
function normalizeTags(raw) {
    const seen = new Set();
    const out = [];
    for (const t of Array.isArray(raw) ? raw : []) {
        const clean = normalizeTag(t);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
    }
    return out;
}

// Tags are per-user: stored in the requester's userdata, with the shared
// metadata tags (from before accounts existed) as a read-time fallback.
function effectiveTags(ud, book) {
    return (ud.tags && ud.tags[book.id]) || book.tags || [];
}

// Sidecar tags for a file not yet in the library, keyed by absolute path. They
// migrate onto the book's real tags on import (see /api/fs/import).
function fileTags(ud, filePath) {
    return (ud.fileTags && ud.fileTags[filePath]) || [];
}

// On import, fold a file's sidecar tags onto the real book (merging with any
// tags the book already has) and drop the now-obsolete path entry.
function migrateFileTags(userId, filePath, bookId) {
    collections.onFileImported(filePath, bookId);
    const ud = auth.getUserData(userId);
    const pending = ud.fileTags && ud.fileTags[filePath];
    if (!pending || !pending.length) return;
    ud.tags = ud.tags || {};
    ud.tags[bookId] = normalizeTags([...(ud.tags[bookId] || []), ...pending]);
    delete ud.fileTags[filePath];
    auth.saveUserData(userId, ud);
}

// The full tag vocabulary offered as autocomplete suggestions: the user's
// standalone tag list, every tag in use on a book, and every sidecar file tag.
function knownTagVocab(ud) {
    const seen = new Map(); // lowercase -> first spelling
    const add = t => { const k = t.toLowerCase(); if (!seen.has(k)) seen.set(k, t); };
    normalizeTags(ud.tagList || []).forEach(add);
    for (const b of getMetadata().books) {
        if (!b.trashedAt) effectiveTags(ud, b).forEach(add);
    }
    for (const list of Object.values(ud.fileTags || {})) list.forEach(add);
    return [...seen.values()].sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

// Set the tags on a browsable file. Imported files write through to the book's
// real (per-user) tags; un-imported files store path-keyed sidecar tags.
app.put('/api/fs/tags', (req, res) => {
    const filePath = resolveBrowsePath(req.body?.path);
    if (!filePath) return res.status(400).json({ error: 'Path is outside the browsable root' });
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return res.status(404).json({ error: 'File not found' });
    }
    const tags = normalizeTags(req.body?.tags);
    const ud = auth.getUserData(req.user.id);
    const book = findBookForFile(filePath, path.basename(filePath));
    if (book) {
        ud.tags = ud.tags || {};
        ud.tags[book.id] = tags;
    } else {
        ud.fileTags = ud.fileTags || {};
        if (tags.length) ud.fileTags[filePath] = tags;
        else delete ud.fileTags[filePath];
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, tags, imported: !!book });
});

// Add and/or remove a tag across many browsable files at once (the browse-page
// "tag cart"). Each file's list is merged, so it's safe over a mixed pile of
// imported and un-imported files. Returns path -> resulting tags.
app.post('/api/fs/tags/bulk', (req, res) => {
    const add = normalizeTags(req.body?.add);
    const remove = new Set(normalizeTags(req.body?.remove).map(t => t.toLowerCase()));
    const paths = Array.isArray(req.body?.paths) ? req.body.paths : [];
    if (!paths.length) return res.status(400).json({ error: 'No files selected' });
    if (!add.length && !remove.size) return res.status(400).json({ error: 'Nothing to add or remove' });

    const ud = auth.getUserData(req.user.id);
    ud.tags = ud.tags || {};
    ud.fileTags = ud.fileTags || {};
    const tags = {};
    let changed = 0;
    for (const raw of paths) {
        const filePath = resolveBrowsePath(raw);
        if (!filePath) continue;
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
        const book = findBookForFile(filePath, path.basename(filePath));
        const before = book ? effectiveTags(ud, book) : fileTags(ud, filePath);
        const after = normalizeTags([...before, ...add]).filter(t => !remove.has(t.toLowerCase()));
        const same = after.length === before.length && after.every((t, i) => t === before[i]);
        if (book) {
            ud.tags[book.id] = after;
        } else if (after.length) {
            ud.fileTags[filePath] = after;
        } else {
            delete ud.fileTags[filePath];
        }
        if (!same) changed++;
        tags[filePath] = after;
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, changed, tags });
});

// Replace a book's tags.
app.put('/api/books/:id/tags', (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });

    const tags = normalizeTags(req.body?.tags);
    const ud = auth.getUserData(req.user.id);
    ud.tags = ud.tags || {};
    ud.tags[ref.id] = tags;
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, tags });
});

// Collections: per-user groupings of books and not-yet-imported files, with
// priority, due date, tasks and a hidden flag. SQLite-backed; see utils/collections.js.
const collections = require('./utils/collections')({
    auth, findBook, canSeeBook, resolveBrowsePath, findBookForFile, addSlugToBook, getCoverUrl,
    sharing, userInfo: (id) => shareUserInfo(shareUserById(id))
});
app.use(collections);

// ==================== SHARING ====================
// Connections between accounts, share levels on books, and the public page.
// The graph itself lives in utils/sharing.js; these routes are the API the
// /sharing page and the library cards talk to. See also the pre-auth
// /api/public/* routes near the top of this file.

// Who may set a share on a book: its owner, or anyone for a shared-library
// book (no owner — everyone here already sees it, sharing it out only lists
// it on your page / carries your tags to your connections).
function canShareBook(book, req) {
    return canSeeBook(book, req) && canEditBook(book, req);
}

function shareableBook(book, req, level) {
    return {
        ...addSlugToBook(book),
        coverUrl: getCoverUrl(book.id),
        share: level,
        tags: effectiveTags(auth.getUserData(req.user.id), book)
    };
}

// Set the level at which I share a book: 'connections', 'public' or null (stop)
app.put('/api/books/:id/share', (req, res) => {
    const book = findBook(req.params.id);
    if (!book || book.trashedAt) return res.status(404).json({ error: 'Book not found' });
    if (!canShareBook(book, req)) return res.status(403).json({ error: 'Only the owner can share this book' });
    const level = req.body?.level ?? null;
    if (level !== null && !sharing.LEVELS.includes(level)) {
        return res.status(400).json({ error: `level must be one of ${sharing.LEVELS.join(', ')} or null` });
    }
    const set = sharing.setShare(req.user.id, book.id, level);
    res.json({ success: true, share: set });
});

// Same, for a selection
app.post('/api/library/share/bulk', (req, res) => {
    const ids = Array.isArray(req.body?.bookIds) ? req.body.bookIds : [];
    const level = req.body?.level ?? null;
    if (!ids.length) return res.status(400).json({ error: 'No books selected' });
    if (level !== null && !sharing.LEVELS.includes(level)) {
        return res.status(400).json({ error: `level must be one of ${sharing.LEVELS.join(', ')} or null` });
    }
    let changed = 0, skipped = 0;
    for (const id of ids) {
        const book = findBook(id);
        if (!book || book.trashedAt || !canShareBook(book, req)) { skipped++; continue; }
        sharing.setShare(req.user.id, book.id, level);
        changed++;
    }
    res.json({ success: true, changed, skipped });
});

function publicPageUrl(req, user) {
    return `${req.protocol}://${req.get('host')}/u/${encodeURIComponent(user.username)}`;
}

// Everything the /sharing page shows, in one round trip
app.get('/api/sharing', (req, res) => {
    const me = req.user;
    const shares = sharing.sharesOf(me.id);
    const books = getMetadata().books.filter(b => !b.trashedAt && shares[b.id])
        .map(b => shareableBook(b, req, shares[b.id]));
    const withUser = (id) => shareUserInfo(shareUserById(id)) || { id: String(id), username: `user ${id}` };
    const connections = sharing.connectionsOf(me.id).map(c => ({ ...withUser(c.id), since: c.since }));
    // What each connection lets me see, so the list answers "who sees my
    // stuff" and "whose stuff do I see" at once
    const incoming = sharing.sharedToViewer(me.id);
    for (const c of connections) {
        c.sharesWithMe = [...incoming.values()].filter(s => s.by === c.id).length;
        c.seesFromMe = books.filter(b => b.share === 'connections' || b.share === 'public').length;
    }
    const page = sharing.pageOf(me.id);
    const inviteCode = sharing.inviteFor(me.id);
    res.json({
        me: shareUserInfo(me),
        page: { ...page, url: publicPageUrl(req, me), publicBooks: books.filter(b => b.share === 'public').length },
        invite: { code: inviteCode, url: `${req.protocol}://${req.get('host')}/connect/${inviteCode}` },
        connections,
        incoming: sharing.incoming(me.id).map(r => ({ ...withUser(r.from), at: r.at })),
        outgoing: sharing.outgoing(me.id).map(r => ({ ...withUser(r.to), at: r.at })),
        books,
        collections: collections.sharedByMe(me.id)
    });
});

// Turn the public page on or off, set its blurb
app.put('/api/sharing/page', (req, res) => {
    const page = sharing.setPage(req.user.id, req.body || {});
    res.json({ success: true, page: { ...page, url: publicPageUrl(req, req.user) } });
});

// Ask another account here to connect (username or email). If they already
// asked me, we are connected on the spot.
app.post('/api/sharing/requests', (req, res) => {
    const target = shareUserByName(req.body?.username);
    if (!target) return res.status(404).json({ error: 'No account with that name here' });
    if (auth.isDemo(target)) return res.status(400).json({ error: "The demo account can't connect" });
    try {
        res.json({ success: true, ...sharing.request(req.user.id, target.id), user: shareUserInfo(target) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/sharing/requests/:userId/accept', (req, res) => {
    if (!sharing.accept(req.user.id, req.params.userId)) {
        return res.status(404).json({ error: 'No pending request from that account' });
    }
    res.json({ success: true, connected: true });
});

// Decline an incoming request…
app.post('/api/sharing/requests/:userId/decline', (req, res) => {
    sharing.dropRequest(req.params.userId, req.user.id);
    res.json({ success: true });
});

// …or cancel one I sent
app.delete('/api/sharing/requests/:userId', (req, res) => {
    sharing.dropRequest(req.user.id, req.params.userId);
    res.json({ success: true });
});

app.delete('/api/sharing/connections/:userId', (req, res) => {
    sharing.disconnect(req.user.id, req.params.userId);
    res.json({ success: true });
});

// A fresh invite link; the old one stops working
app.post('/api/sharing/invite/rotate', (req, res) => {
    sharing.revokeInvite(req.user.id);
    const code = sharing.inviteFor(req.user.id);
    res.json({ success: true, invite: { code, url: `${req.protocol}://${req.get('host')}/connect/${code}` } });
});

// Opening an invite link while signed in connects you to its owner. Signed-out
// visitors go through /login (or register) first and land back here.
app.get('/connect/:code', (req, res) => {
    const ownerId = sharing.inviteOwner(req.params.code);
    const owner = ownerId && shareUserById(ownerId);
    if (!owner) return res.status(404).send('This invite link is no longer valid.');
    if (auth.isDemo(req.user)) return res.status(403).send('The demo account cannot connect with anyone.');
    if (String(owner.id) === String(req.user.id)) return res.redirect('/sharing');
    sharing.connect(owner.id, req.user.id);
    res.redirect(`/sharing?connected=${encodeURIComponent(owner.username)}`);
});

app.get('/sharing', (req, res) => {
    sendSpa(req, res);
});

// Plain-language explanation of levels, connections, tags/collections and the public page
app.get('/help/sharing', (req, res) => {
    sendSpa(req, res);
});

// The user's tag vocabulary: tags that exist on their own, before being put on
// any book. The library page unions these with the tags actually in use, so
// this list only has to hold the ones no book carries yet.
app.get('/api/tags', (req, res) => {
    const ud = auth.getUserData(req.user.id);
    res.json({ tags: normalizeTags(ud.tagList || []) });
});

app.post('/api/tags', (req, res) => {
    const tag = normalizeTag(req.body?.tag);
    if (!tag) return res.status(400).json({ error: 'Tag name required' });
    const ud = auth.getUserData(req.user.id);
    ud.tagList = normalizeTags([...(ud.tagList || []), tag]);
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, tag, tags: ud.tagList });
});

// Delete a tag everywhere: from the vocabulary and off every book carrying it.
// POST rather than DELETE /api/tags/:tag so tag names containing slashes or
// other path-significant characters survive the round trip.
app.post('/api/tags/delete', (req, res) => {
    const key = normalizeTag(req.body?.tag).toLowerCase();
    if (!key) return res.status(400).json({ error: 'Tag name required' });

    const ud = auth.getUserData(req.user.id);
    ud.tags = ud.tags || {};
    ud.tagList = (ud.tagList || []).filter(t => t.toLowerCase() !== key);
    let books = 0;
    for (const b of getMetadata().books) {
        if (!canSeeBook(b, req)) continue;
        const tags = effectiveTags(ud, b);
        const kept = tags.filter(t => t.toLowerCase() !== key);
        if (kept.length !== tags.length) {
            // Materialize the override even when the tag came from the shared
            // metadata fallback, or the delete would not stick.
            ud.tags[b.id] = kept;
            books++;
        }
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, books });
});

// Add and/or remove tags across many books at once. Each book's list is merged
// rather than replaced, so this is safe over a selection with mixed tags.
app.post('/api/library/tags/bulk', (req, res) => {
    const ids = Array.isArray(req.body?.bookIds) ? req.body.bookIds : [];
    const add = normalizeTags(req.body?.add);
    const remove = new Set(normalizeTags(req.body?.remove).map(t => t.toLowerCase()));
    if (!ids.length) return res.status(400).json({ error: 'No books selected' });
    if (!add.length && !remove.size) return res.status(400).json({ error: 'Nothing to add or remove' });

    const ud = auth.getUserData(req.user.id);
    ud.tags = ud.tags || {};
    const tags = {};
    let changed = 0;
    for (const id of ids) {
        const book = findBook(id);
        if (!book || !canSeeBook(book, req)) continue;
        const before = effectiveTags(ud, book);
        const after = normalizeTags([...before, ...add])
            .filter(t => !remove.has(t.toLowerCase()));
        ud.tags[book.id] = after;
        tags[book.id] = after;
        if (after.length !== before.length || after.some((t, i) => t !== before[i])) changed++;
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, changed, tags });
});

// Pin or unpin a book (per-user). Pinned books sort to the top of the
// library, most recently pinned first.
app.put('/api/books/:id/pin', (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });

    const ud = auth.getUserData(req.user.id);
    ud.pins = ud.pins || {};
    if (req.body?.pinned) {
        ud.pins[ref.id] = new Date().toISOString();
    } else {
        delete ud.pins[ref.id];
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, pinnedAt: ud.pins[ref.id] || null });
});

// Add or remove a book from the user's pin board — the short shelf of books
// they're currently trying to get through. Separate from pins (which only
// reorder the library); the board is surfaced as its own rail flyout.
app.put('/api/books/:id/board', (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });

    const ud = auth.getUserData(req.user.id);
    ud.board = ud.board || {};
    if (req.body?.onBoard) {
        ud.board[ref.id] = new Date().toISOString();
    } else {
        delete ud.board[ref.id];
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, boardAt: ud.board[ref.id] || null });
});

// The bottom shelf: a task bar of the books being read right now, shown as
// one row of covers in its own rail flyout. Pinning again keeps the original
// time so the row order stays put; `changed` says whether anything happened.
app.put('/api/books/:id/bottom-shelf', (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });

    const ud = auth.getUserData(req.user.id);
    ud.bottomShelf = ud.bottomShelf || {};
    const was = !!ud.bottomShelf[ref.id];
    if (req.body?.on) {
        if (!was) ud.bottomShelf[ref.id] = new Date().toISOString();
    } else {
        delete ud.bottomShelf[ref.id];
    }
    auth.saveUserData(req.user.id, ud);
    res.json({
        success: true,
        bookId: ref.id,
        title: ref.title || null,
        changed: was !== !!ud.bottomShelf[ref.id],
        bottomShelfAt: ud.bottomShelf[ref.id] || null
    });
});

// A short reminder note on a pin-board book — why you're getting through it.
// Stored per-user alongside the board; empty clears it.
app.put('/api/books/:id/board-note', (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });

    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : '';
    const ud = auth.getUserData(req.user.id);
    ud.boardNotes = ud.boardNotes || {};
    if (note) {
        ud.boardNotes[ref.id] = note;
    } else {
        delete ud.boardNotes[ref.id];
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, boardNote: ud.boardNotes[ref.id] || null });
});

// ==================== BOOK INFO PANEL ====================
// The reader's Book panel (right rail, reader-bookinfo.js): everything known
// about the book in one place, plus the fields a reader fills in by hand.
//
// Two kinds of field, two routes:
//   PUT /info    — describes the book, so it lives on the shared record and
//                  everyone sees it: title, tagline, author, description,
//                  publisher, publish date. Owner-only on a private book (the
//                  /api/books/:id gate above).
//   PUT /review  — one reader's opinion, so it lives in their userdata:
//                  rating (1–5) and a note about the book as a whole. Writable
//                  on a book that was merely shared with them (PER_USER_BOOK_ROUTES).
// Tags already have their own per-user route (PUT /tags); the cover has
// POST /cover below.

// Size of everything under a directory, in bytes. Synchronous — a book folder
// is a few hundred files at most.
function dirSize(dir) {
    let total = 0;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
    for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) total += dirSize(p);
        else if (e.isFile()) { try { total += fs.statSync(p).size; } catch {} }
    }
    return total;
}

// The imported source file: beside the converted HTML in the book folder
// under its original name, or wherever it was imported from (sourcePath).
function bookSourceFile(book) {
    const candidates = [];
    if (book.originalFilename) candidates.push(path.join(LIBRARY_PATH, book.id, path.basename(book.originalFilename)));
    if (book.sourcePath) candidates.push(book.sourcePath);
    for (const c of candidates) {
        try { const st = fs.statSync(c); if (st.isFile()) return { path: c, size: st.size, mtime: st.mtime.toISOString() }; } catch {}
    }
    return null;
}

app.get('/api/books/:id/info', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const ud = auth.getUserData(req.user.id);
    const bookDir = path.join(LIBRARY_PATH, book.id);
    const source = bookSourceFile(book);
    let chapterCount = book.chapterCount || 0;
    if (!chapterCount) {
        try { chapterCount = JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters.json'), 'utf-8')).length; } catch {}
    }
    const review = (ud.reviews && ud.reviews[book.id]) || {};
    const coverUrl = getCoverUrl(book.id);
    let coverVersion = 0;
    try { coverVersion = Math.floor(fs.statSync(path.join(bookDir, 'cover.jpg')).mtimeMs); } catch {}

    res.json({
        id: book.id,
        title: book.title || '',
        titleBefore: book.titleBefore || null,
        tagline: book.tagline || '',
        author: book.author || '',
        description: book.description || '',
        publishDate: book.publishDate || null,
        publisher: book.publisher || null,
        isbn: book.isbn || null,
        type: book.type || null,
        converter: book.converter || null,
        fixedLayout: !!book.fixedLayout,
        originalFilename: book.originalFilename || null,
        sourcePath: book.sourcePath || null,
        fileSize: source ? source.size : null,
        fileModified: (source && source.mtime) || book.fileModified || null,
        fileCreated: book.fileCreated || null,
        folderSize: dirSize(bookDir),
        dateAdded: book.dateAdded || null,
        lastOpened: (ud.positions && ud.positions[book.id] && ud.positions[book.id].lastOpened) || book.lastOpened || null,
        pageCount: book.pageCount || 0,
        chapterCount,
        totalWords: book.totalWords || 0,
        totalSentences: book.totalSentences || 0,
        hasAudio: !!book.hasAudio,
        ownerId: book.ownerId || null,
        canEdit: canEditBook(book, req),
        coverUrl: coverUrl ? `${coverUrl}?v=${coverVersion}` : null,
        tags: effectiveTags(ud, book),
        rating: review.rating || 0,
        note: review.note || '',
        reviewedAt: review.updatedAt || null,
        ratings: book.ratings || null
    });
});

// Public ratings (Goodreads, Amazon) — looked up once and kept on the book
// record for everyone; ?refresh=1 looks again. Shape: utils/ratings.js.
// Lookups for the same book are coalesced so an impatient panel cannot
// fan out into parallel scrapes.
const RATINGS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// A miss is retried much sooner: the sites answer flakily to non-browsers.
const RATINGS_MISS_AGE_MS = 24 * 60 * 60 * 1000;
const ratingsInFlight = new Map();
app.get('/api/books/:id/ratings', async (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });
    const refresh = req.query.refresh === '1';
    const cached = ref.ratings;
    const maxAge = cached && cached.goodreads && cached.amazon ? RATINGS_MAX_AGE_MS : RATINGS_MISS_AGE_MS;
    const fresh = cached && cached.fetchedAt && (Date.now() - Date.parse(cached.fetchedAt)) < maxAge;
    if (cached && fresh && !refresh) return res.json(cached);

    let job = ratingsInFlight.get(ref.id);
    if (!job) {
        job = lookupRatings({ isbn: ref.isbn, title: ref.title, author: ref.author, filename: ref.originalFilename })
            .then(result => {
                // Re-read: the lookup took seconds and another request may have saved meanwhile.
                const metadata = getMetadata();
                const book = metadata.books.find(b => b.id === ref.id);
                if (book) { book.ratings = result; saveMetadata(metadata); }
                return result;
            })
            .finally(() => ratingsInFlight.delete(ref.id));
        ratingsInFlight.set(ref.id, job);
    }
    try {
        res.json(await job);
    } catch (err) {
        console.error('[ratings]', ref.id, err.message);
        res.status(502).json({ error: 'Ratings lookup failed' });
    }
});

// Shared descriptive fields. A partial: only the keys present are written.
app.put('/api/books/:id/info', (req, res) => {
    const metadata = getMetadata();
    const idOrSlug = req.params.id;
    const book = metadata.books.find(b => b.id === idOrSlug)
        || metadata.books.find(b => createSlug(b.id) === createSlug(idOrSlug));
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const body = req.body || {};
    const clean = (v, max) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';
    const cleanBlock = (v, max) => typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';

    if ('title' in body) {
        const title = clean(body.title, 300);
        if (!title) return res.status(400).json({ error: 'A title is required' });
        if (title !== book.title) {
            // Keep the first title ever seen, so a rename is never a loss.
            book.titleBefore = book.titleBefore || book.title;
            book.title = title;
            // Renamed back to what it was: nothing to remember.
            if (book.titleBefore === book.title) delete book.titleBefore;
            // The shelf spine caches the lettering — drop it so the next
            // library load rebuilds it (colour is hashed from the id, so it
            // stays the same).
            book.spine = null;
        }
    }
    if ('author' in body) {
        const author = clean(body.author, 300);
        if (author !== book.author) { book.author = author; book.spine = null; }
    }
    if ('tagline' in body) book.tagline = clean(body.tagline, 200);
    if ('description' in body) book.description = cleanBlock(body.description, 5000) || null;
    if ('publisher' in body) book.publisher = clean(body.publisher, 200) || null;
    if ('publishDate' in body) book.publishDate = clean(body.publishDate, 40) || null;
    saveMetadata(metadata);

    res.json({
        success: true,
        title: book.title,
        titleBefore: book.titleBefore || null,
        tagline: book.tagline || '',
        author: book.author || '',
        description: book.description || '',
        publisher: book.publisher || null,
        publishDate: book.publishDate || null
    });
});

// One reader's rating and note about the whole book — their own userdata.
app.put('/api/books/:id/review', (req, res) => {
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });

    const ud = auth.getUserData(req.user.id);
    ud.reviews = ud.reviews || {};
    const cur = ud.reviews[ref.id] || {};
    const body = req.body || {};
    if ('rating' in body) {
        const r = Math.round(Number(body.rating));
        cur.rating = Number.isFinite(r) ? Math.max(0, Math.min(5, r)) : 0;
    }
    if ('note' in body) {
        cur.note = typeof body.note === 'string' ? body.note.replace(/\r\n?/g, '\n').trim().slice(0, 4000) : '';
    }
    cur.updatedAt = new Date().toISOString();
    if (!cur.rating && !cur.note) delete ud.reviews[ref.id];
    else ud.reviews[ref.id] = cur;
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, rating: cur.rating || 0, note: cur.note || '', reviewedAt: cur.updatedAt });
});

// Replace the cover: an uploaded image (multipart field "cover") or an https
// URL (JSON { url }). Whatever comes in is normalised to cover.jpg by
// ImageMagick, and the 120/360/720 thumbs are rebuilt from it.
const coverUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const ok = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(path.extname(file.originalname).toLowerCase());
        cb(ok ? null : new Error('Cover must be a png, jpg, webp, or gif image'), ok);
    }
});

async function installCover(book, buf, ext) {
    const bookDir = path.join(LIBRARY_PATH, book.id);
    const tmp = path.join(bookDir, `cover-upload-${Date.now()}${ext}`);
    const out = path.join(bookDir, 'cover.jpg');
    fs.writeFileSync(tmp, buf);
    try {
        await new Promise((resolve, reject) => {
            // [0]: first frame of a gif / first page of anything paged.
            // Flatten onto white so transparent PNGs don't come out black.
            require('child_process').execFile('convert', [
                `${tmp}[0]`, '-strip', '-auto-orient', '-background', 'white', '-flatten',
                '-resize', '1600x1600>', '-quality', '90', out
            ], { timeout: 60000 }, (err) => err ? reject(err) : resolve());
        });
    } finally {
        try { fs.unlinkSync(tmp); } catch {}
    }
    // Stale thumbs would keep the old cover on the shelf and in the library.
    for (const size of coverThumbs.SIZES) { try { fs.unlinkSync(coverThumbs.thumbPath(bookDir, size)); } catch {} }
    await coverThumbs.ensureCoverThumbs(bookDir);
    const version = Math.floor(fs.statSync(out).mtimeMs);
    return `/library/${encodeURIComponent(book.id)}/cover.jpg?v=${version}`;
}

app.post('/api/books/:id/cover', (req, res) => {
    coverUpload.single('cover')(req, res, async (err) => {
        if (err) return res.status(400).json({ error: err.message });
        const book = findBook(req.params.id);
        if (!book) return res.status(404).json({ error: 'Book not found' });
        if (!req.file) return res.status(400).json({ error: 'No image was uploaded' });
        try {
            const coverUrl = await installCover(book, req.file.buffer, path.extname(req.file.originalname).toLowerCase() || '.img');
            res.json({ success: true, coverUrl });
        } catch (e) {
            console.error('Cover upload failed:', e.message);
            res.status(500).json({ error: `Could not convert that image: ${e.message}` });
        }
    });
});

app.post('/api/books/:id/cover/from-url', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const url = (req.body?.url || '').toString().trim();
    if (!/^https:\/\//i.test(url)) return res.status(400).json({ error: 'Image URL must be https' });
    try {
        const r = await fetch(url, { headers: { 'User-Agent': DDG_UA } });
        if (!r.ok) return res.status(502).json({ error: `Could not fetch image (${r.status})` });
        const type = (r.headers.get('content-type') || '').split(';')[0].trim();
        const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[type];
        if (!ext) return res.status(415).json({ error: `Unsupported image type${type ? ' (' + type + ')' : ''}` });
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 12 * 1024 * 1024) return res.status(413).json({ error: 'Image is larger than 12 MB' });
        const coverUrl = await installCover(book, buf, ext);
        res.json({ success: true, coverUrl });
    } catch (e) {
        console.error('Cover from URL failed:', e.message);
        res.status(502).json({ error: e.message });
    }
});

// Author / discovery contact fields for a book — the author's personal site
// and the author's / publisher's email. These can't be pulled reliably out of a
// book file, so they're filled in by hand from the reader's Author panel. They
// live on the shared book record (they describe the book, not one reader), so
// once someone fills them in everyone sees them. Everything else in the Author /
// Similar / Reviews panels is a generated search link needing no stored data.
app.put('/api/books/:id/discover', (req, res) => {
    const metadata = getMetadata();
    const idOrSlug = req.params.id;
    const book = metadata.books.find(b => b.id === idOrSlug)
        || metadata.books.find(b => createSlug(b.id) === createSlug(idOrSlug));
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const body = req.body || {};
    const clean = (v) => typeof v === 'string' ? v.trim().slice(0, 500) : '';
    if ('authorWebsite' in body) book.authorWebsite = clean(body.authorWebsite);
    if ('authorEmail' in body) book.authorEmail = clean(body.authorEmail);
    if ('publisherEmail' in body) book.publisherEmail = clean(body.publisherEmail);
    saveMetadata(metadata);

    res.json({
        success: true,
        authorWebsite: book.authorWebsite || '',
        authorEmail: book.authorEmail || '',
        publisherEmail: book.publisherEmail || ''
    });
});

// AI-assisted lookup of the same author/publisher contact fields. Uses Claude
// with the web-search tool to actually look the author up (rather than guess),
// and returns SUGGESTIONS only — the reader prefills the editable fields with
// them and the user reviews / overrides before saving via PUT /discover above.
// Degrades gracefully: no SDK installed → 501, no API credentials → 502, model
// declines → 200 with { refused: true }.
app.post('/api/books/:id/discover/ai-enrich', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const author = (book.author || '').trim();
    const title = (book.title || '').trim();
    if (!author) return res.status(400).json({ error: 'This book has no author recorded to look up.' });

    let Anthropic;
    try {
        Anthropic = require('@anthropic-ai/sdk');
    } catch {
        return res.status(501).json({ error: 'AI enrichment is not installed on the server (run `npm install` in pojo/).' });
    }

    const prompt =
        `Find contact and web details for the author of a book, for a reading app that lets ` +
        `readers learn more about and reach out to authors. Use web search to verify.\n\n` +
        `Book: "${title || 'unknown title'}"\n` +
        `Author: ${author}\n` +
        (book.publisher ? `Publisher (as recorded): ${book.publisher}\n` : '') +
        (book.isbn ? `ISBN: ${book.isbn}\n` : '') +
        `\nReturn ONLY a JSON object (no prose, no code fences) with these keys:\n` +
        `- authorWebsite: the author's official personal/professional website URL, or "".\n` +
        `- authorEmail: a genuinely public contact email for the author or their literary agent ` +
        `(from an official site/agency page). If none is clearly public, use "" — do not guess or invent one.\n` +
        `- publisher: the publisher's name, or "".\n` +
        `- publisherEmail: a public general/rights/permissions contact email for the publisher, or "".\n` +
        `- summary: one or two plain-text sentences on what you found and where. No markdown.\n` +
        `Never fabricate an email or URL. Prefer "" over a guess.`;

    try {
        const client = new Anthropic();
        let messages = [{ role: 'user', content: prompt }];
        let response;
        for (let i = 0; i < 5; i++) {
            response = await client.messages.create({
                model: 'claude-opus-5',
                max_tokens: 2048,
                output_config: { effort: 'low' },
                tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6 }],
                messages
            });
            if (response.stop_reason !== 'pause_turn') break;
            messages = [...messages, { role: 'assistant', content: response.content }];
        }

        if (response.stop_reason === 'refusal') {
            return res.json({ refused: true, error: 'The model declined this lookup.' });
        }

        const text = (response.content || [])
            .filter(b => b.type === 'text')
            .map(b => b.text)
            .join('\n');
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start === -1 || end === -1) {
            return res.status(502).json({ error: 'The model did not return a usable result. Try again.' });
        }
        let data;
        try {
            data = JSON.parse(text.slice(start, end + 1));
        } catch {
            return res.status(502).json({ error: 'Could not parse the AI result. Try again.' });
        }

        const str = (v) => typeof v === 'string' ? v.trim().slice(0, 500) : '';
        res.json({
            authorWebsite: str(data.authorWebsite),
            authorEmail: str(data.authorEmail),
            publisher: str(data.publisher),
            publisherEmail: str(data.publisherEmail),
            summary: str(data.summary)
        });
    } catch (err) {
        // Missing credentials throw at client construction (no HTTP status);
        // invalid keys come back as 401. Both get the same friendly guidance.
        const raw = err?.message || String(err);
        const noCreds = err?.status === 401 || /authentication|api[_ ]?key|authToken/i.test(raw);
        console.error('AI enrich error:', raw);
        res.status(502).json({
            error: noCreds
                ? 'AI enrichment needs an Anthropic API key on the server (set ANTHROPIC_API_KEY before starting, or run `ant auth login`).'
                : (raw || 'AI lookup failed.')
        });
    }
});

// ==================== AI SECTION SUMMARIES ====================
// Summarise one chapter/section with Claude, via the ClaudeInBrowserSocket
// server (see utils/claude-socket.js — it drives the local `claude` CLI, so
// this runs on the machine's Claude Code login, not an API key).
//
// Results are cached in library/<bookId>/summaries.json and keyed by chapter
// index, so a section is only ever paid for once (see utils/summaries.js).

/** Resolve the on-disk directory for a book, or null. */
function bookDirFor(book) {
    const dir = path.join(LIBRARY_PATH, book.id);
    return fs.existsSync(dir) ? dir : null;
}

/** Every cached summary for a book — drives the TOC markers and the list. */
app.get('/api/books/:id/summaries', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.json({ summaries: {} });
    res.json({ summaries: summaries.readAll(dir) });
});

app.delete('/api/books/:id/summaries/:index', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.status(404).json({ error: 'Book directory not found' });
    const removed = summaries.remove(dir, parseInt(req.params.index, 10));
    res.json({ success: true, removed });
});

// Generate (or regenerate) a section summary.
//
// Server-Sent Events rather than a plain JSON response: a chapter summary can
// take a minute or more, the socket server may queue the job behind another,
// and Claude's output arrives in pieces — so the reader shows progress and the
// text as it lands instead of a spinner that might look hung.
app.post('/api/books/:id/summaries/:index', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.status(404).json({ error: 'Book directory not found' });

    const index = parseInt(req.params.index, 10);
    if (!Number.isInteger(index) || index < 0) {
        return res.status(400).json({ error: 'Bad chapter index' });
    }
    const force = req.query.force === '1' || req.body?.force === true;
    const style = req.body?.style === 'brief' ? 'brief' : 'full';

    const source = summaries.chapterText(dir, index);
    if (!source) return res.status(404).json({ error: 'Section not found' });
    if (source.text.length < 200) {
        return res.status(400).json({ error: 'This section is too short to summarise.' });
    }

    const sourceHash = summaries.hashText(source.text);

    // SSE preamble. Headers must go out before the first slow await or the
    // browser sits on a pending response with nothing to show.
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
    });
    const send = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // A cached summary for this exact text is returned as-is unless forced.
    // The style is part of the match: asking for Detailed when only a Brief is
    // cached must regenerate, or the control would appear to do nothing.
    const cached = summaries.get(dir, index);
    if (cached && !force && cached.sourceHash === sourceHash && (cached.style || 'full') === style) {
        send('done', { summary: cached, cached: true });
        return res.end();
    }

    let chapterTitle = null;
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'chapters.json'), 'utf-8'));
        chapterTitle = (meta.find(c => c.index === index) || {}).title || null;
    } catch { /* title is optional context */ }

    send('status', {
        phase: 'starting',
        chars: source.chars,
        truncated: source.truncated,
        title: chapterTitle,
    });

    const prompt = summaries.buildPrompt({
        bookTitle: book.title,
        author: book.author,
        chapterTitle,
        index,
        text: source.text,
        truncated: source.truncated,
        style,
    });

    const startedAt = Date.now();
    try {
        const text = await claudeSocket.runPrompt(prompt, {
            onQueued: ({ position }) => send('status', { phase: 'queued', position }),
            onText: (chunk) => send('delta', { text: chunk }),
        });

        if (!text || !text.trim()) {
            send('error', { error: 'The model returned an empty summary. Try again.' });
            return res.end();
        }

        const entry = {
            text: text.trim(),
            style,
            chapterTitle,
            sourceHash,
            sourceChars: source.chars,
            truncated: source.truncated,
            createdAt: new Date().toISOString(),
            tookMs: Date.now() - startedAt,
        };
        summaries.put(dir, index, entry);
        send('done', { summary: entry, cached: false });
    } catch (err) {
        console.error('Summary failed:', err?.message || err);
        send('error', { error: err?.message || 'Summarising failed.', code: err?.code || null });
    }
    res.end();
});

// ==================== CHAPTER REPORTS ====================
// The other shape of a summary: instead of one paragraph about a whole
// section, many small summaries anchored to the sentences they describe —
// every section in the chapter, every N paragraphs, or an outline of the
// chapter. See utils/reports.js for how a chapter is cut into the numbered
// units the model answers by, and why the anchors are cut here rather than
// asked for.
//
// Cached in library/<bookId>/reports.json beside summaries.json, keyed by
// chapter index and kind, and stamped with a hash of the text it was made from.

/** Guard shared by every report route: the book, its directory, and the kind. */
function reportTarget(req, res) {
    const book = findBook(req.params.id);
    if (!book) { res.status(404).json({ error: 'Book not found' }); return null; }
    const dir = bookDirFor(book);
    if (!dir) { res.status(404).json({ error: 'Book directory not found' }); return null; }

    const index = parseInt(req.params.index, 10);
    if (req.params.index != null && (!Number.isInteger(index) || index < 0)) {
        res.status(400).json({ error: 'Bad chapter index' });
        return null;
    }
    const kind = req.params.kind;
    if (kind != null && !reports.KINDS.includes(kind)) {
        res.status(400).json({ error: `Unknown report kind "${kind}"` });
        return null;
    }
    return { book, dir, index, kind };
}

/** The title the reader shows for a chapter, for stamping into a report. */
function chapterTitleFor(dir, index) {
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'chapters.json'), 'utf-8'));
        return (meta.find(c => c.index === index) || {}).title || null;
    } catch {
        return null;   // title is optional context
    }
}

/** Every cached report for a book — drives the sidebar's markers and the margin. */
app.get('/api/books/:id/reports', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.json({ reports: {} });
    res.json({ reports: reports.readAll(dir) });
});

// What a report *would* cost, without paying for it. The paragraph report on a
// long chapter is eighty-odd units and several minutes of Claude jobs, and the
// only fair place to say so is before the button is pressed.
app.get('/api/books/:id/reports/:index/:kind/units', (req, res) => {
    const t = reportTarget(req, res);
    if (!t) return;

    const groupSize = parseInt(req.query.groupSize, 10) || reports.DEFAULT_GROUP_SIZE;
    const cut = reports.chapterUnits(t.dir, t.index, t.kind, { groupSize });
    if (!cut) return res.status(404).json({ error: 'Section not found' });

    const batches = t.kind === 'outline' ? 1 : reports.batchUnits(cut.units).length;
    res.json({
        kind: t.kind,
        mode: cut.mode,
        note: cut.note,
        groupSize: cut.groupSize,
        chars: cut.chars,
        units: cut.units.length,
        batches,
        // Enough of each unit for the panel to list what is about to be sent.
        preview: cut.units.map(u => ({
            n: u.n,
            label: u.label,
            startSentence: u.startSentence,
            endSentence: u.endSentence,
        })),
    });
});

app.delete('/api/books/:id/reports/:index/:kind', (req, res) => {
    const t = reportTarget(req, res);
    if (!t) return;
    res.json({ success: true, removed: reports.remove(t.dir, t.index, t.kind) });
});

// Generate (or regenerate) one report for one chapter.
//
// Server-Sent Events, as the summariser is: this is several Claude jobs run one
// after another (the socket server takes one at a time), so a plain response
// would sit silent for minutes. Each batch's items are sent as they land, and
// the partial work is kept if a later batch fails — an eighty-unit report that
// died on batch seven is still worth six batches.
app.post('/api/books/:id/reports/:index/:kind', async (req, res) => {
    const t = reportTarget(req, res);
    if (!t) return;

    const force = req.query.force === '1' || req.body?.force === true;
    const groupSize = parseInt(req.body?.groupSize, 10) || reports.DEFAULT_GROUP_SIZE;

    const cut = reports.chapterUnits(t.dir, t.index, t.kind, { groupSize });
    if (!cut) return res.status(404).json({ error: 'Section not found' });
    if (!cut.units.length) {
        return res.status(400).json({ error: 'There is not enough text in this section to report on.' });
    }

    const sourceHash = reports.hashText(cut.units.map(u => u.text).join('\n'));

    // SSE preamble. Headers must go out before the first slow await or the
    // browser sits on a pending response with nothing to show.
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
    });
    const send = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const cached = reports.get(t.dir, t.index, t.kind);
    if (cached && !force && cached.sourceHash === sourceHash) {
        send('done', { report: cached, cached: true });
        return res.end();
    }

    const chapterTitle = chapterTitleFor(t.dir, t.index);
    const batches = t.kind === 'outline'
        ? [cut.units]                      // the outline is one pass over the lot
        : reports.batchUnits(cut.units);

    send('status', {
        phase: 'starting',
        kind: t.kind,
        mode: cut.mode,
        note: cut.note,
        units: cut.units.length,
        batches: batches.length,
        chars: cut.chars,
        title: chapterTitle,
    });

    // A client that navigates away or presses Cancel closes the socket; there
    // is no point starting the next Claude job for a reader who has gone.
    //
    // The listener goes on the *response*: `req` is the uploaded body, and its
    // 'close' fires the moment express.json() has finished reading it — which
    // is before the first Claude job has even started.
    let aborted = false;
    res.on('close', () => { aborted = true; });

    const startedAt = Date.now();
    const items = [];
    let failure = null;

    /** Write what has been gathered so far. Called on success and on a cancel. */
    const saveReport = () => {
        const report = {
            kind: t.kind,
            mode: cut.mode,
            note: cut.note,
            groupSize: t.kind === 'paragraphs' ? cut.groupSize : null,
            chapterTitle,
            items,
            unitCount: cut.units.length,
            // An outline is *meant* to have fewer entries than the chapter has
            // paragraphs; only the one-per-unit reports can come up short.
            partial: !!failure || (t.kind !== 'outline' && items.length < cut.units.length),
            sourceHash,
            sourceChars: cut.chars,
            createdAt: new Date().toISOString(),
            tookMs: Date.now() - startedAt,
        };
        reports.put(t.dir, t.index, t.kind, report);
        return report;
    };

    for (let i = 0; i < batches.length && !aborted; i++) {
        const batch = batches[i];
        send('status', {
            phase: 'batch',
            batch: i + 1,
            batches: batches.length,
            units: batch.length,
            done: items.length,
            total: cut.units.length,
        });

        const prompt = t.kind === 'outline'
            ? reports.buildOutlinePrompt({
                bookTitle: t.book.title,
                author: t.book.author,
                chapterTitle,
                units: batch,
            })
            : reports.buildBatchPrompt({
                bookTitle: t.book.title,
                author: t.book.author,
                chapterTitle,
                kind: t.kind,
                units: batch,
                batchNumber: i + 1,
                batchCount: batches.length,
            });

        try {
            // One retry when a reply parses to nothing. It happens — a model
            // occasionally answers in prose, or truncates mid-array — and a
            // dozen units are worth a second ask rather than a hole in the
            // report the reader has to spot for themselves.
            let fresh = [];
            for (let attempt = 1; attempt <= 2 && !fresh.length; attempt++) {
                if (attempt > 1) send('status', { phase: 'retry', batch: i + 1 });
                const raw = await claudeSocket.runPrompt(prompt, {
                    onQueued: ({ position }) => send('status', { phase: 'queued', position }),
                });
                fresh = t.kind === 'outline'
                    ? reports.itemsFromOutline(raw, batch)
                    : reports.itemsFromBatch(raw, batch);
                if (!fresh.length) {
                    console.warn(
                        `Report ${t.kind} batch ${i + 1} attempt ${attempt} parsed to nothing; ` +
                        `reply began: ${String(raw || '').slice(0, 160)}`);
                }
            }

            if (!fresh.length) {
                // Still nothing — say so out loud, or the gap in the numbering
                // looks like the chapter simply had less in it.
                send('status', { phase: 'empty-batch', batch: i + 1 });
            }
            items.push(...fresh);
            send('items', { batch: i + 1, items: fresh, done: items.length, total: cut.units.length });
        } catch (err) {
            console.error(`Report ${t.kind} batch ${i + 1} failed:`, err?.message || err);
            failure = err;
            break;
        }
    }

    // A cancel that landed after some batches had finished keeps them: the jobs
    // were paid for, and a half-done report is a real thing to come back to.
    if (aborted) {
        if (items.length) saveReport();
        return res.end();
    }

    if (!items.length) {
        send('error', {
            error: failure?.message || 'The model returned nothing usable. Try again.',
            code: failure?.code || null,
        });
        return res.end();
    }

    const report = saveReport();

    // A partial report is saved and returned, then the failure is reported on
    // top of it — the reader keeps what was paid for and still learns why the
    // rest is missing.
    send('done', { report, cached: false });
    if (failure) {
        send('error', {
            error: `${failure.message || 'A batch failed.'} The part that finished has been saved.`,
            code: failure.code || null,
            partial: true,
        });
    }
    res.end();
});

// ==================== AI SERVER HEALTH ====================
// Everything Claude-backed in the reader (summaries, Learn's AI pass, the foot
// bar's Ask box) goes through the ClaudeInBrowserSocket server, and when that
// is down all of them fail the same way. These two routes let the reader say so
// before the user asks for something, and offer the one-click fix.
//
// Starting it is not a new power: runPrompt() already calls the same idempotent
// ensure_server.py on every job. This just makes it explicit and reportable.

const socketStarter = path.join(claudeSocket.SOCKET_DIR, 'ensure_server.py');

app.get('/api/ai/status', async (req, res) => {
    res.json({
        up: await claudeSocket.portOpen(),
        url: claudeSocket.SOCKET_URL,
        dir: claudeSocket.SOCKET_DIR,
        canStart: fs.existsSync(socketStarter),
    });
});

// Try to bring it up. Slow by nature — the starter is given up to 20s — so the
// caller should show that it is working rather than waiting silently.
app.post('/api/ai/start', async (req, res) => {
    if (!fs.existsSync(socketStarter)) {
        return res.status(501).json({
            up: await claudeSocket.portOpen(),
            canStart: false,
            error: `No ensure_server.py under ${claudeSocket.SOCKET_DIR} — start it by hand: `
                + `cd ${claudeSocket.SOCKET_DIR} && node server.js`,
        });
    }
    try {
        const up = await claudeSocket.ensureSocketServer();
        res.json({
            up,
            url: claudeSocket.SOCKET_URL,
            dir: claudeSocket.SOCKET_DIR,
            canStart: true,
            error: up ? null : 'The starter ran but nothing came up on the port.',
        });
    } catch (err) {
        console.error('AI server start failed:', err?.message || err);
        res.status(500).json({ up: false, canStart: true, error: err?.message || 'Could not start it.' });
    }
});

// ==================== ASK ABOUT THIS BOOK ====================
// The question box in the reader's foot bar. Same transport as the summariser
// (SSE over claudeSocket) for the same reason — an answer takes long enough
// that a spinner with nothing behind it reads as hung — but nothing is cached:
// a question is asked once, about the passage in front of the reader.

app.post('/api/books/:id/ask', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.status(404).json({ error: 'Book directory not found' });

    const question = String(req.body?.question || '').trim();
    if (!question) return res.status(400).json({ error: 'Ask a question first.' });
    if (question.length > 2000) return res.status(400).json({ error: 'That question is too long.' });

    const index = parseInt(req.body?.chapterIndex, 10);
    const chapterIndex = Number.isInteger(index) && index >= 0 ? index : 0;

    const source = summaries.chapterText(dir, chapterIndex);
    if (!source) return res.status(404).json({ error: 'Section not found' });

    let chapterTitle = null;
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'chapters.json'), 'utf-8'));
        chapterTitle = (meta.find(c => c.index === chapterIndex) || {}).title || null;
    } catch { /* title is optional context */ }

    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
    });
    const send = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // The section is clipped twice over: chapterText() already caps at the
    // summariser's 60k, and ask.clip() takes the interactive slice of that.
    const body = ask.clip(source.text);
    send('status', { phase: 'starting', chars: body.text.length, title: chapterTitle });

    const prompt = ask.buildPrompt({
        question,
        bookTitle: book.title,
        author: book.author,
        chapterTitle,
        chapterIndex,
        text: body.text,
        clipped: body.clipped || source.truncated,
        excerpt: req.body?.excerpt,
        history: req.body?.history,
    });

    try {
        const text = await claudeSocket.runPrompt(prompt, {
            onQueued: ({ position }) => send('status', { phase: 'queued', position }),
            onText: (chunk) => send('delta', { text: chunk }),
        });
        if (!text || !text.trim()) {
            send('error', { error: 'The model returned an empty answer. Try again.' });
        } else {
            send('done', { text: text.trim(), chapterTitle });
        }
    } catch (err) {
        console.error('Ask failed:', err?.message || err);
        send('error', { error: err?.message || 'Asking failed.', code: err?.code || null });
    }
    res.end();
});

// ==================== LEARNING TOOLS (AI path) ====================
// The Learn flyout's code index and definition list are extracted in the
// browser by default (public/js/reader-learn.js). This route is the optional
// AI pass over one section: the reader sends the code blocks it found, numbered,
// and gets back a line on what each demonstrates plus the section's definitions.
// See utils/learn.js for why the numbering matters and where results are cached.
app.get('/api/books/:id/learn', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.json({ chapters: {} });
    res.json({ chapters: learn.readAll(dir) });
});

app.post('/api/books/:id/learn/:index', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const dir = bookDirFor(book);
    if (!dir) return res.status(404).json({ error: 'Book directory not found' });

    const index = parseInt(req.params.index, 10);
    if (!Number.isInteger(index) || index < 0) {
        return res.status(400).json({ error: 'Bad chapter index' });
    }

    const source = summaries.chapterText(dir, index);
    if (!source) return res.status(404).json({ error: 'Section not found' });
    if (source.text.length < 200) {
        return res.status(400).json({ error: 'This section is too short to analyse.' });
    }

    const blocks = learn.prepareBlocks(req.body?.blocks);
    const force = req.query.force === '1' || req.body?.force === true;
    // The blocks are part of the cache key: re-running after the reader found a
    // different set of code must not hand back descriptions of the old ones.
    const sourceHash = learn.hash(
        source.text.slice(0, learn.MAX_CHARS) + ' ' + blocks.map(b => `${b.i}:${b.snippet}`).join(' '));

    const cached = learn.get(dir, index);
    if (cached && !force && cached.sourceHash === sourceHash) {
        return res.json({ result: cached, cached: true });
    }

    let chapterTitle = null;
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'chapters.json'), 'utf-8'));
        chapterTitle = (meta.find(c => c.index === index) || {}).title || null;
    } catch { /* title is optional context */ }

    const text = source.text.slice(0, learn.MAX_CHARS);
    const prompt = learn.buildPrompt({
        bookTitle: book.title,
        author: book.author,
        chapterTitle,
        index,
        text,
        truncated: source.truncated || source.text.length > learn.MAX_CHARS,
        blocks,
    });

    const startedAt = Date.now();
    try {
        const reply = await claudeSocket.runPrompt(prompt);
        const parsed = learn.parseReply(reply);
        const entry = {
            ...parsed,
            chapterTitle,
            sourceHash,
            blockCount: blocks.length,
            createdAt: new Date().toISOString(),
            tookMs: Date.now() - startedAt,
        };
        learn.put(dir, index, entry);
        res.json({ result: entry, cached: false });
    } catch (err) {
        console.error('Learn extraction failed:', err?.message || err);
        res.status(502).json({ error: err?.message || 'AI extraction failed.', code: err?.code || null });
    }
});

// ---- Book companion script (localhost only) ----
// A per-book shell snippet the local user can run with a play button — e.g. to
// open a Jupyter notebook or a companion website when they start a book. Gated
// to localhost because it runs arbitrary shell on the host machine.
function localhostOnly(req, res, what = 'Companion scripts') {
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        res.status(403).json({ error: `${what} are only available on localhost` });
        return false;
    }
    return true;
}

app.get('/api/books/:id/companion', (req, res) => {
    if (!localhostOnly(req, res)) return;
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });
    const c = (auth.getUserData(req.user.id).companions || {})[ref.id] || {};
    res.json({ script: c.script || '', autorun: !!c.autorun });
});

app.put('/api/books/:id/companion', (req, res) => {
    if (!localhostOnly(req, res)) return;
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });
    const script = typeof req.body?.script === 'string' ? req.body.script.slice(0, 20000) : '';
    const autorun = !!req.body?.autorun;
    const ud = auth.getUserData(req.user.id);
    ud.companions = ud.companions || {};
    if (script.trim()) {
        ud.companions[ref.id] = { script, autorun };
    } else {
        delete ud.companions[ref.id];
    }
    auth.saveUserData(req.user.id, ud);
    res.json({ success: true, script, autorun });
});

app.post('/api/books/:id/companion/run', (req, res) => {
    if (!localhostOnly(req, res)) return;
    const ref = findBook(req.params.id);
    if (!ref) return res.status(404).json({ error: 'Book not found' });
    const c = (auth.getUserData(req.user.id).companions || {})[ref.id];
    if (!c || !c.script || !c.script.trim()) {
        return res.status(400).json({ error: 'No companion script saved for this book' });
    }
    try {
        const tmp = path.join(os.tmpdir(), `bkr2-companion-${sanitize(ref.id)}.sh`);
        fs.writeFileSync(tmp, c.script, { mode: 0o700 });
        // Run from the book's own library folder so relative paths resolve to it
        const bookDir = path.join(LIBRARY_PATH, ref.id);
        const cwd = fs.existsSync(bookDir) ? bookDir : __dirname;
        const child = spawn('bash', [tmp], { cwd, detached: true, stdio: 'ignore' });
        child.on('error', (err) => console.error('[companion] run failed:', err.message));
        child.unref();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Failed to run companion script: ' + err.message });
    }
});

// Recursive directory size in bytes (follows no symlinks)
function dirSize(dir) {
    let total = 0;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return 0; }
    for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) total += dirSize(p);
        else if (e.isFile()) {
            try { total += fs.statSync(p).size; } catch {}
        }
    }
    return total;
}

// Library status: every book folder on disk with size, offline-audio
// coverage, and whether it's actually in the library index (orphans show up
// after failed/duplicate imports and still eat disk space).
app.get('/api/library/status', (req, res) => {
    const metadata = getMetadata();
    const byId = new Map(metadata.books.map(b => [b.id, b]));

    const dirs = fs.readdirSync(LIBRARY_PATH, { withFileTypes: true })
        .filter(e => e.isDirectory() && !e.name.startsWith('.'))
        .map(e => e.name);

    const items = dirs.map(dirName => {
        const bookDir = path.join(LIBRARY_PATH, dirName);
        const indexed = byId.get(dirName) || null;

        // Fall back to the folder's own metadata.json for orphans
        let title = indexed?.title, author = indexed?.author, type = indexed?.type;
        if (!indexed) {
            try {
                const m = JSON.parse(fs.readFileSync(path.join(bookDir, 'metadata.json'), 'utf-8'));
                title = m.title; author = m.author;
            } catch {}
        }

        // Audio size: generated MP3s + their timestamp files
        const chDir = path.join(bookDir, 'chapters');
        let audioBytes = 0;
        if (fs.existsSync(chDir)) {
            for (const f of fs.readdirSync(chDir)) {
                if (/^audio_.*\.(mp3|json)$/.test(f)) {
                    try { audioBytes += fs.statSync(path.join(chDir, f)).size; } catch {}
                }
            }
        }

        // Size of the original uploaded file (pdf/epub/...)
        let originalBytes = 0;
        if (indexed?.originalFilename) {
            try { originalBytes = fs.statSync(path.join(bookDir, indexed.originalFilename)).size; } catch {}
        }

        return {
            id: dirName,
            title: title || dirName,
            author: author || '',
            type: type || null,
            inLibrary: !!indexed && !indexed.trashedAt,
            trashed: !!indexed?.trashedAt,
            dateAdded: indexed?.dateAdded || null,
            pageCount: indexed?.pageCount || 0,
            totalBytes: dirSize(bookDir),
            audioBytes,
            originalBytes,
            audio: getAudioSummary(dirName)
        };
    });

    items.sort((a, b) => b.totalBytes - a.totalBytes);
    res.json({
        libraryPath: LIBRARY_PATH,
        totalBytes: items.reduce((s, i) => s + i.totalBytes, 0),
        books: items
    });
});

// Delete orphaned book folders (on disk but not in the library index).
// Localhost only; ?dryRun=1 lists what would be removed without deleting.
app.delete('/api/library/orphans', (req, res) => {
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        return res.status(403).json({ error: 'Only available on localhost' });
    }

    const dryRun = req.query.dryRun === '1';
    const metadata = getMetadata();
    // Anything in the index — including trashed books — is NOT an orphan
    const knownIds = new Set(metadata.books.map(b => b.id));

    const orphans = fs.readdirSync(LIBRARY_PATH, { withFileTypes: true })
        // Dot-dirs (.trash) are infrastructure, never orphans
        .filter(e => e.isDirectory() && !e.name.startsWith('.') && !knownIds.has(e.name))
        .map(e => e.name);

    const removed = [];
    let freedBytes = 0;
    for (const name of orphans) {
        const dir = path.join(LIBRARY_PATH, name);
        const size = dirSize(dir);
        if (!dryRun) {
            try {
                fs.rmSync(dir, { recursive: true });
            } catch (err) {
                console.error(`Failed to remove orphan ${name}:`, err.message);
                continue;
            }
        }
        removed.push({ id: name, bytes: size });
        freedBytes += size;
    }

    res.json({ dryRun, removed, freedBytes });
});

// Get recent books (excludes trashed)
app.get('/api/library/recent', (req, res) => {
    const limit = parseInt(req.query.limit) || 5;
    const metadata = getMetadata();
    const books = metadata.books
        .filter(b => !b.trashedAt)
        .sort((a, b) => new Date(b.lastOpened || b.dateAdded) - new Date(a.lastOpened || a.dateAdded))
        .slice(0, limit)
        .map(b => ({ ...addSlugToBook(b), audio: getAudioSummary(b.id), coverUrl: getCoverUrl(b.id) }));
    res.json(books);
});

// Get single book
// The conversion variants of a PDF book (fixed-layout pdf2htmlEX vs reflowed
// pdftohtml), linked by a shared variantGroup. Returns one entry per existing
// variant, flagging which is the requested book. A book with no group returns
// just itself.
app.get('/api/books/:id/variants', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    if (!canSeeBook(book, req)) return res.status(403).json({ error: 'This book is private' });

    const metadata = getMetadata();
    const group = book.variantGroup;
    const siblings = group
        ? metadata.books.filter(b => !b.trashedAt && b.variantGroup === group && canSeeBook(b, req))
        : [book];
    res.json(siblings.map(b => ({
        id: b.id,
        slug: createSlug(b.id),
        converter: b.converter || null,
        current: b.id === book.id
    })));
});

// Generate the reflowed (pdftohtml) sibling of a fixed-layout PDF book, so the
// same document is available with selectable, reflowing text. The two are linked
// by a shared variantGroup; switching between them is just navigation. Mirrors
// the disk-import route: copy the source PDF into a fresh book folder and run it
// through convertAndRegisterBook with the reflow converter.
app.post('/api/books/:id/reflow', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    if (!canSeeBook(book, req)) return res.status(403).json({ error: 'This book is private' });
    if (book.type !== 'pdf') return res.status(400).json({ error: 'Only PDF books can be reflowed' });

    const targetConverter = 'pdftohtml';
    if (book.converter === targetConverter) {
        return res.status(400).json({ error: 'This book is already the reflow version' });
    }

    // Ensure the source book carries a variantGroup so siblings find each other
    const metadata = getMetadata();
    const liveBook = metadata.books.find(b => b.id === book.id);
    if (!liveBook.variantGroup) {
        liveBook.variantGroup = liveBook.id;
        saveMetadata(metadata);
    }
    const group = liveBook.variantGroup;

    // Already have a reflow sibling? Return it instead of regenerating.
    const existing = metadata.books.find(b =>
        !b.trashedAt && b.variantGroup === group && b.converter === targetConverter);
    if (existing) {
        return res.json({ success: true, alreadyExists: true, book: addSlugToBook(existing) });
    }

    // The source PDF lives inside the original book's folder
    const originalName = book.originalFilename;
    const srcPdf = originalName ? path.join(LIBRARY_PATH, book.id, originalName) : null;
    if (!srcPdf || !fs.existsSync(srcPdf)) {
        return res.status(400).json({ error: 'Source PDF not found for this book' });
    }

    const bookDir = generateBookDir(originalName);
    const bookPath = path.join(LIBRARY_PATH, bookDir);
    try {
        fs.mkdirSync(bookPath, { recursive: true });
        fs.copyFileSync(srcPdf, path.join(bookPath, originalName));
        const { book: newBook, toc } = await convertAndRegisterBook({
            filePath: path.join(bookPath, originalName),
            originalName,
            bookDir,
            bookPath,
            pdfConverterChoice: targetConverter,
            sourcePath: book.sourcePath || null,
            ownerId: book.ownerId || null
        });

        // Link the new sibling into the group and keep title/author aligned
        const md = getMetadata();
        const rec = md.books.find(b => b.id === newBook.id);
        if (rec) {
            rec.variantGroup = group;
            if (book.title) rec.title = book.title;
            if (book.author) rec.author = book.author;
            saveMetadata(md);
        }
        // Reuse the original's cover if the reflow didn't produce one
        const srcCover = path.join(LIBRARY_PATH, book.id, 'cover.jpg');
        const dstCover = path.join(bookPath, 'cover.jpg');
        if (fs.existsSync(srcCover) && !fs.existsSync(dstCover)) {
            try { fs.copyFileSync(srcCover, dstCover); } catch {}
        }

        res.json({
            success: true,
            alreadyExists: false,
            book: addSlugToBook({ ...newBook, variantGroup: group }),
            toc
        });
    } catch (error) {
        console.error('Reflow error:', error);
        try { fs.rmSync(bookPath, { recursive: true }); } catch {}
        res.status(500).json({ error: error.message });
    }
});

// Lightweight poll for the reader's "further processing" chip on fast-opened
// books. Unlike GET /api/books/:id this records nothing (no last-opened, no
// history row), so polling it is free.
app.get('/api/books/:id/processing-status', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    if (!canSeeBook(book, req)) return res.status(403).json({ error: 'This book is private' });
    res.json({
        processing: !!book.processing,
        pageImageMode: !!book.pageImageMode,
        pageImagePages: (book.pageImagePages || []).length
    });
});

app.get('/api/books/:id', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    if (!canSeeBook(book, req)) {
        return res.status(403).json({ error: 'This book is private' });
    }

    // Record last-opened for this user (kept in their userdata, not shared)
    const ud = auth.getUserData(req.user.id);
    ud.positions[book.id] = { ...(ud.positions[book.id] || { chapterIndex: 0, sentenceIndex: 0, percent: null }), lastOpened: new Date().toISOString() };
    auth.saveUserData(req.user.id, ud);
    // Also log the open as a DB event (one row per open) for reading history.
    try { storeDb.recordBookOpen(req.user.id, book.id); } catch (e) { console.error('[listen] recordBookOpen:', e.message); }

    // Load TOC
    const tocPath = path.join(LIBRARY_PATH, book.id, 'toc.json');
    let toc = [];
    if (fs.existsSync(tocPath)) {
        try {
            toc = JSON.parse(fs.readFileSync(tocPath, 'utf-8'));
        } catch {}
    }

    // Load chapters
    const chaptersPath = path.join(LIBRARY_PATH, book.id, 'chapters.json');
    let chapters = [];
    if (fs.existsSync(chaptersPath)) {
        try {
            chapters = JSON.parse(fs.readFileSync(chaptersPath, 'utf-8'));
        } catch {}
    }

    // Load sentence/word counts for each chapter and calculate cumulative positions
    let totalSentences = 0;
    let totalWords = 0;
    const firstSentences = [];
    const chaptersDir = path.join(LIBRARY_PATH, book.id, 'chapters');
    chapters = chapters.map((ch, idx) => {
        const sentencesPath = path.join(chaptersDir, `sentences_${idx}.json`);
        let sentenceCount = ch.sentenceCount || 0;
        let wordCount = ch.wordCount || 0;
        if (fs.existsSync(sentencesPath)) {
            try {
                const sentences = JSON.parse(fs.readFileSync(sentencesPath, 'utf-8'));
                sentenceCount = sentences.length;
                firstSentences[idx] = sentences[0] && sentences[0].text ? sentences[0].text : '';
                // Calculate word count from sentences if not already set
                if (!wordCount) {
                    wordCount = sentences.reduce((sum, s) => {
                        const text = s.text || '';
                        return sum + text.split(/\s+/).filter(w => w.length > 0).length;
                    }, 0);
                }
            } catch {}
        }
        const startSentence = totalSentences;
        totalSentences += sentenceCount;
        totalWords += wordCount;
        return { ...ch, sentenceCount, wordCount, startSentence };
    });

    // Add sentence count to TOC items based on page ranges
    toc = toc.map(tocItem => {
        // Find the chapter that contains this TOC item's page
        const pageMatch = tocItem.href?.match(/#page-(\d+)/);
        if (pageMatch) {
            const pageNum = parseInt(pageMatch[1]);
            const chapter = chapters.find(ch =>
                ch.startPage && ch.endPage &&
                pageNum >= ch.startPage && pageNum <= ch.endPage
            );
            if (chapter) {
                return { ...tocItem, sentenceStart: chapter.startSentence, chapterIndex: chapter.index };
            }
        }
        return tocItem;
    });

    // If the TOC is flat and under-covers the chapters (e.g. an EPUB whose NCX
    // only lists parts), synthesize a richer 2-level TOC from chapter headings.
    const tocIsFlat = !toc.some(t => t.children && t.children.length);
    const tocIsSparse = toc.length === 0 || chapters.length > toc.length * 1.5;
    if (tocIsFlat && tocIsSparse && chapters.length > 0) {
        const nested = buildNestedTocFromHeadings(chapters, firstSentences);
        if (nested) toc = nested;
    }

    // Check for audio availability per chapter
    const audioChapters = [];
    chapters.forEach((ch, idx) => {
        const mp3File = path.join(LIBRARY_PATH, book.id, 'chapters', `audio_${idx}.mp3`);
        if (fs.existsSync(mp3File)) {
            audioChapters.push(idx);
        }
    });

    res.json({
        ...book,
        slug: createSlug(book.id),
        coverUrl: getCoverUrl(book.id),
        toc,
        chapters,
        totalSentences,
        totalWords,
        audioChapters,
        hasAudio: audioChapters.length > 0,
        // Detected at import: which page (or spine section) holds the
        // contents, where each chapter starts, and where the front matter
        // ends. Null for books imported before detection existed — run
        // scripts/build-structure.js to fill those in.
        structure: readStructure(book.id)
    });
});

// The full structure record, which is bigger than the summary on the book:
// every chapter with its page and how confident the match is.
app.get('/api/books/:id/structure', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    if (!canSeeBook(book, req)) return res.status(403).json({ error: 'This book is private' });

    const structure = readStructure(book.id);
    if (!structure) return res.status(404).json({ error: 'No structure detected for this book' });
    res.json(structure);
});

function readStructure(bookId) {
    try {
        return JSON.parse(fs.readFileSync(path.join(LIBRARY_PATH, bookId, 'structure.json'), 'utf-8'));
    } catch {
        return null;
    }
}

// Resolve a chapter-relative asset reference (img src etc.) to a URL under
// /library/<id>/. EPUB folder layouts differ — OEBPS/-, OPS/- or EPUB/-rooted
// (Wiley EPUBs use OPS/), xhtml/ chapters with a sibling images/ dir, or flat —
// so resolve against the chapter's original href and the common roots, and pick
// the candidate that actually exists on disk. Returns null for absolute/data/
// external refs or when nothing matches (caller keeps the original value).
function resolveBookAssetUrl(bookId, chapterHref, src) {
    if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(src)) return null;
    let decoded;
    try { decoded = decodeURIComponent(src); } catch { decoded = src; }
    const hrefDir = chapterHref ? path.posix.dirname(chapterHref) : '.';
    const candidates = [path.posix.join(hrefDir, decoded)];
    for (const root of ['OEBPS', 'OPS', 'EPUB']) {
        candidates.push(
            path.posix.join(root, hrefDir, decoded),
            path.posix.join(root, decoded)
        );
    }
    candidates.push(decoded);
    const seen = new Set();
    for (const cand of candidates) {
        const rel = path.posix.normalize(cand);
        if (rel.startsWith('..') || seen.has(rel)) continue;
        seen.add(rel);
        if (fs.existsSync(path.join(LIBRARY_PATH, bookId, rel))) {
            const encoded = rel.split('/').map(encodeURIComponent).join('/');
            return `/library/${encodeURIComponent(bookId)}/${encoded}`;
        }
    }
    return null;
}

// Rewrite relative src / xlink:href attributes in chapter HTML to working
// /library/ URLs (the browser would otherwise resolve them against the
// /reader/ page URL).
function fixChapterAssetPaths(content, bookId, chapterHref) {
    return content.replace(/(src|xlink:href)=(["'])([^"']+)\2/gi, (m, attr, q, val) => {
        const resolved = resolveBookAssetUrl(bookId, chapterHref, val);
        return resolved ? `${attr}=${q}${resolved}${q}` : m;
    });
}

// Get book content
app.get('/api/books/:id/content', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const contentPath = path.join(LIBRARY_PATH, book.id, 'content.html');
    if (!fs.existsSync(contentPath)) {
        return res.status(404).json({ error: 'Content not found' });
    }

    const content = fixChapterAssetPaths(
        fs.readFileSync(contentPath, 'utf-8'), book.id, null);
    res.json({ content });
});

// Get specific chapter
app.get('/api/books/:id/chapters/:index', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const chapterIndex = parseInt(req.params.index);
    const chapterPath = path.join(LIBRARY_PATH, book.id, 'chapters', `chapter_${chapterIndex}.html`);

    if (!fs.existsSync(chapterPath)) {
        return res.status(404).json({ error: 'Chapter not found' });
    }

    // The chapter's original location inside the EPUB (from chapters.json)
    // anchors relative image paths like ../images/foo.jpg.
    let chapterHref = null;
    const chaptersJsonPath = path.join(LIBRARY_PATH, book.id, 'chapters.json');
    if (fs.existsSync(chaptersJsonPath)) {
        try {
            const chaptersMeta = JSON.parse(fs.readFileSync(chaptersJsonPath, 'utf-8'));
            chapterHref = (chaptersMeta.find(c => c.index === chapterIndex) || {}).href || null;
        } catch {}
    }

    const content = fixChapterAssetPaths(
        fs.readFileSync(chapterPath, 'utf-8'), book.id, chapterHref);

    // Also load sentences if available
    const sentencesPath = path.join(LIBRARY_PATH, book.id, 'chapters', `sentences_${chapterIndex}.json`);
    let sentences = [];
    if (fs.existsSync(sentencesPath)) {
        try {
            sentences = JSON.parse(fs.readFileSync(sentencesPath, 'utf-8'));
        } catch (e) {
            console.error('Error loading sentences:', e.message);
        }
    }

    res.json({ content, index: chapterIndex, sentences });
});

// Get sentences for a specific chapter
app.get('/api/books/:id/chapters/:index/sentences', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const chapterIndex = parseInt(req.params.index);
    const sentencesPath = path.join(LIBRARY_PATH, book.id, 'chapters', `sentences_${chapterIndex}.json`);

    if (!fs.existsSync(sentencesPath)) {
        return res.status(404).json({ error: 'Sentences not found' });
    }

    const sentences = JSON.parse(fs.readFileSync(sentencesPath, 'utf-8'));
    res.json({ sentences, index: chapterIndex });
});

// Book-level gender hints for speaker tagging ("she said" in a chapter that
// alone doesn't show who is a she). Cached inside the dialogue processor.
function getSpeakerGenderHints(bookId) {
    const { genderHintsForChaptersDir } = require('./utils/post-processing/dialogueProcessor');
    return genderHintsForChaptersDir(path.join(LIBRARY_PATH, bookId, 'chapters'));
}

// Attribute a speaker to each sentence in a chapter (for the "Show speakers"
// verification view and multi-voice). Computed on the fly via the dialogue
// processor, and cross-referenced with voice-assignments.json if present.
app.get('/api/books/:id/chapters/:index/speakers', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const chapterIndex = parseInt(req.params.index);
    const sentencesPath = path.join(LIBRARY_PATH, book.id, 'chapters', `sentences_${chapterIndex}.json`);
    if (!fs.existsSync(sentencesPath)) {
        return res.status(404).json({ error: 'Sentences not found' });
    }

    try {
        const sentences = JSON.parse(fs.readFileSync(sentencesPath, 'utf-8'));

        // Load voice assignments (speaker -> voiceId) if this book has them
        // and multivoice isn't disabled for the book
        let voiceAssignments = null;
        const va = readVoiceAssignments(path.join(LIBRARY_PATH, book.id), req.user.id);
        if (va.enabled && Object.keys(va.voiceAssignments).length) {
            voiceAssignments = va.voiceAssignments;
        }
        // If "I"/"Narrator" is assigned, use that as the narrator display name
        const narratorName = voiceAssignments && (voiceAssignments['Narrator'] || voiceAssignments['I'])
            ? 'Narrator' : null;

        const { tagSentencesWithSpeakers, tagSentencesFromHtml } = require('./utils/post-processing/dialogueProcessor');

        // Prefer the richer, paragraph-aware HTML pipeline (gender resolution,
        // narrator detection, turn-taking) when the chapter HTML with sentence
        // spans is available; fall back to the flat text method otherwise.
        let tagged;
        const chapterHtmlPath = path.join(LIBRARY_PATH, book.id, 'chapters', `chapter_${chapterIndex}.html`);
        if (fs.existsSync(chapterHtmlPath)) {
            try {
                const html = fs.readFileSync(chapterHtmlPath, 'utf-8');
                if (/data-sentence=/.test(html)) {
                    tagged = tagSentencesFromHtml(html, sentences, { genderHints: getSpeakerGenderHints(book.id) });
                }
            } catch {}
        }
        if (!tagged) {
            const fullText = sentences.map(s => s.text || '').join(' ');
            tagged = tagSentencesWithSpeakers(sentences, fullText, { narratorName });
        }

        // Attach the assigned voice per sentence (if any) and build a distinct list
        const counts = {};
        const speakers = tagged.map(t => {
            counts[t.speaker] = (counts[t.speaker] || 0) + 1;
            const assigned = voiceAssignments && voiceAssignments[t.speaker];
            return {
                index: t.index,
                speaker: t.speaker,
                isDialogue: t.isDialogue,
                confidence: t.confidence,
                voiceId: assigned ? assigned.voiceId : null
            };
        });
        const distinct = Object.keys(counts)
            .map(name => ({
                speaker: name,
                count: counts[name],
                voiceId: voiceAssignments && voiceAssignments[name] ? voiceAssignments[name].voiceId : null
            }))
            .sort((a, b) => b.count - a.count);

        res.json({ index: chapterIndex, speakers, distinct, hasAssignments: !!voiceAssignments });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Per-sentence voice overrides (set from the reader's Quotes panel).
// Stored per book as { overrides: { "<chapterIndex>:<sentenceIndex>": "<voiceId>" } }.
app.get('/api/books/:id/voice-overrides', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const perUser = path.join(LIBRARY_PATH, book.id, `voice-overrides.u${req.user.id}.json`);
    const shared = path.join(LIBRARY_PATH, book.id, 'voice-overrides.json');
    const filePath = fs.existsSync(perUser) ? perUser : shared;
    if (!fs.existsSync(filePath)) {
        return res.json({ overrides: {} });
    }
    try {
        const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        res.json({ overrides: data.overrides || {} });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/books/:id/voice-overrides', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const overrides = req.body?.overrides;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
        return res.status(400).json({ error: 'Body must be { overrides: { "ch:idx": "voiceId" } }' });
    }
    try {
        const filePath = path.join(LIBRARY_PATH, book.id, `voice-overrides.u${req.user.id}.json`);
        fs.writeFileSync(filePath, JSON.stringify({ overrides }, null, 2));
        res.json({ success: true, count: Object.keys(overrides).length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== Characters & avatars ====================

// Read the character avatar map for a book: { "<name>": "avatars/<file>" }
function readAvatarMap(bookDir) {
    const p = path.join(bookDir, 'character-avatars.json');
    if (!fs.existsSync(p)) return {};
    try { return JSON.parse(fs.readFileSync(p, 'utf-8')).avatars || {}; } catch { return {}; }
}

function writeAvatarMap(bookDir, avatars) {
    fs.writeFileSync(path.join(bookDir, 'character-avatars.json'), JSON.stringify({ avatars }, null, 2));
}

// Per-book multivoice settings: { enabled, voiceAssignments: { "<name>":
// { voiceId, gender?, ageBand? } } }. gender/ageBand here are manual
// overrides of the inferred values in characters-cache.json.
// Per-user file first, shared pre-accounts file as read fallback
function readVoiceAssignments(bookDir, userId) {
    const perUser = path.join(bookDir, `voice-assignments.u${userId}.json`);
    const shared = path.join(bookDir, 'voice-assignments.json');
    const p = fs.existsSync(perUser) ? perUser : shared;
    let data = {};
    if (fs.existsSync(p)) {
        try { data = JSON.parse(fs.readFileSync(p, 'utf-8')); } catch {}
    }
    return {
        enabled: data.enabled !== false,
        voiceAssignments: data.voiceAssignments || {}
    };
}

function writeVoiceAssignments(bookDir, userId, data) {
    fs.writeFileSync(path.join(bookDir, `voice-assignments.u${userId}.json`), JSON.stringify(data, null, 2));
}

// Multivoice settings for a book (used by the multivoice page)
app.get('/api/books/:id/multivoice', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    res.json(readVoiceAssignments(path.join(LIBRARY_PATH, book.id), req.user.id));
});

// Update multivoice settings. Body may contain `enabled` and/or
// `voiceAssignments` (the latter replaces the whole map).
app.put('/api/books/:id/multivoice', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    const bookDir = path.join(LIBRARY_PATH, book.id);
    const current = readVoiceAssignments(bookDir, req.user.id);
    const next = {
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled,
        voiceAssignments: req.body?.voiceAssignments && typeof req.body.voiceAssignments === 'object'
            ? req.body.voiceAssignments : current.voiceAssignments
    };
    try {
        writeVoiceAssignments(bookDir, req.user.id, next);
        res.json(next);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// All characters in the book: every dialogue speaker across every chapter,
// with quote counts. The dialogue tagging is the same as the per-chapter
// /speakers endpoint; the aggregate is cached in characters-cache.json since
// tagging hundreds of chapters takes a few seconds (?refresh=1 rebuilds).
app.get('/api/books/:id/characters', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const bookDir = path.join(LIBRARY_PATH, book.id);
    const cachePath = path.join(bookDir, 'characters-cache.json');

    let characters = null;
    if (!req.query.refresh && fs.existsSync(cachePath)) {
        try { characters = JSON.parse(fs.readFileSync(cachePath, 'utf-8')).characters; } catch {}
    }

    if (!characters) {
        try {
            const { tagSentencesWithSpeakers, tagSentencesFromHtml, inferGender, inferAgeBand } = require('./utils/post-processing/dialogueProcessor');
            const chaptersFile = path.join(bookDir, 'chapters.json');
            const chapterCount = fs.existsSync(chaptersFile)
                ? JSON.parse(fs.readFileSync(chaptersFile, 'utf-8')).length : 0;

            const agg = {}; // name -> { quoteCount, chapterSet }
            const textParts = []; // full book text, for gender/age inference
            for (let i = 0; i < chapterCount; i++) {
                const sentencesPath = path.join(bookDir, 'chapters', `sentences_${i}.json`);
                if (!fs.existsSync(sentencesPath)) continue;
                let tagged = null;
                try {
                    const sentences = JSON.parse(fs.readFileSync(sentencesPath, 'utf-8'));
                    if (!sentences.length) continue;
                    textParts.push(sentences.map(s => s.text || '').join(' '));
                    const htmlPath = path.join(bookDir, 'chapters', `chapter_${i}.html`);
                    if (fs.existsSync(htmlPath)) {
                        const html = fs.readFileSync(htmlPath, 'utf-8');
                        if (/data-sentence=/.test(html)) tagged = tagSentencesFromHtml(html, sentences, { genderHints: getSpeakerGenderHints(book.id) });
                    }
                    if (!tagged) {
                        tagged = tagSentencesWithSpeakers(sentences, textParts[textParts.length - 1], {});
                    }
                } catch { continue; }

                for (const t of tagged) {
                    if (!t.isDialogue || !t.speaker || t.speaker === 'Narrator') continue;
                    const entry = agg[t.speaker] ||= { quoteCount: 0, chapterSet: new Set() };
                    entry.quoteCount++;
                    entry.chapterSet.add(i);
                }
            }

            const bookText = textParts.join(' ');
            characters = Object.entries(agg)
                .map(([name, e]) => ({
                    name,
                    quoteCount: e.quoteCount,
                    chapterCount: e.chapterSet.size,
                    gender: inferGender(bookText, name),
                    ageBand: inferAgeBand(bookText, name)
                }))
                .sort((a, b) => b.quoteCount - a.quoteCount);
            fs.writeFileSync(cachePath, JSON.stringify({ characters, generatedAt: new Date().toISOString() }, null, 2));
        } catch (err) {
            return res.status(500).json({ error: err.message });
        }
    }

    // Avatars and voice assignments can change without invalidating the
    // character list, so merge them fresh on every request. Manual
    // gender/age overrides (stored with the assignment) win over inference.
    const avatars = readAvatarMap(bookDir);
    const va = readVoiceAssignments(bookDir, req.user.id);
    const voiceAssignments = va.voiceAssignments;

    res.json({
        multivoiceEnabled: va.enabled,
        characters: characters.map(c => ({
            ...c,
            gender: voiceAssignments[c.name]?.gender || c.gender || null,
            ageBand: voiceAssignments[c.name]?.ageBand || c.ageBand || null,
            avatar: avatars[c.name] ? `/library/${encodeURIComponent(book.id)}/${avatars[c.name]}` : null,
            voiceId: voiceAssignments[c.name]?.voiceId || null
        }))
    });
});

// Lightweight avatar map (used by the quotes panel): { "<name>": "<url>" }
app.get('/api/books/:id/character-avatars', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const avatars = readAvatarMap(path.join(LIBRARY_PATH, book.id));
    const urls = {};
    for (const [name, rel] of Object.entries(avatars)) {
        urls[name] = `/library/${encodeURIComponent(book.id)}/${rel}`;
    }
    res.json({ avatars: urls });
});

// On-the-fly generated avatar for a character with no uploaded/saved one.
// Deterministic (seed = book + name) so the same character always gets the
// same face; styled by inferred gender/age when the characters cache exists.
app.get('/api/books/:id/characters/generated-avatar', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const name = (req.query.name || '').trim();
    if (!name) {
        return res.status(400).json({ error: 'Character name is required' });
    }
    let gender = 'unknown';
    let ageBand = 'adult';
    try {
        const cache = JSON.parse(fs.readFileSync(
            path.join(LIBRARY_PATH, book.id, 'characters-cache.json'), 'utf-8'));
        const c = (cache.characters || []).find(ch => ch.name === name);
        if (c) {
            gender = c.gender || gender;
            ageBand = c.ageBand || ageBand;
        }
    } catch {}
    const { generateAvatar } = require('./utils/avatarGenerator');
    const style = (req.query.style || '').toString();
    const svg = generateAvatar({ seed: `${book.id}:${name}`, name, gender, ageBand, style });
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(svg);
});

// Upload an avatar image for a character (multipart: name + avatar file)
const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const ok = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(path.extname(file.originalname).toLowerCase());
        cb(ok ? null : new Error('Avatar must be a png, jpg, webp, or gif image'), ok);
    }
});

app.post('/api/books/:id/characters/avatar', avatarUpload.single('avatar'), (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const name = (req.body?.name || '').trim();
    if (!name || !req.file) {
        return res.status(400).json({ error: 'Both a character name and an avatar image are required' });
    }
    try {
        const bookDir = path.join(LIBRARY_PATH, book.id);
        const avatarsDir = path.join(bookDir, 'avatars');
        fs.mkdirSync(avatarsDir, { recursive: true });

        const ext = path.extname(req.file.originalname).toLowerCase();
        const fileName = `${sanitize(name).replace(/\s+/g, '_') || 'character'}${ext}`;
        fs.writeFileSync(path.join(avatarsDir, fileName), req.file.buffer);

        const avatars = readAvatarMap(bookDir);
        avatars[name] = `avatars/${fileName}`;
        writeAvatarMap(bookDir, avatars);

        res.json({ success: true, avatar: `/library/${encodeURIComponent(book.id)}/avatars/${encodeURIComponent(fileName)}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== Share / export a book ====================
// Builds a self-contained static copy of a book (reader + text + audio) that
// works with no server. The same build feeds all share targets.

const EXPORT_TMP = path.join(os.tmpdir(), 'bkr2-exports');

function buildExport(book, body = {}) {
    const { exportBook } = require('./utils/bookExporter');
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const destDir = path.join(EXPORT_TMP, `${sanitize(book.id)}-${stamp}`);
    const summary = exportBook({
        bookDir: path.join(LIBRARY_PATH, book.id),
        book,
        destDir,
        password: (body.password || '').toString(),
        includeAudio: body.includeAudio !== false,
        multivoice: body.multivoice !== false
    });
    return { destDir, summary };
}

function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '').slice(0, 60) || 'book';
}

// Download the export as a .zip
app.post('/api/books/:id/export/zip', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    let destDir;
    try {
        const built = buildExport(book, req.body);
        destDir = built.destDir;

        const AdmZip = require('adm-zip');
        const zip = new AdmZip();
        const root = slugify(book.title || book.id);
        zip.addLocalFolder(destDir, root);
        const buf = zip.toBuffer();

        res.set('Content-Type', 'application/zip');
        res.set('Content-Disposition', `attachment; filename="${root}.zip"`);
        res.set('X-Export-Chapters', String(built.summary.chapters));
        res.set('X-Export-Audio', String(built.summary.withAudio));
        res.send(buf);
    } catch (err) {
        console.error('Export failed:', err.message);
        if (!res.headersSent) res.status(500).json({ error: err.message });
    } finally {
        if (destDir) fs.rmSync(destDir, { recursive: true, force: true });
    }
});

// Sync a book to another device running the same app (the Bookr Android
// port). Unlike export/zip above — which rebuilds the book for publishing —
// this ships library/<id> verbatim, rooted at the book id, plus the book's
// metadata record as book.json at the zip root: the client unzips into its
// own library/ and appends the record, and everything just works because both
// ends use the same layout. Audio is heavy and regenerable on-device, so
// chapters/audio_*.mp3 stays home unless ?audio=1.
app.get('/api/books/:id/sync-zip', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    if (!canSeeBook(book, req)) return res.status(403).json({ error: 'This book is private' });

    sendSyncZip(book, req.query.audio === '1', res);
});

// The same book, one file at a time. The zip above is built whole in memory
// here and arrives on the phone as one base64 string, which runs the Android
// app out of heap somewhere past ~30 MB (any book with page images). The phone
// reads this manifest, then streams each file to disk from sync-file.
const SYNC_AUDIO_RE = /^audio_\d+\.mp3$/;
function syncBook(req, res) {
    const book = findBook(req.params.id);
    if (!book) { res.status(404).json({ error: 'Book not found' }); return null; }
    if (!canSeeBook(book, req)) { res.status(403).json({ error: 'This book is private' }); return null; }
    const bookPath = path.join(LIBRARY_PATH, book.id);
    if (!fs.existsSync(bookPath)) { res.status(404).json({ error: 'Book folder missing' }); return null; }
    return { book, bookPath };
}

app.get('/api/books/:id/sync-manifest', (req, res) => {
    const found = syncBook(req, res);
    if (!found) return;
    try {
        const includeAudio = req.query.audio === '1';
        const files = [];
        (function walk(dir, rel) {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const childRel = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) walk(path.join(dir, e.name), childRel);
                else if (e.isFile() && (includeAudio || !SYNC_AUDIO_RE.test(e.name))) {
                    files.push({ path: childRel, size: fs.statSync(path.join(dir, e.name)).size });
                }
            }
        })(found.bookPath, '');
        const record = { ...found.book };
        delete record.trashedAt;
        delete record.ownerId;   // it becomes the importer's own copy
        res.json({ id: found.book.id, record, files, totalBytes: files.reduce((n, f) => n + f.size, 0) });
    } catch (err) {
        console.error('Sync-manifest failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/books/:id/sync-file', (req, res) => {
    const found = syncBook(req, res);
    if (!found) return;
    const file = path.resolve(found.bookPath, String(req.query.path || ''));
    if (!file.startsWith(found.bookPath + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        return res.status(404).json({ error: 'File not found' });
    }
    res.sendFile(file, { dotfiles: 'allow' }, (err) => {
        if (err && !res.headersSent) res.status(err.status || 500).json({ error: err.message });
    });
});

// The book folder verbatim, rooted at the book id, plus its metadata record as
// book.json — what the phone app (and another bookr) unpacks straight into its
// own library. Audio is left out unless asked for; it dwarfs everything else.
function sendSyncZip(book, includeAudio, res) {
    const bookPath = path.join(LIBRARY_PATH, book.id);
    if (!fs.existsSync(bookPath)) return res.status(404).json({ error: 'Book folder missing' });
    try {
        const AdmZip = require('adm-zip');
        const zip = new AdmZip();
        zip.addLocalFolder(bookPath, book.id, (p) =>
            includeAudio || !/(^|[\\/])audio_\d+\.mp3$/.test(p));
        const record = { ...book };
        delete record.trashedAt;
        delete record.ownerId;   // it becomes the importer's own copy
        zip.addFile('book.json', Buffer.from(JSON.stringify(record, null, 2)));
        const buf = zip.toBuffer();

        res.set('Content-Type', 'application/zip');
        res.set('Content-Disposition', `attachment; filename="${book.id}.zip"`);
        res.send(buf);
    } catch (err) {
        console.error('Sync-zip failed:', err.message);
        if (!res.headersSent) res.status(500).json({ error: err.message });
    }
}

// Publish the export to a GitHub repo + Pages. Token is used, never stored.
app.post('/api/books/:id/export/github', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    let destDir;
    try {
        const { deployToGitHub } = require('./utils/bookDeploy');
        const built = buildExport(book, req.body);
        destDir = built.destDir;
        const result = await deployToGitHub({
            dir: destDir,
            token: (req.body.token || '').toString().trim(),
            repo: (req.body.repo || slugify(book.title || book.id)).toString().trim(),
            privateRepo: !!req.body.privateRepo
        });
        res.json({ ...result, ...built.summary });
    } catch (err) {
        console.error('GitHub publish failed:', err.message);
        if (!res.headersSent) res.status(500).json({ error: err.message });
    } finally {
        if (destDir) fs.rmSync(destDir, { recursive: true, force: true });
    }
});

// Publish the export to a VPS over SSH (rsync). Uses the server's SSH key.
app.post('/api/books/:id/export/vps', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    let destDir;
    try {
        const { deployToVps } = require('./utils/bookDeploy');
        const built = buildExport(book, req.body);
        destDir = built.destDir;
        const result = deployToVps({
            dir: destDir,
            host: (req.body.host || '').toString().trim(),
            user: (req.body.user || '').toString().trim(),
            remotePath: (req.body.remotePath || '').toString().trim(),
            port: parseInt(req.body.port, 10) || 22,
            baseUrl: (req.body.baseUrl || '').toString().trim()
        });
        res.json({ ...result, ...built.summary });
    } catch (err) {
        console.error('VPS publish failed:', err.message);
        if (!res.headersSent) res.status(500).json({ error: err.message });
    } finally {
        if (destDir) fs.rmSync(destDir, { recursive: true, force: true });
    }
});

// What a share would contain, without building the whole thing
app.get('/api/books/:id/export/preview', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const chaptersDir = path.join(LIBRARY_PATH, book.id, 'chapters');
    let chapters = 0, withAudio = 0, audioBytes = 0;
    // Per-mode coverage: how many chapters already have audio in each flavour.
    // 'single' and 'quote' share the single slot, so they're counted by the
    // slot's stored audioMode.
    const coverage = { single: 0, quote: 0, multivoice: 0 };
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(LIBRARY_PATH, book.id, 'chapters.json'), 'utf-8'));
        const list = Array.isArray(meta) ? meta : meta.chapters || [];
        chapters = list.length;
        for (let i = 0; i < chapters; i++) {
            let counted = false;
            for (const f of [`audio_${i}_multivoice.mp3`, `audio_${i}.mp3`]) {
                const p = path.join(chaptersDir, f);
                if (fs.existsSync(p) && !counted) { withAudio++; audioBytes += fs.statSync(p).size; counted = true; }
            }
            if (fs.existsSync(path.join(chaptersDir, `audio_${i}_multivoice.mp3`))) coverage.multivoice++;
            const singleTs = path.join(chaptersDir, `audio_${i}_timestamps.json`);
            if (fs.existsSync(path.join(chaptersDir, `audio_${i}.mp3`)) && fs.existsSync(singleTs)) {
                try {
                    const d = JSON.parse(fs.readFileSync(singleTs, 'utf-8'));
                    const m = d.audioMode || (d.multiVoice ? 'multivoice' : 'single');
                    if (m === 'quote') coverage.quote++; else coverage.single++;
                } catch { coverage.single++; }
            }
        }
    } catch { /* leave the zeroes */ }

    res.json({ chapters, withAudio, audioBytes, coverage });
});

// ---- Web image search for character avatars (manually triggered) --------
// DuckDuckGo's image endpoint needs a "vqd" token scraped from the HTML
// search page first, then serves JSON from i.js.
const DDG_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';

app.get('/api/imagesearch', async (req, res) => {
    const query = (req.query.q || '').toString().trim();
    if (!query) {
        return res.status(400).json({ error: 'Missing query' });
    }
    try {
        const page = await fetch(
            `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`,
            { headers: { 'User-Agent': DDG_UA } });
        if (!page.ok) {
            return res.status(502).json({ error: `Image search failed (${page.status})` });
        }
        const vqd = (await page.text()).match(/vqd=["']?([\d-]+)["'&]/);
        if (!vqd) {
            return res.status(502).json({ error: 'Image search token not found' });
        }

        const api = await fetch(
            `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}` +
            `&vqd=${vqd[1]}&f=,,,&p=1`,
            { headers: { 'User-Agent': DDG_UA, 'Referer': 'https://duckduckgo.com/' } });
        if (!api.ok) {
            return res.status(502).json({ error: `Image search failed (${api.status})` });
        }

        const data = await api.json();
        const images = (data.results || []).slice(0, 40).map(r => ({
            image: r.image,
            thumbnail: r.thumbnail,
            title: r.title || '',
            source: r.url || '',
            width: r.width,
            height: r.height
        })).filter(r => r.image && r.thumbnail);

        res.json({ query, images, count: images.length });
    } catch (err) {
        console.error('Image search error:', err.message);
        res.status(502).json({ error: 'Image search failed' });
    }
});

// Proxy a remote thumbnail so the results grid isn't blocked by hotlink
// protection or mixed-content rules. Images only, size-capped.
app.get('/api/imageproxy', async (req, res) => {
    const url = (req.query.url || '').toString();
    if (!/^https:\/\//i.test(url)) {
        return res.status(400).send('https URL required');
    }
    try {
        const r = await fetch(url, { headers: { 'User-Agent': DDG_UA, 'Referer': 'https://duckduckgo.com/' } });
        const type = r.headers.get('content-type') || '';
        if (!r.ok || !type.startsWith('image/')) {
            return res.status(502).send('Not an image');
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 8 * 1024 * 1024) return res.status(413).send('Image too large');
        res.set('Content-Type', type);
        res.set('Cache-Control', 'public, max-age=3600');
        res.send(buf);
    } catch (err) {
        res.status(502).send('Fetch failed');
    }
});

// Save a searched image as a character's avatar.
// Body: { name, url }
app.post('/api/books/:id/characters/avatar/from-url', async (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const name = (req.body?.name || '').trim();
    const url = (req.body?.url || '').toString();
    if (!name || !url) {
        return res.status(400).json({ error: 'Both a character name and an image URL are required' });
    }
    if (!/^https:\/\//i.test(url)) {
        return res.status(400).json({ error: 'Image URL must be https' });
    }
    try {
        const r = await fetch(url, { headers: { 'User-Agent': DDG_UA, 'Referer': 'https://duckduckgo.com/' } });
        const type = (r.headers.get('content-type') || '').split(';')[0].trim();
        if (!r.ok) {
            return res.status(502).json({ error: `Could not fetch image (${r.status})` });
        }
        const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[type];
        if (!ext) {
            return res.status(415).json({ error: `Unsupported image type${type ? ' (' + type + ')' : ''}` });
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 5 * 1024 * 1024) {
            return res.status(413).json({ error: 'Image is larger than 5 MB' });
        }

        const bookDir = path.join(LIBRARY_PATH, book.id);
        const avatarsDir = path.join(bookDir, 'avatars');
        fs.mkdirSync(avatarsDir, { recursive: true });
        const fileName = `${sanitize(name).replace(/\s+/g, '_') || 'character'}${ext}`;
        fs.writeFileSync(path.join(avatarsDir, fileName), buf);

        const avatars = readAvatarMap(bookDir);
        avatars[name] = `avatars/${fileName}`;
        writeAvatarMap(bookDir, avatars);

        res.json({
            success: true,
            avatar: `/library/${encodeURIComponent(book.id)}/avatars/${encodeURIComponent(fileName)}`
        });
    } catch (err) {
        console.error('Avatar from URL failed:', err.message);
        res.status(502).json({ error: err.message });
    }
});

// Remove a character's avatar
app.delete('/api/books/:id/characters/avatar', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const name = (req.query.name || '').trim();
    if (!name) {
        return res.status(400).json({ error: 'name query parameter is required' });
    }
    try {
        const bookDir = path.join(LIBRARY_PATH, book.id);
        const avatars = readAvatarMap(bookDir);
        const rel = avatars[name];
        if (rel) {
            try { fs.unlinkSync(path.join(bookDir, rel)); } catch {}
            delete avatars[name];
            writeAvatarMap(bookDir, avatars);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Generate a random SVG avatar for a character, styled by gender/ageBand.
// Body: { name, gender?, ageBand? }. Overwrites any existing avatar.
app.post('/api/books/:id/characters/avatar/generate', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }
    const name = (req.body?.name || '').trim();
    if (!name) {
        return res.status(400).json({ error: 'Character name is required' });
    }
    try {
        const { generateAvatar } = require('./utils/avatarGenerator');
        const svg = generateAvatar({
            // random seed per call so "regenerate" gives a new tile colour
            seed: `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
            name,
            gender: req.body?.gender || 'unknown',
            ageBand: req.body?.ageBand || 'adult',
            style: req.body?.style || ''
        });

        const bookDir = path.join(LIBRARY_PATH, book.id);
        const avatarsDir = path.join(bookDir, 'avatars');
        fs.mkdirSync(avatarsDir, { recursive: true });

        const avatars = readAvatarMap(bookDir);
        // Remove a previous generated/uploaded file if it exists
        if (avatars[name]) {
            try { fs.unlinkSync(path.join(bookDir, avatars[name])); } catch {}
        }
        const rel = `avatars/${createSlug(name) || 'char'}_${Date.now()}.svg`;
        fs.writeFileSync(path.join(bookDir, rel), svg);
        avatars[name] = rel;
        writeAvatarMap(bookDir, avatars);

        res.json({ success: true, avatar: `/library/${encodeURIComponent(book.id)}/${rel}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all images from a book
app.get('/api/books/:id/images', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const chaptersPath = path.join(LIBRARY_PATH, book.id, 'chapters');
    const chaptersJsonPath = path.join(LIBRARY_PATH, book.id, 'chapters.json');

    if (!fs.existsSync(chaptersJsonPath)) {
        return res.json({ images: [] });
    }

    const chapters = JSON.parse(fs.readFileSync(chaptersJsonPath, 'utf-8'));
    const images = [];

    // Scan each chapter for images
    for (let i = 0; i < chapters.length; i++) {
        const chapterFile = path.join(chaptersPath, `chapter_${i}.html`);
        if (!fs.existsSync(chapterFile)) continue;

        const content = fs.readFileSync(chapterFile, 'utf-8');

        // Find <img> tags
        const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
        let match;
        while ((match = imgRegex.exec(content)) !== null) {
            const src = match[1];
            // Get alt text if available
            const altMatch = match[0].match(/alt=["']([^"']*)["']/i);
            const alt = altMatch ? altMatch[1] : '';

            // Find nearby sentence for position
            const position = content.indexOf(match[0]);
            const sentenceMatch = content.substring(0, position).match(/data-sentence="(\d+)"/g);
            const nearestSentence = sentenceMatch ? parseInt(sentenceMatch[sentenceMatch.length - 1].match(/\d+/)[0]) : 0;

            images.push({
                chapterIndex: i,
                chapterTitle: chapters[i].title || `Chapter ${i + 1}`,
                src: resolveBookAssetUrl(book.id, chapters[i].href, src)
                    || (src.startsWith('/') || src.startsWith('http') ? src : `/library/${book.id}/${src}`),
                alt,
                sentenceIndex: nearestSentence,
                type: 'img'
            });
        }

        // Find SVG images with xlink:href
        const svgRegex = /<image[^>]+xlink:href=["']([^"']+)["'][^>]*>/gi;
        while ((match = svgRegex.exec(content)) !== null) {
            const src = match[1];
            const position = content.indexOf(match[0]);
            const sentenceMatch = content.substring(0, position).match(/data-sentence="(\d+)"/g);
            const nearestSentence = sentenceMatch ? parseInt(sentenceMatch[sentenceMatch.length - 1].match(/\d+/)[0]) : 0;

            images.push({
                chapterIndex: i,
                chapterTitle: chapters[i].title || `Chapter ${i + 1}`,
                src: resolveBookAssetUrl(book.id, chapters[i].href, src)
                    || (src.startsWith('/') || src.startsWith('http') ? src : `/library/${book.id}/${src}`),
                alt: '',
                sentenceIndex: nearestSentence,
                type: 'svg'
            });
        }

        // Find background-image in style attributes
        const bgRegex = /background-image:\s*url\(["']?([^"')]+)["']?\)/gi;
        while ((match = bgRegex.exec(content)) !== null) {
            const src = match[1];
            const position = content.indexOf(match[0]);
            const sentenceMatch = content.substring(0, position).match(/data-sentence="(\d+)"/g);
            const nearestSentence = sentenceMatch ? parseInt(sentenceMatch[sentenceMatch.length - 1].match(/\d+/)[0]) : 0;

            images.push({
                chapterIndex: i,
                chapterTitle: chapters[i].title || `Chapter ${i + 1}`,
                src: resolveBookAssetUrl(book.id, chapters[i].href, src)
                    || (src.startsWith('/') || src.startsWith('http') ? src : `/library/${book.id}/${src}`),
                alt: '',
                sentenceIndex: nearestSentence,
                type: 'background'
            });
        }
    }

    // Also check for standalone image files in the book directory
    const bookDir = path.join(LIBRARY_PATH, book.id);
    const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];

    // Check images subdirectory
    const imagesDir = path.join(bookDir, 'images');
    if (fs.existsSync(imagesDir)) {
        const files = fs.readdirSync(imagesDir);
        for (const file of files) {
            const ext = path.extname(file).toLowerCase();
            if (imageExtensions.includes(ext)) {
                // Check if this image is already found in chapters
                const imgPath = `images/${file}`;
                const alreadyFound = images.some(img => img.src.includes(imgPath));
                if (!alreadyFound) {
                    images.push({
                        chapterIndex: -1,
                        chapterTitle: 'Standalone',
                        src: `/library/${book.id}/images/${file}`,
                        alt: file,
                        sentenceIndex: 0,
                        type: 'file'
                    });
                }
            }
        }
    }

    // Add cover image if exists
    const coverPath = path.join(bookDir, 'cover.jpg');
    if (fs.existsSync(coverPath)) {
        const hasCover = images.some(img => img.src.includes('cover.jpg'));
        if (!hasCover) {
            images.unshift({
                chapterIndex: -1,
                chapterTitle: 'Cover',
                src: `/library/${book.id}/cover.jpg`,
                alt: 'Cover',
                sentenceIndex: 0,
                type: 'cover'
            });
        }
    }

    res.json({ images, count: images.length });
});

// Web search proxy for the reader's web-search panel. DuckDuckGo forbids
// being iframed (frame-ancestors 'self'), so fetch the Lite version here
// and return parsed results as JSON.
app.get('/api/websearch', async (req, res) => {
    const query = (req.query.q || '').toString().trim();
    if (!query) {
        return res.status(400).json({ error: 'Missing query' });
    }

    try {
        const resp = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0'
            }
        });
        if (!resp.ok) {
            return res.status(502).json({ error: `Search failed (${resp.status})` });
        }

        const $ = cheerio.load(await resp.text());
        const results = [];
        // Lite lays results out as table rows: a title-link row followed by a
        // snippet row. Result links redirect via duckduckgo.com/l/?uddg=<url>.
        $('a.result-link').each((i, el) => {
            const link = $(el);
            let url = link.attr('href') || '';
            const uddg = url.match(/uddg=([^&]+)/);
            if (uddg) {
                url = decodeURIComponent(uddg[1]);
            } else if (url.startsWith('//')) {
                url = 'https:' + url;
            }
            const snippet = link.closest('tr').next('tr').find('.result-snippet').text().trim();
            results.push({ title: link.text().trim(), url, snippet });
        });

        res.json({ query, results });
    } catch (err) {
        console.error('Web search error:', err.message);
        res.status(502).json({ error: 'Search failed' });
    }
});

// Get proper nouns for a book — the People & Places panel. Built from the
// chapter sentences on first request and cached in proper-nouns.json; rebuilt
// when chapters.json is newer (a re-import) or on ?refresh=1.
app.get('/api/books/:id/proper-nouns', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    try {
        const { loadOrBuildProperNouns } = require('./utils/post-processing/buildProperNouns');
        res.json(loadOrBuildProperNouns(path.join(LIBRARY_PATH, book.id), { force: !!req.query.refresh }));
    } catch (err) {
        console.error('Error building proper nouns:', err);
        res.json({ nouns: [], chapterNouns: [], summary: { totalNouns: 0 } });
    }
});

// Capitalized terms — top capitalized words / acronyms / 2- and 3-word
// phrases, scanned by utils/post-processing/capitalizedTerms.js. GET serves
// the cached file; POST …/scan (re)runs the scan, so the Key Terms rail's
// Scan button works without a terminal.
app.get('/api/books/:id/capitalized-terms', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const termsFile = path.join(LIBRARY_PATH, book.id, 'capitalized-terms.json');
    if (!fs.existsSync(termsFile)) {
        return res.json({ scanned: false, words: [], acronyms: [], twoWord: [], threeWord: [] });
    }
    try {
        res.json({ scanned: true, ...JSON.parse(fs.readFileSync(termsFile, 'utf-8')) });
    } catch (err) {
        console.error('Error reading capitalized terms:', err);
        res.json({ scanned: false, words: [], acronyms: [], twoWord: [], threeWord: [] });
    }
});

app.post('/api/books/:id/capitalized-terms/scan', (req, res) => {
    const book = findBook(req.params.id);
    if (!book) return res.status(404).json({ error: 'Book not found' });
    try {
        const { scanBook } = require('./utils/post-processing/capitalizedTerms');
        const result = scanBook(path.join(LIBRARY_PATH, book.id));
        res.json({ scanned: true, ...result });
    } catch (err) {
        console.error('Capitalized-terms scan failed:', err);
        res.status(500).json({ error: err.message });
    }
});

// Move book to trash (soft delete)
app.delete('/api/books/:id', (req, res) => {
    // Look the book up inside the same metadata object that gets saved —
    // findBook() loads its own copy, so mutating its result is never persisted
    const found = findBook(req.params.id);
    const metadata = getMetadata();
    const book = found && metadata.books.find(b => b.id === found.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    // Move directory to trash
    const bookPath = path.join(LIBRARY_PATH, book.id);
    const trashPath = path.join(TRASH_PATH, book.id);

    if (fs.existsSync(bookPath)) {
        // Remove existing trash copy if any
        if (fs.existsSync(trashPath)) {
            fs.rmSync(trashPath, { recursive: true });
        }
        fs.renameSync(bookPath, trashPath);
    }

    // Mark as trashed in metadata
    book.trashedAt = new Date().toISOString();
    saveMetadata(metadata);

    res.json({ success: true });
});

// Get trashed books
app.get('/api/trash', (req, res) => {
    const metadata = getMetadata();
    const trashedBooks = metadata.books
        .filter(b => b.trashedAt)
        .sort((a, b) => new Date(b.trashedAt) - new Date(a.trashedAt));
    res.json(trashedBooks);
});

// Restore book from trash
app.post('/api/trash/:id/restore', (req, res) => {
    const metadata = getMetadata();
    const book = metadata.books.find(b => b.id === req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    if (!book.trashedAt) {
        return res.status(400).json({ error: 'Book is not in trash' });
    }

    // Move directory back from trash
    const trashPath = path.join(TRASH_PATH, book.id);
    const bookPath = path.join(LIBRARY_PATH, book.id);

    if (fs.existsSync(trashPath)) {
        fs.renameSync(trashPath, bookPath);
    }

    // Remove trashed timestamp
    delete book.trashedAt;
    saveMetadata(metadata);

    res.json({ success: true, book });
});

// Permanently delete from trash
app.delete('/api/trash/:id', (req, res) => {
    const metadata = getMetadata();
    const index = metadata.books.findIndex(b => b.id === req.params.id);

    if (index === -1) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const book = metadata.books[index];

    if (!book.trashedAt) {
        return res.status(400).json({ error: 'Book is not in trash. Use DELETE /api/books/:id to move to trash first.' });
    }

    // Permanently remove directory from trash
    const trashPath = path.join(TRASH_PATH, book.id);
    if (fs.existsSync(trashPath)) {
        fs.rmSync(trashPath, { recursive: true });
    }

    // Remove from metadata
    metadata.books.splice(index, 1);
    saveMetadata(metadata);

    res.json({ success: true });
});

// Empty trash (permanently delete all trashed books)
app.delete('/api/trash', (req, res) => {
    const metadata = getMetadata();
    const trashedBooks = metadata.books.filter(b => b.trashedAt);

    // Remove all trashed book directories
    for (const book of trashedBooks) {
        const trashPath = path.join(TRASH_PATH, book.id);
        if (fs.existsSync(trashPath)) {
            fs.rmSync(trashPath, { recursive: true });
        }
    }

    // Remove from metadata
    metadata.books = metadata.books.filter(b => !b.trashedAt);
    saveMetadata(metadata);

    res.json({ success: true, deleted: trashedBooks.length });
});

// Open book folder in file manager (localhost only)
app.post('/api/books/:id/open-folder', (req, res) => {
    // Only allow on localhost
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        return res.status(403).json({ error: 'Only available on localhost' });
    }

    // Indexed books resolve via findBook; orphan folders (on disk but not in
    // the index, e.g. from failed imports) are allowed by exact folder name.
    const book = findBook(req.params.id);
    let dirName = book ? book.id : req.params.id;
    if (!book && (dirName.includes('/') || dirName.includes('..'))) {
        return res.status(400).json({ error: 'Invalid folder name' });
    }

    const bookPath = path.join(LIBRARY_PATH, dirName);
    if (!fs.existsSync(bookPath)) {
        return res.status(404).json({ error: 'Book folder not found' });
    }

    spawn('xdg-open', [bookPath], { detached: true, stdio: 'ignore' }).unref();

    res.json({ success: true });
});

// Graceful handoff (localhost only): a newly launched instance POSTs here to
// ask this one to exit, so a restart never needs pkill/fuser. We answer first,
// then exit on the next tick so the reply flushes and the port frees.
// ---- Phone remote relay (the BookrRemoteControl project) -----------------
// The relay is a separate server on its own port, started and stopped through
// its own startup-ui.sh. When it is down the phone remote simply cannot be
// reached, and the reader tab is the one thing still running that can say so
// and put it back — hence these two routes. Localhost only: restarting a
// process is not something a LAN visitor gets to do.

const REMOTE_DIR = process.env.REMOTE_DIR || path.join(os.homedir(), 'dev/Productivity/BookrRemoteControl');
const REMOTE_LAUNCHER = path.join(REMOTE_DIR, 'startup-ui.sh');

// The port lives in the project's startup-ui.notes.md, which is the machine-read
// source of truth for it; 17674 is what that file says today.
function remotePort() {
    try {
        const notes = fs.readFileSync(path.join(REMOTE_DIR, 'startup-ui.notes.md'), 'utf-8');
        const match = notes.match(/^PORT:\s*(\d+)/m);
        if (match) return Number(match[1]);
    } catch { /* fall through to the default */ }
    return 17674;
}

function remoteHealth(timeoutMs = 1200) {
    const port = remotePort();
    return new Promise((resolve) => {
        const req = http.request({ host: '127.0.0.1', port, path: '/health', method: 'GET', timeout: timeoutMs }, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                try { resolve({ up: res.statusCode === 200, port, health: JSON.parse(body) }); }
                catch { resolve({ up: false, port }); }
            });
        });
        req.on('error', () => resolve({ up: false, port }));
        req.on('timeout', () => { req.destroy(); resolve({ up: false, port }); });
        req.end();
    });
}

function localOnly(req, res) {
    if (req.hostname === 'localhost' || req.hostname === '127.0.0.1') return true;
    res.status(403).json({ error: 'Only available on localhost' });
    return false;
}

app.get('/api/remote-control/status', async (req, res) => {
    if (!localOnly(req, res)) return;
    const state = await remoteHealth();
    res.json({ ...state, installed: fs.existsSync(REMOTE_LAUNCHER), dir: REMOTE_DIR });
});

// Start the relay, or restart a wedged one. The launcher is idempotent and
// waits for /health itself, so the answer here is the settled state.
app.post('/api/remote-control/restart', (req, res) => {
    if (!localOnly(req, res)) return;
    if (!fs.existsSync(REMOTE_LAUNCHER)) {
        return res.status(404).json({ error: `no launcher at ${REMOTE_LAUNCHER}` });
    }
    execFile(REMOTE_LAUNCHER, ['-f'], { env: { ...process.env, NO_OPEN: '1' }, timeout: 30000 }, async (err, stdout, stderr) => {
        const state = await remoteHealth();
        if (!state.up) {
            return res.status(502).json({
                ...state,
                error: 'the relay did not come up',
                detail: String(stderr || stdout || (err && err.message) || '').trim().split('\n').slice(-3).join('\n')
            });
        }
        res.json(state);
    });
});

app.post('/api/admin/shutdown', (req, res) => {
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        return res.status(403).json({ error: 'Only available on localhost' });
    }
    res.json({ success: true, message: 'Shutting down to hand off to a new instance' });
    console.log('[shutdown] localhost handoff requested — exiting');
    importQueue.shutdown();
    setTimeout(() => process.exit(0), 100);
});

// Restart one speech service (localhost only) — the transport bar's status lamps.
//   { service: 'tts' }    the TTSServer node process on :4006
//   { service: 'kokoro' } the kokoro-tts Docker container
// Answers at once; the reader polls /tts/api/health?probe=1 until it is back.
const TTS_SERVER_DIR = path.join(__dirname, '..', 'TTSServer');
const TTS_SERVER_PORT = 4006;

// Kokoro runs on the video card or the CPU: two containers of the same
// Kokoro-FastAPI on the same :8880, so the voices are identical and only one
// may run. CPU mode stops the GPU container, which frees the card.
const KOKORO_CONTAINERS = { gpu: 'kokoro-tts', cpu: 'kokoro-tts-cpu' };
const KOKORO_MODE_FILE = path.join(__dirname, 'data', 'kokoro-mode.json');

function dockerRunning(name) {
    try {
        return execSync(`docker inspect -f '{{.State.Running}}' ${name}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true';
    } catch {
        return false;
    }
}

/** The mode now running, else the last one chosen, else gpu. */
function kokoroMode() {
    if (dockerRunning(KOKORO_CONTAINERS.gpu)) return 'gpu';
    if (dockerRunning(KOKORO_CONTAINERS.cpu)) return 'cpu';
    try {
        const m = JSON.parse(fs.readFileSync(KOKORO_MODE_FILE, 'utf8')).mode;
        if (KOKORO_CONTAINERS[m]) return m;
    } catch { /* first run */ }
    return 'gpu';
}

function dockerP(args, timeout = 60000) {
    return new Promise((resolve, reject) => {
        execFile('docker', args, { timeout }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(stdout)));
    });
}

app.get('/api/tts-server/compute', (req, res) => {
    if (!localOnly(req, res)) return;
    res.json({
        mode: kokoroMode(),
        running: { gpu: dockerRunning(KOKORO_CONTAINERS.gpu), cpu: dockerRunning(KOKORO_CONTAINERS.cpu) }
    });
});

app.post('/api/tts-server/compute', async (req, res) => {
    if (!localOnly(req, res)) return;
    const mode = req.body && req.body.mode;
    if (!KOKORO_CONTAINERS[mode]) return res.status(400).json({ error: "mode must be 'gpu' or 'cpu'" });
    const other = mode === 'gpu' ? 'cpu' : 'gpu';
    try {
        // Stop the other first: both want :8880.
        if (dockerRunning(KOKORO_CONTAINERS[other])) await dockerP(['stop', KOKORO_CONTAINERS[other]]);
        // Only the chosen one comes back after a reboot.
        await dockerP(['update', '--restart', 'no', KOKORO_CONTAINERS[other]]).catch(() => {});
        await dockerP(['update', '--restart', 'unless-stopped', KOKORO_CONTAINERS[mode]]).catch(() => {});
        await dockerP(['start', KOKORO_CONTAINERS[mode]]);
        fs.mkdirSync(path.dirname(KOKORO_MODE_FILE), { recursive: true });
        fs.writeFileSync(KOKORO_MODE_FILE, JSON.stringify({ mode }));
        res.json({ success: true, mode });
    } catch (err) {
        res.status(500).json({ error: `Could not switch Kokoro to ${mode.toUpperCase()}: ${err.message}` });
    }
});

function ttsServerPid() {
    // The listener on :4006, but only if it really is this project's TTSServer
    // (never signal a process on cwd-less evidence: a dozen apps here are `node server.js`).
    try {
        const out = execSync(`ss -ltnpH 'sport = :${TTS_SERVER_PORT}'`, { encoding: 'utf8' });
        const m = out.match(/pid=(\d+)/);
        if (!m) return null;
        const pid = Number(m[1]);
        return fs.readlinkSync(`/proc/${pid}/cwd`) === TTS_SERVER_DIR ? pid : -1;
    } catch {
        return null;
    }
}

function spawnTtsServer() {
    const log = fs.openSync(path.join(__dirname, '..', 'tts.log'), 'a');
    const child = spawn('node', ['server.js'], { cwd: TTS_SERVER_DIR, detached: true, stdio: ['ignore', log, log] });
    child.on('error', (err) => console.error('[TTS] Failed to start TTS server:', err.message));
    child.unref();
    fs.closeSync(log);
}

app.post('/api/tts-server/restart', async (req, res) => {
    if (!localOnly(req, res)) return;
    const service = (req.body && req.body.service) || 'tts';
    if (service === 'kokoro') {
        // `docker restart` also starts a stopped container.
        const name = KOKORO_CONTAINERS[kokoroMode()];
        return execFile('docker', ['restart', name], { timeout: 60000 }, (err, stdout, stderr) => {
            if (err) return res.status(500).json({ error: `Could not restart ${name}: ` + String(stderr || err.message).trim() });
            res.json({ success: true, service });
        });
    }
    if (service !== 'tts') return res.status(400).json({ error: `unknown service ${service}` });

    const pid = ttsServerPid();
    if (pid === -1) return res.status(409).json({ error: `:${TTS_SERVER_PORT} is held by something other than TTSServer` });
    if (pid) {
        try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
        for (let i = 0; i < 40 && ttsServerPid() === pid; i++) await new Promise((r) => setTimeout(r, 100));
        if (ttsServerPid() === pid) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    }
    try {
        spawnTtsServer();
        res.json({ success: true, service });
    } catch (err) {
        res.status(500).json({ error: 'Failed to start TTS server: ' + err.message });
    }
});

// Start the TTS server (localhost only) - used by the reader when it is not running
app.post('/api/tts-server/start', (req, res) => {
    const host = req.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
        return res.status(403).json({ error: 'Only available on localhost' });
    }

    const ttsServerDir = path.join(__dirname, '..', 'TTSServer');
    const ttsServerEntry = path.join(ttsServerDir, 'server.js');
    if (!fs.existsSync(ttsServerEntry)) {
        return res.status(404).json({ error: 'TTS server not found at ' + ttsServerDir });
    }

    try {
        // Detach so the TTS server keeps running independently of this process.
        const child = spawn('node', ['server.js'], {
            cwd: ttsServerDir,
            detached: true,
            stdio: 'ignore'
        });
        child.on('error', (err) => {
            console.error('[TTS] Failed to start TTS server:', err.message);
        });
        child.unref();

        // Kokoro voices come from a separate Docker container; start it too.
        // Harmless if it is already running or Docker is not installed.
        const kokoro = KOKORO_CONTAINERS[kokoroMode()];
        execFile('docker', ['start', kokoro], (err) => {
            if (err) console.error(`[TTS] Could not start ${kokoro}:`, err.message);
        });

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Failed to start TTS server: ' + err.message });
    }
});

// Test API - get conversion verification data
app.get('/api/test', (req, res) => {
    const metadata = getMetadata();
    const results = metadata.books.map(book => {
        // Load TOC
        const tocPath = path.join(LIBRARY_PATH, book.id, 'toc.json');
        let toc = [];
        if (fs.existsSync(tocPath)) {
            try {
                toc = JSON.parse(fs.readFileSync(tocPath, 'utf-8'));
            } catch {}
        }

        // Load chapters info
        const chaptersPath = path.join(LIBRARY_PATH, book.id, 'chapters.json');
        let chapters = [];
        if (fs.existsSync(chaptersPath)) {
            try {
                chapters = JSON.parse(fs.readFileSync(chaptersPath, 'utf-8'));
            } catch {}
        }

        // Helper to get chapter info for a TOC index
        const getChapterInfo = (tocIndex, screenshotName) => {
            if (tocIndex < 0 || tocIndex >= toc.length) return null;
            const tocItem = toc[tocIndex];

            // Extract page number from TOC href (e.g., "#page-23" -> 23)
            let pageNum = null;
            if (tocItem?.href) {
                const pageMatch = tocItem.href.match(/#page-(-?\d+)/);
                if (pageMatch) {
                    pageNum = parseInt(pageMatch[1]);
                }
            }

            // Find the chapter containing this page number
            let chapterIndex = 0;
            if (pageNum && pageNum > 0 && chapters.length > 0) {
                for (let i = 0; i < chapters.length; i++) {
                    const ch = chapters[i];
                    if (ch.startPage && ch.endPage) {
                        if (pageNum >= ch.startPage && pageNum <= ch.endPage) {
                            chapterIndex = i;
                            break;
                        }
                    }
                }
            }

            const chapterFile = `chapter_${chapterIndex}.html`;
            const chapterFilePath = path.join(LIBRARY_PATH, book.id, 'chapters', chapterFile);
            const absolutePath = path.resolve(chapterFilePath);

            // Check for screenshot (PDF only)
            let screenshotUrl = null;
            if (screenshotName) {
                const screenshotPath = path.join(LIBRARY_PATH, book.id, `${screenshotName}.jpg`);
                if (fs.existsSync(screenshotPath)) {
                    screenshotUrl = `/library/${book.id}/${screenshotName}.jpg`;
                }
            }

            if (fs.existsSync(chapterFilePath)) {
                return {
                    title: tocItem?.title || `Chapter ${chapterIndex + 1}`,
                    iframeSrc: `/library/${book.id}/chapters/${chapterFile}`,
                    filePath: absolutePath,
                    screenshotUrl,
                    pageNum,
                    chapterPages: chapters[chapterIndex] ? `${chapters[chapterIndex].startPage}-${chapters[chapterIndex].endPage}` : null
                };
            }
            return null;
        };

        // Check for TOC page screenshot (PDF only)
        let tocScreenshotUrl = null;
        const tocScreenshotPath = path.join(LIBRARY_PATH, book.id, 'screenshot_toc.jpg');
        if (fs.existsSync(tocScreenshotPath)) {
            tocScreenshotUrl = `/library/${book.id}/screenshot_toc.jpg`;
        }

        // Load first chapter content sample
        const chapterPath = path.join(LIBRARY_PATH, book.id, 'chapters', 'chapter_0.html');
        let firstChapterPreview = '';
        if (fs.existsSync(chapterPath)) {
            try {
                const content = fs.readFileSync(chapterPath, 'utf-8');
                // Extract first 200 chars of text
                const textMatch = content.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
                if (textMatch) {
                    firstChapterPreview = textMatch[1]
                        .replace(/<[^>]+>/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim()
                        .substring(0, 200);
                }
            } catch {}
        }

        // Get original file path
        const originalFilePath = path.resolve(path.join(LIBRARY_PATH, book.id, book.originalFilename));
        const originalFileUrl = `/library/${book.id}/${encodeURIComponent(book.originalFilename)}`;

        // Check for cover image
        let coverUrl = null;
        const coverPath = path.join(LIBRARY_PATH, book.id, 'cover.jpg');
        if (fs.existsSync(coverPath)) {
            coverUrl = `/library/${book.id}/cover.jpg`;
        }

        // Load metadata from metadata.json if exists (for older books)
        let bookMetadata = {};
        const metadataJsonPath = path.join(LIBRARY_PATH, book.id, 'metadata.json');
        if (fs.existsSync(metadataJsonPath)) {
            try {
                bookMetadata = JSON.parse(fs.readFileSync(metadataJsonPath, 'utf-8'));
            } catch {}
        }

        // Merge metadata from book record and metadata.json
        const author = book.author || bookMetadata.author || null;
        const isbn = book.isbn || bookMetadata.isbn || null;
        const publishDate = book.publishDate || bookMetadata.publishDate || null;
        const publisher = book.publisher || bookMetadata.publisher || null;
        const fileCreated = book.fileCreated || bookMetadata.fileCreated || null;
        const fileModified = book.fileModified || bookMetadata.fileModified || null;

        return {
            id: book.id,
            slug: createSlug(book.id),
            title: book.title,
            author,
            isbn,
            publishDate,
            publisher,
            fileCreated,
            fileModified,
            type: book.type,
            converter: book.converter || bookMetadata.converter || null,
            coverUrl,
            tocCount: toc.length,
            tocFirst: toc[0]?.title || '(none)',
            tocThird: toc[2]?.title || '(none)',
            tocLast: toc[toc.length - 1]?.title || '(none)',
            top10Toc: toc.slice(0, 10).map(t => t.title),
            firstChapterPreview,
            // Original file info
            originalFilename: book.originalFilename,
            originalFileUrl,
            originalFilePath,
            // New fields for iframe/download
            tocScreenshotUrl,
            firstChapter: getChapterInfo(0, 'screenshot_toc1'),
            thirdChapter: getChapterInfo(2, 'screenshot_toc3'),
            lastChapter: toc.length > 0 ? getChapterInfo(toc.length - 1, 'screenshot_toc_last') : null
        };
    });
    res.json(results);
});

// ---- Repair: code listings the player cannot see (the /fix page) ----
// `pre` joined the sentence processor's text containers long after the first
// books were imported, so a book stored before that has code listings with no
// [data-sentence] wrappers inside them. The player only ever walks sentence
// elements, so those lines are silently unreadable — no speech, and nothing
// for "Skip code" to skip. Re-running the processor over the stored chapters
// puts the wrappers in. Localhost only: it rewrites files under library/.
const reprocessSentences = require('./utils/reprocess-sentences');
const { nestNumberedChapters } = require('./utils/toc-nesting');

// One repair at a time — two runs over the same chapters would race on the
// files and on chapters.json.
let fixRunning = false;

// Books this user may repair, as { book, dir } pairs.
function fixableBooks(req) {
    return getMetadata().books
        .filter(b => !b.trashedAt && canSeeBook(b, req) && canEditBook(b, req))
        .map(b => ({ book: b, dir: path.join(LIBRARY_PATH, b.id) }))
        .filter(x => fs.existsSync(path.join(x.dir, 'chapters.json')));
}

const fixRow = (book, seen) => ({
    id: book.id,
    title: book.title || book.id,
    author: book.author || '',
    type: book.type || '',
    preBlocks: seen.preBlocks,
    preUnwrapped: seen.preUnwrapped,
    chapters: seen.chapters.length
});

// What is wrong, and with which books. Safe to call at any time: it only reads.
app.get('/api/fix/code-sentences', (req, res) => {
    if (!localhostOnly(req, res, 'Library repairs')) return;
    const affected = [];
    let scanned = 0;
    for (const { book, dir } of fixableBooks(req)) {
        const seen = reprocessSentences.inspectBook(dir);
        scanned++;
        if (seen.affected) affected.push(fixRow(book, seen));
    }
    affected.sort((a, b) => b.preUnwrapped - a.preUnwrapped);
    res.json({ scanned, affected, running: fixRunning });
});

// Repair one book, or every affected book when no id is given. Idempotent:
// a book whose listings already carry sentences is skipped, so re-running
// changes nothing and the second run reports `fixed: []`.
function runFix(req, res, bookId) {
    if (!localhostOnly(req, res, 'Library repairs')) return;
    if (fixRunning) return res.status(409).json({ error: 'A repair is already running' });

    let targets = fixableBooks(req);
    if (bookId) {
        const ref = findBook(bookId);
        targets = ref ? targets.filter(x => x.book.id === ref.id) : [];
        if (!targets.length) return res.status(404).json({ error: 'Book not found' });
    }

    fixRunning = true;
    const fixed = [];
    const skipped = [];
    const failed = [];
    try {
        for (const { book, dir } of targets) {
            const seen = reprocessSentences.inspectBook(dir);
            if (!seen.affected) { skipped.push({ id: book.id, title: book.title || book.id }); continue; }
            try {
                const result = reprocessSentences.reprocessBook(dir, { write: true });
                reprocessSentences.updateTotalSentences(dir, result.after);
                fixed.push({ id: book.id, title: book.title || book.id,
                             chaptersChanged: result.changed,
                             before: result.before, after: result.after,
                             listings: seen.preUnwrapped });
            } catch (err) {
                failed.push({ id: book.id, title: book.title || book.id, error: err.message });
            }
        }
    } finally {
        fixRunning = false;
    }
    res.json({ fixed, skipped, failed });
}

app.post('/api/fix/code-sentences', (req, res) => runFix(req, res, null));
app.post('/api/fix/code-sentences/:bookId', (req, res) => runFix(req, res, req.params.bookId));

// Re-import one book: run the (current) sentence processor over its stored
// chapters again, whatever state they are in — the reader's Tools → Re-import
// button, for picking up a processor fix on a book already on the shelf.
// Unlike the /fix repair this is not conditional on anything looking wrong.
// Every user's notes, bookmarks, Things to Remember and reading position
// for the book are carried across the renumbering by matching sentence
// text (utils/reprocess-sentences.js). Body may carry the caller's current
// { chapterIndex, sentenceIndex } (place in chapter); the reply says where
// that is now, so the reader can land back on the same line.
app.post('/api/books/:bookId/reimport', (req, res) => {
    if (!localhostOnly(req, res, 'Re-importing a book')) return;
    const book = findBook(req.params.bookId);
    if (!book || book.trashedAt || !canSeeBook(book, req)) return res.status(404).json({ error: 'Book not found' });
    if (!canEditBook(book, req)) return res.status(403).json({ error: 'Not your book' });
    const dir = path.join(LIBRARY_PATH, book.id);
    if (!fs.existsSync(path.join(dir, 'chapters.json'))) return res.status(400).json({ error: 'Book has no chapters to reprocess' });
    if (fixRunning) return res.status(409).json({ error: 'A repair is already running' });

    fixRunning = true;
    try {
        const before = reprocessSentences.readSentenceFiles(dir);
        const result = reprocessSentences.reprocessBook(dir, { write: true });
        reprocessSentences.updateTotalSentences(dir, result.after);
        const after = reprocessSentences.readSentenceFiles(dir);
        const remap = reprocessSentences.buildRemapper(before, after);
        // Chapters whose numbering did not change keep their entries as they
        // are: a text match can only be as good as an unchanged number.
        const unchanged = new Set(Object.keys(after).filter(ch =>
            JSON.stringify((before[ch] || []).map(s => [s.index, s.text])) ===
            JSON.stringify((after[ch] || []).map(s => [s.index, s.text]))));
        const isCurrent = (e) => unchanged.has(String(e.chapterIndex));

        // A PDF outline stored flat (chapter numbers as their own entries)
        // is folded under its chapters, the way a fresh import now does it.
        let tocNested = false;
        const tocFile = path.join(dir, 'toc.json');
        if (fs.existsSync(tocFile)) {
            try {
                const toc = JSON.parse(fs.readFileSync(tocFile, 'utf-8'));
                const nested = nestNumberedChapters(toc);
                if (JSON.stringify(nested) !== JSON.stringify(toc)) {
                    fs.writeFileSync(tocFile, JSON.stringify(nested, null, 2));
                    tocNested = true;
                }
            } catch (err) { console.warn('[reimport] toc.json not re-nested:', err.message); }
        }

        // Everyone with a record on this book, the machine owner included.
        const userIds = [auth.LOCAL_USER.id, ...auth.getUsers().users.map(u => u.id)];
        const notes = { matched: 0, unmatched: 0, users: 0 };
        for (const uid of userIds) {
            const ud = auth.getUserData(uid);
            let changed = false;
            const rec = ud.bookmarks?.[book.id];
            if (rec) {
                const r = reprocessSentences.remapRecord(rec, remap, { isCurrent });
                notes.matched += r.matched;
                notes.unmatched += r.unmatched;
                if (r.matched) changed = true;
            }
            const pos = ud.positions?.[book.id];
            if (pos && !isCurrent(pos)) {
                const p = reprocessSentences.remapPosition(pos, before, remap);
                if (p !== null && p !== pos.sentenceIndex) { pos.sentenceIndex = p; changed = true; }
            }
            if (changed) { auth.saveUserData(uid, ud); notes.users++; }
        }

        const here = req.body?.position;
        const position = here && Number.isInteger(here.chapterIndex)
            ? { chapterIndex: here.chapterIndex,
                sentenceIndex: isCurrent(here) ? (here.sentenceIndex || 0)
                    : (reprocessSentences.remapPosition(here, before, remap) ?? 0) }
            : null;

        console.log(`[reimport] ${book.id}: ${result.before} => ${result.after} sentences, ` +
                    `${result.changed} chapters changed, notes ${notes.matched} carried / ${notes.unmatched} unmatched`);
        res.json({ success: true, before: result.before, after: result.after,
                   chaptersChanged: result.changed, notes, position, tocNested });
    } catch (err) {
        console.error('[reimport]', err);
        res.status(500).json({ error: err.message });
    } finally {
        fixRunning = false;
    }
});

app.get('/fix', (req, res) => {
    sendSpa(req, res);
});

// ---------- /pdf-pages — inspect and override PDF page rendering ----------
// A pdf2htmlEX import is vector text plus a background raster per page, except
// where the converter dropped a figure: those pages are re-rendered whole from
// the PDF, which fixes the figure but bakes the text into pixels. The detector
// that picks those pages is a heuristic (see utils/converters/rasterize-bg.js),
// so this screen shows its evidence page by page — pdf2htmlEX's own background
// next to a true render — and lets a page be forced either way.
const rasterBg = require('./utils/converters/rasterize-bg');
const PAGE_THUMB_CACHE = path.join(__dirname, 'cache', 'page-thumbs');

function pdfBookPaths(bookId) {
    const book = findBook(bookId);
    if (!book) return { error: 'Book not found', code: 404 };
    const bookDir = path.join(LIBRARY_PATH, book.id);
    const pagesDir = path.join(bookDir, 'pages');
    const chaptersDir = path.join(bookDir, 'chapters');
    if (!fs.existsSync(pagesDir)) return { error: 'Not a pdf2htmlEX book (no pages/)', code: 400 };
    const pdfs = fs.readdirSync(bookDir).filter(f => f.toLowerCase().endsWith('.pdf'));
    if (!pdfs.length) return { error: 'Source PDF is no longer in the book folder', code: 400 };
    let chapters;
    try { chapters = JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters.json'), 'utf-8')); }
    catch { return { error: 'Unreadable chapters.json', code: 500 }; }
    return { book, bookDir, pagesDir, chaptersDir, chapters, pdf: path.join(bookDir, pdfs[0]) };
}

// Books this screen can work on: PDF imports that still have their source PDF.
app.get('/api/pdf-pages/books', (req, res) => {
    const books = getMetadata().books
        .filter(b => (b.converter || '').toLowerCase() === 'pdf2htmlex' && !b.trashedAt)
        .filter(b => canSeeBook(b, req))
        .map(b => ({
            id: b.id,
            title: b.title,
            pageCount: b.pageCount || 0,
            rasterPages: (b.pageImagePages || []).length,
            wholeBook: !!b.pageImageMode
        }))
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    res.json({ books });
});

app.get('/api/pdf-pages/:id', (req, res) => {
    const ctx = pdfBookPaths(req.params.id);
    if (ctx.error) return res.status(ctx.code).json({ error: ctx.error });
    if (!canSeeBook(ctx.book, req)) return res.status(403).json({ error: 'This book is private' });
    let pages;
    try {
        pages = rasterBg.pageReport(ctx.pdf, ctx.pagesDir, ctx.chaptersDir, ctx.chapters);
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
    res.json({
        id: ctx.book.id,
        title: ctx.book.title,
        wholeBook: !!ctx.book.pageImageMode,
        dpi: rasterBg.BG_DPI,
        pages
    });
});

// One page's thumbnail. layer=bg is what pdf2htmlEX drew (the stashed original
// where the page has since been rasterised over); layer=true is poppler's
// render of the same page — the two side by side are the evidence.
app.get('/api/pdf-pages/:id/thumb/:page', (req, res) => {
    const ctx = pdfBookPaths(req.params.id);
    if (ctx.error) return res.status(ctx.code).json({ error: ctx.error });
    if (!canSeeBook(ctx.book, req)) return res.status(403).json({ error: 'This book is private' });
    const page = parseInt(req.params.page, 10);
    const layer = req.query.layer === 'true' ? 'true' : 'bg';
    if (!Number.isInteger(page) || page < 1) return res.status(400).json({ error: 'Bad page' });

    const cacheDir = path.join(PAGE_THUMB_CACHE, ctx.book.id);
    const cached = path.join(cacheDir, `${page}-${layer}.jpg`);
    if (fs.existsSync(cached)) return res.sendFile(cached);
    fs.mkdirSync(cacheDir, { recursive: true });

    try {
        if (layer === 'true') {
            const tmp = fs.mkdtempSync(path.join(cacheDir, '.t-'));
            try {
                // -scale-to-x, not -scale-to: the latter fits the longest side,
                // which leaves a portrait page narrower than the background
                // thumbnail it sits beside.
                execSync(`pdftoppm -jpeg -cropbox -scale-to-x 320 -scale-to-y -1 ` +
                    `-f ${page} -l ${page} "${ctx.pdf}" "${path.join(tmp, 'p')}"`,
                    { stdio: 'pipe' });
                const out = fs.readdirSync(tmp).find(f => f.endsWith('.jpg'));
                if (!out) throw new Error('pdftoppm produced nothing');
                fs.copyFileSync(path.join(tmp, out), cached);
            } finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        } else {
            const bg = rasterBg.buildPageToBgMap(ctx.pagesDir).get(page);
            if (!bg) return res.status(404).json({ error: 'No background for that page' });
            const stash = rasterBg.origPath(ctx.pagesDir, bg);
            const src = fs.existsSync(stash) ? stash : path.join(ctx.pagesDir, bg);
            execSync(`convert "${src}" -background white -alpha remove -alpha off ` +
                `-resize 320x -quality 82 "${cached}"`, { stdio: 'pipe' });
        }
    } catch (e) {
        return res.status(500).json({ error: `Thumbnail failed: ${e.message}` });
    }
    res.sendFile(cached);
});

// Force one page to 'raster' (bake the PDF render in, fixing a dropped figure)
// or back to 'vector' (pdf2htmlEX's background + its crisp text).
app.post('/api/pdf-pages/:id/:page', (req, res) => {
    const ctx = pdfBookPaths(req.params.id);
    if (ctx.error) return res.status(ctx.code).json({ error: ctx.error });
    if (!canSeeBook(ctx.book, req)) return res.status(403).json({ error: 'This book is private' });
    const page = parseInt(req.params.page, 10);
    const mode = req.body?.mode;
    if (!Number.isInteger(page) || page < 1) return res.status(400).json({ error: 'Bad page' });
    if (mode !== 'raster' && mode !== 'vector') {
        return res.status(400).json({ error: "mode must be 'raster' or 'vector'" });
    }
    try {
        if (mode === 'raster') {
            rasterBg.setPageRaster(ctx.pdf, ctx.pagesDir, ctx.chaptersDir, ctx.chapters, page);
        } else {
            rasterBg.setPageVector(ctx.pagesDir, ctx.chaptersDir, ctx.chapters, page);
        }
    } catch (e) {
        return res.status(400).json({ error: e.message });
    }

    // content.html mirrors the first chapter, so refresh it when that chapter
    // is the one that changed.
    const first = ctx.chapters[0];
    if (first && page >= first.startPage && page <= first.endPage) {
        try {
            fs.copyFileSync(path.join(ctx.chaptersDir, first.file),
                path.join(ctx.bookDir, 'content.html'));
        } catch { /* non-fatal */ }
    }

    // The record's page list is what the library and the reader's reload prompt
    // read, so keep it in step with the chapter HTML that just changed.
    const metadata = getMetadata();
    const record = metadata.books.find(b => b.id === ctx.book.id);
    if (record) {
        const modes = rasterBg.readPageModes(ctx.chaptersDir, ctx.chapters);
        const raster = [...modes.entries()].filter(([, m]) => m === 'raster')
            .map(([p]) => p).sort((a, b) => a - b);
        record.pageImagePages = raster;
        record.pageImageMode = modes.size > 0 && raster.length === modes.size;
        saveMetadata(metadata);
    }

    // The page's own thumbnails are now stale.
    for (const layer of ['bg', 'true']) {
        try { fs.unlinkSync(path.join(PAGE_THUMB_CACHE, ctx.book.id, `${page}-${layer}.jpg`)); } catch {}
    }
    // Hand back the page's freshly measured record so the screen can redraw the
    // row with real numbers instead of the ones it had before the change.
    let updated = null;
    try {
        updated = rasterBg.pageReport(ctx.pdf, ctx.pagesDir, ctx.chaptersDir, ctx.chapters)
            .find(r => r.page === page) || null;
    } catch { /* the mode change already succeeded; the row can refresh later */ }
    res.json({ success: true, page, mode, updated });
});

app.get('/pdf-pages', (req, res) => {
    sendSpa(req, res);
});

// Serve pages
app.get('/', (req, res) => {
    sendSpa(req, res);
});

app.get('/library', (req, res) => {
    sendSpa(req, res);
});

// One collection on its own page; the id leads, a slug may follow
app.get('/collection/:id', (req, res) => {
    sendSpa(req, res);
});

app.get('/upload', (req, res) => {
    sendSpa(req, res);
});

app.get('/browse', (req, res) => {
    sendSpa(req, res);
});

// Arrange: the library beside a free board — drag books into groups you place
// and label yourself, with a note on each card.
app.get('/arrange', (req, res) => {
    sendSpa(req, res);
});

app.get('/status', (req, res) => {
    sendSpa(req, res);
});

app.get('/paste', (req, res) => {
    sendSpa(req, res);
});

app.get('/multivoice', (req, res) => {
    sendSpa(req, res);
});

app.get('/help', (req, res) => {
    sendSpa(req, res);
});

// ---------- Android app download (/mobile) ----------
// The APK and its version live in mobile/ (see mobile/README.md): version.json is
// edited by hand to cut a version, releases.json + apk/ are written by the Android
// project's deploy-apk.sh. Everything under /mobile is reachable without a login
// (auth.js OPEN_PREFIXES) so a phone that has nothing installed yet can fetch it;
// mobile.html is therefore self-contained like login.html.
const MOBILE_DIR = path.join(__dirname, 'mobile');
const MOBILE_APK_DIR = path.join(MOBILE_DIR, 'apk');
const APK_NAME_RE = /^bookr-[A-Za-z0-9._-]+\.apk$/;

function readMobileVersion() {
    let version = { version: '', notes: [] };
    let releases = [];
    try { version = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'version.json'), 'utf-8')); } catch {}
    try { releases = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'releases.json'), 'utf-8')).releases || []; } catch {}
    // Only advertise files that are actually on disk
    releases = releases.filter(r => APK_NAME_RE.test(r.file || '') && fs.existsSync(path.join(MOBILE_APK_DIR, r.file)));
    return {
        version: String(version.version || ''),
        notes: Array.isArray(version.notes) ? version.notes : [String(version.notes || '')].filter(Boolean),
        latest: releases[0] || null,
        // A version bumped in version.json but not deployed yet: say so on the page
        pendingDeploy: !!(releases[0] && version.version && releases[0].version !== version.version),
        releases
    };
}

function sendApk(res, file) {
    const full = path.join(MOBILE_APK_DIR, file);
    if (!APK_NAME_RE.test(file) || !fs.existsSync(full)) {
        return res.status(404).json({ error: 'No such APK' });
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(full, file);
}

app.get('/mobile', (req, res) => {
    sendSpa(req, res);
});

app.get('/api/mobile/version', (req, res) => {
    res.json(readMobileVersion());
});

app.get('/mobile/bookr-latest.apk', (req, res) => {
    const { latest } = readMobileVersion();
    if (!latest) return res.status(404).json({ error: 'No APK has been deployed yet' });
    sendApk(res, latest.file);
});

app.get('/mobile/apk/:file', (req, res) => {
    sendApk(res, String(req.params.file || ''));
});

// Voice audition: play demo sentences through every TTS voice, rate/describe
// them, set a gain offset, and nuke the bad ones out of the pickers.
app.get('/audition', (req, res) => {
    sendSpa(req, res);
});

// Every bookmark, note and thing-to-remember across the library on one page
app.get('/bookmarks', (req, res) => {
    sendSpa(req, res);
});

// Every setting on one page, with a description of each
app.get('/settings', (req, res) => {
    sendSpa(req, res);
});

app.get('/reader', (req, res) => {
    sendSpa(req, res);
});

// Reader with book ID in path (converts underscores to spaces for lookup)
app.get('/reader/:id', (req, res) => {
    sendSpa(req, res);
});

app.get('/test', (req, res) => {
    sendSpa(req, res);
});

// Sentence Processing Test API
const SENTENCE_TEST_PATH = path.join(__dirname, 'tests', 'sentenceProcessing');

// List test files
app.get('/api/test/sentence-processing/files', (req, res) => {
    const examplesPath = path.join(SENTENCE_TEST_PATH, 'examples');
    try {
        if (!fs.existsSync(examplesPath)) {
            fs.mkdirSync(examplesPath, { recursive: true });
        }
        const files = fs.readdirSync(examplesPath).filter(f => f.endsWith('.html'));
        res.json(files);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Process a test file
app.post('/api/test/sentence-processing/process', (req, res) => {
    const { file, markAttributions = false } = req.body;
    if (!file) {
        return res.status(400).json({ error: 'No file specified' });
    }

    const filePath = path.join(SENTENCE_TEST_PATH, 'examples', file);
    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'File not found' });
    }

    try {
        const html = fs.readFileSync(filePath, 'utf-8');
        const result = sentenceProcessor.processContent(html, 0, { markAttributions });

        // Add color classes to the HTML for visualization
        const coloredHtml = result.html.replace(
            /(<span[^>]*class="sentence"[^>]*data-sentence=")(\d+)(")/g,
            (match, prefix, idx, suffix) => {
                const colorClass = `sentence-color-${parseInt(idx) % 4}`;
                return prefix.replace('class="sentence"', `class="sentence ${colorClass}"`) + idx + suffix;
            }
        );

        // Save output directly on server
        const outputPath = path.join(SENTENCE_TEST_PATH, 'output');
        if (!fs.existsSync(outputPath)) {
            fs.mkdirSync(outputPath, { recursive: true });
        }
        const baseName = file.replace('.html', '');
        fs.writeFileSync(path.join(outputPath, `${baseName}_processed.html`), coloredHtml);
        fs.writeFileSync(path.join(outputPath, `${baseName}_sentences.json`), JSON.stringify(result.sentences, null, 2));

        res.json({
            html: coloredHtml,
            sentences: result.sentences,
            count: result.sentences.length,
            saved: true
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Save processed output
app.post('/api/test/sentence-processing/save', (req, res) => {
    const { file, html, sentences } = req.body;
    if (!file || !html) {
        return res.status(400).json({ error: 'Missing file or html' });
    }

    const outputPath = path.join(SENTENCE_TEST_PATH, 'output');
    try {
        if (!fs.existsSync(outputPath)) {
            fs.mkdirSync(outputPath, { recursive: true });
        }

        const baseName = file.replace('.html', '');
        fs.writeFileSync(path.join(outputPath, `${baseName}_processed.html`), html);
        fs.writeFileSync(path.join(outputPath, `${baseName}_sentences.json`), JSON.stringify(sentences, null, 2));

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get audio generation status
app.get('/api/books/:id/audio-status', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const status = audioGenerationStatus[book.id];

    if (!status) {
        // Check if audio already exists
        const chaptersFile = path.join(LIBRARY_PATH, book.id, 'chapters.json');
        if (fs.existsSync(chaptersFile)) {
            const chapters = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8'));
            const audioChapters = [];
            chapters.forEach((ch, idx) => {
                const mp3File = path.join(LIBRARY_PATH, book.id, 'chapters', `audio_${idx}.mp3`);
                if (fs.existsSync(mp3File)) {
                    audioChapters.push(idx);
                }
            });

            if (audioChapters.length > 0) {
                return res.json({
                    status: 'completed',
                    totalChapters: chapters.length,
                    completedChapters: audioChapters.length,
                    audioChapters: audioChapters
                });
            }
        }

        return res.json({ status: 'not_started' });
    }

    res.json(status);
});

// Trigger audio generation manually
app.post('/api/books/:id/generate-audio', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const { voiceId, mode, quoteVoiceId, onlyMissing } = req.body || {};
    const validMode = ['single', 'quote', 'multivoice'].includes(mode) ? mode : 'single';

    // Check if already generating
    if (audioGenerationStatus[book.id]?.status === 'generating') {
        return res.json({ message: 'Already generating', status: audioGenerationStatus[book.id] });
    }

    // Start generation in background
    setImmediate(() => {
        generateBookAudio(book.id, {
            voiceId: voiceId || null,
            mode: validMode,
            quoteVoiceId: quoteVoiceId || null,
            onlyMissing: !!onlyMissing
        }).catch(err => {
            console.error(`[Audio] Generation failed for ${book.id}:`, err.message);
        });
    });

    res.json({ message: 'Audio generation started', bookId: book.id, mode: validMode });
});

// Voices the offline generator can use without the Kokoro TTS server (Piper).
app.get('/api/audio-voices', (req, res) => {
    try {
        const gen = getAudioGenerator();
        const voices = (gen?.getAvailableVoices?.() || []).map(v => ({
            id: v.id,
            // "en_GB-alba-medium" -> "Alba (en GB, medium)"
            label: prettyVoiceLabel(v.id)
        }));
        res.json({ voices });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function prettyVoiceLabel(id) {
    const m = /^([a-z]{2})_([A-Z]{2})-([^-]+)-(.+)$/.exec(id);
    if (!m) return id;
    const name = m[3].replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    return `${name} (${m[1]} ${m[2]}, ${m[4]})`;
}

// Get chapter audio info (for MP3 mode)
// Query params: ?multivoice=true to get multi-voice version
app.get('/api/books/:id/chapters/:index/audio', (req, res) => {
    const book = findBook(req.params.id);

    if (!book) {
        return res.status(404).json({ error: 'Book not found' });
    }

    const chapterIndex = parseInt(req.params.index);
    const useMultivoice = req.query.multivoice === 'true';

    // Determine file names based on mode
    const suffix = useMultivoice ? '_multivoice' : '';
    const mp3File = path.join(LIBRARY_PATH, book.id, 'chapters', `audio_${chapterIndex}${suffix}.mp3`);
    const timestampsFile = path.join(LIBRARY_PATH, book.id, 'chapters', `audio_${chapterIndex}${suffix}_timestamps.json`);

    // Check if multivoice is available for this chapter
    const multivoiceMp3 = path.join(LIBRARY_PATH, book.id, 'chapters', `audio_${chapterIndex}_multivoice.mp3`);
    const hasMultivoice = fs.existsSync(multivoiceMp3);

    if (!fs.existsSync(mp3File) || !fs.existsSync(timestampsFile)) {
        return res.status(404).json({
            error: 'Audio not available for this chapter',
            hasMultivoice
        });
    }

    const timestamps = JSON.parse(fs.readFileSync(timestampsFile, 'utf-8'));
    const stats = fs.statSync(mp3File);

    res.json({
        available: true,
        mp3Url: `/library/${book.id}/chapters/audio_${chapterIndex}${suffix}.mp3`,
        mp3Size: stats.size,
        timestamps: timestamps,
        isMultivoice: useMultivoice,
        hasMultivoice: hasMultivoice
    });
});

// Voice settings endpoints (for dialogue tagging)
app.get('/api/voice-settings', (req, res) => {
    const { path: filePath } = req.query;

    if (!filePath) {
        return res.status(400).json({ error: 'Path is required' });
    }

    try {
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'Settings not found' });
        }
        const data = fs.readFileSync(filePath, 'utf-8');
        res.json(JSON.parse(data));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice-settings', (req, res) => {
    const { path: filePath, settings } = req.body;

    if (!filePath || !settings) {
        return res.status(400).json({ error: 'Path and settings are required' });
    }

    try {
        fs.writeFileSync(filePath, JSON.stringify(settings, null, 2));
        console.log('Saved voice settings to:', filePath);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Any other page request belongs to the SPA: React Router owns the routes
// (and its own 404). API paths, book files and anything with a file
// extension fall through to Express's 404 instead of getting index.html.
app.get(/.*/, (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/library/') || req.path.startsWith('/tts/')) return next();
    if (/\.[a-z0-9]{1,8}$/i.test(req.path)) return next();
    if (!req.accepts('html')) return next();
    sendSpa(req, res);
});

// Errors thrown before route handlers run (e.g. multer rejecting a file type)
// otherwise fall through to Express's default HTML error page, which the
// frontend can't parse as JSON.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    console.error('Request error:', err.message);
    res.status(err.status || 400).json({ error: err.message });
});

// Start server. First try a clean HTTP handoff from any old instance; if the
// port is still busy after that (old instance wedged, or a non-Bkr process),
// fall back to the port-based force-kill. This avoids relying on pkill.
async function startServer() {
    await requestPreviousShutdown();
    const free = await waitForPortFree(4000);
    if (!free) {
        console.log(`[startup] Port ${PORT} still busy after handoff — force-killing`);
        killExistingServer();
        await waitForPortFree(2000);
    }

    // Fill in any missing 360/720px cover thumbs (new sizes, or books imported
    // before thumbs existed). Sequential and async: never delays a request.
    setTimeout(() => coverThumbs.sweepLibrary(LIBRARY_PATH).catch(() => {}), 3000);

    // Sharing graph housekeeping: forget accounts removed from users.json and
    // books that were purged, so stale shares never resurface.
    try {
        const users = new Set([auth.LOCAL_USER.id, ...auth.getUsers().users.map(u => String(u.id))]);
        const books = new Set(getMetadata().books.map(b => b.id));
        if (sharing.prune({ users, books })) console.log('[startup] Pruned stale sharing entries');
    } catch (err) {
        console.warn('[startup] Sharing prune skipped:', err.message);
    }

    const server = app.listen(PORT, () => {
        console.log(`TTS Lite running at http://localhost:${PORT}`);
        if (fs.existsSync(UI_INDEX)) {
            console.log(`  UI: React build at ${UI_DIST} (built ${fs.statSync(UI_INDEX).mtime.toISOString()})`);
        } else {
            console.warn(`  ! No UI build at ${UI_DIST} — pages will answer 503 until "npm run build" runs in TTSLiteReact`);
        }
        console.log(`  TTS: proxied at /tts -> ${TTS_URL.origin}`);
    });
    server.on('error', (err) => {
        console.error(`[startup] Could not bind port ${PORT}: ${err.message}`);
        process.exit(1);
    });
}

for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
        console.log(`[shutdown] ${sig} — killing running imports`);
        importQueue.shutdown();
        process.exit(0);
    });
}

startServer();
