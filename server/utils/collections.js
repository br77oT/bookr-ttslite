// Collections: per-user groupings of library books (and not-yet-imported
// files) for holding context on a topic. A book can sit in any number of
// collections — they are tags with a description, priority, due date, a
// task list, and a hidden flag. Stored in their own SQLite file so they
// survive independently of the userdata JSON blobs.
//
// Mounted from server.js with the helpers it needs to validate books and
// browsable file paths:
//   app.use(require('./utils/collections')({ auth, findBook, canSeeBook,
//       resolveBrowsePath, findBookForFile, addSlugToBook, getCoverUrl }));

const path = require('path');
const fs = require('fs');
const express = require('express');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'collections.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS collections (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    priority    INTEGER NOT NULL DEFAULT 0,     -- 0 none, 1 low, 2 medium, 3 high
    due_date    TEXT,                           -- 'YYYY-MM-DD' or null
    hidden      INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coll_user ON collections(user_id);

-- kind 'book' -> ref is the book id; kind 'file' -> ref is an absolute path
-- to a not-yet-imported file (from the browse page).
CREATE TABLE IF NOT EXISTS collection_items (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    collection_id INTEGER NOT NULL,
    kind          TEXT NOT NULL,
    ref           TEXT NOT NULL,
    added_at      TEXT NOT NULL,
    UNIQUE(collection_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS idx_item_coll ON collection_items(collection_id);

-- Research items attached to a collection, each with its own due date.
CREATE TABLE IF NOT EXISTS collection_tasks (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    collection_id INTEGER NOT NULL,
    title         TEXT NOT NULL,
    due_date      TEXT,
    done          INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    done_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_task_coll ON collection_tasks(collection_id);
`);

// Per-item comment ("why is this book in here / where I left off")
if (!db.prepare(`PRAGMA table_info(collection_items)`).all().some(c => c.name === 'note')) {
    db.exec(`ALTER TABLE collection_items ADD COLUMN note TEXT NOT NULL DEFAULT ''`);
}
// Who else sees the collection: 'private' (default), 'connections' (accounts
// the owner has connected with — utils/sharing.js) or 'public' (listed on the
// owner's public page). Members show through only if the viewer may see the
// book itself.
if (!db.prepare(`PRAGMA table_info(collections)`).all().some(c => c.name === 'visibility')) {
    db.exec(`ALTER TABLE collections ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'`);
}
const VISIBILITY = ['private', 'connections', 'public'];
// user_id is TEXT, and better-sqlite3 binds JS numbers as doubles, so account
// 4's rows are stored as '4.0'. Every existing query passes req.user.id (a
// number) and matches; ids that arrive as strings from the sharing graph
// ('4') must go back to numbers to hit the same rows.
const uid = (id) => /^\d+$/.test(String(id)) ? Number(id) : String(id);
// …and the reverse when a stored '4.0' has to name an account again
const rowUid = (v) => String(v).replace(/\.0$/, '');
const cleanVisibility = (v, fallback = 'private') => VISIBILITY.includes(v) ? v : fallback;

const q = {
    list: db.prepare('SELECT * FROM collections WHERE user_id = ? ORDER BY priority DESC, due_date IS NULL, due_date, name COLLATE NOCASE'),
    get: db.prepare('SELECT * FROM collections WHERE id = ? AND user_id = ?'),
    insert: db.prepare(`INSERT INTO collections (user_id, name, description, priority, due_date, hidden, visibility, created_at, updated_at)
                        VALUES (@user_id, @name, @description, @priority, @due_date, @hidden, @visibility, @now, @now)`),
    update: db.prepare(`UPDATE collections SET name=@name, description=@description, priority=@priority,
                        due_date=@due_date, hidden=@hidden, visibility=@visibility, updated_at=@now WHERE id=@id`),
    sharedOut: db.prepare(`SELECT * FROM collections WHERE user_id = ? AND hidden = 0
                           AND visibility IN ('connections', 'public') ORDER BY priority DESC, name COLLATE NOCASE`),
    publicOut: db.prepare(`SELECT * FROM collections WHERE user_id = ? AND hidden = 0
                           AND visibility = 'public' ORDER BY priority DESC, name COLLATE NOCASE`),
    touch: db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM collections WHERE id = ?'),
    items: db.prepare('SELECT * FROM collection_items WHERE collection_id = ? ORDER BY added_at DESC, id DESC'),
    itemsForUser: db.prepare(`SELECT i.* FROM collection_items i JOIN collections c ON c.id = i.collection_id
                              WHERE c.user_id = ? ORDER BY i.added_at DESC, i.id DESC`),
    addItem: db.prepare('INSERT OR IGNORE INTO collection_items (collection_id, kind, ref, added_at) VALUES (?, ?, ?, ?)'),
    removeItem: db.prepare('DELETE FROM collection_items WHERE collection_id = ? AND kind = ? AND ref = ?'),
    removeItems: db.prepare('DELETE FROM collection_items WHERE collection_id = ?'),
    setNote: db.prepare('UPDATE collection_items SET note = ? WHERE collection_id = ? AND kind = ? AND ref = ?'),
    migrateFile: db.prepare(`UPDATE OR IGNORE collection_items SET kind = 'book', ref = ? WHERE kind = 'file' AND ref = ?`),
    dropFile: db.prepare(`DELETE FROM collection_items WHERE kind = 'file' AND ref = ?`),
    tasks: db.prepare('SELECT * FROM collection_tasks WHERE collection_id = ? ORDER BY done, due_date IS NULL, due_date, id'),
    tasksForUser: db.prepare(`SELECT t.* FROM collection_tasks t JOIN collections c ON c.id = t.collection_id
                              WHERE c.user_id = ? ORDER BY t.done, t.due_date IS NULL, t.due_date, t.id`),
    task: db.prepare('SELECT * FROM collection_tasks WHERE id = ? AND collection_id = ?'),
    addTask: db.prepare('INSERT INTO collection_tasks (collection_id, title, due_date, created_at) VALUES (?, ?, ?, ?)'),
    updateTask: db.prepare('UPDATE collection_tasks SET title=@title, due_date=@due_date, done=@done, done_at=@done_at WHERE id=@id'),
    removeTask: db.prepare('DELETE FROM collection_tasks WHERE id = ?'),
    removeTasks: db.prepare('DELETE FROM collection_tasks WHERE collection_id = ?')
};

const now = () => new Date().toISOString();
const clampPriority = (p) => Math.max(0, Math.min(3, parseInt(p, 10) || 0));
const cleanDate = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) ? d : null;
const cleanText = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

module.exports = function collectionsRouter(deps) {
    const { findBook, canSeeBook, resolveBrowsePath, findBookForFile, addSlugToBook, getCoverUrl, sharing, userInfo } = deps;
    const router = express.Router();
    router.use(express.json());

    function serializeTask(t) {
        return {
            id: t.id, title: t.title, dueDate: t.due_date, done: !!t.done,
            createdAt: t.created_at, doneAt: t.done_at
        };
    }

    // A file item that has since been imported is reported with its book, so
    // the client can offer "open" instead of "import".
    function serializeFile(ref) {
        const book = findBookForFile(ref, path.basename(ref));
        return {
            path: ref,
            name: path.basename(ref),
            exists: fs.existsSync(ref),
            imported: book
                ? { id: book.id, slug: addSlugToBook(book).slug, title: book.title, coverUrl: getCoverUrl(book.id) }
                : null
        };
    }

    function serialize(row, items, tasks) {
        items = items || q.items.all(row.id);
        tasks = tasks || q.tasks.all(row.id);
        return {
            id: row.id,
            name: row.name,
            description: row.description,
            priority: row.priority,
            dueDate: row.due_date,
            hidden: !!row.hidden,
            visibility: cleanVisibility(row.visibility),
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            bookIds: items.filter(i => i.kind === 'book').map(i => i.ref),
            files: items.filter(i => i.kind === 'file').map(i => serializeFile(i.ref)),
            // bookId -> comment, only for items that have one
            notes: Object.fromEntries(items.filter(i => i.kind === 'book' && i.note).map(i => [i.ref, i.note])),
            added: Object.fromEntries(items.filter(i => i.kind === 'book').map(i => [i.ref, i.added_at])),
            tasks: tasks.map(serializeTask)
        };
    }

    function own(req, res) {
        const id = parseInt(req.params.id, 10);
        const row = id ? q.get.get(id, req.user.id) : null;
        if (!row) res.status(404).json({ error: 'Collection not found' });
        return row;
    }

    // Every collection the user has, hidden ones included — the client
    // decides what to show. One query per table rather than per collection.
    router.get('/api/collections', (req, res) => {
        const rows = q.list.all(req.user.id);
        const items = new Map(), tasks = new Map();
        for (const i of q.itemsForUser.all(req.user.id)) {
            if (!items.has(i.collection_id)) items.set(i.collection_id, []);
            items.get(i.collection_id).push(i);
        }
        for (const t of q.tasksForUser.all(req.user.id)) {
            if (!tasks.has(t.collection_id)) tasks.set(t.collection_id, []);
            tasks.get(t.collection_id).push(t);
        }
        res.json(rows.map(r => serialize(r, items.get(r.id) || [], tasks.get(r.id) || [])));
    });

    router.post('/api/collections', (req, res) => {
        const b = req.body || {};
        const name = cleanText(b.name, 120);
        if (!name) return res.status(400).json({ error: 'Collection name required' });
        const info = q.insert.run({
            user_id: req.user.id,
            name,
            description: cleanText(b.description, 4000),
            priority: clampPriority(b.priority),
            due_date: cleanDate(b.dueDate),
            hidden: b.hidden ? 1 : 0,
            visibility: cleanVisibility(b.visibility),
            now: now()
        });
        res.json(serialize(q.get.get(info.lastInsertRowid, req.user.id)));
    });

    // Someone else's collection as a viewer sees it: read-only, members cut
    // down to books the viewer may see. `allowed` is the set of book ids that
    // may show (public page), or a function of the book (session viewer).
    function serializeShared(row, allowed) {
        const items = q.items.all(row.id).filter(i => i.kind === 'book');
        const books = [];
        for (const i of items) {
            const book = findBook(i.ref);
            if (!book || book.trashedAt) continue;
            const ok = typeof allowed === 'function' ? allowed(book) : allowed.has(book.id);
            if (!ok) continue;
            books.push({
                id: book.id, slug: addSlugToBook(book).slug, title: book.title, author: book.author || '',
                coverUrl: getCoverUrl(book.id), note: i.note || '', addedAt: i.added_at
            });
        }
        return {
            id: row.id,
            name: row.name,
            description: row.description,
            priority: row.priority,
            dueDate: row.due_date,
            visibility: cleanVisibility(row.visibility),
            updatedAt: row.updated_at,
            owner: userInfo ? userInfo(rowUid(row.user_id)) : { id: rowUid(row.user_id) },
            books,
            hiddenCount: items.length - books.length
        };
    }

    // Collections my connections share with me (visibility connections or
    // public), each with the books I am allowed to see
    router.get('/api/collections/shared', (req, res) => {
        if (!sharing) return res.json([]);
        const out = [];
        for (const c of sharing.connectionsOf(req.user.id)) {
            for (const row of q.sharedOut.all(uid(c.id))) {
                out.push(serializeShared(row, (book) => canSeeBook(book, req)));
            }
        }
        res.json(out);
    });

    // For /api/sharing: my collections that are shared out, with counts
    router.sharedByMe = (userId) => q.sharedOut.all(uid(userId)).map(row => {
        const s = serialize(row);
        return { id: s.id, name: s.name, visibility: s.visibility, bookCount: s.bookIds.length };
    });

    // For the public page: public collections, members limited to publicly
    // shared books (a Set of ids)
    router.publicFor = (userId, publicBookIds) =>
        q.publicOut.all(uid(userId)).map(row => serializeShared(row, publicBookIds)).filter(c => c.books.length);

    router.get('/api/collections/:id', (req, res) => {
        const row = own(req, res);
        if (row) res.json(serialize(row));
    });

    // Partial update: only the fields present in the body change.
    router.put('/api/collections/:id', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        const b = req.body || {};
        const name = 'name' in b ? cleanText(b.name, 120) : row.name;
        if (!name) return res.status(400).json({ error: 'Collection name required' });
        q.update.run({
            id: row.id,
            name,
            description: 'description' in b ? cleanText(b.description, 4000) : row.description,
            priority: 'priority' in b ? clampPriority(b.priority) : row.priority,
            due_date: 'dueDate' in b ? cleanDate(b.dueDate) : row.due_date,
            hidden: 'hidden' in b ? (b.hidden ? 1 : 0) : row.hidden,
            visibility: 'visibility' in b ? cleanVisibility(b.visibility, row.visibility) : cleanVisibility(row.visibility),
            now: now()
        });
        res.json(serialize(q.get.get(row.id, req.user.id)));
    });

    router.delete('/api/collections/:id', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        db.transaction(() => {
            q.removeItems.run(row.id);
            q.removeTasks.run(row.id);
            q.remove.run(row.id);
        })();
        res.json({ success: true });
    });

    // Items: { bookIds: [...], paths: [...] } — either or both. Unknown or
    // invisible books and paths outside the browsable root are skipped.
    function collectRefs(req) {
        const b = req.body || {};
        const books = [];
        for (const id of Array.isArray(b.bookIds) ? b.bookIds : []) {
            const book = typeof id === 'string' && findBook(id);
            if (book && !book.trashedAt && canSeeBook(book, req)) books.push(book.id);
        }
        const files = [];
        for (const p of Array.isArray(b.paths) ? b.paths : []) {
            const resolved = typeof p === 'string' && resolveBrowsePath(p);
            if (!resolved) continue;
            try { if (!fs.statSync(resolved).isFile()) continue; } catch { continue; }
            // A file already in the library goes in as its book
            const book = findBookForFile(resolved, path.basename(resolved));
            if (book && !book.trashedAt) books.push(book.id);
            else files.push(resolved);
        }
        return { books, files };
    }

    router.post('/api/collections/:id/items', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        const { books, files } = collectRefs(req);
        if (!books.length && !files.length) return res.status(400).json({ error: 'Nothing to add' });
        let added = 0;
        db.transaction(() => {
            const t = now();
            for (const id of books) added += q.addItem.run(row.id, 'book', id, t).changes;
            for (const p of files) added += q.addItem.run(row.id, 'file', p, t).changes;
            q.touch.run(t, row.id);
        })();
        res.json({ added, collection: serialize(row) });
    });

    router.post('/api/collections/:id/items/remove', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        const b = req.body || {};
        let removed = 0;
        db.transaction(() => {
            for (const id of Array.isArray(b.bookIds) ? b.bookIds : []) {
                if (typeof id === 'string') removed += q.removeItem.run(row.id, 'book', id).changes;
            }
            for (const p of Array.isArray(b.paths) ? b.paths : []) {
                if (typeof p === 'string') removed += q.removeItem.run(row.id, 'file', p).changes;
            }
            q.touch.run(now(), row.id);
        })();
        res.json({ removed, collection: serialize(row) });
    });

    // Comment on one book inside a collection: { bookId, note }
    router.put('/api/collections/:id/items/note', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        const b = req.body || {};
        if (typeof b.bookId !== 'string') return res.status(400).json({ error: 'bookId required' });
        const r = q.setNote.run(cleanText(b.note, 4000), row.id, 'book', b.bookId);
        if (!r.changes) return res.status(404).json({ error: 'Book is not in this collection' });
        q.touch.run(now(), row.id);
        res.json(serialize(row));
    });

    // Tasks
    router.post('/api/collections/:id/tasks', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        const title = cleanText(req.body?.title, 500);
        if (!title) return res.status(400).json({ error: 'Task title required' });
        q.addTask.run(row.id, title, cleanDate(req.body?.dueDate), now());
        q.touch.run(now(), row.id);
        res.json(serialize(row));
    });

    router.put('/api/collections/:id/tasks/:tid', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        const task = q.task.get(parseInt(req.params.tid, 10), row.id);
        if (!task) return res.status(404).json({ error: 'Task not found' });
        const b = req.body || {};
        const title = 'title' in b ? cleanText(b.title, 500) : task.title;
        if (!title) return res.status(400).json({ error: 'Task title required' });
        const done = 'done' in b ? (b.done ? 1 : 0) : task.done;
        q.updateTask.run({
            id: task.id,
            title,
            due_date: 'dueDate' in b ? cleanDate(b.dueDate) : task.due_date,
            done,
            done_at: done ? (task.done_at || now()) : null
        });
        q.touch.run(now(), row.id);
        res.json(serialize(row));
    });

    router.delete('/api/collections/:id/tasks/:tid', (req, res) => {
        const row = own(req, res);
        if (!row) return;
        q.removeTask.run(parseInt(req.params.tid, 10));
        q.touch.run(now(), row.id);
        res.json(serialize(row));
    });

    // Called by the import path: a file that was sitting in collections as a
    // path becomes the real book in each of them (across all users — the path
    // is the same file for everyone).
    router.onFileImported = (filePath, bookId) => {
        db.transaction(() => {
            q.migrateFile.run(bookId, filePath);
            q.dropFile.run(filePath); // rows the UNIQUE constraint made OR IGNORE skip
        })();
    };

    return router;
};
