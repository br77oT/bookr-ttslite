#!/usr/bin/env node
// Cut the figures out of already-imported pdf2htmlEX books, so the reader's
// "Beside" column can show them (see utils/converters/pdf-figures.js). New
// imports do this themselves.
//
//   node scripts/extract-pdf-figures.js <bookId | --all>
//
// Writes figures/ and figures.json in the book directory and adds a hidden
// <figure class="pdf-figure"> per figure to the chapter files. Sentences are
// untouched, so bookmarks and notes stay where they are. Safe to re-run.

const fs = require('fs');
const path = require('path');

const { extractPdfFigures } = require('../utils/converters/pdf-figures');

const LIBRARY = path.join(__dirname, '..', 'library');
const META = path.join(LIBRARY, 'metadata.json');

function main() {
    const args = process.argv.slice(2);
    const all = args.includes('--all');
    const id = args.find(a => !a.startsWith('--'));
    if (!all && !id) {
        console.error('Usage: node scripts/extract-pdf-figures.js <bookId | --all>');
        process.exit(1);
    }
    const meta = JSON.parse(fs.readFileSync(META, 'utf-8'));
    const books = (meta.books || []).filter(b =>
        String(b.converter).toLowerCase() === 'pdf2htmlex' && (all || b.id === id));
    if (books.length === 0) {
        console.error(all ? 'No pdf2htmlex books in library/metadata.json' : `Not a pdf2htmlex book in library/metadata.json: ${id}`);
        process.exit(1);
    }
    for (const book of books) {
        const bookDir = path.join(LIBRARY, book.id);
        const pdf = fs.existsSync(bookDir) && fs.readdirSync(bookDir).find(f => f.toLowerCase().endsWith('.pdf'));
        if (!pdf) { console.log(`SKIP ${book.id}: no source PDF`); continue; }
        let chapters;
        try { chapters = JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters.json'), 'utf-8')); } catch {
            console.log(`SKIP ${book.id}: no chapters.json`);
            continue;
        }
        try {
            const { found, placed } = extractPdfFigures(path.join(bookDir, pdf), bookDir, chapters,
                `/library/${encodeURIComponent(book.id)}`);
            console.log(`${book.id}: ${found} figures, ${placed} placed`);
        } catch (e) {
            console.log(`FAIL ${book.id}: ${e.message.split('\n')[0]}`);
        }
    }
}

main();
