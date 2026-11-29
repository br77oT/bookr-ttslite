// Publisher storefront: pages, catalog/cart/checkout API, and admin endpoints.
// Mounted at the app root (after auth.middleware) so its store-mode middleware
// runs for every request and its page routes take precedence over the SPA.

const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const storeDb = require('./db');
const storeConfig = require('./config');

const router = express.Router();
const PUBLIC = path.join(__dirname, 'public');
const UPLOADS = path.join(PUBLIC, 'uploads');
const LIBRARY = path.join(__dirname, '..', 'library');
fs.mkdirSync(UPLOADS, { recursive: true });

router.use(express.json());

// ---- Library helpers (read the shared JSON catalog the rest of the app uses) --

function libraryBooks() {
    try {
        return JSON.parse(fs.readFileSync(path.join(LIBRARY, 'metadata.json'), 'utf-8')).books || [];
    } catch { return []; }
}
const sharedBooks = () => libraryBooks().filter(b => !b.ownerId); // storefront offers shared books
const bookById = (id) => libraryBooks().find(b => b.id === id) || null;
const coverUrl = (id) =>
    fs.existsSync(path.join(LIBRARY, id, 'cover.jpg')) ? `/library/${encodeURIComponent(id)}/cover.jpg` : null;

function bookMeta(id) {
    const b = bookById(id);
    if (!b) return null;
    return { id: b.id, title: b.title, author: b.author || '', cover: coverUrl(id), type: b.type };
}

// Seed the catalog from the shared library on first ever run.
storeDb.seedCatalogIfEmpty(sharedBooks().map(b => b.id));

// ---- Static assets + store-mode cookie -----------------------------------

router.use('/store-static', express.static(PUBLIC));

// `?store=1` turns the storefront takeover on (sticky cookie); `?store=0` off.
router.use((req, res, next) => {
    if (req.query.store === '1') res.cookie('storeMode', '1', { path: '/', sameSite: 'Lax' });
    else if (req.query.store === '0') res.clearCookie('storeMode', { path: '/' });
    const cookies = (req.headers.cookie || '').split(';').map(s => s.trim());
    req.storeMode = req.query.store === '1' || cookies.includes('storeMode=1');
    next();
});

function requireAdmin(req, res, next) {
    if (!req.user || !req.user.isAdmin) return res.status(403).json({ error: 'Admin only' });
    next();
}

// ---- Pages ---------------------------------------------------------------

router.get('/store', (req, res) => res.sendFile(path.join(PUBLIC, 'store.html')));
router.get('/store/cart', (req, res) => res.sendFile(path.join(PUBLIC, 'cart.html')));
router.get('/store/shelf', (req, res) => res.sendFile(path.join(PUBLIC, 'shelf.html')));
router.get('/store/admin', (req, res) => {
    if (!req.user || !req.user.isAdmin) return res.redirect('/store');
    res.sendFile(path.join(PUBLIC, 'admin.html'));
});

// ---- Config --------------------------------------------------------------

router.get('/api/store/config', (req, res) => {
    res.json({
        ...storeConfig.getConfig(),
        storeMode: !!req.storeMode,
        isAdmin: !!(req.user && req.user.isAdmin),
        user: req.user ? { id: req.user.id, username: req.user.username } : null,
    });
});

// ---- Storefront catalog --------------------------------------------------

router.get('/api/store/catalog', (req, res) => {
    const userId = req.user && req.user.id;
    const items = storeDb.storeCatalog().map(cat => {
        const meta = bookMeta(cat.book_id);
        if (!meta) return null;
        const ent = userId ? storeDb.entitlementFor(userId, cat.book_id) : null;
        return {
            ...meta,
            rentable: !!cat.rentable,
            purchasable: !!cat.purchasable,
            isFree: !!cat.is_free,
            priceCents: cat.price_cents,
            entitlement: ent ? { kind: ent.kind, status: ent.status, daysLeft: ent.daysLeft } : null,
        };
    }).filter(Boolean);
    res.json({ items, config: storeConfig.getConfig() });
});

// A single book's store status — used by the reader badge.
router.get('/api/store/status', (req, res) => {
    const bookId = req.query.book_id;
    const cat = storeDb.getCatalogEntry(bookId);
    const ent = req.user ? storeDb.entitlementFor(req.user.id, bookId) : null;
    res.json({
        inStore: !!(cat && cat.in_store),
        entitlement: ent ? { kind: ent.kind, status: ent.status, daysLeft: ent.daysLeft } : null,
    });
});

// ---- Checkout ------------------------------------------------------------

router.post('/api/store/checkout', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Sign in to check out' });
    const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
    const cfg = storeConfig.getConfig();
    const acquired = [], errors = [];
    let rentCount = storeDb.activeRentalCount(req.user.id);

    for (const it of items) {
        const bookId = it.book_id;
        const kind = it.kind === 'rent' ? 'rent' : 'buy';
        const cat = storeDb.getCatalogEntry(bookId);
        const meta = bookMeta(bookId);
        if (!cat || !cat.in_store || !meta) { errors.push({ book_id: bookId, error: 'Not available' }); continue; }
        if (storeDb.ownsOrRenting(req.user.id, bookId)) {
            errors.push({ book_id: bookId, error: 'Already in your library' }); continue;
        }
        if (kind === 'rent') {
            if (!cat.rentable) { errors.push({ book_id: bookId, error: 'Not available to rent' }); continue; }
            if (rentCount >= cfg.rentalLimit) {
                errors.push({ book_id: bookId, error: `Rental limit reached (${cfg.rentalLimit})` }); continue;
            }
            rentCount++;
            acquired.push(storeDb.acquire(req.user.id, bookId, 'rent', 0, cfg.loanDays));
        } else {
            if (!cat.purchasable && !cat.is_free) {
                errors.push({ book_id: bookId, error: 'Not available to buy' }); continue;
            }
            acquired.push(storeDb.acquire(req.user.id, bookId, 'buy', cat.is_free ? 0 : cat.price_cents, null));
        }
    }
    res.json({ ok: errors.length === 0, acquired, errors });
});

// ---- My shelf (rentals + purchases) --------------------------------------

router.get('/api/store/shelf', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Sign in to see your shelf' });
    const cfg = storeConfig.getConfig();
    const rows = storeDb.listAcquisitions(req.user.id)
        .filter(a => a.status !== 'returned')
        .map(a => ({ ...a, book: bookMeta(a.book_id) }))
        .filter(a => a.book);
    res.json({ items: rows, config: cfg, activeRentals: storeDb.activeRentalCount(req.user.id) });
});

router.post('/api/store/return', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Sign in first' });
    const changed = storeDb.returnRental(req.user.id, req.body && req.body.book_id);
    res.json({ ok: changed > 0 });
});

// ---- Reader reports ------------------------------------------------------
// The thumbs-down in the reader's foot bar. Available whether or not store mode
// is on — the reader is the same page either way, and a broken book is worth
// hearing about from anyone reading it.

router.post('/api/store/report', (req, res) => {
    const { book_id: bookId, message } = req.body || {};
    const text = String(message || '').trim();
    if (!bookId) return res.status(400).json({ error: 'Which book?' });
    if (!text) return res.status(400).json({ error: 'Say what is wrong and we will look into it.' });
    if (text.length > 4000) return res.status(400).json({ error: 'That message is too long (4000 characters max).' });

    const meta = bookMeta(bookId);
    const chapterIndex = parseInt(req.body?.chapter_index, 10);
    const report = storeDb.addReport({
        userId: (req.user && req.user.id) || 'anon',
        username: (req.user && req.user.username) || null,
        bookId,
        // The reader's own title is the fallback: a private (owner-scoped) book
        // is not in the shared library the storefront reads.
        bookTitle: (meta && meta.title) || String(req.body?.book_title || '').slice(0, 300) || null,
        chapterIndex: Number.isInteger(chapterIndex) ? chapterIndex : null,
        chapterTitle: String(req.body?.chapter_title || '').slice(0, 300) || null,
        excerpt: String(req.body?.excerpt || '').slice(0, 1000) || null,
        message: text,
    });
    res.json({ ok: true, id: report.id });
});

// ---- Admin ---------------------------------------------------------------

router.get('/api/store/admin/reports', requireAdmin, (req, res) => {
    const status = storeDb.REPORT_STATUSES.includes(req.query.status) ? req.query.status : null;
    res.json({ items: storeDb.listReports(status), newCount: storeDb.newReportCount() });
});

router.post('/api/store/admin/reports/:id', requireAdmin, (req, res) => {
    const row = storeDb.setReportStatus(parseInt(req.params.id, 10), req.body && req.body.status);
    if (!row) return res.status(400).json({ error: 'Unknown report or status' });
    res.json({ ok: true, report: row, newCount: storeDb.newReportCount() });
});

router.delete('/api/store/admin/reports/:id', requireAdmin, (req, res) => {
    const removed = storeDb.deleteReport(parseInt(req.params.id, 10));
    res.json({ ok: removed > 0, newCount: storeDb.newReportCount() });
});

// Every shared library book with its current catalog terms (blank = not listed).
router.get('/api/store/admin/books', requireAdmin, (req, res) => {
    const items = sharedBooks().map(b => {
        const cat = storeDb.getCatalogEntry(b.id);
        return {
            id: b.id, title: b.title, author: b.author || '', cover: coverUrl(b.id), type: b.type,
            listed: !!(cat && cat.in_store),
            rentable: cat ? !!cat.rentable : true,
            purchasable: cat ? !!cat.purchasable : true,
            isFree: cat ? !!cat.is_free : false,
            priceCents: cat ? cat.price_cents : 999,
        };
    });
    res.json({ items, config: storeConfig.getConfig() });
});

router.post('/api/store/admin/catalog', requireAdmin, (req, res) => {
    const { book_id, listed, rentable, purchasable, isFree, priceCents } = req.body || {};
    if (!book_id || !bookById(book_id)) return res.status(400).json({ error: 'Unknown book' });
    const entry = storeDb.upsertCatalogEntry(book_id, {
        in_store: listed, rentable, purchasable, is_free: isFree, price_cents: priceCents,
    });
    res.json({ ok: true, entry });
});

router.post('/api/store/admin/config', requireAdmin, (req, res) => {
    const allow = ['storeName', 'pageTitle', 'tagline', 'currency', 'loanDays', 'rentalLimit'];
    const patch = {};
    for (const k of allow) if (k in (req.body || {})) patch[k] = req.body[k];
    res.json({ ok: true, config: storeConfig.saveConfig(patch) });
});

const upload = multer({
    storage: multer.diskStorage({
        destination: UPLOADS,
        filename: (req, file, cb) => cb(null, 'logo' + (path.extname(file.originalname).toLowerCase() || '.png')),
    }),
    fileFilter: (req, file, cb) =>
        cb(null, ['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif', '.ico'].includes(
            path.extname(file.originalname).toLowerCase())),
    limits: { fileSize: 5 * 1024 * 1024 },
});
router.post('/api/store/admin/logo', requireAdmin, upload.single('logo'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
    const logoPath = `/store-static/uploads/${req.file.filename}?t=${Date.now()}`;
    res.json({ ok: true, config: storeConfig.saveConfig({ logoPath }) });
});

module.exports = router;
