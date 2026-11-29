// User accounts, password hashing and cookie sessions for the reader app.
// Storage is flat JSON under data/: users.json, sessions.json, and one
// userdata/<id>.json per user (positions, tags, etc. — managed by server.js).
// Passwords are hashed with Node's built-in scrypt, so no new dependencies.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cookie = require('cookie');

const DATA_DIR = path.join(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const USERDATA_DIR = path.join(DATA_DIR, 'userdata');
const LOCAL_PIN_FILE = path.join(DATA_DIR, 'local-pin.json');

const SESSION_COOKIE = 'bkr_session';
const UID_COOKIE = 'bkr_uid'; // JS-readable; the client uses it to namespace localStorage
const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

for (const dir of [DATA_DIR, USERDATA_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return fallback; }
}

function writeJson(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// ---------- users ----------

function getUsers() {
    return readJson(USERS_FILE, { nextId: 1, users: [] });
}

function saveUsers(data) {
    writeJson(USERS_FILE, data);
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
    const [salt, hash] = String(stored).split(':');
    if (!salt || !hash) return false;
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function createUser(username, email, password) {
    const data = getUsers();
    const name = String(username || '').trim();
    const mail = String(email || '').trim().toLowerCase();
    if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(name)) {
        throw new Error('Username must be 2-32 characters (letters, numbers, _ . -)');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
        throw new Error('A valid email address is required');
    }
    if (String(password || '').length < 4) {
        throw new Error('Password must be at least 4 characters');
    }
    if (data.users.some(u => u.username.toLowerCase() === name.toLowerCase())) {
        throw new Error('That username is taken');
    }
    if (data.users.some(u => (u.email || '').toLowerCase() === mail)) {
        throw new Error('An account with that email already exists');
    }
    const user = {
        id: data.nextId++,
        username: name,
        email: mail,
        passwordHash: hashPassword(password),
        isAdmin: data.users.length === 0, // first account administers
        createdAt: new Date().toISOString()
    };
    data.users.push(user);
    saveUsers(data);
    return user;
}

// Accepts username or email
function findUserByName(username) {
    const q = String(username || '').trim().toLowerCase();
    return getUsers().users.find(u =>
        u.username.toLowerCase() === q || (u.email || '').toLowerCase() === q) || null;
}

function findUserById(id) {
    if (id === DEMO_USER.id) return DEMO_USER;
    if (id === LOCAL_USER.id) return LOCAL_USER;   // session-backed Local (LAN sign-in)
    return getUsers().users.find(u => u.id === id) || null;
}

function publicUser(user) {
    return {
        id: user.id,
        username: user.username,
        email: user.email || null,
        isAdmin: !!user.isAdmin,
        local: !!user.local,
        demo: !!user.demo
    };
}

// Built-in throwaway account for showing the app to someone: reachable from
// anywhere via /demo, sees only a short curated shelf, and cannot change
// anything shared. Synthesized like LOCAL_USER, so it has no password and no
// row in users.json — but unlike Local it is session-backed, so it works off
// this machine.
const DEMO_USER = { id: 'demo', username: 'Demo', isAdmin: false, demo: true };

function isDemo(user) {
    return !!(user && user.demo);
}

// Built-in account used automatically for requests from this machine, so
// nobody has to log in to their own computer. It owns all the legacy
// (pre-accounts) data and uses the old unprefixed localStorage keys.
const LOCAL_USER = { id: 'local', username: 'Local', isAdmin: true, local: true };

function isLocalRequest(req) {
    // A request carrying proxy headers reached us through something else, so
    // its loopback source address says nothing about who sent it. Without this
    // check, putting the app behind a reverse proxy on the same host silently
    // hands the admin Local account to every visitor on the internet.
    // BKR_TRUST_LOCAL=1 restores the old behaviour if you proxy on purpose and
    // genuinely want everyone treated as Local.
    if (process.env.BKR_TRUST_LOCAL !== '1') {
        const h = req.headers || {};
        if (h['x-forwarded-for'] || h['x-real-ip'] || h['forwarded'] || h['x-forwarded-host']) {
            return false;
        }
    }
    const addr = req.socket && req.socket.remoteAddress;
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

// True for a direct connection from a private (RFC1918) address — the same
// house/office LAN, not the internet. Proxied requests are excluded for the
// same reason as in isLocalRequest: x-forwarded-for is attacker-controlled, so
// a public deployment behind Caddy must never hand out the Local account.
// Unlike loopback this is NOT automatic: it only offers the "Continue as
// Local" button on /login, which the visitor has to click. Set
// BKR_LAN_LOCAL=0 to switch that off.
function isPrivateNetworkRequest(req) {
    if (process.env.BKR_LAN_LOCAL === '0') return false;
    const h = req.headers || {};
    if (h['x-forwarded-for'] || h['x-real-ip'] || h['forwarded'] || h['x-forwarded-host']) {
        return false;
    }
    if (isLocalRequest(req)) return true;
    const addr = String((req.socket && req.socket.remoteAddress) || '')
        .replace(/^::ffff:/, '');          // IPv4-mapped IPv6, e.g. ::ffff:192.168.1.7
    if (/^10\./.test(addr)) return true;
    if (/^192\.168\./.test(addr)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(addr)) return true;   // IPv6 unique-local
    if (/^fe80:/i.test(addr)) return true;               // IPv6 link-local
    return false;
}

// ---------- local-network PIN ----------
// Shared code for the "Continue as Local" button, so being on the Wi-Fi is not
// by itself enough to walk into an admin account. Stored hashed (same scrypt
// as passwords) in data/local-pin.json.
//
// A fresh install starts with DEFAULT_LOCAL_PIN rather than wide open, so a
// new instance is never one anonymous tap away from admin. That default is in
// this file, i.e. in the repo — treat it as a placeholder and change it in
// Settings → Network sign-in. BKR_LOCAL_PIN seeds a different one instead.
// Clearing the PIN in Settings writes { hash: null } rather than deleting the
// file, so the default is seeded on first run only and "Remove PIN" sticks.
const DEFAULT_LOCAL_PIN = '4829';

function readLocalPin() {
    return readJson(LOCAL_PIN_FILE, null);
}

function hasLocalPin() {
    const p = readLocalPin();
    return !!(p && p.hash);
}

// True while the PIN is still the shipped default — the settings page nudges
// you to change it.
function localPinIsDefault() {
    const p = readLocalPin();
    return !!(p && p.hash && p.seeded);
}

// pin === null | '' removes it. Digits only, 4-8 of them: it is typed on a
// phone keypad by people who are already on your network, not a password.
function setLocalPin(pin, opts = {}) {
    const value = String(pin == null ? '' : pin).trim();
    if (!value) {
        writeJson(LOCAL_PIN_FILE, { hash: null, updatedAt: new Date().toISOString() });
        return { set: false };
    }
    if (!/^\d{4,8}$/.test(value)) {
        throw new Error('PIN must be 4-8 digits');
    }
    writeJson(LOCAL_PIN_FILE, {
        hash: hashPassword(value),
        updatedAt: new Date().toISOString(),
        seeded: !!opts.seeded
    });
    return { set: true };
}

// First run only: no file at all means nobody has ever chosen (or cleared) a
// PIN here, so plant the default.
function seedLocalPin() {
    if (fs.existsSync(LOCAL_PIN_FILE)) return;
    const pin = String(process.env.BKR_LOCAL_PIN || DEFAULT_LOCAL_PIN).trim();
    if (!/^\d{4,8}$/.test(pin)) return;
    setLocalPin(pin, { seeded: true });
}
seedLocalPin();

function verifyLocalPin(pin) {
    const stored = readLocalPin();
    if (!stored || !stored.hash) return true;      // none set: nothing to check
    return verifyPassword(String(pin || ''), stored.hash);
}

// Guessing 4 digits over a LAN takes seconds without this. Per source address:
// PIN_MAX_TRIES wrong PINs and that address is out for PIN_LOCKOUT_MS. In
// memory only — a restart forgives, which is fine for a house code.
const PIN_MAX_TRIES = 5;
const PIN_LOCKOUT_MS = 10 * 60 * 1000;
const pinAttempts = new Map();   // address -> { fails, until }

function attemptKey(req) {
    return String((req.socket && req.socket.remoteAddress) || 'unknown');
}

function pinLockedFor(req) {
    const rec = pinAttempts.get(attemptKey(req));
    if (!rec || !rec.until) return 0;
    const left = rec.until - Date.now();
    if (left <= 0) {
        pinAttempts.delete(attemptKey(req));
        return 0;
    }
    return left;
}

function notePinFailure(req) {
    const key = attemptKey(req);
    const rec = pinAttempts.get(key) || { fails: 0, until: 0 };
    rec.fails++;
    if (rec.fails >= PIN_MAX_TRIES) {
        rec.until = Date.now() + PIN_LOCKOUT_MS;
        rec.fails = 0;
    }
    pinAttempts.set(key, rec);
}

function clearPinFailures(req) {
    pinAttempts.delete(attemptKey(req));
}

// Session user if there is one; otherwise the Local account on localhost
function resolveUser(req) {
    const cookies = cookie.parse(req.headers.cookie || '');
    const user = userForToken(cookies[SESSION_COOKIE]);
    if (user) return user;
    return isLocalRequest(req) ? LOCAL_USER : null;
}

// ---------- sessions ----------

function getSessions() {
    return readJson(SESSIONS_FILE, {});
}

function saveSessions(sessions) {
    writeJson(SESSIONS_FILE, sessions);
}

function createSession(userId) {
    const sessions = getSessions();
    // Opportunistic cleanup of expired sessions
    const now = Date.now();
    for (const [token, s] of Object.entries(sessions)) {
        if (s.expiresAt < now) delete sessions[token];
    }
    const token = crypto.randomBytes(32).toString('hex');
    sessions[token] = { userId, createdAt: now, expiresAt: now + SESSION_TTL_MS };
    saveSessions(sessions);
    return token;
}

function destroySession(token) {
    if (!token) return;
    const sessions = getSessions();
    if (sessions[token]) {
        delete sessions[token];
        saveSessions(sessions);
    }
}

function userForToken(token) {
    if (!token) return null;
    const session = getSessions()[token];
    if (!session || session.expiresAt < Date.now()) return null;
    return findUserById(session.userId);
}

// ---------- express plumbing ----------

function sessionCookies(token, userId) {
    const opts = { path: '/', maxAge: Math.floor(SESSION_TTL_MS / 1000), sameSite: 'lax' };
    return [
        cookie.serialize(SESSION_COOKIE, token, { ...opts, httpOnly: true }),
        cookie.serialize(UID_COOKIE, String(userId), opts) // readable by the localStorage shim
    ];
}

function clearCookies() {
    return [
        cookie.serialize(SESSION_COOKIE, '', { path: '/', maxAge: 0, httpOnly: true }),
        cookie.serialize(UID_COOKIE, '', { path: '/', maxAge: 0 })
    ];
}

// Paths reachable without a session. login.html is self-contained (inline
// CSS/JS) so the allowlist stays tiny.
// /mobile and /api/mobile: the Android APK download page, needed before any login exists
// /u/<name> and /api/public/: a user's public shelf, plus the stylesheets,
// fonts and the React bundle (/assets/) every page, login included, loads
const OPEN_PREFIXES = ['/api/auth/', '/login', '/favicon', '/demo', '/mobile', '/api/mobile/',
    '/u/', '/api/public/', '/css/', '/fonts/', '/assets/'];

function middleware(req, res, next) {
    req.user = resolveUser(req);
    if (req.user) return next();

    if (OPEN_PREFIXES.some(p => req.path === p || req.path.startsWith(p))) return next();

    if (req.path.startsWith('/api/')) {
        return res.status(401).json({ error: 'Not logged in' });
    }
    // Page request: send to login, remembering where they were headed
    const dest = req.originalUrl && req.originalUrl !== '/' ? `?next=${encodeURIComponent(req.originalUrl)}` : '';
    res.redirect(`/login${dest}`);
}

// ---------- per-user data blobs ----------

function userDataFile(userId) {
    return path.join(USERDATA_DIR, `${userId}.json`);
}

function getUserData(userId) {
    return readJson(userDataFile(userId), { positions: {}, tags: {}, tagList: [], preferences: {} });
}

function saveUserData(userId, data) {
    writeJson(userDataFile(userId), data);
}

// Mounts /login and the /api/auth/* endpoints on an Express app. Used by the
// read-later server so both apps share one account system (cookies are
// per-host, not per-port, so a login on either app covers both).
function attachAuthRoutes(app, loginHtmlPath) {
    // loginHtmlPath: a file to send, or a (req, res) handler (pojo passes the
    // SPA sender so /login is the React app's login page).
    app.get('/login', (req, res) => typeof loginHtmlPath === 'function' ? loginHtmlPath(req, res) : res.sendFile(loginHtmlPath));

    app.post('/api/auth/register', (req, res) => {
        try {
            const user = createUser(req.body?.username, req.body?.email, req.body?.password);
            const token = createSession(user.id);
            res.setHeader('Set-Cookie', sessionCookies(token, user.id));
            res.json({ user: publicUser(user) });
        } catch (err) {
            res.status(400).json({ error: err.message });
        }
    });

    app.post('/api/auth/login', (req, res) => {
        const user = findUserByName(req.body?.username);
        if (!user || !verifyPassword(req.body?.password || '', user.passwordHash)) {
            return res.status(401).json({ error: 'Wrong username or password' });
        }
        const token = createSession(user.id);
        res.setHeader('Set-Cookie', sessionCookies(token, user.id));
        res.json({ user: publicUser(user) });
    });

    app.post('/api/auth/logout', (req, res) => {
        const cookies = cookie.parse(req.headers.cookie || '');
        destroySession(cookies[SESSION_COOKIE]);
        res.setHeader('Set-Cookie', clearCookies());
        res.json({ success: true });
    });

    // Is the "Continue as Local" shortcut on offer? True on this machine and
    // on the local network, so nobody at home types a password to reach their
    // own library; from anywhere else the login form is the only way in.
    app.get('/api/auth/local', (req, res) => {
        res.json({
            available: isPrivateNetworkRequest(req),
            pinRequired: hasLocalPin(),
            user: publicUser(LOCAL_USER)
        });
    });

    // Take the shortcut: a real session for the Local account, so it survives
    // on a phone or tablet that is not this machine. Gated by the network PIN
    // when one is set.
    app.post('/api/auth/local', (req, res) => {
        if (!isPrivateNetworkRequest(req)) {
            return res.status(403).json({ error: 'Local sign-in is only available on this network' });
        }
        const lockedMs = pinLockedFor(req);
        if (lockedMs) {
            const mins = Math.ceil(lockedMs / 60000);
            return res.status(429).json({ error: `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` });
        }
        if (!verifyLocalPin(req.body?.pin)) {
            notePinFailure(req);
            return res.status(401).json({ error: 'Wrong PIN' });
        }
        clearPinFailures(req);
        const token = createSession(LOCAL_USER.id);
        res.setHeader('Set-Cookie', sessionCookies(token, LOCAL_USER.id));
        res.json({ user: publicUser(LOCAL_USER) });
    });

    // Manage that PIN. Any admin (which the Local account is) may set, change
    // or clear it; there is no old-PIN challenge, because being signed in as
    // an admin is already more than knowing the PIN.
    app.get('/api/auth/local/pin', (req, res) => {
        const user = resolveUser(req);
        res.json({
            set: hasLocalPin(),
            isDefault: localPinIsDefault(),
            canManage: !!(user && user.isAdmin && !user.demo),
            updatedAt: (readLocalPin() || {}).updatedAt || null
        });
    });

    app.post('/api/auth/local/pin', (req, res) => {
        const user = resolveUser(req);
        if (!user || !user.isAdmin || user.demo) {
            return res.status(403).json({ error: 'Only an administrator can change the network PIN' });
        }
        try {
            const result = setLocalPin(req.body?.pin);
            pinAttempts.clear();          // a new code deserves a clean slate
            res.json(result);
        } catch (err) {
            res.status(400).json({ error: err.message });
        }
    });

    // Resolve the user directly: these routes may be registered before the
    // gate middleware, so req.user isn't populated yet.
    app.get('/api/auth/me', (req, res) => {
        const user = resolveUser(req);
        if (!user) return res.status(401).json({ error: 'Not logged in' });
        res.json({ user: publicUser(user) });
    });
}

module.exports = {
    attachAuthRoutes,
    LOCAL_USER,
    isPrivateNetworkRequest,
    hasLocalPin,
    localPinIsDefault,
    setLocalPin,
    verifyLocalPin,
    createUser,
    findUserByName,
    verifyPassword,
    publicUser,
    createSession,
    destroySession,
    sessionCookies,
    clearCookies,
    middleware,
    getUserData,
    saveUserData,
    getUsers,
    SESSION_COOKIE,
    DEMO_USER,
    isDemo
};
