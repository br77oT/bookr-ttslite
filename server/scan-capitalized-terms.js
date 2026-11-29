#!/usr/bin/env node
/**
 * Scan a book for capitalized terms — top capitalized words, acronyms, and
 * two-/three-word capitalized phrases — and write capitalized-terms.json
 * into the book's library folder.
 *
 *   node scan-capitalized-terms.js <book id or partial name>
 *   node scan-capitalized-terms.js --all
 *
 * The reader's Key Terms rail reads the JSON via
 * GET /api/books/:id/capitalized-terms, and its Scan button runs the same
 * scanner server-side, so this script is for the terminal / batch use.
 */

const fs = require('fs');
const path = require('path');
const { scanBook } = require('./utils/post-processing/capitalizedTerms');

const LIBRARY_PATH = path.join(__dirname, 'library');

function findBook(searchTerm) {
    const items = fs.readdirSync(LIBRARY_PATH).filter(f =>
        !f.startsWith('.') && fs.existsSync(path.join(LIBRARY_PATH, f, 'chapters.json')));
    if (items.includes(searchTerm)) return searchTerm;
    const searchLower = searchTerm.toLowerCase().replace(/_/g, ' ');
    return items.find(item =>
        item.toLowerCase().includes(searchLower) ||
        item.toLowerCase().replace(/_/g, ' ').includes(searchLower)) || null;
}

function printList(title, list) {
    console.log(`\n${title} (${list.length}):`);
    list.forEach((e, i) => console.log(`  ${String(i + 1).padStart(2)}. ${e.term}  ×${e.count}`));
}

function scanOne(bookId) {
    console.log(`\n=== ${bookId} ===`);
    const result = scanBook(path.join(LIBRARY_PATH, bookId));
    printList('Top capitalized words', result.words);
    printList('Acronyms', result.acronyms);
    printList('Two-word phrases', result.twoWord);
    printList('Three-word phrases', result.threeWord);
    console.log(`\nSaved to library/${bookId}/capitalized-terms.json`);
}

const arg = process.argv[2];
if (!arg) {
    console.error('Usage: node scan-capitalized-terms.js <book id or partial name> | --all');
    console.log('\nBooks:');
    fs.readdirSync(LIBRARY_PATH).filter(f => !f.startsWith('.')).forEach(f => console.log(`  - ${f}`));
    process.exit(1);
}

if (arg === '--all') {
    const items = fs.readdirSync(LIBRARY_PATH).filter(f =>
        !f.startsWith('.') && fs.existsSync(path.join(LIBRARY_PATH, f, 'chapters.json')));
    for (const id of items) {
        try { scanOne(id); } catch (err) { console.error(`  FAILED: ${err.message}`); }
    }
} else {
    const bookId = findBook(arg);
    if (!bookId) {
        console.error('Book not found matching:', arg);
        process.exit(1);
    }
    scanOne(bookId);
}
