#!/usr/bin/env node
/**
 * Detect contents page / chapter pages / start of content for books that were
 * imported before utils/book-structure.js existed, and write structure.json
 * beside each one's chapters.json. New imports do this themselves.
 *
 *   node scripts/build-structure.js            # only books with no structure.json
 *   node scripts/build-structure.js --all      # redo every book
 *   node scripts/build-structure.js --id <id>  # one book
 *
 * Also refreshes the compact summary carried on the library record, so the
 * shelf sees the same answer the API does. That write happens once, at the
 * end, against a freshly re-read metadata.json — a run over the whole library
 * takes minutes, and the server must stay free to save a tag or an import in
 * the meantime. Safe to re-run: detection only reads the book's own files.
 */

const fs = require('fs');
const path = require('path');
const bookStructure = require('../utils/book-structure');

const LIBRARY = path.join(__dirname, '..', 'library');
const METADATA = path.join(LIBRARY, 'metadata.json');

const args = process.argv.slice(2);
const all = args.includes('--all');
const onlyId = args.includes('--id') ? args[args.indexOf('--id') + 1] : null;

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; }
}

(async () => {
    const metadata = readJson(METADATA);
    if (!metadata) {
        console.error(`Cannot read ${METADATA}`);
        process.exit(1);
    }

    const books = metadata.books.filter(b =>
        !b.trashedAt && (!onlyId || b.id === onlyId));

    const summaries = new Map();
    let done = 0, skipped = 0, none = 0, failed = 0;

    for (const book of books) {
        const bookPath = path.join(LIBRARY, book.id);
        const structureFile = path.join(bookPath, 'structure.json');
        if (!all && !onlyId && fs.existsSync(structureFile)) {
            // Already detected — but a previous run may have been interrupted
            // before it wrote the summaries back, so carry this one over too.
            const existing = readJson(structureFile);
            if (existing) summaries.set(book.id, bookStructure.summarize(existing));
            skipped++;
            continue;
        }

        const ext = '.' + (book.type || '');
        const sourcePath = book.originalFilename
            ? path.join(bookPath, book.originalFilename) : null;
        const result = {
            toc: readJson(path.join(bookPath, 'toc.json')) || [],
            chapters: readJson(path.join(bookPath, 'chapters.json')) || [],
            pageCount: book.pageCount
        };

        let structure;
        try {
            structure = await bookStructure.detect({ bookPath, sourcePath, ext, result });
        } catch (err) {
            console.log(`FAILED  ${book.id}: ${err.message}`);
            failed++;
            continue;
        }

        if (!structure) { none++; continue; }
        structure.detectedAt = new Date().toISOString();
        fs.writeFileSync(structureFile, JSON.stringify(structure, null, 2));
        summaries.set(book.id, bookStructure.summarize(structure));
        done++;

        const where = structure.unit === 'page' ? 'page' : 'section';
        console.log(
            `${String(structure.contentStart).padStart(4)}  ` +
            `contents ${structure.tocAt.length ? structure.tocAt[0] : '-'}  ` +
            `${String(structure.chapters.length).padStart(3)} chapters  ` +
            `(${where}s, ${structure.contentStartSource})  ${book.title.slice(0, 55)}`
        );
    }

    if (summaries.size) {
        // Re-read rather than saving the copy loaded minutes ago: the server
        // may have written a tag or an import into metadata.json since.
        const fresh = readJson(METADATA);
        if (fresh) {
            for (const b of fresh.books) {
                if (summaries.has(b.id)) b.structure = summaries.get(b.id);
            }
            fs.writeFileSync(METADATA, JSON.stringify(fresh, null, 2));
        }
    }
    console.log(`\nstructure: ${done} written, ${skipped} already had one, ` +
        `${none} no structure to find, ${failed} failed`);
})();
