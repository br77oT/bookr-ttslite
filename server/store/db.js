// SQLite data layer for the publisher storefront.
//
// Two tables:
//   catalog       — which library books are for sale/rent and on what terms
//   acquisitions  — every rent or buy a user has made (the "rentals" table)
//
// Everything else in the app is JSON-file based; this is the one real DB,
// created on demand at store/data/store.db.

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'store.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS catalog (
    book_id      TEXT PRIMARY KEY,
    in_store     INTEGER NOT NULL DEFAULT 1,
    rentable     INTEGER NOT NULL DEFAULT 1,
    purchasable  INTEGER NOT NULL DEFAULT 1,
    is_free      INTEGER NOT NULL DEFAULT 0,
    price_cents  INTEGER NOT NULL DEFAULT 999,
    added_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS acquisitions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT NOT NULL,
    book_id      TEXT NOT NULL,
    kind         TEXT NOT NULL,           -- 'rent' | 'buy'
    acquired_at  TEXT NOT NULL,
    expires_at   TEXT,                    -- rentals only; null for buys
    returned_at  TEXT,                    -- set when a rental is returned early
    price_cents  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_acq_user ON acquisitions(user_id);
CREATE INDEX IF NOT EXISTS idx_acq_user_book ON acquisitions(user_id, book_id);

-- One row per time a user opens a book (for a "reading history" / recency view).
CREATE TABLE IF NOT EXISTS book_opens (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    book_id    TEXT NOT NULL,
    opened_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_open_user_book ON book_opens(user_id, book_id);

-- Accumulated seconds of actual audio playback, bucketed by local clock-hour so
-- we can answer "how long per book" (SUM over the book) and "how long each hour"
-- (one row per hour). One row per (user, book, hour) keeps it compact.
CREATE TABLE IF NOT EXISTS listen_time (
    user_id  TEXT NOT NULL,
    book_id  TEXT NOT NULL,
    hour     TEXT NOT NULL,               -- 'YYYY-MM-DDTHH' in the listener's local time
    seconds  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, book_id, hour)
);
CREATE INDEX IF NOT EXISTS idx_listen_user_book ON listen_time(user_id, book_id);

-- Reader-reported problems with a book (the thumbs-down in the reader's foot
-- bar). Where the reader was when they hit it is stored alongside the message:
-- "a typo" is unactionable without the section and the sentence it was in.
CREATE TABLE IF NOT EXISTS book_reports (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       TEXT NOT NULL,
    username      TEXT,
    book_id       TEXT NOT NULL,
    book_title    TEXT,
    chapter_index INTEGER,
    chapter_title TEXT,
    excerpt       TEXT,                   -- the sentence in view, if any
    message       TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'new',   -- 'new' | 'read' | 'resolved'
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_report_status ON book_reports(status);
CREATE INDEX IF NOT EXISTS idx_report_book ON book_reports(book_id);
`);

const now = () => new Date().toISOString();

// ---- Catalog -------------------------------------------------------------

const catalogCols = ['in_store', 'rentable', 'purchasable', 'is_free', 'price_cents'];

function getCatalogEntry(bookId) {
    return db.prepare('SELECT * FROM catalog WHERE book_id = ?').get(bookId) || null;
}

function allCatalog() {
    return db.prepare('SELECT * FROM catalog').all();
}

// Books currently offered in the storefront.
function storeCatalog() {
    return db.prepare('SELECT * FROM catalog WHERE in_store = 1').all();
}

// Insert or update one book's terms. `fields` may contain any catalogCols.
function upsertCatalogEntry(bookId, fields = {}) {
    const existing = getCatalogEntry(bookId);
    const merged = {
        in_store: 1, rentable: 1, purchasable: 1, is_free: 0, price_cents: 999,
        ...(existing || {}),
        ...fields,
    };
    // Coerce booleans to 0/1
    for (const c of ['in_store', 'rentable', 'purchasable', 'is_free']) {
        merged[c] = merged[c] ? 1 : 0;
    }
    merged.price_cents = Math.max(0, parseInt(merged.price_cents, 10) || 0);
    if (existing) {
        db.prepare(`UPDATE catalog SET in_store=@in_store, rentable=@rentable,
            purchasable=@purchasable, is_free=@is_free, price_cents=@price_cents
            WHERE book_id=@book_id`).run({ ...merged, book_id: bookId });
    } else {
        db.prepare(`INSERT INTO catalog (book_id, in_store, rentable, purchasable,
            is_free, price_cents, added_at)
            VALUES (@book_id, @in_store, @rentable, @purchasable, @is_free, @price_cents, @added_at)`)
            .run({ ...merged, book_id: bookId, added_at: now() });
    }
    return getCatalogEntry(bookId);
}

// One-time seed: put every shared library book in the catalog with defaults so
// the storefront isn't empty on first run. Only fills in books not already
// present, so admin edits are never overwritten.
function seedCatalogIfEmpty(bookIds) {
    const count = db.prepare('SELECT COUNT(*) c FROM catalog').get().c;
    if (count > 0) return 0;
    const insert = db.prepare(`INSERT OR IGNORE INTO catalog
        (book_id, in_store, rentable, purchasable, is_free, price_cents, added_at)
        VALUES (?, 1, 1, 1, 0, 999, ?)`);
    const tx = db.transaction((ids) => {
        for (const id of ids) insert.run(id, now());
    });
    tx(bookIds);
    return bookIds.length;
}

// ---- Acquisitions --------------------------------------------------------

// Decorate a raw row with a computed live status.
function withStatus(row) {
    if (!row) return row;
    let status = 'active';
    if (row.returned_at) status = 'returned';
    else if (row.kind === 'rent' && row.expires_at && new Date(row.expires_at) < new Date()) {
        status = 'expired';
    }
    const daysLeft = row.kind === 'rent' && row.expires_at
        ? Math.max(0, Math.ceil((new Date(row.expires_at) - new Date()) / 86400000))
        : null;
    return { ...row, status, daysLeft, active: status === 'active' };
}

function listAcquisitions(userId) {
    return db.prepare('SELECT * FROM acquisitions WHERE user_id = ? ORDER BY acquired_at DESC')
        .all(userId).map(withStatus);
}

// The user's live entitlement for a book: an owned copy wins over a rental.
function entitlementFor(userId, bookId) {
    const rows = db.prepare(
        'SELECT * FROM acquisitions WHERE user_id = ? AND book_id = ? ORDER BY acquired_at DESC')
        .all(userId, bookId).map(withStatus);
    const owned = rows.find(r => r.kind === 'buy' && r.status !== 'returned');
    if (owned) return owned;
    const renting = rows.find(r => r.kind === 'rent' && r.status === 'active');
    return renting || null;
}

function activeRentalCount(userId) {
    return db.prepare(`SELECT COUNT(*) c FROM acquisitions
        WHERE user_id = ? AND kind = 'rent' AND returned_at IS NULL
        AND (expires_at IS NULL OR expires_at > ?)`).get(userId, now()).c;
}

function ownsOrRenting(userId, bookId) {
    return !!entitlementFor(userId, bookId);
}

function acquire(userId, bookId, kind, priceCents, loanDays) {
    const acquiredAt = now();
    let expiresAt = null;
    if (kind === 'rent') {
        expiresAt = new Date(Date.now() + (loanDays || 14) * 86400000).toISOString();
    }
    const info = db.prepare(`INSERT INTO acquisitions
        (user_id, book_id, kind, acquired_at, expires_at, price_cents)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .run(userId, bookId, kind, acquiredAt, expiresAt, priceCents | 0);
    return withStatus(db.prepare('SELECT * FROM acquisitions WHERE id = ?').get(info.lastInsertRowid));
}

// Return an active rental (frees a slot). No-op for owned copies.
function returnRental(userId, bookId) {
    return db.prepare(`UPDATE acquisitions SET returned_at = ?
        WHERE user_id = ? AND book_id = ? AND kind = 'rent' AND returned_at IS NULL`)
        .run(now(), userId, bookId).changes;
}

// ---- Reading activity: opens + listen time ------------------------------

// Log that a user opened a book. Cheap append; queried for history/recency.
function recordBookOpen(userId, bookId) {
    db.prepare('INSERT INTO book_opens (user_id, book_id, opened_at) VALUES (?, ?, ?)')
        .run(userId, bookId, now());
}

// When (most recent) and how many times a user has opened a book.
function bookOpenStats(userId, bookId) {
    const row = db.prepare(`SELECT COUNT(*) opens, MAX(opened_at) lastOpened
        FROM book_opens WHERE user_id = ? AND book_id = ?`).get(userId, bookId);
    return { opens: row.opens || 0, lastOpened: row.lastOpened || null };
}

// Add listened seconds to a book's tally, folded into an hour bucket. `hour`
// is the caller's local 'YYYY-MM-DDTHH' (the client knows the listener's zone);
// falls back to a UTC bucket if absent or malformed. Upsert so concurrent
// heartbeats just accumulate.
function addListenTime(userId, bookId, seconds, hour) {
    const secs = Math.max(0, Math.min(3600, Math.round(Number(seconds) || 0)));
    if (!secs) return 0;
    let bucket = typeof hour === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(hour)
        ? hour
        : now().slice(0, 13); // 'YYYY-MM-DDTHH' in UTC
    db.prepare(`INSERT INTO listen_time (user_id, book_id, hour, seconds)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, book_id, hour)
        DO UPDATE SET seconds = seconds + excluded.seconds`)
        .run(userId, bookId, bucket, secs);
    return secs;
}

// Total seconds a user has listened to one book (all hours summed).
function totalListenSeconds(userId, bookId) {
    return db.prepare('SELECT COALESCE(SUM(seconds), 0) s FROM listen_time WHERE user_id = ? AND book_id = ?')
        .get(userId, bookId).s;
}

// Per-hour breakdown for one book, oldest first: [{ hour, seconds }, ...].
function listenByHour(userId, bookId) {
    return db.prepare(`SELECT hour, seconds FROM listen_time
        WHERE user_id = ? AND book_id = ? ORDER BY hour ASC`).all(userId, bookId);
}

// Listening since an hour bucket, for "today"-style totals. Buckets are local
// 'YYYY-MM-DDTHH' strings, which sort lexicographically, so a plain >= is the
// window test. Returns the whole-library total and this book's share of it.
function listenSince(userId, sinceHour, bookId) {
    const all = db.prepare(`SELECT COALESCE(SUM(seconds), 0) s FROM listen_time
        WHERE user_id = ? AND hour >= ?`).get(userId, sinceHour).s;
    const book = db.prepare(`SELECT COALESCE(SUM(seconds), 0) s FROM listen_time
        WHERE user_id = ? AND hour >= ? AND book_id = ?`).get(userId, sinceHour, bookId).s;
    return { totalSeconds: all, bookSeconds: book };
}

// The books a user opened or listened to most since a moment: opens from
// book_opens (ISO timestamps, so `sinceIso` is an ISO string) and seconds from
// listen_time (local hour buckets, so `sinceHour` is 'YYYY-MM-DDTHH' in the
// listener's clock). One row per book that has either; the caller ranks them.
function activitySince(userId, sinceIso, sinceHour) {
    const byBook = new Map();
    const row = (bookId) => {
        if (!byBook.has(bookId)) byBook.set(bookId, { bookId, opens: 0, lastOpened: null, seconds: 0, listenHours: 0 });
        return byBook.get(bookId);
    };
    db.prepare(`SELECT book_id bookId, COUNT(*) n, MAX(opened_at) last FROM book_opens
        WHERE user_id = ? AND opened_at >= ? GROUP BY book_id`).all(userId, sinceIso)
        .forEach(r => { const b = row(r.bookId); b.opens = r.n; b.lastOpened = r.last; });
    db.prepare(`SELECT book_id bookId, COALESCE(SUM(seconds), 0) s, COUNT(*) hours FROM listen_time
        WHERE user_id = ? AND hour >= ? AND seconds > 0 GROUP BY book_id`).all(userId, sinceHour)
        .forEach(r => { const b = row(r.bookId); b.seconds = r.s; b.listenHours = r.hours; });
    return [...byBook.values()];
}

// ---- Reader reports ------------------------------------------------------

const REPORT_STATUSES = ['new', 'read', 'resolved'];

function addReport(fields = {}) {
    const info = db.prepare(`INSERT INTO book_reports
        (user_id, username, book_id, book_title, chapter_index, chapter_title, excerpt, message, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`).run(
        fields.userId || 'anon',
        fields.username || null,
        fields.bookId,
        fields.bookTitle || null,
        Number.isInteger(fields.chapterIndex) ? fields.chapterIndex : null,
        fields.chapterTitle || null,
        fields.excerpt || null,
        fields.message,
        now(),
    );
    return db.prepare('SELECT * FROM book_reports WHERE id = ?').get(info.lastInsertRowid);
}

/** Newest first. `status` narrows to one state; omit for everything. */
function listReports(status) {
    return status
        ? db.prepare('SELECT * FROM book_reports WHERE status = ? ORDER BY id DESC').all(status)
        : db.prepare('SELECT * FROM book_reports ORDER BY id DESC').all();
}

function setReportStatus(id, status) {
    if (!REPORT_STATUSES.includes(status)) return null;
    db.prepare('UPDATE book_reports SET status = ? WHERE id = ?').run(status, id);
    return db.prepare('SELECT * FROM book_reports WHERE id = ?').get(id) || null;
}

function deleteReport(id) {
    return db.prepare('DELETE FROM book_reports WHERE id = ?').run(id).changes;
}

function newReportCount() {
    return db.prepare("SELECT COUNT(*) n FROM book_reports WHERE status = 'new'").get().n;
}

module.exports = {
    db,
    getCatalogEntry, allCatalog, storeCatalog, upsertCatalogEntry, seedCatalogIfEmpty,
    listAcquisitions, entitlementFor, activeRentalCount, ownsOrRenting, acquire, returnRental,
    recordBookOpen, bookOpenStats, addListenTime, totalListenSeconds, listenByHour, listenSince, activitySince,
    addReport, listReports, setReportStatus, deleteReport, newReportCount, REPORT_STATUSES,
};
