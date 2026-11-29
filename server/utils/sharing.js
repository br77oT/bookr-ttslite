// Sharing between accounts on this server: connections (mutual, accepted),
// per-book share levels, and each user's public page.
//
// A book has one owner (ownerId; null = the shared library everyone here
// sees). Its owner — or, for shared-library books, any user — can share it at
// one of two levels:
//   'connections'  users the sharer has accepted as connections can see it
//   'public'       anyone with the link can see it, and it appears on the
//                  sharer's public page (/u/<username>) once that is enabled
// Tags ride along: a connection viewing a shared book sees the sharer's tags
// until they set their own. Collections carry their own visibility column
// (utils/collections.js) and use the connection graph from here.
//
// Storage is one JSON file, data/sharing.json, cached in memory (single
// process). User ids are stored as strings so numeric account ids and the
// built-in 'local' account live side by side.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(__dirname, '..', 'data', 'sharing.json');
const LEVELS = ['connections', 'public'];

let cache = null;

function empty() {
    return { connections: [], requests: [], invites: {}, shares: {}, pages: {} };
}

function load() {
    if (cache) return cache;
    try {
        cache = { ...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf-8')) };
    } catch {
        cache = empty();
    }
    return cache;
}

function save() {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(load(), null, 2));
}

const key = (id) => String(id);
const same = (a, b) => key(a) === key(b);
const now = () => new Date().toISOString();

// ---------- connections ----------

function isConnected(a, b) {
    if (a == null || b == null || same(a, b)) return false;
    return load().connections.some(c =>
        (same(c.users[0], a) && same(c.users[1], b)) || (same(c.users[0], b) && same(c.users[1], a)));
}

// [{ id, since }] for every account connected to `id`
function connectionsOf(id) {
    return load().connections
        .filter(c => same(c.users[0], id) || same(c.users[1], id))
        .map(c => ({ id: same(c.users[0], id) ? key(c.users[1]) : key(c.users[0]), since: c.since }));
}

function connect(a, b) {
    if (same(a, b) || isConnected(a, b)) return false;
    const d = load();
    d.connections.push({ users: [key(a), key(b)], since: now() });
    // Any pending request in either direction is settled by the connection
    d.requests = d.requests.filter(r => !((same(r.from, a) && same(r.to, b)) || (same(r.from, b) && same(r.to, a))));
    save();
    return true;
}

function disconnect(a, b) {
    const d = load();
    const before = d.connections.length;
    d.connections = d.connections.filter(c =>
        !((same(c.users[0], a) && same(c.users[1], b)) || (same(c.users[0], b) && same(c.users[1], a))));
    if (d.connections.length !== before) save();
    return d.connections.length !== before;
}

// ---------- requests ----------

function pending(from, to) {
    return load().requests.find(r => same(r.from, from) && same(r.to, to)) || null;
}

// Ask to connect. If the other side already asked us, that is an acceptance.
function request(from, to) {
    if (same(from, to)) throw new Error("You can't connect with yourself");
    if (isConnected(from, to)) return { connected: true };
    if (pending(to, from)) { connect(from, to); return { connected: true }; }
    if (pending(from, to)) return { connected: false, pending: true };
    const d = load();
    d.requests.push({ from: key(from), to: key(to), at: now() });
    save();
    return { connected: false, pending: true };
}

function incoming(id) { return load().requests.filter(r => same(r.to, id)); }
function outgoing(id) { return load().requests.filter(r => same(r.from, id)); }

function accept(to, from) {
    if (!pending(from, to)) return false;
    return connect(from, to);
}

// Decline an incoming request or cancel an outgoing one — same removal
function dropRequest(from, to) {
    const d = load();
    const before = d.requests.length;
    d.requests = d.requests.filter(r => !(same(r.from, from) && same(r.to, to)));
    if (d.requests.length !== before) save();
    return d.requests.length !== before;
}

// ---------- invite links ----------
// One live code per user. Anyone signed in who opens /connect/<code> becomes a
// connection of the code's owner — the link itself is the consent, so hand it
// only to people you want in.

function inviteFor(id) {
    const d = load();
    const found = Object.entries(d.invites).find(([, v]) => same(v.userId, id));
    if (found) return found[0];
    const code = crypto.randomBytes(9).toString('base64url');
    d.invites[code] = { userId: key(id), createdAt: now() };
    save();
    return code;
}

function revokeInvite(id) {
    const d = load();
    for (const [code, v] of Object.entries(d.invites)) {
        if (same(v.userId, id)) delete d.invites[code];
    }
    save();
}

// Owner id of a live invite code, or null
function inviteOwner(code) {
    const v = load().invites[String(code || '')];
    return v ? key(v.userId) : null;
}

// ---------- book shares ----------

function normalizeLevel(level) {
    return LEVELS.includes(level) ? level : null;
}

// Set (or clear, with null) the level at which `userId` shares `bookId`
function setShare(userId, bookId, level) {
    const d = load();
    const mine = d.shares[key(userId)] || (d.shares[key(userId)] = {});
    const lvl = normalizeLevel(level);
    if (lvl) mine[bookId] = lvl; else delete mine[bookId];
    if (!Object.keys(mine).length) delete d.shares[key(userId)];
    save();
    return lvl;
}

function shareLevel(userId, bookId) {
    const mine = load().shares[key(userId)];
    return (mine && mine[bookId]) || null;
}

// { bookId: level } for everything `userId` shares
function sharesOf(userId) {
    return { ...(load().shares[key(userId)] || {}) };
}

// Who shares `bookId` publicly? [userId, ...]
function publicSharers(bookId) {
    return Object.entries(load().shares)
        .filter(([, m]) => m[bookId] === 'public')
        .map(([uid]) => uid);
}

// Access decision for a book with an owner, from the sharing graph alone (the
// caller has already handled "no owner" and "viewer is the owner").
//   'public'       shared publicly by its owner — anyone, signed in or not
//   'connections'  shared to connections and the viewer is one
//   null           not reachable this way
function accessVia(book, viewerId) {
    if (!book || !book.ownerId) return null;
    const level = shareLevel(book.ownerId, book.id);
    if (!level) return null;
    if (level === 'public') return 'public';
    if (viewerId != null && isConnected(book.ownerId, viewerId)) return 'connections';
    return null;
}

// Everything the viewer's connections share with them: Map bookId ->
// { by: sharerId, level }. Built once per request so the library listing
// doesn't walk the graph per book. When several connections share the same
// book the first one wins; it only affects which tags are borrowed.
function sharedToViewer(viewerId) {
    const out = new Map();
    if (viewerId == null) return out;
    const d = load();
    for (const c of connectionsOf(viewerId)) {
        const theirs = d.shares[c.id] || {};
        for (const [bookId, level] of Object.entries(theirs)) {
            if (!out.has(bookId)) out.set(bookId, { by: c.id, level });
        }
    }
    return out;
}

// ---------- public page ----------

function pageOf(userId) {
    const p = load().pages[key(userId)] || {};
    return { enabled: !!p.enabled, blurb: p.blurb || '' };
}

function setPage(userId, patch) {
    const d = load();
    const cur = { ...pageOf(userId) };
    if ('enabled' in patch) cur.enabled = !!patch.enabled;
    if ('blurb' in patch) cur.blurb = String(patch.blurb || '').trim().slice(0, 500);
    d.pages[key(userId)] = cur;
    save();
    return cur;
}

// Drop every trace of a user id (account deletion helper; unused by routes today)
function forget(userId) {
    const d = load();
    d.connections = d.connections.filter(c => !same(c.users[0], userId) && !same(c.users[1], userId));
    d.requests = d.requests.filter(r => !same(r.from, userId) && !same(r.to, userId));
    delete d.shares[key(userId)];
    delete d.pages[key(userId)];
    for (const [code, v] of Object.entries(d.invites)) if (same(v.userId, userId)) delete d.invites[code];
    save();
}

// Housekeeping at startup: drop everything that points at an account that no
// longer exists (deleted by hand from users.json) or a book that is gone.
// Both are Sets of string ids.
function prune({ users, books }) {
    const d = load();
    const liveUser = (id) => users.has(key(id));
    let changed = false;
    const before = JSON.stringify(d);
    d.connections = d.connections.filter(c => liveUser(c.users[0]) && liveUser(c.users[1]));
    d.requests = d.requests.filter(r => liveUser(r.from) && liveUser(r.to));
    for (const [code, v] of Object.entries(d.invites)) if (!liveUser(v.userId)) delete d.invites[code];
    for (const uid of Object.keys(d.pages)) if (!liveUser(uid)) delete d.pages[uid];
    for (const [uid, m] of Object.entries(d.shares)) {
        if (!liveUser(uid)) { delete d.shares[uid]; continue; }
        for (const bookId of Object.keys(m)) if (books && !books.has(bookId)) delete m[bookId];
        if (!Object.keys(m).length) delete d.shares[uid];
    }
    changed = JSON.stringify(d) !== before;
    if (changed) save();
    return changed;
}

module.exports = {
    LEVELS,
    key,
    prune,
    isConnected, connectionsOf, connect, disconnect,
    request, incoming, outgoing, accept, dropRequest,
    inviteFor, revokeInvite, inviteOwner,
    setShare, shareLevel, sharesOf, publicSharers, accessVia, sharedToViewer,
    pageOf, setPage,
    forget,
    // for tests
    _reset() { cache = null; }
};
