#!/usr/bin/env node

/**
 * One-time cleanup: strip download-source tags (z-library, 1lib, libgen,
 * anna's archive, …) from EXISTING books in the library.
 *
 * Cleans each book's `title` and its directory name / `id` (the id IS the
 * directory name — nothing inside a book dir references it, and per-book
 * metadata.json does not store the id, so renaming is safe). The physical source
 * file and `originalFilename` are left untouched (they record the real download
 * and drive re-import de-duplication).
 *
 * Usage:
 *   node purge-library-tags.js            # dry run — show what WOULD change
 *   node purge-library-tags.js --apply    # perform the changes (writes a backup)
 */

const fs = require('fs');
const path = require('path');
const { stripLibraryTags } = require('./utils/clean-filename');

const LIBRARY_PATH = path.join(__dirname, 'library');
const METADATA_FILE = path.join(LIBRARY_PATH, 'metadata.json');
const APPLY = process.argv.includes('--apply');

// Same slug rules as server.js generateBookDir, so re-slugged ids match the app.
function createSlug(str) {
    return str
        .replace(/\s+/g, '_')
        .replace(/[^\w\-]/g, '-')
        .replace(/[-_]{2,}/g, '-')
        .replace(/^[-_]+|[-_]+$/g, '')
        .substring(0, 100);
}

// Some converters (pdf2htmlEX) bake absolute "/library/<id>/…" resource URLs
// into the book's HTML, so renaming the dir must also rewrite those references
// or the stylesheet/page images 404. Replace every occurrence of oldId → newId
// in the renamed dir's text files.
const TEXT_EXT = /\.(html?|css|json|opf|ncx|xhtml|txt)$/i;
function rewriteRefs(dir, oldId, newId) {
    let count = 0;
    const stack = [dir];
    while (stack.length) {
        const d = stack.pop();
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) { stack.push(p); continue; }
            if (!TEXT_EXT.test(e.name)) continue;
            const content = fs.readFileSync(p, 'utf-8');
            if (!content.includes(oldId)) continue;
            fs.writeFileSync(p, content.split(oldId).join(newId));
            count++;
        }
    }
    return count;
}

// Strip tags from an id of the form "<slug>_<timestamp>", preserving the
// timestamp and re-slugging the cleaned prefix so no stray separators remain.
function cleanId(id) {
    const m = id.match(/^(.*)_(\d{10,})$/);
    const prefix = m ? m[1] : id;
    const ts = m ? m[2] : null;
    const cleanedPrefix = createSlug(stripLibraryTags(prefix)) || 'book';
    return ts ? `${cleanedPrefix}_${ts}` : createSlug(stripLibraryTags(id));
}

function main() {
    if (!fs.existsSync(METADATA_FILE)) {
        console.error(`No metadata at ${METADATA_FILE}`);
        process.exit(1);
    }
    const metadata = JSON.parse(fs.readFileSync(METADATA_FILE, 'utf-8'));
    const books = metadata.books || [];

    const plan = [];
    const takenIds = new Set(books.map(b => b.id));
    for (const book of books) {
        const newTitle = stripLibraryTags(book.title);
        let newId = cleanId(book.id);
        // Avoid colliding with another (unchanged) book's id.
        if (newId !== book.id) {
            let candidate = newId, n = 2;
            while (takenIds.has(candidate) && candidate !== book.id) {
                candidate = `${newId}-${n++}`;
            }
            newId = candidate;
            takenIds.add(newId);
        }
        const titleChanged = newTitle !== book.title;
        const idChanged = newId !== book.id;
        if (titleChanged || idChanged) plan.push({ book, newTitle, newId, titleChanged, idChanged });
    }

    if (!plan.length) {
        console.log('Nothing to purge — no tags found in existing books.');
        return;
    }

    console.log(`${APPLY ? 'APPLYING' : 'DRY RUN'} — ${plan.length} book(s) with tags to purge:\n`);
    for (const p of plan) {
        console.log(`• ${p.book.id}`);
        if (p.titleChanged) console.log(`    title: ${JSON.stringify(p.book.title)} -> ${JSON.stringify(p.newTitle)}`);
        if (p.idChanged)    console.log(`    dir:   ${p.book.id}\n        -> ${p.newId}`);
    }

    if (!APPLY) {
        console.log('\nDry run only. Re-run with --apply to make these changes.');
        return;
    }

    // Backup metadata + a reversible id map before touching anything.
    const stamp = Date.now();
    const backupMeta = path.join(LIBRARY_PATH, `metadata.json.bak-${stamp}`);
    fs.copyFileSync(METADATA_FILE, backupMeta);
    const idMap = plan.filter(p => p.idChanged).map(p => ({ from: p.book.id, to: p.newId }));
    fs.writeFileSync(path.join(LIBRARY_PATH, `.purge-backup-${stamp}.json`), JSON.stringify(idMap, null, 2));

    let renamed = 0, retitled = 0;
    for (const p of plan) {
        if (p.idChanged) {
            const fromDir = path.join(LIBRARY_PATH, p.book.id);
            const toDir = path.join(LIBRARY_PATH, p.newId);
            if (fs.existsSync(fromDir) && !fs.existsSync(toDir)) {
                fs.renameSync(fromDir, toDir);
                const rewritten = rewriteRefs(toDir, p.book.id, p.newId);
                if (rewritten) console.log(`    rewrote baked-in id in ${rewritten} file(s): ${p.newId}`);
                renamed++;
            } else if (!fs.existsSync(fromDir)) {
                console.warn(`    ! source dir missing, updating metadata only: ${p.book.id}`);
            } else {
                console.warn(`    ! target dir exists, skipping rename: ${p.newId}`);
                continue; // keep old id/title to stay consistent with dir on disk
            }
            p.book.id = p.newId;
        }
        if (p.titleChanged) {
            p.book.title = p.newTitle;
            retitled++;
            // Keep the per-book metadata.json title in sync too.
            const perBook = path.join(LIBRARY_PATH, p.book.id, 'metadata.json');
            try {
                if (fs.existsSync(perBook)) {
                    const pm = JSON.parse(fs.readFileSync(perBook, 'utf-8'));
                    if (pm.title) { pm.title = stripLibraryTags(pm.title); fs.writeFileSync(perBook, JSON.stringify(pm, null, 2)); }
                }
            } catch (e) { console.warn(`    ! could not update per-book metadata: ${e.message}`); }
        }
    }

    fs.writeFileSync(METADATA_FILE, JSON.stringify(metadata, null, 2));
    console.log(`\nDone. Renamed ${renamed} dir(s), retitled ${retitled} book(s).`);
    console.log(`Backup: ${path.basename(backupMeta)}  |  id map: .purge-backup-${stamp}.json`);
}

main();
