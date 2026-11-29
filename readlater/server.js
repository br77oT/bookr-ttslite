// Read Later server — receives pages saved from the Chrome extension and
// serves the Pocket-style list/reader UI. Deliberately separate from the
// TTSLite book app (port 4005); speech comes from the TTSServer (port 4006).
const express = require('express');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PORT = 4007;
const ARTICLES_DIR = path.join(__dirname, 'articles');

// Kill any process already holding our port (same convenience the other apps use)
try {
    execSync(`fuser -k ${PORT}/tcp 2>/dev/null`, { stdio: 'ignore' });
} catch {}
try {
    const pid = execSync(`lsof -t -i:${PORT} 2>/dev/null`, { encoding: 'utf-8' }).trim();
    if (pid) execSync(`kill -9 ${pid}`);
} catch {}

if (!fs.existsSync(ARTICLES_DIR)) fs.mkdirSync(ARTICLES_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '50mb' })); // raw page HTML can be large

// The extension's service worker fetches with host_permissions (no CORS),
// but allow cross-origin too so nothing depends on that detail.
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
});

// Same accounts as the main reader app (shared users/sessions in ../data).
// Cookies are per-host, so being signed in on :4005 also signs you in here.
const auth = require('../utils/auth');
auth.attachAuthRoutes(app, path.join(__dirname, '..', 'public', 'login.html'));
app.use(auth.middleware);

app.use(express.static(path.join(__dirname, 'public')));

function createSlug(str) {
    return (str || 'untitled')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .substring(0, 80) || 'untitled';
}

function articlePath(id) {
    // Guard against path traversal in ids coming from URLs
    const safe = path.basename(id);
    return path.join(ARTICLES_DIR, safe);
}

function readMeta(id) {
    try {
        return JSON.parse(fs.readFileSync(path.join(articlePath(id), 'article.json'), 'utf-8'));
    } catch {
        return null;
    }
}

function writeMeta(meta) {
    fs.writeFileSync(path.join(articlePath(meta.id), 'article.json'), JSON.stringify(meta, null, 2));
}

function listMetas() {
    if (!fs.existsSync(ARTICLES_DIR)) return [];
    return fs.readdirSync(ARTICLES_DIR)
        .map(readMeta)
        .filter(Boolean)
        .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
}

function normalizeTags(tags) {
    if (!Array.isArray(tags)) return [];
    return [...new Set(tags.map(t => String(t).trim().toLowerCase()).filter(Boolean))];
}

// Articles are per-user. Ones saved before accounts existed (no ownerId)
// belong to the built-in Local account (no-login use on this machine).
function ownsArticle(meta, req) {
    return (meta.ownerId || 'local') === req.user.id;
}

function listMetasFor(req) {
    return listMetas().filter(m => ownsArticle(m, req));
}

// Save a page. Re-saving the same URL refreshes content and merges tags.
app.post('/api/articles', (req, res) => {
    const { url, title, byline, siteName, excerpt, content, textContent, rawHtml, tags } = req.body || {};
    if (!url || !title) return res.status(400).json({ error: 'url and title are required' });

    const existing = listMetasFor(req).find(m => m.url === url);
    const id = existing ? existing.id : `${createSlug(title)}_${Date.now()}`;
    const dir = articlePath(id);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const words = (textContent || '').trim().split(/\s+/).filter(Boolean).length;
    const meta = {
        id,
        ownerId: req.user.id,
        url,
        title,
        byline: byline || (existing && existing.byline) || null,
        siteName: siteName || (existing && existing.siteName) || null,
        excerpt: (excerpt || (existing && existing.excerpt) || '').substring(0, 500),
        tags: normalizeTags([...(existing ? existing.tags : []), ...(tags || [])]),
        wordCount: words,
        savedAt: new Date().toISOString(),
        lastOpened: existing ? existing.lastOpened : null,
        progress: existing ? existing.progress : { sentenceIndex: 0, percent: 0 },
        hasContent: Boolean(content),
        hasRaw: Boolean(rawHtml)
    };

    if (content) fs.writeFileSync(path.join(dir, 'content.html'), content);
    if (rawHtml) fs.writeFileSync(path.join(dir, 'raw.html'), rawHtml);
    writeMeta(meta);

    console.log(`[save] ${existing ? 'updated' : 'new'}: ${title} (${words} words)`);
    res.json({ id, updated: Boolean(existing) });
});

app.get('/api/articles', (req, res) => {
    res.json(listMetasFor(req));
});

app.get('/api/tags', (req, res) => {
    const counts = {};
    for (const m of listMetasFor(req)) {
        for (const t of m.tags) counts[t] = (counts[t] || 0) + 1;
    }
    res.json(counts);
});

app.get('/api/articles/:id', (req, res) => {
    const meta = readMeta(req.params.id);
    if (!meta || !ownsArticle(meta, req)) return res.status(404).json({ error: 'Not found' });
    let content = null;
    try {
        content = fs.readFileSync(path.join(articlePath(meta.id), 'content.html'), 'utf-8');
    } catch {}
    res.json({ ...meta, content });
});

// The original page snapshot, viewable as-is
app.get('/api/articles/:id/raw', (req, res) => {
    const meta = readMeta(req.params.id);
    if (!meta || !ownsArticle(meta, req)) return res.status(404).send('Not found');
    const file = path.join(articlePath(req.params.id), 'raw.html');
    if (!fs.existsSync(file)) return res.status(404).send('No raw snapshot saved');
    res.type('html').send(fs.readFileSync(file, 'utf-8'));
});

app.patch('/api/articles/:id', (req, res) => {
    const meta = readMeta(req.params.id);
    if (!meta || !ownsArticle(meta, req)) return res.status(404).json({ error: 'Not found' });
    const { tags, progress, opened } = req.body || {};
    if (tags !== undefined) meta.tags = normalizeTags(tags);
    if (progress && typeof progress.percent === 'number') {
        meta.progress = {
            sentenceIndex: progress.sentenceIndex || 0,
            percent: Math.min(100, Math.max(0, Math.round(progress.percent)))
        };
    }
    if (opened) meta.lastOpened = new Date().toISOString();
    writeMeta(meta);
    res.json(meta);
});

app.delete('/api/articles/:id', (req, res) => {
    const meta = readMeta(req.params.id);
    if (!meta || !ownsArticle(meta, req)) return res.status(404).json({ error: 'Not found' });
    const dir = articlePath(req.params.id);
    fs.rmSync(dir, { recursive: true, force: true });
    res.json({ success: true });
});

app.listen(PORT, () => {
    console.log(`Read Later server: http://localhost:${PORT}`);
    console.log(`Articles dir: ${ARTICLES_DIR}`);
});
