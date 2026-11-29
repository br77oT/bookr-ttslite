#!/usr/bin/env node
// Re-derive title/author from the original filename for books whose title
// still carries filename junk (download-site tags, "(Author, Author)",
// Anna's Archive " -- " fields, Packt watermarks). Dry run by default; --apply
// writes library/metadata.json, keeping the old title in `titleBefore`.
//
//   node scripts/clean-book-titles.js            # show what would change
//   node scripts/clean-book-titles.js --apply
const fs = require('fs');
const path = require('path');
const { parseBookFilename } = require('../utils/book-title');
const { stripLibraryTags } = require('../utils/clean-filename');

const FILE = path.join(__dirname, '..', 'library', 'metadata.json');
const apply = process.argv.includes('--apply');
const meta = JSON.parse(fs.readFileSync(FILE, 'utf-8'));
let changed = 0;
for (const b of meta.books) {
    // Parse the filename when the title IS the filename (bar library tags);
    // a title from real metadata (EPUB/MOBI, PDF info) is only tidied.
    const base = b.originalFilename ? b.originalFilename.replace(/\.[^.]+$/, '') : '';
    const fromFile = base && (b.title === base || b.title === stripLibraryTags(base));
    const parsed = parseBookFilename(fromFile ? base : b.title);
    const newTitle = parsed.title;
    const newAuthor = b.author || parsed.author;
    if (newTitle === b.title && newAuthor === (b.author || '')) continue;
    changed++;
    console.log(`\n${b.id}\n  title : ${b.title}\n     -> : ${newTitle}`);
    if (newAuthor !== (b.author || '')) console.log(`  author: ${b.author || '(none)'}\n     -> : ${newAuthor}`);
    if (apply) {
        if (newTitle !== b.title) { b.titleBefore = b.titleBefore || b.title; b.title = newTitle; }
        b.author = newAuthor;
    }
}
if (apply) {
    fs.writeFileSync(FILE, JSON.stringify(meta, null, 2));
    console.log(`\nUpdated ${changed} of ${meta.books.length} books.`);
} else {
    console.log(`\n${changed} of ${meta.books.length} books would change. Re-run with --apply to write.`);
}
